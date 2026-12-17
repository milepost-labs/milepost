import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { PartialRefundSheet, type PartialRefundSheetProps } from './PartialRefundSheet';
import type { ContributionCard } from '../../lib/funding';

const DONOR = `GDON${'A'.repeat(52)}`;
const XLM = (units: number) => BigInt(units) * 10_000_000n;

const mocks = vi.hoisted(() => ({
  wallet: { address: '', status: 'connected', signTransaction: vi.fn() },
  announce: vi.fn(),
  refund_partial: vi.fn(),
}));

vi.mock('../../context/useWallet', () => ({ useWallet: () => mocks.wallet }));
vi.mock('../../context/useAnnouncer', () => ({ useAnnouncer: () => mocks.announce }));
vi.mock('../../context/useSoroban', () => ({
  useSoroban: () => ({ programmeAt: () => ({ refund_partial: mocks.refund_partial }) }),
}));
vi.mock('../../hooks/useBalances', () => ({ useBalances: () => ({ xlm: null }) }));

const card = {
  programmeId: `CPRG${'C'.repeat(52)}`,
  name: 'Riverside horticulture grants',
  asset: 'XLM',
  sample: false,
} as ContributionCard;

const signAndSend = vi.fn();

/** The simulation for a claim of `amount`, and a send that pays exactly that. */
function assembled({ amount }: { amount: bigint }) {
  signAndSend.mockResolvedValue({
    result: { unwrap: () => amount },
    sendTransactionResponse: { hash: 'cd'.repeat(32) },
  });
  return Promise.resolve({ signAndSend });
}

beforeEach(() => {
  mocks.wallet.address = DONOR;
  signAndSend.mockReset();
  mocks.refund_partial.mockReset().mockImplementation(assembled);
});

function renderSheet(props: Partial<PartialRefundSheetProps> = {}) {
  const all: PartialRefundSheetProps = {
    card,
    open: true,
    onClose: vi.fn(),
    remaining: XLM(100),
    claimedSoFar: 0n,
    onClaimed: vi.fn(),
    sampleDelayMs: 0,
    ...props,
  };
  const view = render(
    <MemoryRouter>
      <PartialRefundSheet {...all} />
    </MemoryRouter>,
  );
  const update = (next: Partial<PartialRefundSheetProps>) =>
    view.rerender(
      <MemoryRouter>
        <PartialRefundSheet {...all} {...next} />
      </MemoryRouter>,
    );
  return { ...all, update };
}

const amountField = () => screen.getByLabelText('Amount to claim');
const continueButton = () => screen.getByRole('button', { name: 'Continue' }) as HTMLButtonElement;

async function prepare(amount: string) {
  fireEvent.change(amountField(), { target: { value: amount } });
  fireEvent.click(continueButton());
  await act(async () => {});
}

async function claim(amount: string) {
  await prepare(amount);
  fireEvent.click(screen.getByRole('button', { name: 'Sign and claim' }));
  await act(async () => {});
}

describe('PartialRefundSheet', () => {
  it('claims part of a refund and says what is left', async () => {
    const { onClaimed } = renderSheet();

    await claim('40');

    expect(mocks.refund_partial).toHaveBeenCalledWith({ donor: DONOR, amount: XLM(40) });
    expect(screen.getByText(/60 XLM is still yours to claim\./)).toBeTruthy();
    expect(onClaimed).toHaveBeenCalledWith(XLM(40));
  });

  it('starts a second claim from the new remainder', async () => {
    const { update } = renderSheet();
    await claim('40');
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));

    update({ remaining: XLM(60), claimedSoFar: XLM(40) });
    expect(screen.getByText('Still claimable: 60 XLM')).toBeTruthy();
    await claim('25');

    expect(mocks.refund_partial).toHaveBeenLastCalledWith({ donor: DONOR, amount: XLM(25) });
    expect(screen.getByText('65 XLM')).toBeTruthy();
    expect(screen.getByText(/35 XLM is still yours to claim\./)).toBeTruthy();
  });

  it('refuses more than the remainder before anything is built or signed', () => {
    renderSheet();

    fireEvent.change(amountField(), { target: { value: '100.01' } });
    fireEvent.blur(amountField());

    expect(screen.getByRole('alert').textContent).toBe('More than the 100 XLM still claimable');
    expect(continueButton().disabled).toBe(true);
    expect(mocks.refund_partial).not.toHaveBeenCalled();
  });

  it('claims exactly the remainder', async () => {
    renderSheet();

    await claim('100');

    expect(mocks.refund_partial).toHaveBeenCalledWith({ donor: DONOR, amount: XLM(100) });
    expect(screen.getByText(/That was the last of your share\./)).toBeTruthy();
  });

  it('treats a declined signature as a choice, with nothing claimed', async () => {
    const { onClaimed } = renderSheet();
    await prepare('40');
    signAndSend.mockRejectedValue(new Error('User declined'));

    fireEvent.click(screen.getByRole('button', { name: 'Sign and claim' }));
    await act(async () => {});

    expect(screen.getByText('You declined the signature.')).toBeTruthy();
    expect(onClaimed).not.toHaveBeenCalled();
  });

  it('explains a contract refusal in words, and can try again', async () => {
    mocks.refund_partial.mockRejectedValueOnce(new Error('HostError: Error(Contract, #26)'));
    renderSheet();

    await prepare('40');

    expect(screen.getByText('You have already claimed your refund.')).toBeTruthy();
    expect(screen.queryByText(/#26/)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await act(async () => {});
    expect(screen.getByRole('button', { name: 'Sign and claim' })).toBeTruthy();
  });

  it('marks a sample programme’s receipt and calls no contract', async () => {
    renderSheet({ card: { ...card, sample: true } });

    await claim('40');

    expect(await screen.findByText('Sample receipt')).toBeTruthy();
    expect(mocks.refund_partial).not.toHaveBeenCalled();
  });
});
