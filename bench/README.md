# Linux runner benchmark

Install the three locked adapters and Chromium as in the main README, then run `timeout -k 10s 600s node bench/runner.mjs` from the repository root on a dedicated Linux host. Run only trusted adapters. Use a clean checkout and one benchmark at a time.

The workload is fixed to LO-052, LO-054, LO-127, LO-129, LO-132, LO-134 and LO-138. These were common passing page cases in the initial sample. This selection favors shared features and cannot measure full-suite speed.

Each adapter launches the page process first, then a runner sanity case and the three controls. Only the page process is measured, from spawn to close, including browser startup and reporting. The fixture server, staging, runner sanity case and controls are outside the measured interval. One warm-up per adapter is excluded. Three measured rounds rotate the first runner so each occupies every position once.

The report records all samples and medians under results/benchmark-*/benchmark.json. Peak RSS sums resident memory across the runner process tree at 50 ms intervals. Shared pages may be counted multiple times and short peaks can be missed. Sampling adds overhead. Compare runs only on the same host with the same pins, browser, settings and case IDs. Never compare RSS with PSS.

Missing measurements, failed cases, missing IDs or broken controls abort the comparison. No performance threshold gates conformance. Keep raw logs private.
