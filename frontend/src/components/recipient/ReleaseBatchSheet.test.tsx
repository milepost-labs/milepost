import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { Buffer } from 'buffer';
import { ReleaseBatchSheet } from './ReleaseBatchSheet';
import type { RecipientAwardFixture } from '../../fixtures/recipientFixtures';
import { forgetPaused } from '../../lib/paused';
import { MAX_RELEASE_BATCH } from '../../lib/releaseBatch';

const PROGRAMME = `CPRG${'C'.repeat(52)}`;
const RECIPIENT = `GREC${'B'.repeat(52)}`;
const ATTESTER = `GVER${'A'.repeat(52)}`;
const PROOF_A = 'a'.repeat(64);
const PROOF_B = 'b'.repeat(64);

const mocks = vi.hoisted(() => ({
  wallet: { address: '', status: 'connected', signTransaction: vi.fn() },
  announce: vi.fn(),
  soroban: {} as { programmeAt: () => unknown; attest: unknown },
}));

vi.mock('../../context/useWallet', () => ({ useWallet: () => mocks.wallet }));
vi.mock('../../context/useAnnouncer', () => ({ useAnnouncer: () => mocks.announce }));
vi.mock('../../context/useSoroban', () => ({ useSoroban: () => mocks.soroban }));
vi.mock('../../hooks/useBalances', () => ({ useBalances: () => ({ xlm: null }) }));

const signAndSend = vi.fn();
const client = {
  options: { contractId: PROGRAMME },
  is_paused: vi.fn(),
  release_batch: vi.fn(),
  get_award: vi.fn(),
  get_config: vi.fn(),
  is_spent: vi.fn(),
};
const attest = { verify: vi.fn() };

const award: RecipientAwardFixture = {
  programmeId: PROGRAMME,
  programmeName: 'Riverside horticulture grants',
  recipient: RECIPIENT,
  granted: '3000000000',
  released: '0',
  tranches: 3,
  tranchesReleased: 0,
  payee: RECIPIENT,
  mode: 'Direct',
  updatedLedger: 1,
  attestationReady: true,
  condition: 'Land prepared for planting',
};

beforeEach(() => {
  forgetPaused();
  mocks.wallet.address = RECIPIENT;
  mocks.soroban.programmeAt = () => client;
  mocks.soroban.attest = attest;
  signAndSend.mockReset().mockResolvedValue({
    result: { unwrap: () => 2_000_000_000n },
    sendTransactionResponse: { hash: 'cd'.repeat(32) },
  });
  client.is_paused.mockReset().mockResolvedValue({ result: false });
  client.release_batch.mockReset().mockResolvedValue({ signAndSend });
  client.get_award.mockReset().mockResolvedValue({
    result: {
      unwrap: () => ({
        granted: 3_000_000_000n,
        released: 2_000_000_000n,
        tranches: 3,
        tranches_released: 2,
        payee: RECIPIENT,
        mode: { tag: 'Direct' },
      }),
    },
  });
  client.get_config.mockReset().mockResolvedValue({ result: { unwrap: () => ({ schema: Buffer.alloc(32) }) } });
  client.is_spent.mockReset().mockResolvedValue({ result: false });
  attest.verify.mockReset().mockResolvedValue({ result: true });
});

async function renderSheet(tranchesLeft = 3) {
  const onClose = vi.fn();
  const onReleased = vi.fn();
  render(
    <MemoryRouter>
      <ReleaseBatchSheet
        open
        onClose={onClose}
        award={award}
        asset="XLM"
        tranchesLeft={tranchesLeft}
        reply={null}
        onReleased={onReleased}
      />
    </MemoryRouter>,
  );
  await act(async () => {});
  return { onClose, onReleased };
}

const continueButton = () => screen.getByRole('button', { name: 'Continue' }) as HTMLButtonElement;

function fill(ids: string[]) {
  for (const [index, id] of ids.entries()) {
    if (index >= 2) fireEvent.click(screen.getByRole('button', { name: 'Add attestation id' }));
    fireEvent.change(screen.getByLabelText(`Attestation id ${index + 1}`), { target: { value: id } });
  }
  fireEvent.change(screen.getByLabelText('Attester address'), { target: { value: ATTESTER } });
}

async function prepare(ids = [PROOF_A, PROOF_B]) {
  fill(ids);
  fireEvent.click(continueButton());
  await act(async () => {});
}

async function sign() {
  fireEvent.click(screen.getByRole('button', { name: 'Sign and release 2' }));
  await act(async () => {});
}

describe('ReleaseBatchSheet', () => {
  it('releases a batch of two in one transaction', async () => {
    const { onReleased, onClose } = await renderSheet();

    await prepare();
    expect(client.release_batch).toHaveBeenCalledWith({
      recipient: RECIPIENT,
      uids: [Buffer.from(PROOF_A, 'hex'), Buffer.from(PROOF_B, 'hex')],
      attester: ATTESTER,
    });
    await sign();

    expect(screen.getByText('200 XLM released across 2 tranches, in one transaction.')).toBeTruthy();
    expect(onReleased).toHaveBeenCalledWith(expect.objectContaining({ amount: 2_000_000_000n, count: 2 }));

    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(onClose).toHaveBeenCalled();
  });

  it('refuses the whole batch and names the spent proof', async () => {
    client.release_batch.mockRejectedValue(new Error('HostError: Error(Contract, #22)'));
    client.is_spent.mockImplementation(async ({ attestation }: { attestation: Buffer }) => ({
      result: attestation.toString('hex') === PROOF_B,
    }));
    const { onReleased } = await renderSheet();

    await prepare();

    expect(await screen.findByText('That proof has already released a tranche.')).toBeTruthy();
    expect(
      await screen.findByText(
        'Proof 2 of 2 (bbbb…bbbb) has already released a tranche. One bad proof stops all of them, so none were released.',
      ),
    ).toBeTruthy();
    expect(signAndSend).not.toHaveBeenCalled();
    expect(onReleased).not.toHaveBeenCalled();
  });

  it(`never offers more than ${MAX_RELEASE_BATCH} tranches in one batch`, async () => {
    await renderSheet(12);
    const ids = Array.from({ length: MAX_RELEASE_BATCH }, (_, i) => i.toString(16).padStart(64, '0'));
    fill(ids);
    expect(continueButton().disabled).toBe(false);
    expect((screen.getByRole('button', { name: 'Add attestation id' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('associates an invalid proof error with its own labelled input', async () => {
    await renderSheet();
    fill([PROOF_A, 'not-an-id']);

    const invalid = screen.getByLabelText('Attestation id 2');
    expect(invalid.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById(invalid.getAttribute('aria-describedby') ?? '')?.textContent).toBe(
      'Enter one 64-character hexadecimal attestation id.',
    );
    expect(screen.getByLabelText('Attestation id 1').getAttribute('aria-invalid')).toBeNull();
    expect(continueButton().disabled).toBe(true);
  });

  it('treats a declined signature as a choice, with nothing released', async () => {
    signAndSend.mockRejectedValue(new Error('User declined'));
    const { onReleased } = await renderSheet();

    await prepare();
    await sign();

    expect(screen.getByText('You declined the signature.')).toBeTruthy();
    expect(onReleased).not.toHaveBeenCalled();
  });

  it('will not continue while the programme is paused', async () => {
    client.is_paused.mockResolvedValue({ result: true });
    await renderSheet();

    fill([PROOF_A, PROOF_B]);

    expect(await screen.findByText(/paused by its creator/)).toBeTruthy();
    expect(continueButton().disabled).toBe(true);
  });
});
