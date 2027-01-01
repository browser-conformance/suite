# Reviewing a change

Both maintainers review the manifest, shared helpers, reference adapter, schema, CI and case selection. Each project reviews its own adapter. Ask the other maintainer to review changes you author. CODEOWNERS suggests reviewers once installed on the base branch. It does not enforce agreement by both people.

Keep version updates separate from changes to the common harness. Include the release tag, exact commit, npm version and integrity in the manifest, update the adapter lockfile and notices, and check the runner entry point. Describe any inferred results. Keep historical summaries out of source control.

For new cases, include the original source path and commit, unchanged file, SHA-256, exact case IDs, fixture dependencies and licensing. Review executable specs before running them. Use local fixtures only. Do not edit assertions, silently filter failures or use a fallback runner. Keep each distinct execution path in its own adapter.

A green check means the reference and reporting controls worked on this slice. Review each candidate's counts separately. A measured candidate failure or unsupported API is a valid observation. Missing results invalidate the comparison. Never infer speed or full compatibility from this sample.

Use fresh checkouts for independent runs. The staging area is shared within a checkout. Do not run two copies there concurrently. Keep raw logs private and redact paths before sharing diagnostics.
