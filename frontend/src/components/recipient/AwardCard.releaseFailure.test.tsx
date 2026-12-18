import { Buffer } from 'buffer';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { RecipientAwardFixture } from '../../fixtures/recipientFixtures';
import { AwardCard } from './AwardCard';

const PROGRAMME_ID = `C${'P'.repeat(55)}`;
const RECIPIENT = `G${'R'.repeat(55)}`;
const VERIFIER = `G${'V'.repeat(55)}`;
const SCHEMA_HEX = 'ab'.repeat(32);

vi.mock('../../context/useAnnouncer', () => ({ useAnnouncer: () => vi.fn() }));

vi.mock('../../context/useWallet', () => ({
  useWallet: () => ({
    address: RECIPIENT,
    status: 'connected',
    network: 'TESTNET',
    networkError: null,
    expectedNetwork: 'Testnet',
    connect: vi.fn(),
    signTransaction: vi.fn(),
  }),
}));

vi.mock('../../hooks/useProgrammeAsset', () => ({
  useProgrammeAsset: () => 'XLM',
}));

const programmeClient = {
  get_phase: vi.fn(async () => ({ result: { unwrap: () => ({ tag: 'Settled' }) } })),
  get_config: vi.fn(async () => ({
    result: {
      unwrap: () => ({
        schema: Buffer.from(SCHEMA_HEX, 'hex'),
        release_deadline: BigInt(Math.floor(Date.now() / 1000) + 86_400),
      }),
    },
  })),
  is_verifier: vi.fn(async ({ addr }: { addr: string }) => ({ result: addr === VERIFIER })),
  is_spent: vi.fn(async () => ({ result: false })),
  options: { contractId: PROGRAMME_ID },
  is_paused: vi.fn(async () => ({ result: false })),
  release: vi.fn(async () => ({
    signAndSend: vi.fn(async () => {
      throw new Error('User declined access');
    }),
  })),
};

vi.mock('../../context/useSoroban', () => {
  const soroban = {
    programmeAt: () => programmeClient,
    attest: {
      options: { contractId: `C${'A'.repeat(55)}` },
      get: vi.fn(async ({ uid }: { uid: Buffer }) => ({
        result: {
          unwrap: () => ({
            uid,
            schema: Buffer.from(SCHEMA_HEX, 'hex'),
            subject: RECIPIENT,
            attester: VERIFIER,
            revoked_at: undefined,
            expires_at: undefined,
          }),
        },
      })),
      verify: vi.fn(async () => ({ result: true })),
    },
    rpcUrl: 'https://soroban-testnet.stellar.org',
  };
  return { useSoroban: () => soroban, useOptionalSoroban: () => soroban };
});

const award: RecipientAwardFixture = {
  programmeId: PROGRAMME_ID,
  programmeName: 'Clinic nurse stipends 2027',
  recipient: RECIPIENT,
  mode: 'Open',
  payee: null,
  granted: '30000000000',
  released: '0',
  tranches: 3,
  tranchesReleased: 0,
  attestationReady: false,
  condition: 'Clinic attendance confirmed',
  updatedLedger: 500,
};

describe('AwardCard ReleaseSheet — idle-not-error failure (#755)', () => {
  it('shows the failure when a declined signature leaves useTransaction idle with an error', async () => {
    render(
      <MemoryRouter>
        <AwardCard award={award} />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Release tranche' }));

    const idInput = await screen.findByLabelText('Attestation id (hex)');
    const attesterInput = screen.getByLabelText('Attester address');
    fireEvent.change(idInput, { target: { value: 'aa'.repeat(32) } });
    fireEvent.change(attesterInput, { target: { value: VERIFIER } });

    const sign = screen.getByRole('button', { name: 'Sign and release' }) as HTMLButtonElement;
    await waitFor(() => expect(sign.disabled).toBe(false));
    fireEvent.click(sign);

    // `explain()` maps a declined signature to `kind: 'none'`, which
    // `useTransaction` resolves back to `idle`, not `error` — the sheet must
    // still show the failure rather than keep spinning or show nothing.
    await waitFor(() => expect(screen.getByText('Tranche not released')).toBeTruthy());
    expect(screen.getByText(/You declined the signature/)).toBeTruthy();
  });
});
