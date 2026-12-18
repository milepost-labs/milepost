import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { Buffer } from 'buffer';
import { ProgrammeDetail } from './ProgrammeDetail';
import { canonicalize, metadataHash } from '../lib/metadata';
import { FIXTURE_PROGRAMMES } from '../fixtures/programmes';
import { forgetPaused } from '../lib/paused';
import { resetProgrammeAssetCache } from '../hooks/useProgrammeAsset';

// Issue #342 — the programme detail page. One page shows a real programme's
// on-chain reads (phase, money, config, registry), what each phase lets you do,
// what the registry thinks of the address, and — when the creator published
// one — the metadata document, but only when it hashes to the on-chain
// commitment. Contract clients, the index and the token read are faked;
// nothing touches the network.

const REAL_ID = `CB${'Q'.repeat(54)}`;
const VIEWER = `GVIEW${'A'.repeat(51)}`;
const TOKEN = `CT${'F'.repeat(54)}`;
const RPC_URL = 'https://soroban-testnet.stellar.org';
/** 2100-01-01, so every configured deadline is still upcoming. */
const FAR_FUTURE = 4102444800;

const mocks = vi.hoisted(() => ({
  address: null as string | null,
  announce: vi.fn(),
}));

vi.mock('../context/useWallet', () => ({
  useWallet: () => ({
    address: mocks.address,
    status: mocks.address ? 'connected' : 'disconnected',
    connect: vi.fn(),
    signTransaction: vi.fn(),
  }),
}));

vi.mock('../context/useAnnouncer', () => ({ useAnnouncer: () => mocks.announce }));

const hashChecks = vi.hoisted(() => [] as Promise<unknown>[]);

vi.mock('../lib/metadata', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/metadata')>();
  const tracked = <T,>(check: Promise<T>) => {
    hashChecks.push(check);
    return check;
  };
  return {
    ...actual,
    resolveMetadata: (...args: Parameters<typeof actual.resolveMetadata>) => tracked(actual.resolveMetadata(...args)),
    checkDocumentText: (...args: Parameters<typeof actual.checkDocumentText>) =>
      tracked(actual.checkDocumentText(...args)),
  };
});

// The hash check runs on crypto.subtle, which is slow on a loaded machine.
// Await that work itself instead of racing it against findByText.
async function hashChecked() {
  await vi.waitFor(() => expect(hashChecks.length).toBeGreaterThan(0));
  await act(async () => {
    await Promise.all(hashChecks.splice(0));
  });
}

function unwrap<T>(value: T) {
  return Promise.resolve({ result: { unwrap: () => value } });
}

interface TestConfig {
  apply_deadline: bigint | number;
  review_deadline: bigint | number;
  release_deadline: bigint | number;
  sweep_deadline: bigint | number;
  creator: string;
  treasury: string;
  token: string;
  quorum: number;
  tranches: number;
  fee_bps: number;
  metadata_hash: Buffer;
  schema: Buffer;
}

function makeConfig(overrides: Partial<TestConfig> = {}): TestConfig {
  return {
    apply_deadline: FAR_FUTURE,
    review_deadline: FAR_FUTURE + 86_400,
    release_deadline: FAR_FUTURE + 2 * 86_400,
    sweep_deadline: FAR_FUTURE + 3 * 86_400,
    creator: `GC${'D'.repeat(54)}`,
    treasury: `GT${'E'.repeat(54)}`,
    token: TOKEN,
    quorum: 3,
    tranches: 3,
    fee_bps: 200,
    metadata_hash: Buffer.from('ab'.repeat(32), 'hex'),
    schema: Buffer.from('cd'.repeat(32), 'hex'),
    ...overrides,
  };
}

function makeProgramme() {
  return {
    options: { contractId: REAL_ID },
    is_paused: vi.fn(async () => ({ result: false })),
    is_verifier: vi.fn(async () => ({ result: true })),
    is_reviewer: vi.fn(async () => ({ result: false })),
    is_payee: vi.fn(async () => ({ result: false })),
    get_config: vi.fn(() => unwrap(makeConfig())),
    get_phase: vi.fn(() => unwrap({ tag: 'Open' })),
    budget: vi.fn(() => unwrap(79200000000n)),
    fee: vi.fn(() => unwrap(800000000n)),
    total_contributed: vi.fn(async () => ({ result: 80000000000n })),
    total_granted: vi.fn(async () => ({ result: 0n })),
    total_released: vi.fn(async () => ({ result: 0n })),
    total_refunded: vi.fn(async () => ({ result: 0n })),
    total_swept: vi.fn(async () => ({ result: 0n })),
  };
}

