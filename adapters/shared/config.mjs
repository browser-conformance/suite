import { channel } from 'node:diagnostics_channel';
import { execFileSync, spawn } from 'node:child_process';
import { accessSync, constants, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
export const WORKSPACE_ROOT = resolve(__dirname, '..', '..');

export function loadManifest() {
  return JSON.parse(readFileSync(resolve(WORKSPACE_ROOT, 'manifest.json'), 'utf8'));
}

export function assertNoSandboxWeakening(args, forbiddenArgs) {
  const forbidden = new Set(forbiddenArgs.map((flag) => flag.toLowerCase()));
  for (const arg of args) {
    const normalized = String(arg).trim().split('=', 1)[0].toLowerCase();
    if (forbidden.has(normalized)) {
      throw new Error(`Forbidden sandbox-weakening browser flag detected: ${arg}`);
    }
  }
}

export function resolveChromiumExecutable(manifest, cliOverride) {
  const envOverride = process.env.CONFORMANCE_CHROMIUM_EXECUTABLE;
  let candidate = cliOverride || envOverride;

  if (!candidate) {
    const require = createRequire(
      resolve(WORKSPACE_ROOT, 'adapters/playwright-upstream/package.json'),
    );
    const { chromium } = require('playwright');
    candidate = chromium.executablePath();
  }

  const resolved = resolve(candidate);
  accessSync(resolved, constants.X_OK);

  const versionOutput = execFileSync(resolved, ['--version'], {
    encoding: 'utf8',
    timeout: 10000,
  }).trim();

  assertNoSandboxWeakening(
    manifest.execution.chromium.sharedArgs,
    manifest.execution.chromium.forbiddenArgs,
  );

  return {
    executablePath: resolved,
    version: versionOutput,
  };
}

export function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function buildGrepPattern(cases) {
  const titles = cases.map((entry) => escapeRegex(entry.title));
  return `(?:^|[\\s›])(?:${titles.join('|')})$`;
}

export function stripAnsi(text) {
  return String(text || '').replace(/\u001b\[[0-9;]*[a-zA-Z]/g, '');
}

/**
 * Spawns a child process, captures complete raw stdout and stderr without truncation,
 * and returns exitCode, signal, durationMs, stdout, stderr.
 */
export function runProcess(command, args, { cwd, env, timeoutMs = 120000 } = {}) {
  return new Promise((resolveRun) => {
    const startedAt = Date.now();
    const child = spawn(command, args, {
      cwd,
      env: { ...process.env, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    channel('suite.runner').publish(child);
    const stdoutChunks = [];
    const stderrChunks = [];
    let killedByTimeout = false;

    const timer = setTimeout(() => {
      killedByTimeout = true;
      child.kill('SIGKILL');
    }, timeoutMs);

    child.stdout.on('data', (chunk) => stdoutChunks.push(chunk));
    child.stderr.on('data', (chunk) => stderrChunks.push(chunk));

    child.on('error', (error) => {
      clearTimeout(timer);
      resolveRun({
        exitCode: null,
        signal: null,
        timedOut: false,
        durationMs: Date.now() - startedAt,
        stdout: Buffer.concat(stdoutChunks).toString('utf8'),
        stderr: Buffer.concat(stderrChunks).toString('utf8') + `\n[spawn error] ${error.message}\n`,
      });
    });

    child.on('close', (code, signal) => {
      clearTimeout(timer);
      resolveRun({
        exitCode: code,
        signal,
        timedOut: killedByTimeout,
        durationMs: Date.now() - startedAt,
        stdout: Buffer.concat(stdoutChunks).toString('utf8'),
        stderr: Buffer.concat(stderrChunks).toString('utf8'),
      });
    });
  });
}
