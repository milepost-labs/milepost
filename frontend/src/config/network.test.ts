import { describe, it, expect } from 'vitest';
import { Networks, StrKey } from '@stellar/stellar-sdk';
import { networks as registryNetworks } from '@milepost/registry';
import { networks as attestNetworks } from '@milepost/attest';
import { networks as recordNetworks } from '@milepost/record';
import { networks as policyNetworks } from '@milepost/policy-spend';
import { NETWORK, explorerFor, resolveNetwork } from './network';
import {
  MAINNET_VARS,
  assertMainnetEnv,
  invalidMainnetVars,
  isContractId,
  mainnetConnectUrls,
  missingMainnetVars,
} from './networkEnv';

const MAINNET_ENV = {
  VITE_NETWORK: 'mainnet',
  VITE_MAINNET_RPC_URL: 'https://rpc.example.org/',
  VITE_MAINNET_INDEXER_URL: 'https://index.example.org/v1/',
  // Well-formed contract strkeys (32 bytes of 0x01..0x04), not deployments.
  VITE_MAINNET_REGISTRY_ID: 'CAAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQC526',
  VITE_MAINNET_ATTEST_ID: 'CABAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAFNSZ',
  VITE_MAINNET_RECORD_ID: 'CABQGAYDAMBQGAYDAMBQGAYDAMBQGAYDAMBQGAYDAMBQGAYDAMBQGCK3',
  VITE_MAINNET_POLICY_ID: 'CACAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAINCW',
};

describe('the values written out in network.ts', () => {
  // network.ts avoids importing the SDK and the bindings so the landing page
  // doesn't load them. These checks are what keep its copies honest.
  it('match the SDK passphrases and every binding deployment', () => {
    const testnet = resolveNetwork({});
    expect(testnet.passphrase).toBe(Networks.TESTNET);
    expect(testnet.passphrase).toBe(registryNetworks.testnet.networkPassphrase);
    expect(testnet.contracts).toEqual({
      registry: registryNetworks.testnet.contractId,
      attest: attestNetworks.testnet.contractId,
      record: recordNetworks.testnet.contractId,
      policy: policyNetworks.testnet.contractId,
    });
    expect(resolveNetwork(MAINNET_ENV).passphrase).toBe(Networks.PUBLIC);
  });
});

describe('testnet (the default)', () => {
  it('uses what the app used before, when nothing is set', () => {
    const config = resolveNetwork({});
    expect(config).toEqual({
      name: 'testnet',
      passphrase: registryNetworks.testnet.networkPassphrase,
      rpcUrl: 'https://soroban-testnet.stellar.org',
      indexerUrl: 'https://milepost-labs.github.io/milepost-indexer/v1',
      contracts: {
        registry: registryNetworks.testnet.contractId,
        attest: attestNetworks.testnet.contractId,
        record: recordNetworks.testnet.contractId,
        policy: policyNetworks.testnet.contractId,
      },
      explorer: 'testnet',
      friendbot: true,
      demoProgrammeId: 'CD6X33SKLUEMANS67ID3LJL572FFGERMMJCIFRW7P7EKZQLH35XT67C6',
    });
  });

  it('treats VITE_NETWORK=testnet as the default', () => {
    expect(resolveNetwork({ VITE_NETWORK: 'testnet' })).toEqual(resolveNetwork({}));
  });

  it('lets the RPC, indexer and programme overrides win, and drops trailing slashes', () => {
    const config = resolveNetwork({
      VITE_SOROBAN_RPC_URL: 'http://localhost:8000/',
      VITE_INDEXER_URL: 'https://index.example.org/v1//',
      VITE_PROGRAMME_ID: 'COVERRIDE',
    });
    expect(config.rpcUrl).toBe('http://localhost:8000');
    expect(config.indexerUrl).toBe('https://index.example.org/v1');
    expect(config.demoProgrammeId).toBe('COVERRIDE');
  });

  it('is frozen', () => {
    expect(Object.isFrozen(NETWORK)).toBe(true);
    expect(Object.isFrozen(NETWORK.contracts)).toBe(true);
  });

  it('is what this test run is built for', () => {
    expect(NETWORK.name).toBe('testnet');
  });

  it('rejects a network it does not know', () => {
    expect(() => resolveNetwork({ VITE_NETWORK: 'futurenet' })).toThrow(/VITE_NETWORK/);
  });
});

