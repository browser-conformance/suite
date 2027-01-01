#!/usr/bin/env node
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import {
  loadManifest,
  resolveChromiumExecutable,
  WORKSPACE_ROOT,
} from '../adapters/shared/config.mjs';
import { startLocalFixtureServer } from '../fixtures/local-server.mjs';
import { buildComparison, evaluateControlCheck, renderMarkdownReport } from './compare.mjs';
import { validateResultsObject } from './validate-schema.mjs';
import { verifyPins } from './verify-pins.mjs';

const { values } = parseArgs({
  options: {
    arms: { type: 'string' },
    out: { type: 'string', default: 'results/latest' },
    'executable-path': { type: 'string' },
  },
  strict: true,
});

const manifest = loadManifest();

console.log('[conformance] Verifying upstream file SHA-256 hashes and pinned engine versions...');
const pinCheck = await verifyPins(manifest);
if (!pinCheck.ok) {
  console.error('[conformance] Pin verification FAILED:');
  for (const failure of pinCheck.failures) console.error(' - ' + failure);
  process.exit(1);
}
console.log(`[conformance] Pins verified (${pinCheck.verifiedFileCount} upstream files).`);

const chromium = resolveChromiumExecutable(manifest, values['executable-path']);
console.log(`[conformance] Using shared Chromium: ${chromium.version}`);
console.log(`[conformance] Executable: ${chromium.executablePath}`);

const allArmIds = Object.keys(manifest.arms);
const selectedArmIds = values.arms
  ? values.arms.split(',').map((s) => s.trim()).filter(Boolean)
  : allArmIds;

for (const armId of selectedArmIds) {
  if (!manifest.arms[armId]) {
    console.error(`[conformance] Unknown arm: ${armId}. Valid arms: ${allArmIds.join(', ')}`);
    process.exit(1);
  }
}

