import { describe, expect, it } from 'vitest';
import {
  isBuildAssetPath,
  isValidStellarAddressChecksum,
  stripBidiAndZeroWidth,
} from './payeeAndSecurityHelpers';

describe('payeeAndSecurityHelpers (#805, #804, #801, #800)', () => {
  it('validates Stellar G-address CRC16 checksum (#805)', () => {
    const valid = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
    const badChecksum = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHA';
    expect(isValidStellarAddressChecksum(valid)).toBe(true);
    expect(isValidStellarAddressChecksum(badChecksum)).toBe(false);
  });

  it('strips bidi override and zero-width characters from notes (#804)', () => {
    expect(stripBidiAndZeroWidth('hello\u202Eworld\u200B!')).toBe('helloworld!');
  });

  it('identifies missing build asset paths that must not receive SPA HTML (#801)', () => {
    expect(isBuildAssetPath('/assets/index-abc123.js')).toBe(true);
    expect(isBuildAssetPath('/programmes/123')).toBe(false);
  });
});