describe('mainnet', () => {
  it('reads every value from its own variables', () => {
    const config = resolveNetwork(MAINNET_ENV);
    expect(config).toEqual({
      name: 'mainnet',
      passphrase: Networks.PUBLIC,
      rpcUrl: 'https://rpc.example.org',
      indexerUrl: 'https://index.example.org/v1',
      contracts: {
        registry: MAINNET_ENV.VITE_MAINNET_REGISTRY_ID,
        attest: MAINNET_ENV.VITE_MAINNET_ATTEST_ID,
        record: MAINNET_ENV.VITE_MAINNET_RECORD_ID,
        policy: MAINNET_ENV.VITE_MAINNET_POLICY_ID,
      },
      explorer: 'public',
      friendbot: false,
      demoProgrammeId: null,
    });
  });

  it('ignores the testnet overrides', () => {
    const config = resolveNetwork({
      ...MAINNET_ENV,
      VITE_SOROBAN_RPC_URL: 'https://soroban-testnet.stellar.org',
      VITE_PROGRAMME_ID: 'CDEMO',
    });
    expect(config.rpcUrl).toBe('https://rpc.example.org');
    expect(config.demoProgrammeId).toBeNull();
  });

  it.each(Object.values(MAINNET_VARS))('names %s when it is missing', (name) => {
    const env: Record<string, string | undefined> = { ...MAINNET_ENV };
    delete env[name];
    expect(missingMainnetVars(env)).toEqual([name]);
    expect(() => resolveNetwork(env)).toThrow(name);
    expect(() => assertMainnetEnv(env)).toThrow(name);
  });

  it('treats a blank value as missing', () => {
    expect(missingMainnetVars({ ...MAINNET_ENV, VITE_MAINNET_RPC_URL: '  ' })).toEqual([MAINNET_VARS.rpcUrl]);
  });

  it('names every missing variable at once', () => {
    const missing = Object.values(MAINNET_VARS);
    expect(missingMainnetVars({ VITE_NETWORK: 'mainnet' })).toEqual(missing);
    expect(() => assertMainnetEnv({ VITE_NETWORK: 'mainnet' })).toThrow(new RegExp(missing.join('.*')));
  });

  it('asks nothing of a testnet build', () => {
    expect(missingMainnetVars({})).toEqual([]);
    expect(invalidMainnetVars({ VITE_MAINNET_RPC_URL: 'http://plain.example.org' })).toEqual([]);
    expect(mainnetConnectUrls({})).toEqual([]);
  });
});

// #834: a mainnet build refuses values that would only fail on the live site.
describe('mainnet values', () => {
  it('accepts well-formed values', () => {
    expect(invalidMainnetVars(MAINNET_ENV)).toEqual([]);
    expect(() => assertMainnetEnv(MAINNET_ENV)).not.toThrow();
  });

  it.each([
    [MAINNET_VARS.rpcUrl, 'http://rpc.example.org', /must use https/],
    [MAINNET_VARS.indexerUrl, 'http://index.example.org/v1', /must use https/],
    [MAINNET_VARS.rpcUrl, 'https//rpc.example.org', /is not a URL/],
    [MAINNET_VARS.indexerUrl, 'index.example.org/v1', /is not a URL/],
    [MAINNET_VARS.rpcUrl, 'https://rpcexampleorg', /no domain/],
    [MAINNET_VARS.rpcUrl, 'wss://rpc.example.org', /must use https/],
  ])('refuses %s=%s, naming the variable', (name, value, reason) => {
    const env = { ...MAINNET_ENV, [name]: value };
    const problems = invalidMainnetVars(env);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(name);
    expect(problems[0]).toMatch(reason);
    expect(() => assertMainnetEnv(env)).toThrow(name);
    expect(() => resolveNetwork(env)).toThrow(name);
  });

  it.each([
    ['a wrong checksum', 'CAAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQC527'],
    ['an account id', 'GAAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQC526'],
    ['a short id', 'CREGISTRY'],
    ['a lower-case id', 'caaqcaibaeaqcaibaeaqcaibaeaqcaibaeaqcaibaeaqcaibaeaqc526'],
    ['a character outside base32', 'CAAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQC5O6'],
  ])('refuses %s for each contract variable', (_, value) => {
    for (const name of [MAINNET_VARS.registry, MAINNET_VARS.attest, MAINNET_VARS.record, MAINNET_VARS.policy]) {
      const env = { ...MAINNET_ENV, [name]: value };
      expect(invalidMainnetVars(env)).toEqual([expect.stringContaining(name)]);
      expect(() => assertMainnetEnv(env)).toThrow(name);
    }
  });

  it('names every bad variable at once', () => {
    const env = { ...MAINNET_ENV, VITE_MAINNET_RPC_URL: 'http://rpc.example.org', VITE_MAINNET_POLICY_ID: 'CPOLICY' };
    expect(() => assertMainnetEnv(env)).toThrow(/VITE_MAINNET_RPC_URL[\s\S]*VITE_MAINNET_POLICY_ID/);
  });

  it('checks contract ids the same way as the SDK', () => {
    for (const id of [
      ...Object.values(MAINNET_ENV).filter((v) => v.startsWith('C')),
      'CD6X33SKLUEMANS67ID3LJL572FFGERMMJCIFRW7P7EKZQLH35XT67C6',
      'CD6X33SKLUEMANS67ID3LJL572FFGERMMJCIFRW7P7EKZQLH35XT67C7',
      'CAAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQC527',
    ]) {
      expect(isContractId(id)).toBe(StrKey.isValidContract(id));
    }
  });

  it('lists the RPC and index URLs a mainnet build connects to', () => {
    expect(mainnetConnectUrls(MAINNET_ENV).map(({ name, url }) => [name, url.host])).toEqual([
      [MAINNET_VARS.rpcUrl, 'rpc.example.org'],
      [MAINNET_VARS.indexerUrl, 'index.example.org'],
    ]);
  });
});

describe('explorerFor', () => {
  it('maps a wallet network name, defaulting to the app network', () => {
    expect(explorerFor('TESTNET')).toBe('testnet');
    expect(explorerFor('PUBLIC')).toBe('public');
    expect(explorerFor()).toBe(NETWORK.explorer);
  });
});
