import { mkdir, symlink, writeFile } from 'node:fs/promises';
import { relative, resolve } from 'node:path';
import { classifyCaseOutcome } from '../shared/classify.mjs';
import {
  buildGrepPattern,
  runProcess,
  stripAnsi,
  WORKSPACE_ROOT,
} from '../shared/config.mjs';
import { prepareArmStage } from '../shared/stage.mjs';

const ARM_ID = 'raihankhan-bloodwright';
const ADAPTER_DIR = resolve(WORKSPACE_ROOT, 'adapters', ARM_ID);
const RUN_SUITE_SCRIPT = resolve(ADAPTER_DIR, 'run-suite.mjs');

function makePageTestSource() {
  return `import { test as base, expect } from '@playwright/test';
import { resolve } from 'node:path';

export { expect };

export const test = base.extend({
  server: async ({}, use) => {
    const prefix = process.env.CONFORMANCE_FIXTURE_PREFIX;
    const emptyPage = process.env.CONFORMANCE_FIXTURE_EMPTY_PAGE;
    await use({
      PREFIX: prefix,
      EMPTY_PAGE: emptyPage,
    });
  },
  asset: async ({}, use) => {
    const assetsDir = process.env.CONFORMANCE_ASSETS_DIR;
    await use((name) => resolve(assetsDir, name));
  },
  headless: [true, { scope: 'worker' }],
  isAndroid: [false, { scope: 'worker' }],
  isElectron: [false, { scope: 'worker' }],
});
`;
}

function makeInlineFixturesSource(chromium, execution) {
  return `import { test as base, expect } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

export { expect };

let inlineCounter = 0;

function stripAnsi(text) {
  return String(text || '').replace(/\\u001b\\[[0-9;]*[a-zA-Z]/g, '');
}

export const test = base.extend({
  server: async ({}, use) => {
    await use({
      PREFIX: process.env.CONFORMANCE_FIXTURE_PREFIX,
      EMPTY_PAGE: process.env.CONFORMANCE_FIXTURE_EMPTY_PAGE,
    });
  },
  needsCleanup: [false, { scope: 'test' }],
  runInlineTest: async ({}, use) => {
    const runSuiteScript = process.env.CONFORMANCE_RAIHAN_RUN_SUITE;
    const rawInlineDir = process.env.CONFORMANCE_INLINE_RAW_DIR;
    const workBase = process.env.CONFORMANCE_INLINE_WORK_DIR;

    await use(async (files, params = {}) => {
      const seq = ++inlineCounter;
      const dir = resolve(workBase, \`run-\${seq}\`);
      rmSync(dir, { recursive: true, force: true });
      mkdirSync(dir, { recursive: true });

      const specPaths = [];
      for (const [rel, content] of Object.entries(files)) {
        const dst = resolve(dir, rel);
        mkdirSync(dirname(dst), { recursive: true });
        writeFileSync(dst, content, 'utf8');
        if (/(?:^|[.-])(?:spec|test)\\.(?:[cm]?js|m?ts)$/.test(rel)) {
          specPaths.push(dst);
        }
      }

      const timeoutMs = typeof params.timeout === 'number' ? params.timeout : ${execution.timeoutMs};
      const runConfig = {
        paths: specPaths.length ? specPaths : [dir],
        workers: 1,
        timeoutMs,
        executablePath: ${JSON.stringify(chromium.executablePath)},
        headless: true,
        sharedArgs: ${JSON.stringify(execution.chromium.sharedArgs)},
      };

      const proc = spawnSync(process.execPath, [runSuiteScript], {
        cwd: dir,
        encoding: 'utf8',
        env: {
          ...process.env,
          FORCE_COLOR: '0',
          NO_COLOR: '1',
          CONFORMANCE_RAIHAN_RUN_CONFIG: JSON.stringify(runConfig),
        },
        timeout: 60000,
      });

      const stdout = proc.stdout || '';
      const stderr = proc.stderr || '';
      writeFileSync(resolve(rawInlineDir, \`\${seq}.stdout.log\`), stdout, 'utf8');
      writeFileSync(resolve(rawInlineDir, \`\${seq}.stderr.log\`), stderr, 'utf8');

      const combined = stripAnsi(stdout + '\\n' + stderr);
      const summaryMatch = combined.match(/(\\d+) passed, (\\d+) failed, (\\d+) skipped/);
      const passed = summaryMatch ? Number(summaryMatch[1]) : 0;
      const failed = summaryMatch ? Number(summaryMatch[2]) : 0;
      const skipped = summaryMatch ? Number(summaryMatch[3]) : 0;

      return {
        exitCode: proc.status ?? 1,
        passed,
        failed,
        skipped,
        output: combined,
      };
    });
  },
});
`;
}

