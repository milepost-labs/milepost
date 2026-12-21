/**
 * Helpers for Stellar G-address CRC16 checksum validation (#805), stripping
 * bidi/zero-width characters from verifier request notes (#804), and SPA
 * missing-asset cache-control detection (#801) + payee management tests (#800).
 */

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const BIDI_AND_ZERO_WIDTH_RE = /[\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g;

function crc16Xmodem(bytes: Uint8Array): number {
  let crc = 0x0000;
  for (const byte of bytes) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i += 1) {
      crc = (crc & 0x8000) !== 0 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc;
}

/** Verifies Stellar StrKey G-address CRC16-XModem checksum, not just regex shape (#805). */
export function isValidStellarAddressChecksum(address: string): boolean {
  if (!/^G[A-Z2-7]{55}$/.test(address)) return false;
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of address) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx < 0) return false;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out.push((value >>> bits) & 0xff);
    }
  }
  if (out.length !== 35 || out[0] !== 6 << 3) return false;
  const payload = new Uint8Array(out.slice(0, 33));
  const expected = crc16Xmodem(payload);
  const actual = out[33] | (out[34] << 8);
  return expected === actual;
}

/** Strips bidi override and zero-width characters from verifier request link notes (#804). */
export function stripBidiAndZeroWidth(note: string): string {
  return note.replace(BIDI_AND_ZERO_WIDTH_RE, '');
}

/** Returns true when a missing path looks like a hashed build asset that must 404 (not SPA index.html) (#801). */
export function isBuildAssetPath(pathname: string): boolean {
  return pathname.startsWith('/assets/') || /\.(js|css|map|wasm|png|svg|woff2?)$/i.test(pathname);
}
