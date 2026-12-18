import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { FIXTURE_PROGRAMMES } from '../fixtures/programmes';
import { AwardDetail } from './AwardDetail';

const PROGRAMME = `C${'P'.repeat(55)}`;
const RECIPIENT = `G${'R'.repeat(55)}`;
const PAYEE = `G${'Y'.repeat(55)}`;
const STROOPS = 10_000_000n;
const MISSING_PARAM_MESSAGE = 'Something went wrong that we do not have a specific explanation for.';

const mocks = vi.hoisted(() => ({
  client: {
    get_award: vi.fn(),
    get_config: vi.fn(),
    allocation_of: vi.fn(),
  },
  programmeAt: vi.fn(),
  fetchProgrammes: vi.fn(),
}));

vi.mock('../context/useSoroban', () => ({
  useSoroban: () => ({ programmeAt: mocks.programmeAt }),
  useOptionalSoroban: () => ({ programmeAt: mocks.programmeAt }),
}));
vi.mock('../lib/indexer', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/indexer')>()),
  fetchProgrammes: mocks.fetchProgrammes,
}));
// The asset is read from the token contract; nothing here may touch the network.
vi.mock('../hooks/useProgrammeAsset', () => ({ useProgrammeAsset: () => 'XLM' }));

const award = (overrides: Record<string, unknown> = {}) => ({
  granted: 1_000n * STROOPS,
  released: 250n * STROOPS,
  tranches: 4,
  tranches_released: 1,
  payee: PAYEE,
  mode: { tag: 'Direct' },
  ...overrides,
});
const ok = <T,>(value: T) => ({ result: { unwrap: () => value } });

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/award/:programmeId?/:recipient?" element={<AwardDetail />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.programmeAt.mockReturnValue(mocks.client);
  mocks.client.get_award.mockResolvedValue(ok(award()));
  mocks.client.get_config.mockResolvedValue(ok({}));
  mocks.client.allocation_of.mockResolvedValue({ result: 0n });
  mocks.fetchProgrammes.mockResolvedValue([{ id: PROGRAMME, name: 'Clinic grants' }]);
});

