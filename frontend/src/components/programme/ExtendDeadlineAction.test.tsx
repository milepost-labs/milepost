import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ExtendDeadlineAction } from './ExtendDeadlineAction';
import type { CreatorContext } from './CreatorActions';

vi.mock('../../context/useWallet', () => ({
  useWallet: () => ({ address: 'GCREATOR', status: 'connected', signTransaction: vi.fn(), connect: vi.fn() }),
}));
vi.mock('../../context/useAnnouncer', () => ({ useAnnouncer: () => () => {} }));
vi.mock('../../hooks/useBalances', () => ({ useBalances: () => ({ xlm: null }) }));

/** 2100-01-01, on a whole minute so it survives the datetime-local round trip. */
const RELEASE = 4102444800;
const SWEEP = RELEASE + 30 * 86_400;

const toLocalInput = (seconds: number) => {
  const date = new Date(seconds * 1000);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};

const assembled = (unwrap: () => unknown = () => undefined) => ({
  signAndSend: vi.fn(async () => ({ result: { unwrap } })),
});

function makeClient() {
  return {
    get_config: vi.fn(async () => ({
      result: { unwrap: () => ({ release_deadline: BigInt(RELEASE), sweep_deadline: BigInt(SWEEP) }) },
    })),
    extend_release_deadline: vi.fn(async () => assembled()),
  };
}

async function open(client: ReturnType<typeof makeClient>, next: number) {
  render(
    <MemoryRouter>
      <ul>
        <ExtendDeadlineAction
          programmeId="CPROGRAMME"
          client={client as unknown as CreatorContext['client']}
          phase="Open"
          verified={true}
          onChanged={vi.fn()}
        />
      </ul>
    </MemoryRouter>,
  );
  // the row stays aria-disabled until the deadlines are read
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Extend' }).getAttribute('aria-disabled')).toBeNull(),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Extend' }));
  fireEvent.change(screen.getByLabelText('New release deadline'), { target: { value: toLocalInput(next) } });
}

async function sign() {
  fireEvent.click(screen.getByRole('button', { name: 'Review extension' }));
  const sheet = await screen.findByRole('dialog');
  fireEvent.click(await within(sheet).findByRole('button', { name: 'Sign and extend' }));
}

describe('ExtendDeadlineAction', () => {
  it('refuses a date before the current deadline', async () => {
    await open(makeClient(), RELEASE - 86_400);

    expect(screen.getByText('Pick a date and time later than the current release deadline.')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Review extension' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('says the sweep deadline moves too when the date is past it', async () => {
    await open(makeClient(), SWEEP + 86_400);

    expect(screen.getByText(/the sweep deadline moves too/)).toBeTruthy();
  });

  it('sends the chosen timestamp and reports success', async () => {
    const client = makeClient();
    await open(client, RELEASE + 86_400);
    await sign();

    expect((await screen.findAllByText('Release deadline extended')).length).toBeGreaterThan(0);
    expect(client.extend_release_deadline).toHaveBeenCalledWith({
      new_release_deadline: BigInt(RELEASE + 86_400),
    });
  });

  it('explains a contract refusal', async () => {
    const client = makeClient();
    client.extend_release_deadline.mockImplementation(async () =>
      assembled(() => {
        throw new Error('Error(Contract, #25)');
      }),
    );
    await open(client, RELEASE + 86_400);
    await sign();

    expect(await screen.findByText('The release window has already closed.')).toBeTruthy();
  });

  it('explains a declined signature', async () => {
    const client = makeClient();
    client.extend_release_deadline.mockImplementation(async () => ({
      signAndSend: vi.fn(async () => {
        throw new Error('User declined');
      }),
    }));
    await open(client, RELEASE + 86_400);
    await sign();

    expect(await screen.findByText('You declined the signature.')).toBeTruthy();
  });
});
