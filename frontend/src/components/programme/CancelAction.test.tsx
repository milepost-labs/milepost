import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { CancelAction } from './CancelAction';
import type { CreatorContext } from './CreatorActions';
import { shortId } from '../../lib/programmeView';
import { expectFocusReturnedTo, focusAndClick } from '../../test/sheetAccessibility';

const ID = 'CCOIACASOVO3ZQLXWWJFGZAU3Y545AGPXLBP4NYHYD77RDCBPXRVZ37C';

const mocks = vi.hoisted(() => ({
  wallet: { address: `GCRT${'A'.repeat(52)}`, status: 'connected', signTransaction: vi.fn() },
  announce: vi.fn(),
}));

vi.mock('../../context/useWallet', () => ({ useWallet: () => mocks.wallet }));
vi.mock('../../context/useAnnouncer', () => ({ useAnnouncer: () => mocks.announce }));
vi.mock('../../hooks/useBalances', () => ({ useBalances: () => ({ xlm: null }) }));

const landed = async () => ({ result: { unwrap: () => undefined } });

function makeClient(released = 0n) {
  const signAndSend = vi.fn(landed);
  const client = {
    total_released: vi.fn(async () => ({ result: released })),
    cancel: vi.fn(async () => ({ signAndSend })),
  };
  return { client, signAndSend };
}

async function renderAction(client: ReturnType<typeof makeClient>['client'], props: Partial<CreatorContext> = {}) {
  const onChanged = vi.fn();
  render(
    <MemoryRouter>
      <ul>
        <CancelAction
          programmeId={ID}
          client={client as unknown as CreatorContext['client']}
          phase="Open"
          verified={true}
          onChanged={onChanged}
          {...props}
        />
      </ul>
    </MemoryRouter>,
  );
  await act(async () => {});
  return { onChanged };
}

const trigger = () => screen.getByRole('button', { name: 'Cancel programme' });
const signButton = () => screen.getByRole('button', { name: 'Sign and cancel programme' }) as HTMLButtonElement;
const confirmField = () => screen.getByLabelText(`Type ${shortId(ID)} to confirm`);

async function openSheet(typed?: string) {
  fireEvent.click(trigger());
  await act(async () => {});
  if (typed !== undefined) fireEvent.change(confirmField(), { target: { value: typed } });
}

async function sign() {
  await openSheet(ID);
  fireEvent.click(signButton());
  await act(async () => {});
}

beforeEach(() => {
  mocks.announce.mockClear();
});

describe('CancelAction — the typed confirmation', () => {
  it.each([
    ['the short id', shortId(ID)],
    ['the short id with three dots', shortId(ID).replace('…', '...')],
    ['the full id', ID],
  ])('unlocks signing with %s', async (_label, typed) => {
    await renderAction(makeClient().client);
    await openSheet();

    expect(signButton().disabled).toBe(true);
    fireEvent.change(confirmField(), { target: { value: typed.slice(0, -1) } });
    expect(signButton().disabled).toBe(true);
    fireEvent.change(confirmField(), { target: { value: typed } });
    expect(signButton().disabled).toBe(false);
  });
});

describe('CancelAction — when it is unavailable', () => {
  it.each<[string, bigint, Partial<CreatorContext>, RegExp]>([
    ['a tranche has been released', 1n, {}, /A tranche has already been released/],
    ['the programme is already cancelled', 0n, { phase: 'Cancelled' }, /already cancelled/],
    ['the registry has not confirmed the programme', 0n, { verified: false }, /Writes are blocked/],
    ['the phase is still being read', 0n, { phase: null }, /Checking whether any money/],
  ])('says why when %s', async (_label, released, props, reason) => {
    const { client } = makeClient(released);
    await renderAction(client, props);

    expect(await screen.findByText(reason)).toBeTruthy();
    expect(trigger().getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(trigger());
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(client.cancel).not.toHaveBeenCalled();
  });

  it('explains a release total that could not be read', async () => {
    const { client } = makeClient();
    client.total_released.mockRejectedValue(new Error('Failed to fetch'));
    await renderAction(client);

    expect(await screen.findByText(/Could not reach the network\./)).toBeTruthy();
  });
});

describe('CancelAction — the write', () => {
  it('returns keyboard focus to the row button when the sheet closes', async () => {
    await renderAction(makeClient().client);
    const opener = trigger();
    focusAndClick(opener, fireEvent.click);
    await screen.findByRole('button', { name: 'Sign and cancel programme' });

    fireEvent.keyDown(document, { key: 'Escape' });

    expect(screen.queryByRole('dialog')).toBeNull();
    expectFocusReturnedTo(opener);
  });

  it('cancels, reports success and asks the page to re-read', async () => {
    const { client, signAndSend } = makeClient();
    const { onChanged } = await renderAction(client);

    await sign();

    expect(screen.getByText(/Refunds are open\. Donors can claim their share/)).toBeTruthy();
    expect(signAndSend).toHaveBeenCalledWith({ signTransaction: mocks.wallet.signTransaction });
    expect(onChanged).toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('treats a declined signature as a choice, with nothing changed', async () => {
    const { client, signAndSend } = makeClient();
    signAndSend.mockRejectedValue(new Error('User declined'));
    const { onChanged } = await renderAction(client);

    await sign();

    expect(screen.getByText('You declined the signature.')).toBeTruthy();
    expect(onChanged).not.toHaveBeenCalled();
  });

  it('explains a contract refusal in words', async () => {
    const { client, signAndSend } = makeClient();
    signAndSend.mockRejectedValue(new Error('HostError: Error(Contract, #17)'));
    await renderAction(client);

    await sign();

    expect(
      screen.getByText(
        'Money has already been paid out to a recipient, so this programme can no longer be cancelled.',
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/#17/)).toBeNull();
  });
});