describe('Award detail page', () => {
  it('shows a valid award: figures, parties, tranches and how it pays out', async () => {
    renderAt(`/award/${PROGRAMME}/${RECIPIENT}`);

    expect(await screen.findByRole('heading', { name: /1,000\.00/ })).toBeTruthy();
    expect(mocks.client.get_award).toHaveBeenCalledWith({ recipient: RECIPIENT });
    expect(await screen.findByRole('heading', { level: 1, name: 'Award · Clinic grants' })).toBeTruthy();
    expect(screen.getByText('1 of 4 released')).toBeTruthy();
    expect(screen.getByRole('img', { name: '1 of 4 tranches released' })).toBeTruthy();
    expect(screen.getByText('Still to release')).toBeTruthy();
    expect(screen.getAllByRole('link', { name: /Back to the programme|Clinic grants/ })[0].getAttribute('href')).toBe(
      `/programme/${PROGRAMME}`,
    );
    expect(screen.getByRole('heading', { name: 'How this award pays out' })).toBeTruthy();
    expect(screen.getByText(/Paid straight to a verified payee/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Copy recipient address' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Copy payee address' })).toBeTruthy();
    expect(mocks.client.allocation_of).not.toHaveBeenCalled();
    expect(screen.queryByText('Not set')).toBeNull();
  });

  it('says the payee is not set, and falls back to the short id when the index has no name', async () => {
    mocks.fetchProgrammes.mockResolvedValue([]);
    mocks.client.get_award.mockResolvedValue(ok(award({ payee: undefined, mode: { tag: 'Open' } })));
    renderAt(`/award/${PROGRAMME}/${RECIPIENT}`);

    expect(await screen.findByText('Not set')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1, name: 'Award detail' })).toBeTruthy();
    expect(screen.getByText('Paid to the recipient with no restriction.')).toBeTruthy();
  });

  it('shows what the recipient may still direct from escrow in Allocated mode', async () => {
    mocks.client.get_award.mockResolvedValue(ok(award({ mode: { tag: 'Allocated' } })));
    mocks.client.allocation_of.mockResolvedValue({ result: 300n * STROOPS });
    renderAt(`/award/${PROGRAMME}/${RECIPIENT}`);

    expect(await screen.findByText(/Escrow holds/)).toBeTruthy();
    expect(mocks.client.allocation_of).toHaveBeenCalledWith({ recipient: RECIPIENT });
    expect(screen.getByText('In escrow')).toBeTruthy();
    expect(screen.getByText(/Held in escrow inside the programme/)).toBeTruthy();
  });

  it('shows a dash for escrow when the allocation cannot be read, and no escrow note for none', async () => {
    mocks.client.get_award.mockResolvedValue(ok(award({ mode: { tag: 'Allocated' } })));
    mocks.client.allocation_of.mockRejectedValue(new Error('rpc down'));
    renderAt(`/award/${PROGRAMME}/${RECIPIENT}`);

    await screen.findByText('In escrow');
    await waitFor(() => expect(screen.getByText('—')).toBeTruthy());
    expect(screen.queryByText(/Escrow holds/)).toBeNull();
  });

  it('explains a Restricted award', async () => {
    mocks.client.get_award.mockResolvedValue(ok(award({ mode: { tag: 'Restricted' } })));
    renderAt(`/award/${PROGRAMME}/${RECIPIENT}`);
    expect(await screen.findByText(/smart wallet, where a spending policy/)).toBeTruthy();
  });

  it('asks for both parameters when one is missing, without reading the chain', () => {
    renderAt(`/award/${PROGRAMME}`);

    const alert = screen.getByRole('alert');
    // The page's own sentence goes through `explain()`, which shows its generic wording for it.
    expect(within(alert).getByText(MISSING_PARAM_MESSAGE)).toBeTruthy();
    expect(mocks.programmeAt).not.toHaveBeenCalled();
    expect(mocks.client.get_award).not.toHaveBeenCalled();
    expect(screen.getByRole('link', { name: /Back to the programme/ })).toBeTruthy();
  });

  it('asks for both parameters when neither is given', () => {
    renderAt('/award');
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(screen.getByText(MISSING_PARAM_MESSAGE)).toBeTruthy();
    expect(mocks.client.get_award).not.toHaveBeenCalled();
  });

  it('says so when the address has no award', async () => {
    mocks.client.get_award.mockRejectedValue(new Error('Error(Contract, #19)'));
    renderAt(`/award/${PROGRAMME}/${RECIPIENT}`);

    expect(await screen.findByText('No award for this account yet.')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'How this award pays out' })).toBeNull();
  });

  it('shows a read error and recovers when the reader retries', async () => {
    mocks.client.get_award.mockRejectedValueOnce(new Error('simulation failed')).mockResolvedValue(ok(award()));
    renderAt(`/award/${PROGRAMME}/${RECIPIENT}`);

    const retry = await screen.findByRole('button', { name: 'Try again' });
    expect(screen.getByRole('alert')).toBeTruthy();
    fireEvent.click(retry);

    expect(await screen.findByText('1 of 4 released')).toBeTruthy();
    expect(mocks.client.get_award).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  it('keeps the award on screen and notes it when the programme config cannot be read', async () => {
    mocks.client.get_config.mockRejectedValue(new Error('rpc down'));
    renderAt(`/award/${PROGRAMME}/${RECIPIENT}`);

    expect(await screen.findByText('1 of 4 released')).toBeTruthy();
    expect(
      await screen.findByText(/configuration could not be read; the figures above still stand/),
    ).toBeTruthy();
  });

  it('says a sample programme has no contract behind it, and reads nothing', () => {
    renderAt(`/award/${FIXTURE_PROGRAMMES[0].id}/${RECIPIENT}`);

    expect(screen.getByText(/This is a sample programme/)).toBeTruthy();
    expect(mocks.programmeAt).not.toHaveBeenCalled();
    expect(mocks.client.get_award).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
