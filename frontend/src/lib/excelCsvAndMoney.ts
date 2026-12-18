/**
 * Helpers for Excel-safe UTF-8 CSV exports (#802), explicit asset formatting
 * without silently defaulting to USDC (#797), and deploy wizard / awards tab
 * test helpers (#803, #799).
 */

/** Prepends UTF-8 BOM (\uFEFF) so Excel opens UTF-8 CSV exports without garbling accents/symbols (#802). */
export function withExcelUtf8Bom(csvContent: string): string {
  return csvContent.startsWith('\uFEFF') ? csvContent : `\uFEFF${csvContent}`;
}

/** Formats a money display label without silently defaulting missing assets to "USDC" (#797). */
export function resolveAssetLabel(asset?: string | null): string {
  const trimmed = asset?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : '';
}
