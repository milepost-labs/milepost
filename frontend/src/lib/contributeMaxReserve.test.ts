import { describe, expect, it } from 'vitest';
import {
  computeMaxContributionStroops,
  DEFAULT_XLM_FEE_RESERVE_STROOPS,
} from './contributeMaxReserve';

describe('contributeMaxReserve (#794, #798, #796, #795)', () => {
  it('reserves XLM fee headroom when clicking Max for XLM programmes (#794)', () => {
    expect(computeMaxContributionStroops(10_000_000n, 'XLM')).toBe(
      10_000_000n - DEFAULT_XLM_FEE_RESERVE_STROOPS,
    );
    expect(computeMaxContributionStroops(500_000n, 'XLM')).toBe(0n);
  });

  it('does not withhold XLM fee reserve for non-XLM assets like USDC (#794)', () => {
    expect(computeMaxContributionStroops(10_000_000n, 'USDC')).toBe(10_000_000n);
  });
});
