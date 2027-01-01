# Roadmap

The first review freezes the 19 upstream cases and three controls. Compare runs only when browser, versions, cases and settings match.

| Work | Acceptance |
| --- | --- |
| [Baseline](https://github.com/browser-conformance/suite/pull/1) | Both operating systems pass the reference, controls and reporting checks. |
| [Direct CDP](https://github.com/browser-conformance/suite/issues/2) and [native](https://github.com/browser-conformance/suite/issues/3) | Separate version changes with a per-case explanation. |
| [Coverage](https://github.com/browser-conformance/suite/issues/4) | Add unchanged files in small reviewed batches. Record the denominator for each browser. |
| [Performance](https://github.com/browser-conformance/suite/issues/5) | Use the same passing workload, fresh processes and bounded, alternating rounds. |
| [Reports and additional adapters](https://github.com/browser-conformance/suite/issues/6) | Publish comparable versioned results in Actions. Require controls from each new implementation. |

## Browser matrix

| Engine | Playwright | Native Blood | Direct CDP |
| --- | --- | --- | --- |
| Chromium 1260 | Reference | Enabled | Enabled |
| Firefox | Experimental | Experimental | Unavailable |
| WebKit | Experimental | Experimental | Unavailable |

A planned cell has no measured result. Each new engine needs an explicit executable, a version check, fixture review and its own control run. No fallback to another browser.