/**
 * Parses bloodwright-core/runner output (--durations):
 *   stdout lines: "PASS <file> › <title> (<ms> ms)" or "SKIP <file> › <title> (<ms> ms)"
 *   stderr blocks: "FAIL <file> › <title> (<ms> ms)\n<error...>"
 *   stdout summary: "<p> passed, <f> failed, <s> skipped"
 */
function parseRaihanOutput(stdout, stderr, expectedCases) {
  const cleanOut = stripAnsi(stdout);
  const cleanErr = stripAnsi(stderr);

  const byTitle = new Map();

  for (const line of cleanOut.split(/\r?\n/)) {
    const passMatch = line.match(/^(PASS|SKIP) (.+?) \((\d+) ms\)$/);
    if (!passMatch) continue;
    const [, kind, fullName, dur] = passMatch;
    const parts = fullName.split(' › ');
    const title = parts[parts.length - 1];
    byTitle.set(title, {
      rawStatus: kind === 'PASS' ? 'passed' : 'skipped',
      durationMs: Number(dur),
      error: null,
    });
  }

  // Parse FAIL blocks from stderr
  const errLines = cleanErr.split(/\r?\n/);
  let currentFail = null;
  const failBlocks = [];
  for (const line of errLines) {
    const failMatch = line.match(/^FAIL (.+?) \((\d+) ms\)$/);
    if (failMatch) {
      if (currentFail) failBlocks.push(currentFail);
      const parts = failMatch[1].split(' › ');
      currentFail = {
        title: parts[parts.length - 1],
        durationMs: Number(failMatch[2]),
        lines: [],
      };
    } else if (currentFail) {
      currentFail.lines.push(line);
    }
  }
  if (currentFail) failBlocks.push(currentFail);

  for (const block of failBlocks) {
    byTitle.set(block.title, {
      rawStatus: 'failed',
      durationMs: block.durationMs,
      error: block.lines.join('\n').trim() || 'Test failed without message',
    });
  }

  const summaryMatch = cleanOut.match(/(\d+) passed, (\d+) failed, (\d+) skipped/);
  const summarySkipped = summaryMatch ? Number(summaryMatch[3]) : 0;
  const runtimeSkippedCount = [...byTitle.values()].filter((r) => r.rawStatus === 'skipped').length;
  const unprintedSkippedCount = Math.max(0, summarySkipped - runtimeSkippedCount);

  const unmatchedStaticSkipCandidates = expectedCases.filter(
    (c) => !byTitle.has(c.title) && c.expectedOutcome === 'skipped',
  );

  const results = {};
  for (const specCase of expectedCases) {
    const hit = byTitle.get(specCase.title);
    if (hit) {
      const classified = classifyCaseOutcome({
        rawStatus: hit.rawStatus,
        error: hit.error,
        isControlCase: specCase.suite === 'control',
      });
      results[specCase.id] = {
        outcome: classified.outcome,
        rawStatus: classified.rawStatus,
        durationMs: hit.durationMs,
        error: classified.error,
        unsupportedReason: classified.unsupportedReason,
        skipInference: null,
      };
      continue;
    }

    // bloodwright-core@0.4.0 counts static test.skip(...) in summary ("N skipped")
    // without printing individual SKIP lines. Only match if exact count aligns.
    if (
      specCase.expectedOutcome === 'skipped' &&
      unprintedSkippedCount === unmatchedStaticSkipCandidates.length &&
      unprintedSkippedCount > 0
    ) {
      results[specCase.id] = {
        outcome: 'skipped',
        rawStatus: 'skipped',
        durationMs: 0,
        error: null,
        unsupportedReason: null,
        skipInference:
          'bloodwright-core@0.4.0 omits static test.skip() titles from stdout; matched exact suite summary skipped count',
      };
      continue;
    }

    results[specCase.id] = {
      outcome: 'missing',
      rawStatus: 'missing',
      durationMs: null,
      error: cleanErr.trim()
        ? `No test result reported for "${specCase.title}". Runner stderr: ${cleanErr.trim().slice(0, 400)}`
        : `No test result reported for "${specCase.title}"`,
      unsupportedReason: null,
      skipInference: null,
    };
  }

  return results;
}

