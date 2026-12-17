import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { SweepFeeSheet } from './SweepFeeSheet';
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
  const soroban = { programmeAt: () => ({ sweep_fee: mocks.simulate }) };
  return { useSoroban: () => soroban };
});

const landed = async () => ({
  result: { unwrap: () => 800000000n },
  sendTransactionResponse: { hash: 'ab'.repeat(32) },
});

function renderSheet(open = true) {
  const onClose = vi.fn();
  const onSwept = vi.fn();
  render(
    <MemoryRouter>
      <SweepFeeSheet
        programmeId={ID}
        open={open}
        onClose={onClose}
        fee={800000000n}
        asset="XLM"
        treasury={TREASURY}
        onSwept={onSwept}
      />
    </MemoryRouter>,
  );
  return { onClose, onSwept };
}

async function sign() {
  fireEvent.click(await screen.findByRole('button', { name: 'Sign and send fee' }));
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

const why = () => document.getElementById('programme-action-why-sweep-fee')?.textContent;

beforeEach(() => {
  mocks.announce.mockClear();
  mocks.simulate.mockReset();
});

describe('the protocol fee row', () => {
  it.each<[string, Partial<ProgrammeSweep>, RegExp]>([
    ['the fee has already been sent', { feeSwept: true }, /already been sent to the treasury/],
    ['the check is still running', { feeSwept: null }, /Checking whether the fee/],
    ['the programme is a sample', { sample: true }, /no fee to send/],
    ['the treasury is still being read', { treasury: null }, /Reading the fee and the treasury/],
  ])('refuses and says why when %s', (_label, sweep, reason) => {
    renderRow(sweep);

    expect(why()).toMatch(reason);
    expect(screen.getByRole('button', { name: 'Send fee' }).getAttribute('aria-disabled')).toBe('true');
  });
});

describe('SweepFeeSheet', () => {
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
    expect(screen.getAllByText('Sending the protocol fee').length).toBeGreaterThan(0);

    await act(async () => land());
    expect(await screen.findByText('80 XLM')).toBeTruthy();
    expect(screen.getByText(/has left the programme/)).toBeTruthy();
    expect(onSwept).toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    await act(async () => {});
    expect(onClose).toHaveBeenCalled();
  });

  it('explains contract error 24 instead of showing the code', async () => {
    mocks.simulate.mockRejectedValue(new Error('HostError: Error(Contract, #24)'));
    const { onSwept } = renderSheet();

    expect(await screen.findByText('The protocol fee has already been sent to the treasury.')).toBeTruthy();
    expect(screen.getAllByText('The fee was not sent').length).toBeGreaterThan(0);
    expect(screen.queryByText(/#24/)).toBeNull();
    expect(mocks.announce).toHaveBeenCalledWith(
      'The fee was not sent. The protocol fee has already been sent to the treasury.',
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
    expect(await screen.findByRole('button', { name: 'Sign and send fee' })).toBeTruthy();
    expect(signAndSend).toHaveBeenCalledTimes(1);
    expect(onSwept).not.toHaveBeenCalled();
  });
});
