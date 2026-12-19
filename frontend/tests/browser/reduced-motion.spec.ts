import { test, expect } from '@playwright/test';
import { PAGE_PATHS, serveFixtureIndex, settle } from './support';

test.describe('reduced motion is honoured on every route', () => {
  for (const pagePath of PAGE_PATHS) {
    test(pagePath, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await serveFixtureIndex(page);
      await page.goto(pagePath, { waitUntil: 'load' });
      await settle(page);

      const activeMotion = await page.evaluate(() => {
        const offenders: string[] = [];
        for (const element of Array.from(document.querySelectorAll('*'))) {
          const style = getComputedStyle(element);
          const animationMs = Number.parseFloat(style.animationDuration) * 1000;
          const transitionMs = Number.parseFloat(style.transitionDuration) * 1000;
          if (style.animationName !== 'none' && animationMs > 1) offenders.push(`animation:${element.tagName}`);
          if (transitionMs > 1) offenders.push(`transition:${element.tagName}`);
        }
        return offenders.slice(0, 10);
      });
      expect(activeMotion, `motion still active on ${pagePath}`).toEqual([]);

      if (pagePath !== '/') return;
      const demos = page.locator('.lp-demo, .lp-sectors');
      for (let i = 0; i < await demos.count(); i += 1) {
        await demos.nth(i).scrollIntoViewIfNeeded();
        const before = await demos.nth(i).textContent();
        await page.waitForTimeout(3_200);
        await expect(demos.nth(i)).toHaveText(before ?? '');
      }
    });
  }
});

test('hovering a header route link starts its chunk load', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await serveFixtureIndex(page);
  await page.goto('/', { waitUntil: 'load' });
  const chunks = page.waitForRequest((request) => request.resourceType() === 'script' && request.url().includes('ProgrammeDirectory'));
  await page.getByRole('banner').getByRole('link', { name: 'Launch app' }).hover();
  await expect.poll(() => chunks.then(() => true).catch(() => false), { timeout: 5_000 }).toBe(true);
});
