import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { SweepUnclaimedSheet } from './SweepUnclaimedSheet';
import { ProgrammeActions, type ProgrammeSweep } from './ProgrammeActions';

const ID = 'CCOIACASOVO3ZQLXWWJFGZAU3Y545AGPXLBP4NYHYD77RDCBPXRVZ37C';
const TREASURY = `GT${'E'.repeat(54)}`;

const mocks = vi.hoisted(() => ({
  wallet: { address: `GCRT${'A'.repeat(52)}`, status: 'connected', signTransaction: vi.fn() },
  announce: vi.fn(),
  simulate: vi.fn(),
}));

vi.mock('../../context/useWallet', () => ({ useWallet: () => mocks.wallet }));
vi.mock('../../context/useAnnouncer', () => ({ useAnnouncer: () => mocks.announce }));
vi.mock('../../hooks/useBalances', () => ({ useBalances: () => ({ xlm: null }) }));
vi.mock('../../context/useSoroban', () => {
  const soroban = { programmeAt: () => ({ sweep_unclaimed: mocks.simulate }) };
  return { useSoroban: () => soroban };
});

const landed = async () => ({
  result: { unwrap: () => 1250000000n },
  sendTransactionResponse: { hash: 'ab'.repeat(32) },
});

function renderSheet(open = true) {
  const onClose = vi.fn();
  const onSwept = vi.fn();
  render(
    <MemoryRouter>
      <SweepUnclaimedSheet
        programmeId={ID}
        open={open}
        onClose={onClose}
        asset="XLM"
        treasury={TREASURY}
        onSwept={onSwept}
      />
    </MemoryRouter>,
  );
  return { onClose, onSwept };
}

async function sign() {
  fireEvent.click(await screen.findByRole('button', { name: 'Sign and send to treasury' }));
  await act(async () => {});
}

function renderRow(sweep: Partial<ProgrammeSweep>) {
  render(
    <MemoryRouter>
      <ProgrammeActions
        programmeId={ID}
        phase="Settled"
        refundsOpen={true}
        refundable={null}
        verified={true}
        sweep={{
          fee: 800000000n,
          treasury: TREASURY,
          feeSwept: false,
          asset: 'XLM',
          sweepDeadlinePassed: true,
          sweepDeadline: 1n,
          nothingToSweep: false,
          onChanged: vi.fn(),
          ...sweep,
        }}
      />
    </MemoryRouter>,
  );
}

const why = () => document.getElementById('programme-action-why-sweep-unclaimed')?.textContent;

beforeEach(() => {
  mocks.announce.mockClear();
  mocks.simulate.mockReset();
});

describe('the unclaimed refunds row', () => {
  it.each<[string, Partial<ProgrammeSweep>, RegExp]>([
    ['the grace period has not ended', { sweepDeadlinePassed: false }, /Opens after the sweep deadline/],
    ['nothing is left to sweep', { nothingToSweep: true }, /nothing left to send/],
  ])('refuses and says why when %s', (_label, sweep, reason) => {
    renderRow(sweep);

    expect(why()).toMatch(reason);
    expect(screen.getByRole('button', { name: 'Send unclaimed' }).getAttribute('aria-disabled')).toBe('true');
  });

  it('can be used once the grace period has ended', () => {
    renderRow({});

    expect(screen.getByRole('button', { name: 'Send unclaimed' }).getAttribute('aria-disabled')).toBeNull();
  });
});

describe('SweepUnclaimedSheet', () => {
  it('simulates nothing while closed', () => {
    renderSheet(false);

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(mocks.simulate).not.toHaveBeenCalled();
  });

  it('shows pending, then the swept amount', async () => {
    let land!: () => void;
    const signAndSend = vi.fn(
      () => new Promise((resolve) => { land = () => void landed().then(resolve); }),
    );
    mocks.simulate.mockResolvedValue({ signAndSend });
    const { onSwept, onClose } = renderSheet();

    await sign();
    expect(screen.getAllByText('Sending unclaimed refunds').length).toBeGreaterThan(0);

    await act(async () => land());
    expect(await screen.findByText('125 XLM')).toBeTruthy();
    expect(screen.getByText(/Whatever no donor claimed/)).toBeTruthy();
    expect(onSwept).toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    await act(async () => {});
    expect(onClose).toHaveBeenCalled();
  });

  it('explains contract error 28 instead of showing the code', async () => {
    mocks.simulate.mockRejectedValue(new Error('HostError: Error(Contract, #28)'));
    const { onSwept } = renderSheet();

    expect(await screen.findByText('Unclaimed funds cannot be swept yet.')).toBeTruthy();
    expect(screen.getAllByText('The unclaimed refunds were not sent').length).toBeGreaterThan(0);
    expect(screen.queryByText(/#28/)).toBeNull();
    expect(mocks.announce).toHaveBeenCalledWith(
      'The unclaimed refunds were not sent. Unclaimed funds cannot be swept yet.',
      'alert',
    );
    expect(onSwept).not.toHaveBeenCalled();
  });

  it('sends nothing when the signature is declined', async () => {
    const signAndSend = vi.fn().mockRejectedValue(new Error('User declined'));
    mocks.simulate.mockResolvedValue({ signAndSend });
    const { onSwept } = renderSheet();

    await sign();

    // The sheet simulates again and returns to the confirm step.
    await waitFor(() => expect(mocks.simulate).toHaveBeenCalledTimes(2));
    expect(await screen.findByRole('button', { name: 'Sign and send to treasury' })).toBeTruthy();
    expect(signAndSend).toHaveBeenCalledTimes(1);
    expect(onSwept).not.toHaveBeenCalled();
  });
});
