import { classifyCaseOutcome } from './classify.mjs';
import { stripAnsi } from './config.mjs';

function collectSpecsFromSuite(suite, parentTitles, out) {
  const titles = suite.title && !suite.file ? [...parentTitles, suite.title] : parentTitles;
  for (const spec of suite.specs || []) {
    const testObj = spec.tests?.[0];
    const lastResult = testObj?.results?.[testObj.results.length - 1];
    const rawPwStatus = lastResult?.status || testObj?.status || (spec.ok ? 'passed' : 'failed');

    let rawStatus = 'failed';
    if (rawPwStatus === 'passed' || rawPwStatus === 'expected') rawStatus = 'passed';
    else if (rawPwStatus === 'skipped') rawStatus = 'skipped';
    else if (rawPwStatus === 'timedOut') rawStatus = 'timedOut';
    else rawStatus = 'failed';

    const errors = [];
    if (lastResult?.error?.message) errors.push(lastResult.error.message);
    if (lastResult?.error?.stack && !errors.some((e) => lastResult.error.stack.includes(e))) {
      errors.push(lastResult.error.stack);
    }
    for (const extra of lastResult?.errors || []) {
      const msg = extra?.message || extra?.stack;
      if (msg && !errors.includes(msg)) errors.push(msg);
    }

    const errorText = errors.length ? stripAnsi(errors.join('\n')).trim() : null;
    const durationMs = typeof lastResult?.duration === 'number' ? Math.max(0, Math.round(lastResult.duration)) : null;

    out.push({
      file: spec.file || suite.file || '',
      title: spec.title,
      fullTitle: [...titles, spec.title].join(' › '),
      rawStatus,
      durationMs,
      error: errorText,
    });
  }

  for (const child of suite.suites || []) {
    collectSpecsFromSuite(child, titles, out);
  }
}

/**
 * Matches Playwright-schema JSON report entries back to manifest cases by exact
 * test title (and file basename when disambiguating).
 */
export function matchPlaywrightJsonReport(reportJson, expectedCases) {
  const discovered = [];
  for (const suite of reportJson?.suites || []) {
    collectSpecsFromSuite(suite, [], discovered);
  }

  const matched = {};
  for (const specCase of expectedCases) {
    const stageBase = specCase.stageSpec.split('/').pop();
    const hit =
      discovered.find((d) => d.title === specCase.title && d.file.endsWith(stageBase)) ||
      discovered.find((d) => d.title === specCase.title);

    if (!hit) {
      matched[specCase.id] = {
        outcome: 'missing',
        rawStatus: 'missing',
        durationMs: null,
        error: `No test result found in report for title "${specCase.title}"`,
        unsupportedReason: null,
        skipInference: null,
      };
      continue;
    }

    const classified = classifyCaseOutcome({
      rawStatus: hit.rawStatus,
      error: hit.error,
      isControlCase: specCase.suite === 'control',
    });

    matched[specCase.id] = {
      outcome: classified.outcome,
      rawStatus: classified.rawStatus,
      durationMs: hit.durationMs,
      error: classified.error,
      unsupportedReason: classified.unsupportedReason,
      skipInference: null,
    };
  }

  return matched;
}
