import test from 'node:test';
import assert from 'node:assert/strict';
import { buildComparison, evaluateControlCheck } from './compare.mjs';
import { loadManifest } from '../adapters/shared/config.mjs';

const manifest = loadManifest();
const data = () => ({
  cases: Object.fromEntries(manifest.cases.map(({id, expectedOutcome}) =>
    [id, {rawStatus: expectedOutcome, outcome: expectedOutcome}])),
  suites: { control: { exitCode: 1 } },
});

test('missing cases and shared reference failures never count as matches', () => {
  const ref = data(), candidate = data();
  const [a,b] = manifest.cases;
  ref.cases[a.id].outcome = candidate.cases[a.id].outcome = 'failed';
  delete candidate.cases[b.id];
  const {comparison} = buildComparison(manifest, {ref, candidate}, 'ref');
  assert.equal(comparison.byArm.candidate.upstreamMatchedReference, comparison.upstreamCases - 2);
  assert.equal(comparison.byArm.candidate.counts.missing, 1);
});

test('the control must catch the deliberate assertion with exit 1', () => {
  const arm = data();
  assert.ok(evaluateControlCheck(arm).ok);
  for (const code of [0,2,null]) {
    arm.suites.control.exitCode = code;
    assert.equal(evaluateControlCheck(arm).ok, false);
  }
  arm.suites.control.exitCode = 1;
  arm.cases['control/deliberate-fail::CTRL-002'].outcome = 'unsupported';
  assert.equal(evaluateControlCheck(arm).ok, false);
});

test('the manifest selects unique IDs and unambiguous titles in each suite', () => {
  for (const key of [c => c.id, c => c.suite + '/' + c.title]) {
    assert.equal(new Set(manifest.cases.map(key)).size, manifest.cases.length);
  }
});
