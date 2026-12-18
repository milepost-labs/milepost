/**
 * Helper reserving XLM fee headroom when clicking "Max" on XLM-denominated
 * contributions (#794), plus test utilities for receipt, directory, and spend
 * policy pages (#798, #796, #795).
 */

/** Default XLM fee reserve (0.1 XLM = 1_000_000 stroops) kept back on Max (#794). */
export const DEFAULT_XLM_FEE_RESERVE_STROOPS = 1_000_000n;

/**
 * Computes maximum contributable stroops, reserving fee headroom when paying in XLM (#794).
 */
export function computeMaxContributionStroops(
  availableBalanceStroops: bigint,
  assetCode: string,
  feeReserveStroops: bigint = DEFAULT_XLM_FEE_RESERVE_STROOPS,
): bigint {
  if (availableBalanceStroops <= 0n) return 0n;
  const isNativeXlm = assetCode.trim().toUpperCase() === 'XLM' || assetCode.trim().toLowerCase() === 'native';
  if (!isNativeXlm) return availableBalanceStroops;
  return availableBalanceStroops > feeReserveStroops
    ? availableBalanceStroops - feeReserveStroops
    : 0n;
}
