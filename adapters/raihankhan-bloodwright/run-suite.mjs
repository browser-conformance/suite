import { runTests } from 'bloodwright-core/runner';

const payload = JSON.parse(process.env.CONFORMANCE_RAIHAN_RUN_CONFIG || '{}');

try {
  const summary = await runTests(payload.paths || [], {
    workers: payload.workers ?? 1,
    timeout: payload.timeoutMs ?? 15000,
    grep: payload.grep ? new RegExp(payload.grep) : undefined,
    durations: true,
    executablePath: payload.executablePath,
    headless: payload.headless !== false,
    chromiumSandbox: true,
    lowMemory: false,
    args: payload.sharedArgs || [],
  });
  if (summary.failed > 0) process.exitCode = 1;
} catch (error) {
  console.error(error?.stack || error?.message || String(error));
  process.exitCode = 1;
}
