import { describe, expect, it } from 'vitest';
import { signInNetworkNotice } from './networkCopy';

describe('signInNetworkNotice', () => {
  it('keeps the testnet warning on testnet', () => {
    const notice = signInNetworkNotice('testnet');
    expect(notice.network).toBe('testnet');
    expect(notice.warning).toMatch(/real funds/);
  });

  it('never says testnet on mainnet', () => {
    const notice = signInNetworkNotice('mainnet');
    expect(notice.network).toBe('mainnet');
    expect(`${notice.network} ${notice.warning}`).not.toMatch(/testnet/i);
  });
});
