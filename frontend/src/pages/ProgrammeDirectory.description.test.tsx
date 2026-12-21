import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { Buffer } from 'buffer';
import { NETWORK } from '../config/network';
import { canonicalize, metadataHash } from '../lib/metadata';
import { ProgrammeDirectory } from './ProgrammeDirectory';

const chain = vi.hoisted(() => ({ hash: '' }));

vi.mock('../context/useWallet', () => ({
  useWallet: () => ({ address: null, status: 'disconnected', connect: vi.fn() }),
}));
vi.mock('../context/useAnnouncer', () => ({ useAnnouncer: () => () => {} }));
vi.mock('../lib/token', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/token')>()),
  fetchTokenName: vi.fn(async () => ({ result: 'native' })),
}));
vi.mock('../context/useSoroban', () => {
  const unwrap = <T,>(value: T) => ({ result: { unwrap: () => value } });
  const total = async () => ({ result: 0n });
  const soroban = {
    rpcUrl: 'https://soroban-testnet.stellar.org',
    registry: { nonce: async () => ({ result: 0n }) },
    programmeAt: () => ({
      get_phase: async () => unwrap({ tag: 'Open' }),
      budget: async () => unwrap(1000n),
      total_contributed: total,
      total_granted: total,
      total_released: total,
      total_refunded: total,
      get_config: async () =>
        unwrap({
          fee_bps: 0,
          quorum: 1,
          apply_deadline: 4102444800n,
          token: `CT${'F'.repeat(54)}`,
          metadata_hash: Buffer.from(chain.hash, 'hex'),
        }),
    }),
  };
  return { useSoroban: () => soroban, useOptionalSoroban: () => soroban };
});

const DOC = {
  schema_version: '1.1.0',
  name: 'Seed grants',
  description: 'Inputs for smallholder farmers.',
  vertical: 'agriculture',
  contact: { name: 'Ada', email: 'ada@example.org' },
};

/** The index lists one programme; the store answers with `stored`. Ids differ per test because reads are cached. */
function stubStore(id: string, stored: unknown) {
  const text = vi.fn(async () => canonicalize(stored));
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL) => {
      const url = String(input);
      const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body, text });
      if (url.includes('/api/metadata')) return ok(stored);
      if (url.endsWith('meta.json')) {
        return ok({
          network: NETWORK.name,
          registry: NETWORK.contracts.registry,
          fromLedger: 1,
          indexedToLedger: 2,
          indexedAt: new Date().toISOString(),
          complete: true,
          gap: false,
          unhandledEvents: {},
        });
      }
      if (url.endsWith('programmes.json')) {
        return ok([{ id, name: 'Seed grants', creator: null, createdLedger: 1 }]);
      }
      return { ok: false, status: 404, json: async () => ({}) };
    }),
  );
  return text;
}

const renderDirectory = () =>
  render(
    <MemoryRouter initialEntries={['/directory']}>
      <ProgrammeDirectory />
    </MemoryRouter>,
  );

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Directory card description', () => {
  it('shows the sector and summary when the document matches the commitment', async () => {
    chain.hash = await metadataHash(DOC);
    stubStore(`CM${'M'.repeat(54)}`, DOC);
    renderDirectory();

    expect(await screen.findByText(DOC.description, {}, { timeout: 5000 })).toBeTruthy();
    expect(screen.getByText('Agricultural inputs', { selector: '.directory-card__sector' })).toBeTruthy();
  });

  it('shows neither when the document does not match', async () => {
    chain.hash = await metadataHash(DOC);
    const text = stubStore(`CN${'N'.repeat(54)}`, { ...DOC, description: 'Something else entirely.' });
    renderDirectory();

    await waitFor(() => expect(text).toHaveBeenCalled(), { timeout: 5000 });
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
    expect(document.querySelector('.directory-card__sector')).toBeNull();
    expect(document.querySelector('.directory-card__summary')).toBeNull();
  });
});
