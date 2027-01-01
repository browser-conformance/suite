import { test, expect } from '@playwright/test';

test('CTRL-004 browser identity', async ({ page }) => {
  const agent = await page.evaluate(() => navigator.userAgent);
  const detected = agent.includes('Firefox/') ? 'firefox'
    : agent.includes('AppleWebKit/') && agent.includes('Safari/') && !/Chrom(e|ium)/.test(agent)
    ? 'webkit' : 'unknown';
  expect(detected).toBe(process.env.SUITE_EXPECTED_ENGINE);
  expect(await page.evaluate(() => [window.innerWidth, window.innerHeight])).toEqual([1280,720]);
});
