# Reviewing a change

Both maintainers review the manifest, shared helpers, reference adapter, schema, CI and case selection. Each project reviews its own adapter. Ask the other maintainer to review changes you author. CODEOWNERS suggests reviewers once installed on the base branch. It does not enforce agreement by both people.

Keep version updates separate from changes to the common harness. Include the release tag, exact commit, npm version and integrity in the manifest, update the adapter lockfile and notices, and check the runner entry point. Describe any inferred results. Keep historical summaries out of source control.

For new cases, include the original source path and commit, unchanged file, SHA-256, exact case IDs, fixture dependencies and licensing. Review executable specs before running them. Use local fixtures only. Do not edit assertions, silently filter failures or use a fallback runner. Keep each distinct execution path in its own adapter.

A green check means the reference and reporting controls worked on this slice. Review each candidate's counts separately. A measured candidate failure or unsupported API is a valid observation. Missing results invalidate the comparison. Never infer speed or full compatibility from this sample.

Use fresh checkouts for independent runs. The staging area is shared within a checkout. Do not run two copies there concurrently. Keep raw logs private and redact paths before sharing diagnostics.

## Find more cases

With adapter dependencies installed, run `node tools/inventory.mjs /path/to/playwright` against a clean checkout of the exact manifest commit. The inventory workflow also produces results/inventory.json. It reads TypeScript syntax without loading specs or executing project code.

The inventory lists literal test(...) and it(...) calls in tests/page and tests/playwright-test. Each row gives the source location, first-parameter fixture names when destructured and matching manifest IDs. Dynamic titles, generated cases, modifiers and aliases can be absent or ambiguous. A literal call is a review candidate. Only reports from the runner count as executions.

Start a batch with a single fixture family. Review all imports and top-level behavior, add local assets and hashes, check that the exact IDs pass upstream, and record any absent APIs separately. Keep the broader directory out of discovery.

## Bring another runner

1. Choose an adapter ID for one backend and one runner path. Pin its npm package, integrity, exact git revision, license and lockfile. Isolate dependencies under adapters/ID. Do not autoinstall private dependencies or execute install scripts.
2. Export an async runArm({ manifest, chromium, fixtureServer, rawDir, outDir }) function from adapter.mjs. Use the supplied executable and fixture server. Stage unchanged files via adapters/shared/stage.mjs. Keep every worker isolated. Declare unsupported engines explicitly.
3. Return suites, cases and chromiumFlagNotes following schema/results.schema.json. Key every result by manifest ID. Treat absent output as missing. Preserve raw status, reason, duration and exit code. Keep logs local.
4. Register the adapter in the manifest and install steps, add an owner after access is granted, and run it alongside playwright-upstream. Exercise all three controls and demonstrate that a missing ID fails the run. Use a separate PR for any benchmark inclusion.

A third-party adapter such as Spana needs its own review of fixture and runner semantics. Avoid listing it as supported before that review.
