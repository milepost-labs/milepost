import { Buffer } from 'buffer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { RecipientAwardFixture } from '../../fixtures/recipientFixtures';
import { AwardCard } from './AwardCard';

const PROGRAMME_ID = `C${'P'.repeat(55)}`;
const RECIPIENT = `G${'R'.repeat(55)}`;
const VERIFIER = `G${'V'.repeat(55)}`;
const SCHEMA_HEX = 'ab'.repeat(32);

const mocks = vi.hoisted(() => ({ paused: false }));

vi.mock('../../context/useAnnouncer', () => ({ useAnnouncer: () => vi.fn() }));
vi.mock('../../hooks/useProgrammeAsset', () => ({ useProgrammeAsset: () => 'XLM' }));
vi.mock('../../hooks/useProgrammePaused', () => ({
  useProgrammePaused: () => ({ paused: mocks.paused, loading: false, reason: mocks.paused ? 'Programme is paused.' : null }),
}));
vi.mock('../../lib/attestationSearch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/attestationSearch')>()),
  searchAttestations: vi.fn(async () => []),
}));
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

vi.mock('../../context/useSoroban', () => {
  const programme = {
      options: { contractId: `C${'P'.repeat(55)}` },
      get_phase: vi.fn(async () => ({ result: { unwrap: () => ({ tag: 'Open' }) } })),
      get_config: vi.fn(async () => ({
        result: {
          unwrap: () => ({
            schema: Buffer.from(SCHEMA_HEX, 'hex'),
            release_deadline: BigInt(Math.floor(Date.now() / 1000) + 86_400),
          }),
        },
      })),
      is_verifier: vi.fn(async () => ({ result: true })),
      is_spent: vi.fn(async () => ({ result: false })),
      is_paused: vi.fn(async () => ({ result: mocks.paused })),
  };
  const soroban = {
    programmeAt: () => programme,
    attest: {
      options: { contractId: `C${'A'.repeat(55)}` },
      verify: vi.fn(async () => ({ result: true })),
    },
    rpcUrl: 'https://soroban-testnet.stellar.org',
  };
  return { useSoroban: () => soroban, useOptionalSoroban: () => soroban };
});

function baseAward(overrides: Partial<RecipientAwardFixture> = {}): RecipientAwardFixture {
  return {
    programmeId: PROGRAMME_ID,
    programmeName: 'Test Grant',
    recipient: RECIPIENT,
    condition: 'Deliver milestone',
    granted: '300000000',
    released: '100000000',
    tranches: 3,
    tranchesReleased: 1,
    updatedLedger: 0,
    mode: 'Open',
    payee: null,
    attestationReady: true,
    ...overrides,
  };
}

describe('AwardCard remaining paths', () => {
  beforeEach(() => {
    mocks.paused = false;
  });

  it('shows released, proven, waiting, and locked tranche states', () => {
    render(
      <MemoryRouter>
        <AwardCard award={baseAward({ attestationReady: true })} sampleDelayMs={0} />
      </MemoryRouter>,
    );
    expect(screen.getByText('Released')).toBeTruthy();
    expect(screen.getByText('Proof received, ready to release')).toBeTruthy();
    expect(screen.getByText('Locked')).toBeTruthy();

    render(
      <MemoryRouter>
        <AwardCard award={baseAward({ attestationReady: false })} sampleDelayMs={0} />
      </MemoryRouter>,
    );
    expect(screen.getByText('Waiting on a verifier')).toBeTruthy();
  });

  it('shows paused notice when the programme is paused', async () => {
    mocks.paused = true;
    render(
      <MemoryRouter>
        <AwardCard award={baseAward()} sampleDelayMs={0} />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Release tranche' }));
    expect((screen.getByRole('button', { name: 'Sign and release' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('renders restricted mode description when award mode is Restricted', () => {
    render(
      <MemoryRouter>
        <AwardCard
          award={baseAward({ mode: 'Restricted', verifierAddress: VERIFIER } as Partial<RecipientAwardFixture>)}
          sampleDelayMs={0}
        />
      </MemoryRouter>,
    );
    expect(screen.getByText(/behind a spending policy/i)).toBeTruthy();
  });
});
