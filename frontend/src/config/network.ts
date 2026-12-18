import { resolveMainnet, resolveTestnet } from './networkSettings.js';
import type { NetworkConfig } from './networkSettings.js';

export { resolveNetwork } from './networkSettings.js';
export type { NetworkConfig } from './networkSettings.js';

/**
 * `__MILEPOST_NETWORK__` is replaced with "testnet" or "mainnet" at build time
 * (see vite.config.ts), from the same `VITE_NETWORK`. Branching on it here,
 * rather than inside `resolveNetwork`, lets a mainnet bundle drop the testnet
 * branch, and the seeded testnet programme with it.
 */
export const NETWORK: Readonly<NetworkConfig> =
  __MILEPOST_NETWORK__ === 'mainnet' ? resolveMainnet(import.meta.env) : resolveTestnet(import.meta.env);

/**
 * The explorer path segment for a network name. A wallet reports "TESTNET" or
 * "PUBLIC"; anything not naming testnet is treated as mainnet, the safer default.
 * With no name, the app's own network.
 */
export function explorerFor(network?: string): NetworkConfig['explorer'] {
  if (network === undefined) return NETWORK.explorer;
  return network.toLowerCase().includes('testnet') ? 'testnet' : 'public';
}
