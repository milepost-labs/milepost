import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { PauseAction } from './PauseAction';
import type { CreatorContext } from './CreatorActions';

const ID = 'CCOIACASOVO3ZQLXWWJFGZAU3Y545AGPXLBP4NYHYD77RDCBPXRVZ37C';

const mocks = vi.hoisted(() => ({
  wallet: { address: `GCRT${'A'.repeat(52)}`, status: 'connected', signTransaction: vi.fn() },
  announce: vi.fn(),
}));

vi.mock('../../context/useWallet', () => ({ useWallet: () => mocks.wallet }));
vi.mock('../../context/useAnnouncer', () => ({ useAnnouncer: () => mocks.announce }));
vi.mock('../../hooks/useBalances', () => ({ useBalances: () => ({ xlm: null }) }));

function makeClient(isPaused = false) {
  let paused = isPaused;
  const signAndSend = vi.fn(async () => {
    paused = !paused;
    return { result: { unwrap: () => undefined } };
  });
  const client = {
    options: { contractId: ID },
    is_paused: vi.fn(async () => ({ result: paused })),
    pause: vi.fn(async () => ({ signAndSend })),
    unpause: vi.fn(async () => ({ signAndSend })),
  };
  return { client, signAndSend };
}

async function renderAction(client: ReturnType<typeof makeClient>['client'], props: Partial<CreatorContext> = {}) {
  const onChanged = vi.fn();
  render(
    <MemoryRouter>
      <ul>
        <PauseAction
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

async function click(name: string) {
  fireEvent.click(screen.getByRole('button', { name }));
  await act(async () => {});
}

beforeEach(() => {
  mocks.announce.mockClear();
});

describe('PauseAction', () => {
  it('pauses, and keeps describing a pause after the flag is re-read', async () => {
    const { client } = makeClient(false);
    const { onChanged } = await renderAction(client);

    await click('Pause');
    await click('Sign and pause');

    expect(client.pause).toHaveBeenCalled();
    expect(client.unpause).not.toHaveBeenCalled();
    expect(onChanged).toHaveBeenCalled();
    // The row has moved on to "Resume" while the sheet still reports the pause.
    expect(await screen.findByText('Resume programme')).toBeTruthy();
    expect(screen.getByText(/Money-forward actions are halted/)).toBeTruthy();
    expect(screen.queryByText('The programme is running again.')).toBeNull();
  });

  it('resumes a paused programme', async () => {
    const { client } = makeClient(true);
    await renderAction(client);

    await click('Resume');
    await click('Sign and resume');

    expect(client.unpause).toHaveBeenCalled();
    expect(client.pause).not.toHaveBeenCalled();
    expect(screen.getByText('The programme is running again.')).toBeTruthy();
  });

  it.each<[string, Partial<CreatorContext>, RegExp]>([
    ['the programme is cancelled', { phase: 'Cancelled' }, /This programme is cancelled/],
    ['the registry check has not answered', { verified: null }, /Writes are blocked/],
    ['the registry check failed', { verified: false }, /Writes are blocked/],
  ])('is unavailable, and says why, when %s', async (_label, props, reason) => {
    const { client } = makeClient();
    await renderAction(client, props);

    expect(screen.getByText(reason)).toBeTruthy();
    const trigger = screen.getByRole('button', { name: 'Pause' });
    expect(trigger.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(trigger);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(client.pause).not.toHaveBeenCalled();
  });

  it('explains a contract refusal in words', async () => {
    const { client, signAndSend } = makeClient();
    signAndSend.mockRejectedValue(new Error('HostError: Error(Contract, #1)'));
    const { onChanged } = await renderAction(client);

    await click('Pause');
    await click('Sign and pause');

    expect(screen.getByText('This account is not allowed to do that here.')).toBeTruthy();
    expect(screen.queryByText(/#1\b/)).toBeNull();
    expect(onChanged).not.toHaveBeenCalled();
  });
});
