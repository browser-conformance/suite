# Browser Conformance

[![Conformance](https://github.com/browser-conformance/suite/actions/workflows/conformance.yml/badge.svg)](https://github.com/browser-conformance/suite/actions/workflows/conformance.yml)
[![License](https://img.shields.io/badge/license-Apache--2.0-blue)](LICENSE)

Run the same Playwright tests against three runners and see exactly which cases pass, fail or require an unsupported API. The reference is Playwright 1.66.1. The candidates are two independent Bloodwright implementations, one native and one using direct CDP.

[Run locally](#reproducible-commands) · [CI results](https://github.com/browser-conformance/suite/actions/workflows/conformance.yml) · [Browser coverage and roadmap](ROADMAP.md) · [Contribute](CONTRIBUTING.md)

## Read a result

Each Linux and macOS job lists the outcome of every case in its summary. Download the corresponding JSON artifact within 30 days for the commit, versions and case IDs. The same workflow runs on published releases. Raw logs stay on the machine that ran the suite.

A valid run needs a passing reference, complete reporting and three controls per adapter. A green check can still include candidate failures. Matches count only when the reference meets the expected outcome. This small sample does not establish full compatibility.

On Ubuntu runners that restrict user namespaces, CI grants namespace creation to the pinned Chromium executable for the lifetime of the job. The browser sandbox stays enabled. Update the profile path when changing the browser revision.

## Pinned Inputs (`manifest.json`)

| Arm / Source | Repository | Release / Tag | Exact Commit | npm Package | License |
| --- | --- | --- | --- | --- | --- |
| Reference (`playwright-upstream`) | `microsoft/playwright` | `v1.66.1` | `4222ebe7f99e30789ee65f29b14ac9f29f7ff9bd` | `@playwright/test@1.66.1`, `playwright@1.66.1` | Apache-2.0 |
| Candidate (`thimorrow-bloodwright`) | `Thimorrow/bloodwright` | `v0.1.4` | `82facf3cb0e03ee6af9fee0bbfafe67f76e606fc` | `bloodwright@0.1.4` | Apache-2.0 |
| Candidate (`raihankhan-bloodwright`) | `raihankhan-rk/bloodwright` | `v0.4.0` | `a483bcb91111f39d9b1566262454bfecdcb04f8c` | `bloodwright-core@0.4.0` | Apache-2.0 |

Every upstream Playwright file in `upstream/playwright/` is stored byte-for-byte unchanged from `4222ebe7f99e30789ee65f29b14ac9f29f7ff9bd` and checked against its SHA-256 hash in `manifest.json` before every run.

## Reproducible Commands

Install isolated adapter dependencies without running third-party install scripts:

```sh
npm --prefix adapters/playwright-upstream ci --ignore-scripts
npm --prefix adapters/thimorrow-bloodwright ci --ignore-scripts
npm --prefix adapters/raihankhan-bloodwright ci --ignore-scripts
```

Verify upstream SHA-256 checksums and exact installed versions:

```sh
npm run verify-pins
adapters/playwright-upstream/node_modules/.bin/playwright install chromium
```

Run the full conformance harness across all three arms:

```sh
npm run conformance
```

Use Node 25.9.0. Each run needs a fresh output directory. For another run choose a new name with --out. Include playwright-upstream in all comparisons. Any explicit browser path must match the pinned version.

Optional flags:

```sh
node harness/run.mjs --out results/pair --arms playwright-upstream,thimorrow-bloodwright
node harness/run.mjs --out results/custom-run
node harness/run.mjs --out results/custom-browser --executable-path "/path/to/Google Chrome for Testing"
```

Validate the default `summary.json` against the documented JSON Schema:

```sh
npm run validate-results
```

## Shared Execution Contract

All arms run under the same contract defined in `manifest.json`:

- **Chromium executable:** single resolved Chromium Revision `1260` binary (`Google Chrome for Testing 161.0.8219.4`), passed explicitly to all three arms.
- **Browser flags & sandbox:** `headless: true`, `chromiumSandbox: true`, shared user args `["--mute-audio"]`, viewport `1280x720`. Sandbox-weakening flags (`--no-sandbox`, `--disable-setuid-sandbox`) are explicitly forbidden and checked at startup.
- **Runner settings:** `workers: 1`, `timeoutMs: 15000`, `retries: 0`.
- **Fixtures:** strictly synthetic local HTML assets from upstream Playwright served over `http://127.0.0.1:<ephemeral-port>`. No live websites, cookies, credentials, or external network traffic.
- **No edits to upstream test bodies:** each arm runs through its own isolated adapter in `adapters/<arm>/`, staging SHA-256-verified copies of the unchanged upstream specs alongside that arm's fixture bridge (`pageTest.js` / `playwright-test-fixtures.js`).
- **Raw logs preserved:** every arm and suite saves per-suite stdout, stderr and exit code files, JSON report (when supported by the arm), and nested `inline-runs/` logs under `results/<run>/raw/<arm>/`.

## Case Selection (22 Cases Total)

- **`page` (14 unchanged upstream cases):**
  - `tests/page/locator-click.spec.ts`: `LO-052`, `LO-054`, `LO-055`
  - `tests/page/locator-misc-1.spec.ts`: `LO-127`, `LO-129`, `LO-131`, `LO-132`, `LO-133`, `LO-134`, `LO-137`, `LO-138`
  - `tests/page/page-check.spec.ts`: `CH-001`, `CH-003`, `CH-010`
- **`runner` (5 unchanged upstream cases):**
  - `tests/playwright-test/basic.spec.ts`: `should succeed`, `should fail`, `should timeout`, `should respect nested skip`, `should respect excluded tests`
- **`control` (3 synthetic control cases in `controls/deliberate-fail.spec.ts`):**
  - `CTRL-001 passing control` (expected `passed`)
  - `CTRL-002 deliberate failing assertion control` (`expect(2 + 2).toBe(5)`, expected `failed`)
  - `CTRL-003 skipped control` (`test.skip(...)`, expected `skipped`)
  - Expected suite exit code: `1`. A broken control exits with code `2`. An unexpected nonzero control exit other than 1, missing results, invalid suite exits or unexpected reference outcomes invalidate the run (exit 3 if control checks passed).

## Results Schema & Outcome Taxonomy

Output files are written to `results/latest/summary.json` (validated against `schema/results.schema.json`) and `results/latest/summary.md`.

Each test case records both `rawStatus` (as reported by the arm) and normalized `outcome`:

- `passed`: test executed and passed.
- `failed`: test executed and failed (assertion failure, behavioral mismatch, or deliberate control failure).
- `timedOut`: top-level test execution exceeded the configured timeout.
- `skipped`: test was explicitly skipped.
- `unsupported`: test failed (`rawStatus: "failed"`) specifically due to an unimplemented Playwright API or runner capability (for example `TypeError: page.check is not a function`), with `unsupportedReason` recorded. Incompatible tests are never reported as `passed`.
- `missing`: no result record was produced for an expected manifest case (crash, discovery error, or dropped output). Two arms both being `missing` never count as matching.

## Adding Cases or Engines Later

- **Add unchanged upstream cases:** fetch exact files from `microsoft/playwright` at the pinned commit into `upstream/playwright/`, add their SHA-256 entries to `manifest.json` (`upstreamFiles`), and register each case title under `manifest.json` (`cases`).
- **Add a new engine arm:** create `adapters/<new-arm>/package.json` and `adapters/<new-arm>/adapter.mjs` exporting `runArm({ manifest, chromium, fixtureServer, rawDir, outDir })`, then register the arm in `manifest.json` (`arms`).

## Limitations & Non-Claims

- **Not universal parity:** 19 unchanged upstream cases are a minimal PoC slice covering basic locators, actions, checkboxes, and test-runner behavior. Passing this slice does not imply full Playwright API, multi-browser, tracing, network, or selector parity.
- **Engine-managed default Chromium flags:** all three arms receive the exact same Chromium binary, `headless: true`, `chromiumSandbox: true`, and shared args `["--mute-audio"]`, and `bloodwright-core` runs with `lowMemory: false` so its automation switches match Playwright closely. Each engine still injects its own managed transport/profile flags (such as `--remote-debugging-pipe`, `--user-data-dir`, or internal headless switches), documented per arm in `chromiumFlagNotes`.
- **`raihankhan-bloodwright` arm scope:** this PoC tests `bloodwright-core@0.4.0`'s lightweight driver-free direct-CDP runner (`bloodwright-core/runner`), matching the default architecture described in issue #69. It does not test `bloodwright-core/test` (which delegates to `@playwright/test`), though that could be added later as a separate clearly labeled arm.
- **Static skip reporting in `bloodwright-core@0.4.0`:** `bloodwright-core/runner` counts static `test.skip('title', fn)` in its summary (`N skipped`) without printing individual skipped test titles. The adapter only maps an unprinted static-skip case when the suite summary's `skipped` count matches the exact number of expected static skips, and records this in `skipInference`.
- **Review baseline:** the adapter versions preserve the initial prototype. Results are generated per run. See [CONTRIBUTING.md](CONTRIBUTING.md) for review and update rules.

## Licenses & Notices

- Harness code: Apache-2.0 (`LICENSE`).
- Upstream attribution and third-party notices: `NOTICE`, `upstream/playwright/LICENSE`, and `upstream/playwright/NOTICE`.

## Experimental Firefox and WebKit runs

After installing adapter dependencies, run the following from the root on macOS 15.

```sh
adapters/playwright-upstream/node_modules/.bin/playwright install firefox webkit
node harness/engines.mjs firefox
node harness/engines.mjs webkit
```

These jobs compare the reference and native adapter only. A fourth synthetic control checks the user agent and viewport. Each engine has a separate results directory and engine.json. Check the valid field before interpreting differences. The direct-CDP implementation is outside this comparison.
