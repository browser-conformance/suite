import { channel } from 'node:diagnostics_channel';
import { readFileSync, readdirSync } from 'node:fs';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { loadManifest, resolveChromiumExecutable, WORKSPACE_ROOT } from '../adapters/shared/config.mjs';
import { verifyPins } from '../harness/verify-pins.mjs';
import { evaluateControlCheck } from '../harness/compare.mjs';
import { startLocalFixtureServer } from '../fixtures/local-server.mjs';

if (process.platform !== 'linux') throw new Error('Linux /proc is required');
const manifest = loadManifest();
const pins = await verifyPins(manifest);
if (!pins.ok) throw new Error(pins.failures.join('\n'));
const chromium = resolveChromiumExecutable(manifest);
if (!chromium.version.split(/\s+/).includes(manifest.execution.chromium.expectedBrowserVersion))
  throw new Error('Wrong browser version');
const ids = ['LO-052','LO-054','LO-127','LO-129','LO-132','LO-134','LO-138'];
const pages = ids.map(id => {
  const cases = manifest.cases.filter(c => c.suite === 'page' && c.id.endsWith('::' + id));
  if (cases.length !== 1) throw new Error('Missing or ambiguous case ' + id);
  return cases[0];
});
manifest.cases = [...pages, ...manifest.cases.filter(c => c.suite === 'control' || c.id === 'runner/basic::should succeed')];
const arms = Object.keys(manifest.arms);
const samples = [];
const commit = execFileSync('git', ['rev-parse','HEAD'], {encoding:'utf8'}).trim();
await mkdir('results', {recursive:true});
const outDir = await mkdtemp(resolve('results','benchmark-'));
const server = await startLocalFixtureServer(resolve(WORKSPACE_ROOT,'upstream/playwright/tests/assets'));

// Count each process once, including children started by non-leader threads.
function rss(pid, seen = new Set()) {
  if (seen.has(pid)) return 0;
  seen.add(pid);
  let total = 0;
  try {
    const status = readFileSync('/proc/' + pid + '/status', 'utf8');
    total = Number(status.match(/^VmRSS:\s+(\d+)/m)?.[1] || 0);
    const tasks = '/proc/' + pid + '/task/';
    for (const tid of readdirSync(tasks)) {
      let children;
      try { children = readFileSync(tasks + tid + '/children','utf8'); }
      catch (err) { if (err.code === 'ENOENT' || err.code === 'ESRCH') continue; throw err; }
      for (const child of children.trim().split(/\s+/).filter(Boolean)) total += rss(Number(child), seen);
    }
  } catch (err) {
    if (err.code !== 'ENOENT' && err.code !== 'ESRCH') throw err;
  }
  return total;
}

async function measure(id, round) {
  const rawDir = resolve(outDir,String(round),id);
  await mkdir(rawDir,{recursive:true});
  const adapter = await import(resolve(WORKSPACE_ROOT,manifest.arms[id].adapter));
  let peakKiB = 0, observations = 0, launches = 0, timer;
  const events = channel('suite.runner');
  function observe(child) {
    if (++launches !== 1) return;
    timer = setInterval(() => {
      const value = rss(child.pid);
      if (value) { observations++; peakKiB = Math.max(peakKiB,value); }
    }, 50);
    child.once('close', () => clearInterval(timer));
  }
  events.subscribe(observe);
  let run;
  try {
    run = await adapter.runArm({manifest,chromium,fixtureServer:server,rawDir,outDir});
  } finally {
    clearInterval(timer);
    events.unsubscribe(observe);
  }
  const bad = manifest.cases.filter(c => run.cases[c.id]?.outcome !== c.expectedOutcome);
  if (bad.length || !evaluateControlCheck(run).ok || run.suites.control.exitCode !== 1 ||
      run.suites.page.exitCode !== 0 || run.suites.runner.exitCode !== 0 ||
      !observations || launches !== 3 || Object.keys(run.cases).length !== manifest.cases.length)
    throw new Error('Invalid sample for ' + id + ' in round ' + round + ': ' + bad.map(c=>c.id).join(', '));
  if (round) samples.push({round,id,wallMs:run.suites.page.durationMs,peakKiB,observations});
}
try {
  for (let round=0; round<=3; round++) {
    for (let i=0; i<arms.length; i++) await measure(arms[(i+round)%arms.length], round);
  }
} finally { await server.close(); }
const medians = arms.map(id => {
  const rows = samples.filter(s=>s.id===id);
  const median = field => rows.map(s=>s[field]).sort((a,b)=>a-b)[1];
  return {id,wallMs:median('wallMs'),peakKiB:median('peakKiB')};
});
const report = {commit, node:process.version, arch:process.arch, browser:chromium.version,
  versions:pins.installedVersions, settings:manifest.execution, cases:pages.map(c=>c.id), samples, medians};
await writeFile(resolve(outDir,'benchmark.json'),JSON.stringify(report,null,2));
console.table(medians);
console.log(outDir);