export async function runArm({ manifest, chromium, fixtureServer, rawDir, outDir }) {
  const inlineRawDir = resolve(rawDir, 'inline-runs');
  const inlineWorkDir = resolve(WORKSPACE_ROOT, '.stage', ARM_ID, '.inline-work');
  await mkdir(inlineRawDir, { recursive: true });

  const stageDir = await prepareArmStage(ARM_ID, manifest, {
    'package.json': JSON.stringify({ name: 'stage-raihankhan-bloodwright', private: true, type: 'module' }, null, 2),
    'tests/page/pageTest.js': makePageTestSource(),
    'tests/playwright-test/playwright-test-fixtures.js': makeInlineFixturesSource(chromium, manifest.execution),
  });

  await symlink(
    resolve(ADAPTER_DIR, 'node_modules'),
    resolve(stageDir, 'node_modules'),
    'dir',
  );
  await mkdir(inlineWorkDir, { recursive: true });

  const suites = {};
  const cases = {};

  for (const suiteName of ['page', 'runner', 'control']) {
    const suiteCases = manifest.cases.filter((c) => c.suite === suiteName);
    const expectedExitCode = manifest.suites[suiteName].expectedExitCode;
    const uniqueStageSpecs = [...new Set(suiteCases.map((c) => resolve(stageDir, c.stageSpec)))];
    const grepPattern = buildGrepPattern(suiteCases);

    const runConfig = {
      paths: uniqueStageSpecs,
      workers: manifest.execution.workers,
      timeoutMs: manifest.execution.timeoutMs,
      grep: grepPattern,
      executablePath: chromium.executablePath,
      headless: manifest.execution.chromium.headless,
      sharedArgs: manifest.execution.chromium.sharedArgs,
    };

    const proc = await runProcess(process.execPath, [RUN_SUITE_SCRIPT], {
      cwd: stageDir,
      env: {
        FORCE_COLOR: '0',
        NO_COLOR: '1',
        CONFORMANCE_FIXTURE_PREFIX: fixtureServer.prefix,
        CONFORMANCE_FIXTURE_EMPTY_PAGE: fixtureServer.emptyPage,
        CONFORMANCE_ASSETS_DIR: fixtureServer.assetsDir,
        CONFORMANCE_RAIHAN_RUN_CONFIG: JSON.stringify(runConfig),
        CONFORMANCE_RAIHAN_RUN_SUITE: RUN_SUITE_SCRIPT,
        CONFORMANCE_INLINE_RAW_DIR: inlineRawDir,
        CONFORMANCE_INLINE_WORK_DIR: inlineWorkDir,
      },
      timeoutMs: 180000,
    });

    const stdoutPath = resolve(rawDir, `${suiteName}.stdout.log`);
    const stderrPath = resolve(rawDir, `${suiteName}.stderr.log`);
    const exitCodePath = resolve(rawDir, `${suiteName}.exit-code.txt`);
    await writeFile(stdoutPath, proc.stdout, 'utf8');
    await writeFile(stderrPath, proc.stderr, 'utf8');
    await writeFile(exitCodePath, String(proc.exitCode) + '\n', 'utf8');

    const parsed = parseRaihanOutput(proc.stdout, proc.stderr, suiteCases);
    Object.assign(cases, parsed);

    suites[suiteName] = {
      suite: suiteName,
      command: ['node', relative(WORKSPACE_ROOT, RUN_SUITE_SCRIPT), `(${suiteName})`],
      exitCode: proc.exitCode,
      expectedExitCode,
      exitCodeMatched: proc.exitCode === expectedExitCode,
      durationMs: proc.durationMs,
      stdoutPath: relative(outDir, stdoutPath),
      stderrPath: relative(outDir, stderrPath),
      reportPath: null,
      notes: 'Executed via bloodwright-core/runner runTests() with lowMemory: false, chromiumSandbox: true, durations: true.',
    };
  }

  return {
    chromiumFlagNotes:
      'bloodwright-core@0.4.0 direct-CDP launcher with Playwright-matched automation/headless switches (lowMemory: false) + sharedArgs (--mute-audio); chromiumSandbox: true.',
    suites,
    cases,
  };
}
