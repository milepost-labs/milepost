import { describe, expect, it } from 'vitest';
import { addressFromInput } from './explorerAddress';

const G = 'G' + 'A'.repeat(55);
const C = 'C' + 'B'.repeat(55);

describe('addressFromInput', () => {
  it('passes a bare address through, trimmed', () => {
    expect(addressFromInput(`  ${G} `, 'testnet')).toEqual({ ok: true, address: G });
  });

  it('extracts the address from an explorer link on the same network', () => {
    expect(addressFromInput(`https://stellar.expert/explorer/testnet/account/${G}`, 'testnet')).toEqual({
      ok: true,
      address: G,
    });
    expect(addressFromInput(`https://stellar.expert/explorer/public/contract/${C}?tab=history`, 'public')).toEqual({
      ok: true,
      address: C,
    });
  });

  it('refuses a link from the other network', () => {
    const result = addressFromInput(`https://stellar.expert/explorer/public/account/${G}`, 'testnet');
    expect(result.ok).toBe(false);
  });
});
