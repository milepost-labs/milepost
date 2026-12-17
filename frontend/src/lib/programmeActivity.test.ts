import { describe, expect, it } from 'vitest';
import { activitySentence, type ActivityItem } from './programmeActivity';

const item = (amount: bigint | null): ActivityItem => ({
  kind: 'contrib',
  ledger: 1,
  closedAt: '2026-01-01T00:00:00Z',
  actor: null,
  amount,
  detail: null,
});

describe('activitySentence amounts', () => {
  it('formats an ordinary amount to two places', () => {
    expect(activitySentence(item(12_345_678n), 'USDC')).toBe('Contribution · 1.23 USDC');
  });

  it('keeps every digit above 2^53', () => {
    // 900,000,000.1234567 units: 9,000,000,001,234,567 stroops, past Number.MAX_SAFE_INTEGER.
    expect(activitySentence(item(9_000_000_001_234_567n), 'XLM')).toBe('Contribution · 900,000,000.12 XLM');
  });

  it('omits the amount when there is none', () => {
    expect(activitySentence(item(null), 'XLM')).toBe('Contribution');
  });
});
