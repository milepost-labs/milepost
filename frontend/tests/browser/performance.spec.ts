import { expect, test } from '@playwright/test';
import { serveFixtureIndex } from './support';

const BUDGETS = {
  lcpMs: 3_000,
  cls: 0.08,
  tbtMs: 300,
};

declare global {
  interface Window {
    __landingPerformance: {
      lcp: number;
      cls: number;
      clsWindowValue: number;
      clsWindowStart: number;
      lastShift: number;
      longTasks: { startTime: number; duration: number }[];
      supported: { lcp: boolean; cls: boolean; longTasks: boolean };
    };
  }
}

test('landing page stays within its performance budget', async ({ page }) => {
  await serveFixtureIndex(page);
  await page.addInitScript(() => {
    const metrics = {
      lcp: 0,
      cls: 0,
      clsWindowValue: 0,
      clsWindowStart: 0,
      lastShift: 0,
      longTasks: [] as { startTime: number; duration: number }[],
      supported: {
        lcp: PerformanceObserver.supportedEntryTypes.includes('largest-contentful-paint'),
        cls: PerformanceObserver.supportedEntryTypes.includes('layout-shift'),
        longTasks: PerformanceObserver.supportedEntryTypes.includes('longtask'),
      },
    };
    window.__landingPerformance = metrics;

    if (metrics.supported.lcp) {
      new PerformanceObserver((list) => {
        const entries = list.getEntries();
        const last = entries.at(-1);
        if (last) metrics.lcp = last.startTime;
      }).observe({ type: 'largest-contentful-paint', buffered: true });
    }

    if (metrics.supported.cls) {
      new PerformanceObserver((list) => {
        for (const raw of list.getEntries()) {
          const entry = raw as PerformanceEntry & { value: number; hadRecentInput: boolean };
          if (entry.hadRecentInput) continue;
          if (
            metrics.clsWindowStart === 0
            || entry.startTime - metrics.lastShift > 1_000
            || entry.startTime - metrics.clsWindowStart > 5_000
          ) {
            metrics.clsWindowValue = entry.value;
            metrics.clsWindowStart = entry.startTime;
          } else {
            metrics.clsWindowValue += entry.value;
          }
          metrics.lastShift = entry.startTime;
          metrics.cls = Math.max(metrics.cls, metrics.clsWindowValue);
        }
      }).observe({ type: 'layout-shift', buffered: true });
    }

    if (metrics.supported.longTasks) {
      new PerformanceObserver((list) => {
        metrics.longTasks.push(
          ...list.getEntries().map(({ startTime, duration }) => ({ startTime, duration })),
        );
      }).observe({ type: 'longtask', buffered: true });
    }
  });

  await page.goto('/', { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(6_000);

  const metrics = await page.evaluate(() => {
    const fcp = performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? 0;
    const { lcp, cls, longTasks, supported } = window.__landingPerformance;
    const tbt = longTasks
      .filter(({ startTime, duration }) => startTime + duration > fcp)
      .reduce((total, { startTime, duration }) => {
        const overlap = startTime + duration - Math.max(startTime, fcp);
        return total + Math.max(0, overlap - 50);
      }, 0);
    return { fcp, lcp, cls, tbt, supported };
  });

  expect(metrics.fcp, 'FCP was not recorded').toBeGreaterThan(0);
  expect(metrics.lcp, 'LCP was not recorded').toBeGreaterThan(0);
  expect(metrics.supported, 'Chromium must expose all required performance entries').toEqual({
    lcp: true,
    cls: true,
    longTasks: true,
  });
  expect(metrics.lcp, `LCP ${metrics.lcp}ms exceeds ${BUDGETS.lcpMs}ms`).toBeLessThanOrEqual(BUDGETS.lcpMs);
  expect(metrics.cls, `CLS ${metrics.cls} exceeds ${BUDGETS.cls}`).toBeLessThanOrEqual(BUDGETS.cls);
  expect(metrics.tbt, `TBT ${metrics.tbt}ms exceeds ${BUDGETS.tbtMs}ms`).toBeLessThanOrEqual(BUDGETS.tbtMs);
});
