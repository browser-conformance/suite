import { stripAnsi } from './config.mjs';

/**
 * Classifies a failed raw test outcome honestly:
 * - Never turns an incompatible or failing test into "passed".
 * - Keeps rawStatus untouched ("failed" / "timedOut" / etc.).
 * - Marks outcome as "unsupported" ONLY when the error message explicitly shows
 *   an unimplemented Playwright API or unsupported runner feature.
 */
const UNSUPPORTED_PATTERNS = [
  {
    pattern: /TypeError:\s*([a-zA-Z0-9_$.]+\s+is not a function)/i,
    reason: (m) => `missing_api: ${m[1]}`,
  },
  {
    pattern: /TypeError:\s*(Cannot read properties of undefined \(reading '[^']+'\))/i,
    reason: (m) => `missing_api: ${m[1]}`,
  },
  {
    pattern: /(Unsupported lightweight runner [^.\n]+)/i,
    reason: (m) => `unsupported_runner_feature: ${m[1]}`,
  },
  {
    pattern: /(Conditional test\.skip is only supported inside a test or hook)/i,
    reason: (m) => `unsupported_runner_feature: ${m[1]}`,
  },
  {
    pattern: /(Not implemented|Unsupported feature|is not supported by this runner)/i,
    reason: (m) => `unsupported_feature: ${m[1]}`,
  },
];

const TIMEOUT_PATTERNS = [
  /^(?:Error:\s*)?Test timeout of \d+ms exceeded/i,
  /^(?:Error:\s*)?Timed out after \d+\s*ms/i,
  /^TimeoutError:/i,
];

export function classifyCaseOutcome({ rawStatus, error, isControlCase = false }) {
  const cleanError = error ? stripAnsi(error).trim() : null;

  if (rawStatus === 'passed') {
    return {
      outcome: 'passed',
      rawStatus: 'passed',
      unsupportedReason: null,
      error: cleanError,
    };
  }

  if (rawStatus === 'skipped') {
    return {
      outcome: 'skipped',
      rawStatus: 'skipped',
      unsupportedReason: null,
      error: cleanError,
    };
  }

  if (rawStatus === 'timedOut') {
    return {
      outcome: 'timedOut',
      rawStatus: 'timedOut',
      unsupportedReason: null,
      error: cleanError,
    };
  }

  if (rawStatus === 'missing') {
    return {
      outcome: 'missing',
      rawStatus: 'missing',
      unsupportedReason: null,
      error: cleanError,
    };
  }

  // rawStatus === 'failed'
  // Deliberate failing control cases MUST never be re-labeled as unsupported.
  if (!isControlCase && cleanError) {
    for (const rule of UNSUPPORTED_PATTERNS) {
      const match = cleanError.match(rule.pattern);
      if (match) {
        return {
          outcome: 'unsupported',
          rawStatus: 'failed',
          unsupportedReason: rule.reason(match),
          error: cleanError,
        };
      }
    }

    for (const pattern of TIMEOUT_PATTERNS) {
      if (pattern.test(cleanError)) {
        return {
          outcome: 'timedOut',
          rawStatus: 'failed',
          unsupportedReason: null,
          error: cleanError,
        };
      }
    }
  }

  return {
    outcome: 'failed',
    rawStatus: 'failed',
    unsupportedReason: null,
    error: cleanError,
  };
}
