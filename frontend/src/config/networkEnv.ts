/**
 * The environment variables a mainnet build must set. Kept free of
 * `import.meta` and of the contract bindings so `vite.config.ts` can import it
 * and fail the build before anything is bundled.
 */

export const MAINNET_VARS = {
  rpcUrl: 'VITE_MAINNET_RPC_URL',
  indexerUrl: 'VITE_MAINNET_INDEXER_URL',
  registry: 'VITE_MAINNET_REGISTRY_ID',
  attest: 'VITE_MAINNET_ATTEST_ID',
  record: 'VITE_MAINNET_RECORD_ID',
  policy: 'VITE_MAINNET_POLICY_ID',
} as const;

export type EnvSource = Record<string, string | undefined>;

/** Which network the build targets. Unset, or anything but "mainnet", means testnet. */
export function selectedNetwork(env: EnvSource): 'testnet' | 'mainnet' {
  const value = env.VITE_NETWORK?.trim().toLowerCase();
  if (!value || value === 'testnet') return 'testnet';
  if (value === 'mainnet') return 'mainnet';
  throw new Error(`VITE_NETWORK must be "testnet" or "mainnet", got "${env.VITE_NETWORK}".`);
}

/** The mainnet variables that are unset or blank. Empty for a testnet build. */
export function missingMainnetVars(env: EnvSource): string[] {
  if (selectedNetwork(env) !== 'mainnet') return [];
  return Object.values(MAINNET_VARS).filter((name) => !env[name]?.trim());
}

const URL_VARS = [MAINNET_VARS.rpcUrl, MAINNET_VARS.indexerUrl] as const;
const CONTRACT_VARS = [MAINNET_VARS.registry, MAINNET_VARS.attest, MAINNET_VARS.record, MAINNET_VARS.policy] as const;

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
/** StrKey version byte of a contract id: 2 << 3, which encodes as a leading "C". */
const CONTRACT_VERSION_BYTE = 2 << 3;

/** CRC16-XModem, the checksum a Stellar strkey ends with (little-endian). */
function crc16Xmodem(bytes: Uint8Array): number {
  let crc = 0;
  for (const byte of bytes) {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc;
}

/**
 * Whether `id` is a well-formed contract strkey: 56 base32 characters that
 * decode to the contract version byte, 32 bytes and a matching checksum. The
 * same test as the SDK's `StrKey.isValidContract`, written out so
 * vite.config.ts can run it without loading the SDK.
 */
export function isContractId(id: string): boolean {
  if (!/^C[A-Z2-7]{55}$/.test(id)) return false;
  // 56 base32 characters carry 35 bytes: version, 32-byte payload, checksum.
  const bytes = new Uint8Array(35);
  let buffer = 0;
  let bits = 0;
  let index = 0;
  for (const char of id) {
    buffer = (buffer << 5) | BASE32.indexOf(char);
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes[index++] = (buffer >> bits) & 0xff;
    }
  }
  // The 280 bits fill 35 bytes exactly; leftover bits would mean a bad length.
  if (index !== 35 || (buffer & ((1 << bits) - 1)) !== 0) return false;
  if (bytes[0] !== CONTRACT_VERSION_BYTE) return false;
  const checksum = bytes[33] | (bytes[34] << 8);
  return crc16Xmodem(bytes.subarray(0, 33)) === checksum;
}

/**
 * Why each set mainnet variable is unusable, one message per variable that
 * names it. Missing variables are left to missingMainnetVars. Empty for a
 * testnet build.
 *
 * The RPC and index URLs must parse and use https: an http RPC sends every
 * transaction in plain text, and the deployed page is https, so the browser
 * would block it as mixed content anyway. Contract ids must be valid contract
 * strkeys, so a mistyped character fails the build, not the live site.
 */
export function invalidMainnetVars(env: EnvSource): string[] {
  if (selectedNetwork(env) !== 'mainnet') return [];
  const problems: string[] = [];
  for (const name of URL_VARS) {
    const value = env[name]?.trim();
    if (!value) continue;
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      problems.push(`${name} is not a URL: "${value}"`);
      continue;
    }
    if (url.protocol !== 'https:') {
      problems.push(`${name} must use https, got "${url.protocol.replace(/:$/, '')}" in "${value}"`);
    } else if (!url.hostname.includes('.')) {
      problems.push(`${name} has no domain in its host: "${value}"`);
    }
  }
  for (const name of CONTRACT_VARS) {
    const value = env[name]?.trim();
    if (value && !isContractId(value)) {
      problems.push(`${name} is not a valid contract id (C…, 56 characters, valid checksum): "${value}"`);
    }
  }
  return problems;
}

/**
 * The origins a mainnet build connects to, each with the variable it came
 * from: the RPC and the index. Empty for a testnet build or an unusable URL
 * (assertMainnetEnv reports that).
 */
export function mainnetConnectUrls(env: EnvSource): { name: string; url: URL }[] {
  if (selectedNetwork(env) !== 'mainnet') return [];
  return URL_VARS.flatMap((name) => {
    const value = env[name]?.trim();
    if (!value) return [];
    try {
      return [{ name, url: new URL(value) }];
    } catch {
      return [];
    }
  });
}

/** Throws a message naming every missing or unusable mainnet variable. */
export function assertMainnetEnv(env: EnvSource): void {
  const missing = missingMainnetVars(env);
  if (missing.length > 0) {
    throw new Error(
      `VITE_NETWORK=mainnet needs ${missing.length === 1 ? 'a value for' : 'values for'}: ${missing.join(', ')}.`,
    );
  }
  const invalid = invalidMainnetVars(env);
  if (invalid.length > 0) {
    throw new Error(`VITE_NETWORK=mainnet has unusable values:\n  - ${invalid.join('\n  - ')}`);
  }
}
