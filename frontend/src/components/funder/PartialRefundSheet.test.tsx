import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ContributionCard } from '../../lib/funding';
import { PartialRefundSheet } from './PartialRefundSheet';

const PROGRAMME_ID = 'CBAVXWACVVQIBYAZ2YCSIPWXA24E3NZ3CIRAWJ2UHEQUQP67POYS6GFM';

const mocks = vi.hoisted(() => ({
  address: 'GDONOR' as string | null,
  announce: vi.fn(),
  refundPartial: vi.fn(),
}));

vi.mock('../../context/useWallet', () => ({
  useWallet: () => ({ address: mocks.address, status: 'connected' }),
}));
vi.mock('../../context/useAnnouncer', () => ({ useAnnouncer: () => mocks.announce }));
vi.mock('../../hooks/useBalances', () => ({
  useBalances: () => ({ xlm: 100_000_000n, isUnfunded: false, loading: false, error: null, refetch: vi.fn() }),
}));
vi.mock('../../context/useSoroban', () => {
  const client = { refund_partial: mocks.refundPartial };
  const soroban = { programmeAt: vi.fn(() => client) };
  return { useSoroban: () => soroban, useOptionalSoroban: () => soroban };
});

function makeCard(overrides: Partial<ContributionCard> = {}): ContributionCard {
  return {
    programmeId: PROGRAMME_ID,
    name: 'SME supplier microgrants Q2',
    phase: 'Settled',
    asset: 'USDC',
    chain: null,
    sample: false,
    amount: 20_000_000_000n,
    ...overrides,
  } as ContributionCard;
}

describe('PartialRefundSheet — failure announcements (#755)', () => {
  beforeEach(() => {
    mocks.announce.mockReset();
    mocks.refundPartial.mockReset();
  });

  it('announces a declined signature quietly, not as an alert', async () => {
    mocks.refundPartial.mockResolvedValue({
      simulationResponse: { minResourceFee: '10000' },
      signAndSend: vi.fn().mockRejectedValue(new Error('User declined')),
    });

    render(
      <PartialRefundSheet
        card={makeCard()}
        open
        onClose={vi.fn()}
        remaining={10_000_000_000n}
        claimedSoFar={0n}
        onClaimed={vi.fn()}
        sampleDelayMs={1}
      />,
    );

    fireEvent.change(screen.getByLabelText('Amount to claim'), { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Sign and claim refund' }));

    await waitFor(() =>
      expect(mocks.announce).toHaveBeenCalledWith(
        expect.stringContaining("Refund didn't go through. You declined the signature."),
        'status',
      ),
    );
    expect(mocks.announce).not.toHaveBeenCalledWith(expect.anything(), 'alert');
  });

  it('announces a real failure as an alert, even though useTransaction ends idle', async () => {
    mocks.refundPartial.mockRejectedValue(new Error('HostError: Error(Contract, #2)'));

    render(
      <PartialRefundSheet
        card={makeCard()}
        open
        onClose={vi.fn()}
        remaining={10_000_000_000n}
        claimedSoFar={0n}
        onClaimed={vi.fn()}
        sampleDelayMs={1}
      />,
    );

    fireEvent.change(screen.getByLabelText('Amount to claim'), { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

    await waitFor(() =>
      expect(mocks.announce).toHaveBeenCalledWith(
        expect.stringContaining("Refund didn't go through."),
        'alert',
      ),
    );
  });
});
