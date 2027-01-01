import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { WORKSPACE_ROOT } from './config.mjs';

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

/**
 * Creates a clean per-arm staging directory containing byte-verified copies of
 * the unchanged upstream spec files and the control spec alongside that arm's
 * separate adapter shims (pageTest / playwright-test-fixtures).
 *
 * Upstream files in upstream/playwright/ are never modified.
 */
export async function prepareArmStage(armId, manifest, extraFiles = {}) {
  const stageDir = resolve(WORKSPACE_ROOT, '.stage', armId);
  await rm(stageDir, { recursive: true, force: true });
  await mkdir(stageDir, { recursive: true });

  const upstreamHashMap = new Map(
    manifest.upstreamFiles.map((entry) => [entry.path, entry.sha256]),
  );

  const uniqueSpecs = new Map();
  for (const specCase of manifest.cases) {
    uniqueSpecs.set(specCase.stageSpec, specCase.specFile);
  }

  for (const [stageRel, sourceRel] of uniqueSpecs.entries()) {
    const src = resolve(WORKSPACE_ROOT, sourceRel);
    const dst = resolve(stageDir, stageRel);
    await mkdir(dirname(dst), { recursive: true });

    const data = await readFile(src);
    if (upstreamHashMap.has(sourceRel)) {
      const actual = sha256(data);
      const expected = upstreamHashMap.get(sourceRel);
      if (actual !== expected) {
        throw new Error(
          `Upstream integrity check failed before staging ${sourceRel}: expected ${expected}, got ${actual}`,
        );
      }
    }

    await copyFile(src, dst);
  }

  for (const [relPath, content] of Object.entries(extraFiles)) {
    const dst = resolve(stageDir, relPath);
    await mkdir(dirname(dst), { recursive: true });
    await writeFile(dst, content, 'utf8');
  }

  return stageDir;
}