function makeRegistry() {
  return { is_programme: vi.fn(async () => ({ result: true })) };
}

let programme = makeProgramme();
let registry = makeRegistry();
let indexed: { id: string; name: string | null; creator: string | null; createdLedger: number | null }[] = [];

vi.mock('../context/useSoroban', () => {
  const soroban = () => ({ programmeAt: () => programme, registry, rpcUrl: RPC_URL });
  return { useSoroban: soroban, useOptionalSoroban: soroban };
});

vi.mock('../lib/indexer', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/indexer')>()),
  fetchProgrammes: vi.fn(async () => indexed),
  fetchAwards: vi.fn(async () => []),
}));

const tokenNameMock = vi.hoisted(() => vi.fn(async () => ({ result: 'native' })));
const contractBalanceState = vi.hoisted(() => ({
  data: 80000000000n as bigint | null,
  loading: false,
  fetching: false,
  error: null as Error | null,
  archived: false,
  refetch: vi.fn(),
}));

vi.mock('../lib/token', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/token')>()),
  fetchTokenName: tokenNameMock,
}));

vi.mock('../hooks/useProgrammeBalance', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../hooks/useProgrammeBalance')>()),
  useContractTokenBalance: (_token: string | null, _contractAddress: string | null, enabled: boolean) =>
    enabled
      ? contractBalanceState
      : { data: null, loading: false, fetching: false, error: null, archived: false, refetch: vi.fn() },
}));

function renderProgramme(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/programme/:programmeId" element={<ProgrammeDetail />} />
        <Route path="/programme" element={<ProgrammeDetail />} />
      </Routes>
    </MemoryRouter>,
  );
}

/** The money panel is the last thing to fill in; its headline is the marker. */
const moneyReady = () => screen.findByText('Budget 7,920.00 XLM');

