import { mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { relative, resolve } from 'node:path';
import {
  buildGrepPattern,
  runProcess,
  WORKSPACE_ROOT,
} from '../shared/config.mjs';
import { matchPlaywrightJsonReport } from '../shared/parse-pw-json.mjs';
import { prepareArmStage } from '../shared/stage.mjs';

const ARM_ID = 'thimorrow-bloodwright';
const ADAPTER_DIR = resolve(WORKSPACE_ROOT, 'adapters', ARM_ID);
const BW_BIN = resolve(ADAPTER_DIR, 'node_modules', '.bin', 'bloodwright');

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
  isAndroid: [false, { option: true }],
  isElectron: [false, { option: true }],
});
`;
}

function makeInlineFixturesSource(chromium, execution) {
  return `import { test as base, expect } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

export { expect };

let inlineCounter = 0;

function stripAnsi(text) {
  return String(text || '').replace(/\\u001b\\[[0-9;]*[a-zA-Z]/g, '');
}

function countFromReport(report) {
  let passed = 0;
  let failed = 0;
  let skipped = 0;
  function visit(suite) {
    for (const spec of suite.specs || []) {
      const t = spec.tests?.[0];
      const r = t?.results?.[t.results.length - 1];
      const st = r?.status || t?.status;
      if (st === 'passed' || st === 'expected') passed++;
      else if (st === 'skipped') skipped++;
      else failed++;
    }
    for (const child of suite.suites || []) visit(child);
  }
  for (const s of report?.suites || []) visit(s);
  return { passed, failed, skipped };
}

export const test = base.extend({
  server: async ({}, use) => {
    await use({
      PREFIX: process.env.CONFORMANCE_FIXTURE_PREFIX,
      EMPTY_PAGE: process.env.CONFORMANCE_FIXTURE_EMPTY_PAGE,
    });
  },
  needsCleanup: [false, { option: true }],
  runInlineTest: async ({}, use, testInfo) => {
    const bwBin = process.env.CONFORMANCE_BW_BIN;
    const nodeModules = process.env.CONFORMANCE_ARM_NODE_MODULES;
    const rawInlineDir = process.env.CONFORMANCE_INLINE_RAW_DIR;
    const workBase = process.env.CONFORMANCE_INLINE_WORK_DIR;

    await use(async (files, params = {}) => {
      const seq = ++inlineCounter;
      const slug = testInfo.title.replace(/[^a-z0-9]+/gi, '-').toLowerCase();
      const dir = resolve(workBase, \`run-\${seq}-\${slug}\`);
      rmSync(dir, { recursive: true, force: true });
      mkdirSync(dir, { recursive: true });
      symlinkSync(nodeModules, resolve(dir, 'node_modules'), 'dir');

      for (const [rel, content] of Object.entries(files)) {
        const dst = resolve(dir, rel);
        mkdirSync(dirname(dst), { recursive: true });
        writeFileSync(dst, content, 'utf8');
      }

      const timeoutMs = typeof params.timeout === 'number' ? params.timeout : ${execution.timeoutMs};
      const reportPath = resolve(rawInlineDir, \`\${seq}-\${slug}.report.json\`);
      const cfgPath = resolve(dir, 'playwright.config.mjs');
      writeFileSync(cfgPath, \`export default {
        testDir: '.',
        workers: 1,
        retries: 0,
        timeout: \${timeoutMs},
        reporter: [['list'], ['json', { outputFile: \${JSON.stringify(reportPath)} }]],
        use: {
          browserName: ${JSON.stringify(chromium.name ?? 'chromium')},
          headless: true,
          viewport: ${JSON.stringify(execution.chromium.viewport)},
          launchOptions: {
            executablePath: ${JSON.stringify(chromium.executablePath)},
            args: ${JSON.stringify(execution.chromium.sharedArgs)},
            ${chromium.name ? '' : 'chromiumSandbox: true,'}
          },
        },
      };\\n\`, 'utf8');

      const proc = spawnSync(bwBin, ['test', '--config', cfgPath], {
        cwd: dir,
        encoding: 'utf8',
        env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1' },
        timeout: 60000,
      });

      const stdout = proc.stdout || '';
      const stderr = proc.stderr || '';
      writeFileSync(resolve(rawInlineDir, \`\${seq}-\${slug}.stdout.log\`), stdout, 'utf8');
      writeFileSync(resolve(rawInlineDir, \`\${seq}-\${slug}.stderr.log\`), stderr, 'utf8');

      let counts = { passed: 0, failed: 0, skipped: 0 };
      try {
        const report = JSON.parse(readFileSync(reportPath, 'utf8'));
        counts = countFromReport(report);
      } catch {}

      return {
        exitCode: proc.status ?? 1,
        passed: counts.passed,
        failed: counts.failed,
        skipped: counts.skipped,
        output: stripAnsi(stdout + '\\n' + stderr),
      };
    });
  },
});
`;
}

function makeSuiteConfigSource({ testDir, reportPath, chromium, execution }) {
  return `export default {
  testDir: ${JSON.stringify(testDir)},
  workers: ${execution.workers},
  retries: ${execution.retries},
  timeout: ${execution.timeoutMs},
  reporter: [['list'], ['json', { outputFile: ${JSON.stringify(reportPath)} }]],
  use: {
    browserName: ${JSON.stringify(chromium.name ?? 'chromium')},
    headless: ${execution.chromium.headless},
    viewport: ${JSON.stringify(execution.chromium.viewport)},
    launchOptions: {
      executablePath: ${JSON.stringify(chromium.executablePath)},
      args: ${JSON.stringify(execution.chromium.sharedArgs)},
      ${chromium.name ? '' : 'chromiumSandbox: true,'}
    },
  },
};
`;
}

export async function runArm({ manifest, chromium, fixtureServer, rawDir, outDir }) {
  const inlineRawDir = resolve(rawDir, 'inline-runs');
  const inlineWorkDir = resolve(WORKSPACE_ROOT, '.stage', ARM_ID, '.inline-work');
  await mkdir(inlineRawDir, { recursive: true });

  const stageDir = await prepareArmStage(ARM_ID, manifest, {
    'package.json': JSON.stringify({ name: 'stage-thimorrow-bloodwright', private: true, type: 'module' }, null, 2),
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
    const testDir =
      suiteName === 'page'
        ? resolve(stageDir, 'tests/page')
        : suiteName === 'runner'
          ? resolve(stageDir, 'tests/playwright-test')
          : resolve(stageDir, 'controls');

    const reportPath = resolve(rawDir, `${suiteName}.report.json`);
    const configPath = resolve(stageDir, `bloodwright.${suiteName}.config.mjs`);
    await writeFile(
      configPath,
      makeSuiteConfigSource({
        testDir,
        reportPath,
        chromium,
        execution: manifest.execution,
      }),
      'utf8',
    );

    const grepPattern = buildGrepPattern(suiteCases);
    const args = ['test', '--config', configPath, '--grep', grepPattern];

    const proc = await runProcess(BW_BIN, args, {
      cwd: stageDir,
      env: {
        FORCE_COLOR: '0',
        NO_COLOR: '1',
        CONFORMANCE_FIXTURE_PREFIX: fixtureServer.prefix,
        CONFORMANCE_FIXTURE_EMPTY_PAGE: fixtureServer.emptyPage,
        CONFORMANCE_ASSETS_DIR: fixtureServer.assetsDir,
        CONFORMANCE_BW_BIN: BW_BIN,
        CONFORMANCE_ARM_NODE_MODULES: resolve(ADAPTER_DIR, 'node_modules'),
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

    let reportJson = null;
    try {
      reportJson = JSON.parse(await readFile(reportPath, 'utf8'));
    } catch {
      reportJson = null;
    }

    const matched = matchPlaywrightJsonReport(reportJson, suiteCases);
    Object.assign(cases, matched);

    suites[suiteName] = {
      suite: suiteName,
      command: [relative(WORKSPACE_ROOT, BW_BIN), ...args],
      exitCode: proc.exitCode,
      expectedExitCode,
      exitCodeMatched: proc.exitCode === expectedExitCode,
      durationMs: proc.durationMs,
      stdoutPath: relative(outDir, stdoutPath),
      stderrPath: relative(outDir, stderrPath),
      reportPath: reportJson ? relative(outDir, reportPath) : null,
    };
  }

  return {
    chromiumFlagNotes:
      'Thimorrow/bloodwright v0.1.4 native Blood Chromium driver flags + sharedArgs (--mute-audio); chromiumSandbox: true.',
    suites,
    cases,
  };
}
