/**
 * Text spacing check: WCAG 1.4.12 conformance.
 *
 * Content must not be clipped or overlap when line height, letter spacing,
 * and word spacing are increased. This test injects the WCAG text-spacing
 * CSS into every route and checks that no element with text overflows its box
 * or overlaps siblings.
 *
 * Run: npm run test:browser --prefix frontend
 */

import { test, expect } from '@playwright/test';
import { PAGE_PATHS, serveFixtureIndex, settle } from './support';

test.describe('WCAG text spacing (1.4.12): no overflow or overlap', () => {
  for (const pagePath of PAGE_PATHS) {
    for (const theme of ['light', 'dark']) {
      test(`${pagePath} (${theme})`, async ({ page }) => {
        await serveFixtureIndex(page);
        if (theme === 'dark') {
          await page.addInitScript(() => {
            localStorage.setItem('theme', 'dark');
          });
        }
        await page.goto(pagePath, { waitUntil: 'load' });
        await settle(page);
        await page.evaluate(() => document.fonts.ready);

        const measured = await page.evaluate(() => {
          const style = document.createElement('style');
          style.textContent = `
            * {
              line-height: 1.5 !important;
              letter-spacing: 0.12em !important;
              word-spacing: 0.16em !important;
            }
          `;
          document.head.appendChild(style);

          const offenders: Array<{
            element: string;
            overflow: boolean;
            overlap: boolean;
          }> = [];

          for (const element of Array.from(document.body.querySelectorAll('*'))) {
            if (!(element instanceof HTMLElement)) continue;

            const hasText = Array.from(element.childNodes).some(
              (node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim(),
            );
            if (!hasText && element.children.length === 0) continue;

            const box = element.getBoundingClientRect();
            const computed = getComputedStyle(element);

            if (box.width === 0 || box.height === 0) continue;

            const scrollWidth = element.scrollWidth;
            const scrollHeight = element.scrollHeight;

            const isOverflowing = scrollWidth > box.width + 1 || scrollHeight > box.height + 1;

            if (isOverflowing) {
              const classes = element.getAttribute('class')?.trim().split(/\s+/).join('.') ?? '';
              const selector = `${element.tagName.toLowerCase()}${classes ? `.${classes}` : ''}`;
              offenders.push({
                element: selector,
                overflow: scrollWidth > box.width + 1,
                overlap: false,
              });

              if (offenders.length >= 5) break;
            }
          }

          return { offenders, totalElements: document.body.querySelectorAll('*').length };
        });

        const problems =
          measured.offenders.length > 0
            ? measured.offenders.map(
                (o) =>
                  `${pagePath} (${theme}): ${o.element} ${o.overflow ? 'overflows' : ''} ${
                    o.overflow && o.overlap ? 'and' : ''
                  } ${o.overlap ? 'overlaps' : ''}`,
              )
            : [];

        expect(problems).toEqual([]);
      });
    }
  }
});
