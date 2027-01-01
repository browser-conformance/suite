import { readFileSync, writeFileSync, appendFileSync } from 'node:fs';

const dir = 'results/latest';
const report = JSON.parse(readFileSync(dir + '/summary.json', 'utf8'));
const { arms, cases, comparison, execution, host } = report;
const ids = Object.keys(arms);
const counts = comparison.byArm;
const valid = ids.every(id => counts[id].controlOk && !counts[id].counts.missing &&
  arms[id].suites.control.exitCode === 1 &&
  ['page', 'runner'].every(s => (id === comparison.referenceArm ? [0] : [0,1]).includes(arms[id].suites[s].exitCode))) &&
  cases.every(c => c.outcomes[comparison.referenceArm] === c.expectedOutcome);
const lines = [
  valid ? '## Chromium results' : '## Invalid comparison • check reference and controls',
  host.platform + '/' + host.arch + ' · ' + execution.chromiumVersion,
  '', '| Case | ' + ids.map(id => id + ' ' + arms[id].releaseTag).join(' | ') + ' |',
  '| --- |' + ' --- |'.repeat(ids.length),
  ...cases.map(c => '| ' + c.id + ' | ' + ids.map(id => c.outcomes[id]).join(' | ') + ' |'),
  '', 'Controls include one intentional failure and one skip. They are excluded from pass counts.',
];
for (const id of ids) {
  const u = counts[id].upstreamCounts;
  lines.push('', '- ' + id + ' passed ' + u.passed + '/' + comparison.upstreamCases +
    ', missing ' + u.missing + ', unsupported ' + u.unsupported);
}
const reasons = new Set();
for (const c of cases) {
  if (c.suite === 'control' || c.outcomes[comparison.referenceArm] === c.expectedOutcome) continue;
  const error = arms[comparison.referenceArm].cases[c.id]?.error || '';
  const category = /no usable sandbox|sandboxing failed|failed to move to new namespace/i.test(error) ? 'Chromium sandbox startup'
    : /error while loading shared libraries/.test(error) ? 'missing shared library'
    : /browserType.launch|browser has been closed/.test(error) ? 'browser launch or early exit'
    : c.outcomes[comparison.referenceArm];
  reasons.add(category);
}
for (const reason of reasons) console.error('Reference diagnostic:', reason);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join('\n') + '\n');
writeFileSync(dir + '/public.json', JSON.stringify({
  valid, commit: process.env.GITHUB_SHA, host, browser: execution.chromiumVersion,
  versions: Object.fromEntries(ids.map(id => [id, [arms[id].npmVersion, arms[id].commit]])),
  comparison, cases: cases.map(({id, outcomes}) => ({id, outcomes})),
}, null, 2));
if (!valid) process.exitCode = 1;
