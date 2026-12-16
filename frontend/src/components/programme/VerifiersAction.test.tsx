import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { VerifiersAction } from './VerifiersAction';
import type { CreatorContext } from './CreatorActions';

const ADDRESS = `G${'B'.repeat(55)}`;

const mocks = vi.hoisted(() => ({
  authority: '',
}));

vi.mock('../../context/useWallet', () => ({
  useWallet: () => ({ address: 'GCREATOR', status: 'connected', signTransaction: vi.fn(), connect: vi.fn() }),
}));
vi.mock('../../context/useAnnouncer', () => ({ useAnnouncer: () => () => {} }));
vi.mock('../../hooks/useBalances', () => ({ useBalances: () => ({ xlm: null }) }));
vi.mock('../../context/useSoroban', () => {
  const soroban = {
    attest: {
      get_schema: async () => ({
        result: { unwrap: () => ({ restricted: mocks.authority !== '', authority: mocks.authority }) },
      }),
    },
  };
  return { useSoroban: () => soroban, useOptionalSoroban: () => soroban };
});

const assembled = (unwrap: () => unknown = () => undefined) => ({
  signAndSend: vi.fn(async () => ({ result: { unwrap } })),
});

function makeClient(isVerifier: boolean) {
  return {
    get_config: vi.fn(async () => ({ result: { unwrap: () => ({ schema: new Uint8Array(32) }) } })),
    is_verifier: vi.fn(async () => ({ result: isVerifier })),
    add_verifier: vi.fn(async () => assembled()),
    remove_verifier: vi.fn(async () => assembled()),
  };
}

function open(client: ReturnType<typeof makeClient>, address = ADDRESS) {
  render(
    <MemoryRouter>
      <ul>
        <VerifiersAction
          programmeId="CPROGRAMME"
          client={client as unknown as CreatorContext['client']}
          phase="Open"
          verified={true}
          onChanged={vi.fn()}
        />
      </ul>
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Manage' }));
  fireEvent.change(screen.getByLabelText('Verifier address'), { target: { value: address } });
}

async function start(action: 'Add verifier' | 'Remove verifier', sign: 'Sign and add' | 'Sign and remove') {
  fireEvent.click(screen.getByRole('button', { name: 'Check address' }));
  fireEvent.click(await screen.findByRole('button', { name: action }));
  const sheet = await screen.findByRole('dialog');
  fireEvent.click(await within(sheet).findByRole('button', { name: sign }));
}

beforeEach(() => {
  mocks.authority = '';
});

describe('VerifiersAction', () => {
  it('adds a valid address', async () => {
    const client = makeClient(false);
    open(client);
    await start('Add verifier', 'Sign and add');

    expect((await screen.findAllByText('Verifier added')).length).toBeGreaterThan(0);
    expect(client.add_verifier).toHaveBeenCalledWith({ verifier: ADDRESS });
  });

  it('refuses an invalid address', () => {
    open(makeClient(false), 'nonsense');

    expect(screen.getByText('That does not look like a Stellar address.')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Check address' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('will not add an address that is already a verifier', async () => {
    open(makeClient(true));
    fireEvent.click(screen.getByRole('button', { name: 'Check address' }));

    const add = await screen.findByRole('button', { name: 'Add verifier' });
    expect((add as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('This address is already a verifier.')).toBeTruthy();
  });

  it('removes a verifier', async () => {
    const client = makeClient(true);
    open(client);
    await start('Remove verifier', 'Sign and remove');

    expect((await screen.findAllByText('Verifier removed')).length).toBeGreaterThan(0);
    expect(client.remove_verifier).toHaveBeenCalledWith({ verifier: ADDRESS });
  });

  it('blocks removing the restricted schema authority and says why', async () => {
    mocks.authority = ADDRESS;
    open(makeClient(true));
    fireEvent.click(screen.getByRole('button', { name: 'Check address' }));

    expect(await screen.findByText(/authority of this programme’s restricted schema/)).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Remove verifier' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('explains a contract refusal', async () => {
    const client = makeClient(false);
    client.add_verifier.mockImplementation(async () =>
      assembled(() => {
        throw new Error('Error(Contract, #31)');
      }),
    );
    open(client);
    await start('Add verifier', 'Sign and add');

    expect(await screen.findByText('That address is already a verifier.')).toBeTruthy();
  });

  it('explains a declined signature', async () => {
    const client = makeClient(false);
    client.add_verifier.mockImplementation(async () => ({
      signAndSend: vi.fn(async () => {
        throw new Error('User declined');
      }),
    }));
    open(client);
    await start('Add verifier', 'Sign and add');

    expect(await screen.findByText('You declined the signature.')).toBeTruthy();
  });
});
