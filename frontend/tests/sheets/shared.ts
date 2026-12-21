/**
 * What the sheet harness (main.tsx) and its spec (../sheet-screenshots.spec.ts)
 * both need. Kept apart from main.tsx, which mounts the page when imported.
 */

/** The sheets the harness can open, as `/?sheet=<name>`. */
export const SHEET_NAMES = [
  'pause',
  'cancel',
  'extend',
  'verifiers',
  'sweep-fee',
  'sweep-unclaimed',
  'partial-refund',
  'batch-release',
] as const;

export type SheetName = (typeof SHEET_NAMES)[number];

/** Every deadline in the harness is relative to this instant; the spec fixes the clock to it. */
export const NOW_MS = Date.UTC(2026, 5, 1, 12, 0, 0);