beforeEach(() => {
  // The paused flag is cached per programme for a few seconds; start each test fresh.
  forgetPaused();
  resetProgrammeAssetCache();
  hashChecks.length = 0;
  // The description store answers "none here" unless a test says otherwise.
  vi.stubGlobal('fetch', async () => new Response('{}', { status: 404 }));
  programme = makeProgramme();
  registry = makeRegistry();
  indexed = [];
  mocks.address = VIEWER;
  mocks.announce.mockClear();
  tokenNameMock.mockClear();
  contractBalanceState.data = 80000000000n;
  contractBalanceState.loading = false;
  contractBalanceState.error = null;
  contractBalanceState.refetch.mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('ProgrammeDetail — a deployed programme', () => {
  it('renders the index name, the on-chain reads and everything derived from config', async () => {
    indexed = [{ id: REAL_ID, name: 'Riverside horticulture grants', creator: null, createdLedger: 4811204 }];
    renderProgramme(`/programme/${REAL_ID}`);

    // The header: index name and ledger, the phase read live from the chain.
    // The body renders only after the registry answers, one step later than before.
    expect(
      await screen.findByRole('heading', { name: 'Riverside horticulture grants' }, { timeout: 3000 }),
    ).toBeTruthy();
    expect(screen.getByText('Phase read on-chain just now')).toBeTruthy();
    expect(screen.getByText('4,811,204')).toBeTruthy();
    expect(screen.queryByText(/Showing the seeded demo programme/)).toBeNull();
    expect(document.querySelector('[aria-current="step"]')?.textContent).toContain('Open · now');

    // Funding summary: four stats straight off the reads.
    const funding = screen.getByRole('region', { name: 'Programme funding summary' });
    expect(within(funding).getByText('Contributed')).toBeTruthy();
    expect(await within(funding).findByText('8,000')).toBeTruthy();
    expect(within(funding).getByText('2% protocol fee')).toBeTruthy();
    expect(within(funding).getByText('Budget')).toBeTruthy();
    expect(within(funding).getByText('Awarded')).toBeTruthy();
    expect(within(funding).getByText('Released')).toBeTruthy();

    // Money panel reconciles contributed less fee.
    await moneyReady();
    expect(screen.getByText('Where the money is')).toBeTruthy();
    expect(screen.getByText('Unawarded')).toBeTruthy();
    expect(screen.getByText('Protocol fee')).toBeTruthy();

    // Registry verdict from `registry.is_programme`.
    expect(await screen.findByText(/The Milepost registry deployed this programme/)).toBeTruthy();
    expect(screen.getAllByText('Registry-deployed')).toHaveLength(2);

    // Rules: asset read through the token contract, rest straight from config.
    expect(await within(screen.getByRole('list', { name: 'Programme rules' })).findByText('XLM')).toBeTruthy();
    expect(tokenNameMock).toHaveBeenCalledWith(TOKEN, RPC_URL);
    expect(screen.getByText('Asset contract')).toBeTruthy();
    expect(screen.getByText('3 reviewer votes')).toBeTruthy();
    expect(screen.getByText('3 votes required')).toBeTruthy();
    expect(screen.getByText('ab'.repeat(32))).toBeTruthy();
    expect(screen.getByText('cd'.repeat(32))).toBeTruthy();

    // Timeline and the tabbed detail panels are present.
    expect(screen.getByRole('heading', { name: 'Timeline' })).toBeTruthy();
    expect(screen.getByText(/Next deadline:/)).toBeTruthy();
    expect(screen.getByRole('list', { name: 'Programme timeline' })).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Add the 4 remaining deadlines to your calendar' }),
    ).toBeTruthy();
    expect(screen.getByRole('tablist', { name: 'Programme details' })).toBeTruthy();
    expect(screen.getByRole('tab', { selected: true })).toBeTruthy();
    // The committed description is looked up in the store; with none there, a URL can be pasted.
    expect(await screen.findByLabelText('Document address')).toBeTruthy();
    // Renders the whole page with every read; slow on a loaded CI runner.
  }, 20_000);

  it('titles the browser tab with the programme name once it is read', async () => {
    indexed = [{ id: REAL_ID, name: 'Riverside horticulture grants', creator: null, createdLedger: 4811204 }];
    renderProgramme(`/programme/${REAL_ID}`);

    await screen.findByRole('heading', { name: 'Riverside horticulture grants' });
    await waitFor(() => expect(document.title).toBe('Riverside horticulture grants · Milepost'));
  });

  it('uses a neutral tab title while the programme is still being checked', async () => {
    let answer!: (value: { result: boolean }) => void;
    registry.is_programme.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    renderProgramme(`/programme/${REAL_ID}`);

    await screen.findByText('Checking this address');
    expect(document.title).toBe('Programme · Milepost');

    answer({ result: true });
    await moneyReady();
  });

  it('offers no calendar for a sample programme, whose dates are made up', async () => {
    renderProgramme(`/programme/${FIXTURE_PROGRAMMES[0].id}`);

    expect(await screen.findByRole('list', { name: 'Programme timeline' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /to your calendar/ })).toBeNull();
  });

  it('fills a sample programme from the sample data without asking the chain', async () => {
    const sample = FIXTURE_PROGRAMMES[0];
    renderProgramme(`/programme/${sample.id}`);

    expect(await screen.findByRole('heading', { name: sample.name ?? '' })).toBeTruthy();
    expect(screen.queryByText('No Milepost programme at this address')).toBeNull();
    // No registry check and no programme read: a sample has no contract.
    expect(registry.is_programme).not.toHaveBeenCalled();
    expect(programme.get_config).not.toHaveBeenCalled();
    expect(programme.get_phase).not.toHaveBeenCalled();
  });

  it('says when it is showing the seeded demo programme', async () => {
    renderProgramme('/programme');

    expect(await screen.findByRole('heading', { name: 'Programme detail' })).toBeTruthy();
    expect(screen.getByText(/Showing the seeded demo programme/)).toBeTruthy();
    expect(screen.getByText('/programme/')).toBeTruthy();
  });

  it('marks a programme the registry did not deploy without calling it untrustworthy', async () => {
    registry.is_programme.mockResolvedValue({ result: false });
    renderProgramme(`/programme/${REAL_ID}`);

    // Stated in the registry notice and again where write actions are refused.
    expect((await screen.findAllByText(/This address was not deployed by the Milepost registry/)).length).toBeGreaterThan(0);
    // The rules panel lands after the gate lets the page through.
    expect(await screen.findByText(/That is not a verdict on the creator/)).toBeTruthy();
    expect(screen.getAllByText('Not registry-deployed')).toHaveLength(2);
  });

  it('announces a paused programme before anything else', async () => {
    programme.is_paused.mockResolvedValue({ result: true });
    renderProgramme(`/programme/${REAL_ID}`);

    expect(await screen.findByText('This programme is paused')).toBeTruthy();
  });
});

describe('ProgrammeDetail — what each phase allows', () => {
  it('offers contributing and applying while Open, and explains the wait for the rest', async () => {
    renderProgramme(`/programme/${REAL_ID}`);
    await moneyReady();

    const contribute = await screen.findByRole('link', { name: 'Contribute' });
    expect(contribute.getAttribute('href')).toBe(`/funders?programme=${REAL_ID}`);
    expect(screen.getByRole('heading', { name: 'What you can do now' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Apply' })).toBeTruthy();
    expect(screen.getAllByText('Re-checked on-chain when you continue.')).toHaveLength(2);

    // Finalising waits for Review; releases and refunds wait for Settled.
    expect(screen.getByText('Available only during Review. This programme is Open.')).toBeTruthy();
    expect(
      screen.getAllByText('Available only once the programme is Settled. This programme is Open.'),
    ).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Finalize' }).getAttribute('aria-disabled')).toBe('true');
  });

  it('makes finalising available in Review and names the reviewers’ job', async () => {
    programme.get_phase.mockImplementation(() => unwrap({ tag: 'Review' }));
    renderProgramme(`/programme/${REAL_ID}`);
    await moneyReady();

    expect(await screen.findByRole('link', { name: 'Finalize' })).toBeTruthy();
    expect(
      screen.getByText(
        'Needs the required reviewer votes on the application. In an oversubscribed round, whoever finalizes first decides the order.',
      ),
    ).toBeTruthy();
    expect(document.querySelector('[aria-current="step"]')?.textContent).toContain('Review · now');
    expect(
      screen.getAllByText('Available only while the programme is Open. This programme is Review.'),
    ).toHaveLength(2);
    expect(
      screen.getAllByText('Available only once the programme is Settled. This programme is Review.'),
    ).toHaveLength(2);
  });

  it('opens releases when Settled but keeps refunds shut until the window passes', async () => {
    programme.get_phase.mockImplementation(() => unwrap({ tag: 'Settled' }));
    renderProgramme(`/programme/${REAL_ID}`);

    expect(await screen.findByRole('link', { name: 'Release' })).toBeTruthy();
    expect(screen.getByText('Refunds open after the release window closes.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Refund' }).getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByText('Available only during Review. This programme is Settled.')).toBeTruthy();
  });

  it('passes every deadline and opens refunds once the release window has passed', async () => {
    programme.get_config.mockImplementation(() =>
      unwrap(
        makeConfig({
          apply_deadline: 1,
          review_deadline: 2,
          release_deadline: 3,
          sweep_deadline: 4,
        }),
      ),
    );
    programme.get_phase.mockImplementation(() => unwrap({ tag: 'Settled' }));
    renderProgramme(`/programme/${REAL_ID}`);

    expect(await screen.findByText('All configured deadlines have passed.')).toBeTruthy();
    expect(screen.getAllByText('Passed')).toHaveLength(4);
    expect(screen.queryByRole('button', { name: /to your calendar/ })).toBeNull();
    expect(screen.queryByText('Refunds open after the release window closes.')).toBeNull();

    const refund = await screen.findByRole('link', { name: 'Refund' });
    expect(refund.getAttribute('href')).toBe(`/funders?programme=${REAL_ID}`);
    expect(
      screen.getByText('7,920.00 XLM is refundable, in proportion to what each funder put in.'),
    ).toBeTruthy();
  });

  it('turns refunds on and flags the cancellation when the programme was cancelled', async () => {
    programme.get_phase.mockImplementation(() => unwrap({ tag: 'Cancelled' }));
    renderProgramme(`/programme/${REAL_ID}`);

    expect(await screen.findByText('This programme was cancelled.')).toBeTruthy();
    expect(await screen.findByRole('link', { name: 'Refund' })).toBeTruthy();
    expect(
      screen.getByText('7,920.00 XLM is refundable, in proportion to what each funder put in.'),
    ).toBeTruthy();
    // Cancelled is not one of the stepper's steps, so nothing is marked current.
    expect(document.querySelector('[aria-current="step"]')).toBeNull();
    expect(screen.getByText('Available only during Review. This programme is Cancelled.')).toBeTruthy();
  });

  it('asks a signed-out visitor to sign in before acting', async () => {
    mocks.address = null;
    renderProgramme(`/programme/${REAL_ID}`);
    await moneyReady();

    expect(
      screen.getByText('Sign in to act on this programme. Everything on this page stays readable without it.'),
    ).toBeTruthy();
    expect(screen.getByText('Sign in to contribute.')).toBeTruthy();
    expect(screen.getByText('Sign in to apply for an award.')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Contribute' })).toBeNull();
    // Phase rules still win over the sign-in prompt.
    expect(screen.getByText('Available only during Review. This programme is Open.')).toBeTruthy();
  });

  it('says the phase could not be read instead of guessing', async () => {
    programme.get_phase.mockRejectedValue(new Error('Failed to fetch'));
    renderProgramme(`/programme/${REAL_ID}`);

    expect(await screen.findByText('Could not read the phase on-chain')).toBeTruthy();
    // Five phase-gated actions plus the protocol fee sweep.
    expect(screen.getAllByText('Reading the phase on-chain…')).toHaveLength(6);
    expect(document.querySelector('[aria-current="step"]')).toBeNull();
  });
});

describe('ProgrammeDetail — when a read fails', () => {
  it('shows a failed money read with a retry that refetches everything', async () => {
    programme.budget.mockRejectedValueOnce(new Error('Failed to fetch'));
    renderProgramme(`/programme/${REAL_ID}`);

    expect((await screen.findAllByText('Could not reach the network.')).length).toBeGreaterThan(0);
    // Click the retry on a failed read's error panel, not the activity panel's.
    const retries = screen
      .getAllByRole('button', { name: 'Try again' })
      .filter((button) => button.closest('.state-error'));
    fireEvent.click(retries[retries.length - 1]);

    expect(await screen.findByText('Budget 7,920.00 XLM')).toBeTruthy();
    expect(screen.queryByText('Could not reach the network.')).toBeNull();
  });
});

describe('ProgrammeDetail — an address that is not a programme', () => {
  const NOT_A_PROGRAMME = `CA${'N'.repeat(54)}`;

  /** Every read the page makes on the programme beyond the one that tells it what this is. */
  const otherReads = () => [
    programme.get_phase,
    programme.budget,
    programme.fee,
    programme.total_contributed,
    programme.total_granted,
    programme.total_released,
    programme.total_refunded,
    programme.total_swept,
    programme.is_paused,
  ];

  it('shows one notice with the address and a way back, and sends no other reads', async () => {
    registry.is_programme.mockResolvedValue({ result: false });
    programme.get_config.mockRejectedValue(new Error('contract not found'));
    renderProgramme(`/programme/${NOT_A_PROGRAMME}`);

    expect(await screen.findByText('No Milepost programme at this address')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Browse programmes' }).getAttribute('href')).toBe('/directory');
    expect(screen.getAllByText(new RegExp(NOT_A_PROGRAMME.slice(0, 6))).length).toBeGreaterThan(0);

    // One notice, not a wall of per-panel failures.
    expect(screen.queryByText('Programme rules')).toBeNull();
    expect(screen.queryByText('Timeline')).toBeNull();
    expect(screen.queryByText(/Something went wrong/)).toBeNull();
    expect(screen.queryAllByRole('alert')).toHaveLength(0);

    // Only the two questions that decide it were asked, once each.
    expect(registry.is_programme).toHaveBeenCalledTimes(1);
    expect(programme.get_config).toHaveBeenCalledTimes(1);
    for (const read of otherReads()) expect(read).not.toHaveBeenCalled();
  });

  it('waits for the registry before reading anything else', async () => {
    let answer!: (value: { result: boolean }) => void;
    registry.is_programme.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    renderProgramme(`/programme/${REAL_ID}`);

    expect(await screen.findByText('Checking this address')).toBeTruthy();
    expect(programme.get_config).not.toHaveBeenCalled();
    for (const read of otherReads()) expect(read).not.toHaveBeenCalled();

    answer({ result: true });
    await moneyReady();
  });

  it('leaves a real programme unchanged: no notice, and the registry is asked once', async () => {
    renderProgramme(`/programme/${REAL_ID}`);
    await moneyReady();

    expect(screen.queryByText('No Milepost programme at this address')).toBeNull();
    expect(registry.is_programme).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Programme rules')).toBeTruthy();
  });

  it('keeps the full page for a programme deployed outside the registry', async () => {
    registry.is_programme.mockResolvedValue({ result: false });
    renderProgramme(`/programme/${REAL_ID}`);
    await moneyReady();

    expect(screen.queryByText('No Milepost programme at this address')).toBeNull();
    expect(screen.getAllByText('Not registry-deployed').length).toBeGreaterThan(0);
  });

  it('does not call a real programme a non-programme because the network failed', async () => {
    registry.is_programme.mockResolvedValue({ result: false });
    programme.get_config.mockRejectedValue(new Error('Failed to fetch'));
    renderProgramme(`/programme/${REAL_ID}`);

    // The page renders, and each panel that failed says so for itself.
    expect((await screen.findAllByText('Could not reach the network.')).length).toBeGreaterThan(0);
    expect(screen.queryByText('No Milepost programme at this address')).toBeNull();
    expect(programme.get_phase).toHaveBeenCalled();
  });

  it('does not call a real programme a non-programme because the registry read failed', async () => {
    registry.is_programme.mockRejectedValue(new Error('Failed to fetch'));
    renderProgramme(`/programme/${REAL_ID}`);
    await moneyReady();

    expect(screen.queryByText('No Milepost programme at this address')).toBeNull();
  });
});

describe('ProgrammeDetail — the description', () => {
  const doc = {
    schema_version: '1.1.0',
    name: 'Riverside horticulture grants',
    description: 'Support for smallholder horticulture in the riverside districts.',
    vertical: 'agriculture',
    contact: { name: 'Amina Okafor', email: 'amina@example.org' },
    labels: [{ address: `GVER${'A'.repeat(52)}`, role: 'verifier', label: 'Riverside extension office' }],
  };

  /** Serve `stored` from the store for any hash, and `byUrl` for pasted addresses. */
  function stubFetch(stored: string | null, byUrl: Record<string, () => Response> = {}) {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith('/api/metadata')) {
        return stored === null ? new Response('{}', { status: 404 }) : new Response(stored, { status: 200 });
      }
      const handler = byUrl[url];
      if (!handler) throw new TypeError('Failed to fetch');
      return handler();
    });
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }

  async function commitTo(document: unknown) {
    const hash = await metadataHash(document);
    programme.get_config.mockImplementation(() => unwrap(makeConfig({ metadata_hash: Buffer.from(hash, 'hex') })));
    return hash;
  }

  it('shows the committed description from the store, once it hashes to the commitment', async () => {
    const hash = await commitTo(doc);
    const fetchMock = stubFetch(canonicalize(doc));
    renderProgramme(`/programme/${REAL_ID}`);
    await hashChecked();

    expect(await screen.findByText(doc.description)).toBeTruthy();
    expect(screen.getByText(/Written by the creator, checked against the hash on the chain/)).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledWith(`/api/metadata?hash=${hash}`);
    expect(screen.getByText('amina@example.org')).toBeTruthy();
    expect(screen.getByText(/1 reviewer and verifier name/)).toBeTruthy();

    // The creator's name for a verifier sits beside its address, and its role is read now.
    fireEvent.click(screen.getByRole('tab', { name: 'Verifiers' }));
    expect(await screen.findByText('Riverside extension office')).toBeTruthy();
    expect(await screen.findByText('Holds the role now')).toBeTruthy();
  });

  it('refuses a stored document that does not match, and shows nothing from it', async () => {
    await commitTo(doc);
    stubFetch(canonicalize({ ...doc, description: 'Someone else’s words.' }));
    renderProgramme(`/programme/${REAL_ID}`);
    await hashChecked();

    expect(await screen.findByText(/Refused: the document doesn’t match/)).toBeTruthy();
    expect(screen.queryByText('Someone else’s words.')).toBeNull();
    expect(screen.queryByText(/Written by the creator/)).toBeNull();
  });

  it('falls back to a pasted address when the store has no document, held to the same check', async () => {
    await commitTo(doc);
    stubFetch(null, {
      'https://example.org/grants.json': () => new Response(JSON.stringify(doc)),
      'https://example.org/changed.json': () => new Response(JSON.stringify({ ...doc, description: 'Changed.' })),
      'https://example.org/broken.json': () => new Response('not json'),
      'https://example.org/down.json': () => new Response('', { status: 500 }),
    });
    renderProgramme(`/programme/${REAL_ID}`);
    await hashChecked();

    expect(await screen.findByText(/has no document for this hash/)).toBeTruthy();
    const field = screen.getByLabelText('Document address');
    const go = (url: string) => {
      fireEvent.change(field, { target: { value: url } });
      fireEvent.click(screen.getByRole('button', { name: 'Fetch and check' }));
    };

    go('https://example.org/grants.json');
    await hashChecked();
    expect(await screen.findByText(/This document hashes to the programme’s commitment/)).toBeTruthy();
    expect(screen.getByText('amina@example.org')).toBeTruthy();

    go('https://example.org/changed.json');
    await hashChecked();
    expect(await screen.findByText(/Refused: the document doesn’t match/)).toBeTruthy();

    go('https://example.org/broken.json');
    expect(await screen.findByText('The document is not valid JSON.', { exact: false })).toBeTruthy();

    go('https://example.org/down.json');
    expect(await screen.findByText(/The server answered 500/)).toBeTruthy();
    expect(screen.getByText(/The programme works without it/)).toBeTruthy();
  });

  it('says plainly when no description was committed', async () => {
    programme.get_config.mockImplementation(() => unwrap(makeConfig({ metadata_hash: Buffer.alloc(32) })));
    renderProgramme(`/programme/${REAL_ID}`);
    expect(await screen.findByText(/No description was committed/)).toBeTruthy();
  });
});

describe('ProgrammeDetail — contract held balance', () => {
  it('shows the live contract balance beside what the counters expect, with no warning when they match', async () => {
    contractBalanceState.data = 80000000000n;
    renderProgramme(`/programme/${REAL_ID}`);
    await moneyReady();

    const rules = screen.getByRole('list', { name: 'Programme rules' });
    expect(within(rules).getByText('Held by the contract')).toBeTruthy();
    expect(within(rules).getByText('8,000.00 XLM')).toBeTruthy();
    expect(within(rules).getByText('Counters expect 8,000.00 XLM.')).toBeTruthy();
    expect(screen.queryByText(/Contract balance mismatch/)).toBeNull();
  });

  it('shows a risk warning naming both figures when the held balance differs beyond dust', async () => {
    contractBalanceState.data = 75000000000n;
    renderProgramme(`/programme/${REAL_ID}`);
    await moneyReady();

    const mismatch = await screen.findByText(/Contract balance mismatch/);
    const alert = mismatch.closest('[role="alert"]');
    expect(alert).toBeTruthy();
    expect(alert?.textContent).toContain('7,500.00 XLM');
    expect(alert?.textContent).toContain('8,000.00 XLM');
  });
});

describe('ProgrammeDetail — the programme asset', () => {
  afterEach(() => {
    tokenNameMock.mockImplementation(async () => ({ result: 'native' }));
  });

  it('names a non-native token beside the amounts', async () => {
    tokenNameMock.mockImplementation(async () => ({ result: `USDC:GB${'B'.repeat(54)}` }));
    renderProgramme(`/programme/${REAL_ID}`);

    expect(await screen.findByText('Budget 7,920.00 USDC')).toBeTruthy();
    const rules = screen.getByRole('list', { name: 'Programme rules' });
    expect(within(rules).getByText('8,000.00 USDC')).toBeTruthy();
    expect(screen.queryByText('Budget 7,920.00 XLM')).toBeNull();
  });

  it('shows figures with no unit while the asset is loading', async () => {
    tokenNameMock.mockImplementation(() => new Promise<{ result: string }>(() => {}));
    renderProgramme(`/programme/${REAL_ID}`);

    expect(await screen.findByText('Budget 7,920.00')).toBeTruthy();
    const funding = screen.getByRole('region', { name: 'Programme funding summary' });
    expect(await within(funding).findByText('8,000')).toBeTruthy();
    expect(within(funding).queryByText('XLM')).toBeNull();
    expect(within(funding).queryByText('USDC')).toBeNull();
    const rules = screen.getByRole('list', { name: 'Programme rules' });
    expect(within(rules).getByText('8,000.00')).toBeTruthy();
  });
});
