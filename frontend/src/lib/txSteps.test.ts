import { describe, expect, it } from 'vitest';
import { networkLabel, txSteps } from './txSteps';

describe('txSteps network name', () => {
  it('names testnet', () => {
    expect(networkLabel('testnet')).toBe('Stellar testnet');
    expect(txSteps('submitting', networkLabel('testnet'))[2].label).toBe('Confirming on Stellar testnet');
  });

  it('names mainnet', () => {
    expect(networkLabel('mainnet')).toBe('Stellar mainnet');
    expect(txSteps('submitting', networkLabel('mainnet'))[2].label).toBe('Confirming on Stellar mainnet');
  });

  it('defaults to the configured network', () => {
    expect(txSteps('building')[2].label).toBe(`Confirming on ${networkLabel()}`);
  });
});