if (!selectedArmIds.includes('playwright-upstream') || new Set(selectedArmIds).size !== selectedArmIds.length) {
  throw new Error('Include playwright-upstream and select each adapter only once.');
}
const expectedVersion = manifest.execution.chromium.expectedBrowserVersion;
if (!chromium.version.split(/\s+/).includes(expectedVersion)) {
  throw new Error(`Expected Chromium ${expectedVersion}, got ${chromium.version}`);
}
if (!/^results\/[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(values.out)) {
  throw new Error('Choose a new directory under results/ using --out results/name');
}
const outDir = resolve(WORKSPACE_ROOT, values.out);
await mkdir(resolve(WORKSPACE_ROOT, 'results'), { recursive: true });
await mkdir(outDir);
await mkdir(resolve(outDir, 'raw'), { recursive: true });

const fixtureServer = await startLocalFixtureServer(
  resolve(WORKSPACE_ROOT, 'upstream/playwright/tests/assets'),
);
console.log(`[conformance] Local synthetic fixture server listening at ${fixtureServer.prefix}`);

const armsOutput = {};

try {
  for (const armId of selectedArmIds) {
    const armMeta = manifest.arms[armId];
    const adapterPath = resolve(WORKSPACE_ROOT, armMeta.adapter);
    const rawDir = resolve(outDir, 'raw', armId);
    await mkdir(rawDir, { recursive: true });

    console.log(`\n[conformance] Running arm "${armId}" (${armMeta.label})...`);
    const adapterModule = await import(adapterPath);
    const armRun = await adapterModule.runArm({
      manifest,
      chromium,
      fixtureServer,
      rawDir,
      outDir,
    });

    const armRecord = {
      label: armMeta.label,
      role: armMeta.role,
      repository: armMeta.repository,
      releaseTag: armMeta.releaseTag,
      commit: armMeta.commit,
      license: armMeta.license,
      npmPackage: armMeta.npmPackage,
      npmVersion: armMeta.npmVersion,
      installedVersion: pinCheck.installedVersions[armId],
      engineNotes: armMeta.engineNotes,
      chromiumFlagNotes: armRun.chromiumFlagNotes,
      suites: armRun.suites,
      controlCheck: {
        ok: false,
        passingControlPassed: false,
        failingControlFailed: false,
        skippedControlSkipped: false,
        nonZeroExitCode: false,
        details: '',
      },
      cases: armRun.cases,
    };

    armRecord.controlCheck = evaluateControlCheck(armRecord);
    armsOutput[armId] = armRecord;

    const suiteSummary = Object.entries(armRun.suites)
      .map(([name, s]) => `${name}:exit=${s.exitCode}`)
      .join(', ');
    console.log(
      `[conformance] Finished "${armId}" (${suiteSummary}; control=${armRecord.controlCheck.ok ? 'OK' : 'FAILED'})`,
    );
  }
} finally {
  await fixtureServer.close();
}

const referenceArm = selectedArmIds.includes('playwright-upstream')
  ? 'playwright-upstream'
  : selectedArmIds[0];

const { cases, comparison } = buildComparison(manifest, armsOutput, referenceArm);

const summary = {
  schemaVersion: '1.0.0',
  generatedAt: new Date().toISOString(),
  manifestVersion: manifest.manifestVersion,
  host: {
    platform: process.platform,
    arch: process.arch,
    nodeVersion: process.version,
  },
  upstreamPlaywright: {
    repository: manifest.upstreamPlaywright.repository,
    version: manifest.upstreamPlaywright.version,
    tag: manifest.upstreamPlaywright.tag,
    commit: manifest.upstreamPlaywright.commit,
    license: manifest.upstreamPlaywright.license,
    verifiedFileCount: pinCheck.verifiedFileCount,
  },
  execution: {
    chromiumExecutable: chromium.executablePath,
    chromiumVersion: chromium.version,
    chromiumSandbox: manifest.execution.chromium.chromiumSandbox,
    headless: manifest.execution.chromium.headless,
    sharedArgs: manifest.execution.chromium.sharedArgs,
    viewport: manifest.execution.chromium.viewport,
    workers: manifest.execution.workers,
    timeoutMs: manifest.execution.timeoutMs,
    retries: manifest.execution.retries,
  },
  arms: armsOutput,
  cases,
  comparison,
};

const validation = await validateResultsObject(summary);
if (!validation.ok) {
  console.error('[conformance] Internal schema validation FAILED:');
  for (const err of validation.errors) console.error(' - ' + err);
  process.exit(1);
}

const summaryJsonPath = resolve(outDir, 'summary.json');
const summaryMdPath = resolve(outDir, 'summary.md');
await writeFile(summaryJsonPath, JSON.stringify(summary, null, 2) + '\n', 'utf8');
await writeFile(summaryMdPath, renderMarkdownReport(summary), 'utf8');

console.log('\n[conformance] Summary:');
for (const armId of selectedArmIds) {
  const stats = comparison.byArm[armId];
  const u = stats.upstreamCounts;
  console.log(
    `  ${armId}: matched=${stats.upstreamMatchedReference}/${stats.upstreamTotal} ` +
      `(pass=${u.passed}, fail=${u.failed}, timeout=${u.timedOut}, skip=${u.skipped}, unsupported=${u.unsupported}, missing=${u.missing}) ` +
      `control=${stats.controlOk ? 'OK' : 'FAILED'}`,
  );
}
console.log(`[conformance] Artifacts written to ${values.out}/summary.json and ${values.out}/summary.md`);
console.log('[conformance] Schema validation OK.');

// Exit non-zero if any arm failed the deliberate-fail control check or if the reference arm had unexpected failures.
const anyControlFailed = selectedArmIds.some((armId) => !armsOutput[armId].controlCheck.ok);
if (anyControlFailed) {
  console.error('[conformance] ERROR: One or more arms failed the deliberate-fail control check!');
  process.exit(2);
}

const reference = armsOutput['playwright-upstream'];
const unexpected = manifest.cases.filter(c => c.suite !== 'control' &&
  reference.cases[c.id]?.outcome !== c.expectedOutcome);
const incomplete = selectedArmIds.filter(id => comparison.byArm[id].counts.missing > 0);
const badExit = selectedArmIds.filter(id => {
  const { page, runner, control } = armsOutput[id].suites;
  const allowed = id === 'playwright-upstream' ? [0] : [0, 1];
  return control?.exitCode !== 1 || !allowed.includes(page?.exitCode) || !allowed.includes(runner?.exitCode);
});
if (unexpected.length || incomplete.length || badExit.length) {
  console.error('Invalid comparison', { unexpected: unexpected.map(c => c.id), incomplete, badExit });
  process.exitCode = 3;
}
