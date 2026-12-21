import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ReviewerVotes } from './ReviewerVotes';

const PROGRAMME_ID = `C${'P'.repeat(55)}`;
const REVIEWER = `G${'V'.repeat(55)}`;
const APPLICANT = `G${'A'.repeat(55)}`;

const mocks = vi.hoisted(() => ({
  phase: 'Review' as string,
  isReviewer: true,
  reviewFn: vi.fn(),
}));

vi.mock('../../context/useAnnouncer', () => ({ useAnnouncer: () => vi.fn() }));
vi.mock('../../hooks/useProgrammeAsset', () => ({ useProgrammeAsset: () => 'XLM' }));
vi.mock('../../hooks/useProgrammePaused', () => ({
  useProgrammePaused: () => ({ paused: false, loading: false }),
}));
vi.mock('../../context/useWallet', () => ({
  useWallet: () => ({
    address: REVIEWER,
    status: 'connected',
    connect: vi.fn(),
    signTransaction: vi.fn(),
  }),
}));

vi.mock('../../context/useSoroban', () => {
  const programme = {
      is_reviewer: vi.fn(async () => ({ result: mocks.isReviewer })),
      get_phase: vi.fn(async () => ({ result: { unwrap: () => ({ tag: mocks.phase }) } })),
      get_config: vi.fn(async () => ({
        result: {
          unwrap: () => ({
            quorum: 1,
            award_rule: { tag: 'Median' },
          }),
        },
      })),
      get_application: vi.fn(async () => ({
        result: {
          unwrap: () => ({
            applicant: APPLICANT,
            requested: 100_000_000n,
            finalized: false,
            withdrawn: false,
            votes: [],
          }),
        },
      })),
      get_vote: vi.fn(async () => ({ result: null })),
      review: mocks.reviewFn,
  };
  const soroban = {
    programmeAt: () => programme,
  };
  return { useSoroban: () => soroban };
});

function renderVotes() {
  return render(
    <MemoryRouter>
      <ReviewerVotes
        reviewerOf={[{ id: PROGRAMME_ID, name: 'Test Programme', phase: mocks.phase, isVerifier: false, isReviewer: true }]}
        allProgrammes={[]}
        initialProgrammeId={PROGRAMME_ID}
      />
    </MemoryRouter>,
  );
}

describe('ReviewerVotes remaining paths', () => {
  beforeEach(() => {
    mocks.phase = 'Review';
    mocks.isReviewer = true;
    mocks.reviewFn.mockClear();
  });

  it('blocks voting when programme is not in Review phase', async () => {
    mocks.phase = 'Open';
    renderVotes();
    await waitFor(() => {
      expect(screen.getByText(/Voting is available only during Review/i)).toBeTruthy();
    });
  });

  it('blocks voting when connected wallet is not a reviewer', async () => {
    mocks.isReviewer = false;
    renderVotes();
    await waitFor(() => {
      expect(screen.getByText(/not a registered reviewer for this programme/i)).toBeTruthy();
    });
  });

  it('refuses an amount above the applicant request before signing', async () => {
    renderVotes();
    const input = await screen.findByPlaceholderText(/G…/i);
    fireEvent.change(input, { target: { value: APPLICANT } });
    fireEvent.click(screen.getByRole('button', { name: /Add/i }));

    const voteBtn = await screen.findByRole('button', { name: /Vote/i });
    fireEvent.click(voteBtn);

    const amountInput = (await screen.findAllByRole('textbox')).at(-1)!;
    fireEvent.change(amountInput, { target: { value: '50' } });
    const submitBtn = screen.getByRole('button', { name: /Submit vote/i });
    fireEvent.click(submitBtn);

    expect(screen.getAllByText(/cannot exceed what the applicant requested/i).length).toBeGreaterThan(0);
    expect(mocks.reviewFn).not.toHaveBeenCalled();
  });
});
