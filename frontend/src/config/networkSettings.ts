import { MAINNET_VARS, assertMainnetEnv, selectedNetwork, type EnvSource } from './networkEnv.js';

/**
 * The network the app and its runnable examples use. Build variables are
 * shared so examples can target the same deployment without naming a network.
 */
export interface NetworkConfig {
  name: 'testnet' | 'mainnet';
  passphrase: string;
  rpcUrl: string;
  indexerUrl: string;
  contracts: {
    registry: string;
    attest: string;
    record: string;
    policy: string;
  };
  explorer: 'testnet' | 'public';
  friendbot: boolean;
  demoProgrammeId: string | null;
}

/**
 * These testnet values stay out of the landing page bundle's dependency path.
 * network.test.ts checks them against the SDK and the bindings.
 */
const TESTNET_PASSPHRASE = 'Test SDF Network ; September 2015';
const PUBLIC_PASSPHRASE = 'Public Global Stellar Network ; September 2015';
const TESTNET_CONTRACTS = Object.freeze({
  registry: 'CCBQHBNIG5FIJEM6SQZQGTQRO3XXHV2BGVGGUY5JXXZ3Y55ZJSV3HMVF',
  attest: 'CC3PQUJKHPRSIHIH53GNIC6DIDOIJWCCGQ7NYZROBAS6TZLUGLOM5XQC',
  record: 'CCQCHPJGDR4VYJQEGCSNO3XQDQ2VT4GARVT4CV25K4AEKCFMATRFGAFF',
  policy: 'CD2F5HMCPZCPXFHEFRNVNCQFYKYZZND4EIV3BQXK2NP7PYFY57OZIYTS',
});

const TESTNET_RPC_URL = 'https://soroban-testnet.stellar.org';
const TESTNET_INDEXER_URL = 'https://milepost-labs.github.io/milepost-indexer/v1';
const TESTNET_PROGRAMME_ID = 'CD6X33SKLUEMANS67ID3LJL572FFGERMMJCIFRW7P7EKZQLH35XT67C6';

const trimUrl = (url: string) => url.trim().replace(/\/+$/, '');

export function resolveMainnet(env: EnvSource): Readonly<NetworkConfig> {
  assertMainnetEnv(env);
  const get = (name: string) => (env[name] as string).trim();
  return Object.freeze({
    name: 'mainnet',
    passphrase: PUBLIC_PASSPHRASE,
    rpcUrl: trimUrl(get(MAINNET_VARS.rpcUrl)),
    indexerUrl: trimUrl(get(MAINNET_VARS.indexerUrl)),
    contracts: Object.freeze({
      registry: get(MAINNET_VARS.registry),
      attest: get(MAINNET_VARS.attest),
      record: get(MAINNET_VARS.record),
      policy: get(MAINNET_VARS.policy),
    }),
    explorer: 'public',
    friendbot: false,
    demoProgrammeId: null,
  });
}

export function resolveTestnet(env: EnvSource): Readonly<NetworkConfig> {
  return Object.freeze({
    name: 'testnet',
    passphrase: TESTNET_PASSPHRASE,
    rpcUrl: trimUrl(env.VITE_SOROBAN_RPC_URL?.trim() || TESTNET_RPC_URL),
    indexerUrl: trimUrl(env.VITE_INDEXER_URL?.trim() || TESTNET_INDEXER_URL),
    contracts: TESTNET_CONTRACTS,
    explorer: 'testnet',
    friendbot: true,
    demoProgrammeId: env.VITE_PROGRAMME_ID?.trim() || TESTNET_PROGRAMME_ID,
  });
}

/** Build the setting from an environment. Throws on a mainnet build with variables missing. */
export function resolveNetwork(env: EnvSource): Readonly<NetworkConfig> {
  return selectedNetwork(env) === 'mainnet' ? resolveMainnet(env) : resolveTestnet(env);
}
