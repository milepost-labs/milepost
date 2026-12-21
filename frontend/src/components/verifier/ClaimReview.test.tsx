import { Buffer } from 'buffer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ClaimReview } from './ClaimReview';

const PROGRAMME_ID = `C${'P'.repeat(55)}`;
const RECIPIENT = `G${'R'.repeat(55)}`;
const VERIFIER = `G${'V'.repeat(55)}`;
const ATTEST_ID = `C${'A'.repeat(55)}`;
const SCHEMA_HEX = 'ab'.repeat(32);

const mocks = vi.hoisted(() => ({
  isProgramme: true,
  isVerifier: true,
  hasAward: true,
  hasSchema: true,
  attestFn: vi.fn(),
}));

vi.mock('../../context/useAnnouncer', () => ({ useAnnouncer: () => vi.fn() }));
vi.mock('../../hooks/useProgrammeAsset', () => ({ useProgrammeAsset: () => 'XLM' }));
vi.mock('../../context/useWallet', () => ({
  useWallet: () => ({
    address: VERIFIER,
    status: 'connected',
    connect: vi.fn(),
    signTransaction: vi.fn(),
  }),
}));

vi.mock('../../context/useSoroban', () => {
  const soroban = {
    registry: {
      is_programme: vi.fn(async () => ({ result: mocks.isProgramme })),
    },
    attest: {
      options: { contractId: ATTEST_ID },
      get_schema: vi.fn(async () => {
        if (!mocks.hasSchema) throw new Error('Error(Contract, #2)');
        return {
          result: {
            unwrap: () => ({
              uid: Buffer.from(SCHEMA_HEX, 'hex'),
              authority: VERIFIER,
              definition: 'Milestone completed',
              revocable: true,
              restricted: false,
            }),
          },
        };
      }),
      attest: mocks.attestFn,
    },
    programmeAt: () => ({
      get_config: vi.fn(async () => ({
        result: {
          unwrap: () => ({
            schema: Buffer.from(SCHEMA_HEX, 'hex'),
            attest: ATTEST_ID,
            release_deadline: BigInt(Math.floor(Date.now() / 1000) + 86_400),
          }),
        },
      })),
      get_phase: vi.fn(async () => ({ result: { unwrap: () => ({ tag: 'Settled' }) } })),
      is_paused: vi.fn(async () => ({ result: false })),
      is_verifier: vi.fn(async () => ({ result: mocks.isVerifier })),
      get_award: vi.fn(async () => {
        if (!mocks.hasAward) throw new Error('Error(Contract, #23)');
        return {
          result: {
            unwrap: () => ({
              granted: 100_000_000n,
              tranches: 2,
              tranches_released: 0,
              mode: { tag: 'Open' },
            }),
          },
        };
      }),
    }),
  };
  return { useSoroban: () => soroban };
});

function renderReview() {
  return render(
    <MemoryRouter>
      <ClaimReview
        claim={{ programmeId: PROGRAMME_ID, recipient: RECIPIENT, tranche: 1, note: '', source: 'request' }}
        programmeName="Test Programme"
        onSigned={vi.fn()}
        onFinished={vi.fn()}
        onDismiss={vi.fn()}
      />
    </MemoryRouter>,
  );
}

describe('ClaimReview refusals', () => {
  beforeEach(() => {
    mocks.isProgramme = true;
    mocks.isVerifier = true;
    mocks.hasAward = true;
    mocks.hasSchema = true;
    mocks.attestFn.mockClear();
  });

  it('refuses when the programme is not deployed by the registry', async () => {
    mocks.isProgramme = false;
    renderReview();
    await waitFor(() => {
      expect(screen.getByText(/Milepost registry did not deploy this programme/i)).toBeTruthy();
    });
    expect(mocks.attestFn).not.toHaveBeenCalled();
  });

  it('refuses when the connected address is not a verifier', async () => {
    mocks.isVerifier = false;
    renderReview();
    await waitFor(() => {
      expect(screen.getByText(/not one of the programme’s verifiers/i)).toBeTruthy();
    });
    expect(mocks.attestFn).not.toHaveBeenCalled();
  });

  it('refuses when the recipient has no award', async () => {
    mocks.hasAward = false;
    renderReview();
    await waitFor(() => {
      expect(screen.getByText(/no award in this programme/i)).toBeTruthy();
    });
    expect(mocks.attestFn).not.toHaveBeenCalled();
  });

  it('refuses when the programme schema is missing', async () => {
    mocks.hasSchema = false;
    renderReview();
    await waitFor(() => {
      expect(screen.getByText(/schema is not registered/i)).toBeTruthy();
    });
    expect(mocks.attestFn).not.toHaveBeenCalled();
  });
});
