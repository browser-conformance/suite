#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadManifest, WORKSPACE_ROOT } from '../adapters/shared/config.mjs';

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

export async function verifyPins(manifest = loadManifest()) {
  const failures = [];
  const installedVersions = {};

  // 1. Verify every unchanged upstream Playwright file byte-for-byte via SHA-256.
  for (const fileEntry of manifest.upstreamFiles) {
    const absPath = resolve(WORKSPACE_ROOT, fileEntry.path);
    try {
      const content = await readFile(absPath);
      const digest = sha256(content);
      if (digest !== fileEntry.sha256) {
        failures.push(
          `SHA-256 mismatch for ${fileEntry.path}: expected ${fileEntry.sha256}, got ${digest}`,
        );
      }
    } catch (error) {
      failures.push(`Missing upstream file ${fileEntry.path}: ${error.message}`);
    }
  }

  // 2. Verify installed npm package versions for each isolated adapter arm.
  for (const [armId, armMeta] of Object.entries(manifest.arms)) {
    const pkgPath = resolve(
      WORKSPACE_ROOT,
      'adapters',
      armId,
      'node_modules',
      armMeta.npmPackage,
      'package.json',
    );
    try {
      const pkg = JSON.parse(await readFile(pkgPath, 'utf8'));
      installedVersions[armId] = pkg.version;
      if (pkg.version !== armMeta.npmVersion) {
        failures.push(
          `Arm "${armId}" package ${armMeta.npmPackage} version mismatch: expected ${armMeta.npmVersion}, got ${pkg.version}`,
        );
      }
    } catch (error) {
      failures.push(`Arm "${armId}" package ${armMeta.npmPackage} not installed: ${error.message}`);
    }
  }

  // 3. Verify no sandbox-weakening flags exist in manifest.execution.chromium.sharedArgs.
  const forbidden = new Set(
    manifest.execution.chromium.forbiddenArgs.map((flag) => flag.toLowerCase()),
  );
  for (const arg of manifest.execution.chromium.sharedArgs) {
    const normalized = String(arg).trim().split('=', 1)[0].toLowerCase();
    if (forbidden.has(normalized)) {
      failures.push(`Forbidden browser flag in manifest: ${arg}`);
    }
  }
  if (manifest.execution.chromium.chromiumSandbox !== true) {
    failures.push('manifest.execution.chromium.chromiumSandbox must be true');
  }

  return {
    ok: failures.length === 0,
    failures,
    verifiedFileCount: manifest.upstreamFiles.length,
    installedVersions,
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = await verifyPins();
  if (!result.ok) {
    console.error('Pin verification FAILED:');
    for (const msg of result.failures) console.error(' - ' + msg);
    process.exit(1);
  }
  console.log(
    `Pin verification OK: ${result.verifiedFileCount} upstream files verified, arms: ` +
      Object.entries(result.installedVersions)
        .map(([arm, ver]) => `${arm}@${ver}`)
        .join(', '),
  );
}
