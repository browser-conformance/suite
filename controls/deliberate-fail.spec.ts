/**
 * Synthetic control spec for the shared Playwright conformance harness.
 *
 * Purpose: verify that every arm distinguishes real passing assertions,
 * real failing assertions (with non-zero exit code), and skipped tests
 * from missing output or unsupported features.
 */

import { test, expect } from '@playwright/test';

test('CTRL-001 passing control', async () => {
  expect(1 + 1).toBe(2);
});

test('CTRL-002 deliberate failing assertion control', async () => {
  expect(2 + 2).toBe(5);
});

test.skip('CTRL-003 skipped control', async () => {
  expect(true).toBe(false);
});
