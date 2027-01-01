import { createRequire } from 'node:module';
import { mkdir, mkdtemp, writeFile, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { loadManifest, WORKSPACE_ROOT } from '../adapters/shared/config.mjs';
import { verifyPins } from './verify-pins.mjs';
import { evaluateControlCheck } from './compare.mjs';
import { startLocalFixtureServer } from '../fixtures/local-server.mjs';

const engine = process.argv[2];
if (!['firefox','webkit'].includes(engine)) throw new Error('Choose firefox or webkit');
const manifest = loadManifest();
const check = await verifyPins(manifest);
if (!check.ok) throw new Error(check.failures.join('\n'));
const require = createRequire(resolve(WORKSPACE_ROOT,'adapters/playwright-upstream/package.json'));
const browser = require('playwright')[engine];
const catalog = JSON.parse(await readFile(resolve(require.resolve('playwright-core/package.json'),'../browsers.json'),'utf8'));
const pin = catalog.browsers.find(b=>b.name===engine);
const executablePath = browser.executablePath();
if (!executablePath.includes('/' + engine + '-' + pin.revision + '/')) throw new Error('Unexpected browser revision');
const probe = await browser.launch({executablePath, headless:true});
try {
  if (probe.version() !== pin.browserVersion) throw new Error('Unexpected version ' + probe.version());
} finally { await probe.close(); }

const identity = 'control/engine::CTRL-004';
manifest.cases.push({id:identity, suite:'control', category:'control', title:'CTRL-004 browser identity',
  stageSpec:'controls/engine.spec.ts', specFile:'controls/engine.spec.ts', expectedOutcome:'passed'});
process.env.SUITE_EXPECTED_ENGINE = engine;
manifest.execution.chromium.sharedArgs = [];
await mkdir('results',{recursive:true});
const outDir = await mkdtemp(resolve('results',engine + '-'));
const report = {engine, revision:pin.revision, version:pin.browserVersion, platform:process.platform,
  upstream:manifest.upstreamPlaywright.commit, directCDP:'unavailable', arms:{}};
const fixtureServer = await startLocalFixtureServer(resolve(WORKSPACE_ROOT,'upstream/playwright/tests/assets'));
try {
  for (const id of ['playwright-upstream','thimorrow-bloodwright']) {
    const rawDir = resolve(outDir,'raw',id);
    await mkdir(rawDir,{recursive:true});
    const {runArm} = await import(resolve(WORKSPACE_ROOT,manifest.arms[id].adapter));
    const arm = await runArm({manifest,chromium:{name:engine,executablePath},fixtureServer,rawDir,outDir});
    const cases = Object.fromEntries(manifest.cases.map(c=>[c.id,arm.cases[c.id]?.outcome ?? 'missing']));
    const differences = manifest.cases.filter(c=>cases[c.id]!==c.expectedOutcome).map(c=>c.id);
    const valid = evaluateControlCheck(arm).ok && arm.suites.control.exitCode===1 &&
      cases[identity]==='passed' && !Object.values(cases).includes('missing') &&
      ['page','runner'].every(s => arm.suites[s].exitCode===0 ||
        (arm.suites[s].exitCode===1 && manifest.cases.some(c=>c.suite===s && differences.includes(c.id)))) &&
      (id!=='playwright-upstream' || !differences.length);
    report.arms[id] = {version:check.installedVersions[id],valid,cases};
    console.log(engine,id,{valid,differences,identity:cases[identity]});
    if (!valid) process.exitCode = 1;
  }
} finally { await fixtureServer.close(); }
await writeFile(resolve(outDir,'engine.json'),JSON.stringify(report,null,2));
console.log(outDir);
