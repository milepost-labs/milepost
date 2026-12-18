/**
 * Visual regression screenshots of the creator and grace-period sheets (#848).
 *
 * Eight sheets, each at its confirm step (the last screen before the wallet is
 * asked to sign), in light and dark, at 1440 px and 360 px: 32 baselines in
 * tests/screenshots/sheet-screenshots.spec.ts/.
 *
 *   Creator:       pause, cancel, extend, verifiers
 *   Grace period:  sweep fee, sweep unclaimed, partial refund, batch release
 *
 * The sheets are mounted by the harness in tests/sheets/ (see main.tsx there)
 * with a stand-in programme client, so the confirm step renders with a fixed
 * network fee and nothing reaches the RPC. The clock and the time zone are
 * fixed too, so deadlines and dates read the same on every run, and the fonts
 * are the app's own, bundled from @fontsource.
 *
 * Run (needs Docker, for the pinned browser and fonts the baselines were made
 * with): ./scripts/update-snapshots.sh --check
 * Update after an intentional change: ./scripts/update-snapshots.sh
 */

import { test, expect, type Page } from '@playwright/test';
import { NOW_MS, SHEET_NAMES, type SheetName } from './sheets/shared';

const SIGN = {
  pause: 'Sign and pause',
  cancel: 'Sign and cancel programme',
  extend: 'Sign and extend',
  verifiers: 'Sign and add',
  'sweep-fee': 'Sign and send fee',
  'sweep-unclaimed': /^Sign and send/,
  'partial-refund': 'Sign and claim',
  'batch-release': 'Sign and release 2',
} satisfies Record<SheetName, string | RegExp>;

/** Clicks through from the harness's opener to the sheet's confirm step. */
const OPEN: Record<SheetName, (page: Page) => Promise<void>> = {
  pause: async (page) => {
    await page.getByRole('button', { name: 'Pause', exact: true }).click();
  },
  cancel: async (page) => {
    await page.getByRole('button', { name: 'Cancel programme' }).click();
    // Typed in, so the confirm step shows its sign button enabled.
    const field = page.getByLabel(/^Type .+ to confirm/);
    const label = (await page.locator(`label[for="${await field.getAttribute('id')}"]`).textContent()) ?? '';
    await field.fill(label.replace(/^Type /, '').replace(/ to confirm.*$/, ''));
  },
  extend: async (page) => {
    await page.getByRole('button', { name: 'Extend', exact: true }).click();
    // 90 days after NOW_MS: past the sweep deadline, so the sheet also says it moves.
    await page.getByLabel('New release deadline').fill('2026-08-30T12:00');
    await page.getByRole('button', { name: 'Review extension' }).click();
  },
  verifiers: async (page) => {
    await page.getByRole('button', { name: 'Manage' }).click();
    await page.getByLabel('Verifier address').fill(`GVER${'E'.repeat(52)}`);
    await page.getByRole('button', { name: 'Check address' }).click();
    await page.getByRole('button', { name: 'Add verifier' }).click();
  },
  'sweep-fee': async (page) => {
    await page.getByRole('button', { name: 'Send fee' }).click();
  },
  'sweep-unclaimed': async (page) => {
    await page.getByRole('button', { name: 'Send unclaimed' }).click();
  },
  'partial-refund': async (page) => {
    await page.getByRole('button', { name: 'Claim part' }).click();
    await page.getByLabel('Amount to claim', { exact: true }).fill('100');
    await page.getByRole('button', { name: 'Continue' }).click();
  },
  'batch-release': async (page) => {
    await page.getByRole('button', { name: 'Release several' }).click();
    await page.getByLabel('Attestation id 1', { exact: true }).fill('a'.repeat(64));
    await page.getByLabel('Attestation id 2', { exact: true }).fill('b'.repeat(64));
    await page.getByLabel('Attester address').fill(`GATT${'D'.repeat(52)}`);
    await page.getByRole('button', { name: 'Continue' }).click();
  },
};

test.beforeEach(async ({ page }) => {
  // Before any page script runs, so every Date the sheets read is NOW_MS.
  await page.clock.setFixedTime(new Date(NOW_MS));
});

for (const sheet of SHEET_NAMES) {
  test(`${sheet} sheet, confirm step`, async ({ page }) => {
    await page.goto(`/?sheet=${sheet}`);
    await OPEN[sheet](page);

    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('button', { name: SIGN[sheet] })).toBeVisible();
    // The simulated fee has landed, so the step is complete.
    await expect(dialog.getByText(/Network fee/)).toBeVisible();

    // The app's fonts are bundled; wait until every face in use has loaded.
    await page.evaluate(() => document.fonts.ready);

    // No caret blinking in a field that kept focus, and no focus ring that
    // depends on which control the sheet chose to focus.
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

    await expect(page).toHaveScreenshot(`${sheet}.png`, { animations: 'disabled', caret: 'hide' });
  });
}
