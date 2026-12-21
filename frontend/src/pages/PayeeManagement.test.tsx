import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ResolvedMetadata } from '../lib/metadata';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import {
  bulkBatchDone,
  bulkBatchFailed,
  bulkBatchStart,
  bulkCheckSummary,
  chunkAddresses,
  classifyBulkAddresses,
  countBulkAddresses,
  parseAndDedupe,
  parseBulkAddresses,
  PAYEE_ADDRESS,
} from './payeeBulk';
import { MAX_CONCURRENT } from '../lib/programmeReads';
import { PayeeManagement } from './PayeeManagement';

// Issue #340 — bulk verify/remove. Pure-function tests cover the parsing,
// classification and batching logic directly; the component test covers the
// end-to-end paste -> check -> send flow through the real UI.
// Issue #482 — the same flow, asserting that every batch is announced once
// through the shared announcer and that a failure is announced as an alert
// carrying how much of the run landed.

const VALID_A = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const VALID_B = 'GBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB';
const VALID_C = 'GCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC';
// A contract payee (multisig or escrow): `C…`, same 56-character shape.
const CONTRACT_PAYEE = `C${'D'.repeat(55)}`;

describe('parseBulkAddresses', () => {
  it('splits on newlines, trims, and drops blank lines', () => {
    expect(parseBulkAddresses(`  ${VALID_A}  \n\n${VALID_B}\r\n\n`)).toEqual([VALID_A, VALID_B]);
  });

  it('returns an empty array for blank input', () => {
    expect(parseBulkAddresses('   \n  \n')).toEqual([]);
  });
});

describe('parseAndDedupe', () => {
  it('marks a malformed address invalid', () => {
    expect(parseAndDedupe('not-an-address')).toEqual([{ address: 'not-an-address', status: 'invalid' }]);
  });

  it('marks a repeated valid address duplicate on its second occurrence', () => {
    const result = parseAndDedupe(`${VALID_A}\n${VALID_A}`);
    expect(result).toEqual([
      { address: VALID_A, status: 'eligible' },
      { address: VALID_A, status: 'duplicate' },
    ]);
  });

  it('leaves a syntactically valid, non-duplicate address eligible pending the on-chain check', () => {
    expect(parseAndDedupe(VALID_A)).toEqual([{ address: VALID_A, status: 'eligible' }]);
  });
});

describe('classifyBulkAddresses', () => {
  it('skips an address already verified, in verify mode', async () => {
    const isPayee = vi.fn(async (address: string) => address === VALID_A);
    const result = await classifyBulkAddresses(`${VALID_A}\n${VALID_B}`, 'verify', isPayee);
    expect(result).toEqual([
      { address: VALID_A, status: 'already-verified' },
      { address: VALID_B, status: 'eligible' },
    ]);
  });

  it('skips an address not currently verified, in remove mode', async () => {
    const isPayee = vi.fn(async (address: string) => address === VALID_A);
    const result = await classifyBulkAddresses(`${VALID_A}\n${VALID_B}`, 'remove', isPayee);
    expect(result).toEqual([
      { address: VALID_A, status: 'eligible' },
      { address: VALID_B, status: 'not-verified' },
    ]);
  });

  it('never calls the on-chain check for invalid or duplicate addresses', async () => {
    const isPayee = vi.fn(async () => false);
    await classifyBulkAddresses(`bad-address\n${VALID_A}\n${VALID_A}`, 'verify', isPayee);
    expect(isPayee).toHaveBeenCalledTimes(1);
    expect(isPayee).toHaveBeenCalledWith(VALID_A);
  });

  it('marks a failed on-chain read as unchecked, in either mode, rather than guessing', async () => {
    const isPayee = vi.fn(async () => {
      throw new Error('rpc down');
    });
    expect(await classifyBulkAddresses(VALID_A, 'verify', isPayee)).toEqual([
      { address: VALID_A, status: 'unchecked' },
    ]);
    expect(await classifyBulkAddresses(VALID_A, 'remove', isPayee)).toEqual([
      { address: VALID_A, status: 'unchecked' },
    ]);
  });

  it('keeps the rest of the list classified when only some reads fail', async () => {
    const isPayee = vi.fn(async (address: string) => {
      if (address === VALID_B) throw new Error('rate limited');
      return address === VALID_A;
    });
    const result = await classifyBulkAddresses(`${VALID_A}\n${VALID_B}\n${VALID_C}`, 'verify', isPayee);
    expect(result.map((entry) => entry.status)).toEqual(['already-verified', 'unchecked', 'eligible']);
  });

  it('never has more than four reads in flight, and still checks every address', async () => {
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
    const addresses = Array.from({ length: 20 }, (_, i) => `G${alphabet[i]}${'A'.repeat(54)}`);
    let inFlight = 0;
    let peak = 0;
    const isPayee = vi.fn(async () => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 1));
      inFlight -= 1;
      return false;
    });
    const result = await classifyBulkAddresses(addresses.join('\n'), 'verify', isPayee);
    expect(MAX_CONCURRENT).toBe(4);
    expect(peak).toBe(4);
    expect(isPayee).toHaveBeenCalledTimes(20);
    expect(result.map((entry) => entry.address)).toEqual(addresses);
    expect(result.every((entry) => entry.status === 'eligible')).toBe(true);
  });
});

describe('payee address shape', () => {
  it('accepts an account (G…) or a contract (C…) address', () => {
    expect(PAYEE_ADDRESS.test(VALID_A)).toBe(true);
    expect(PAYEE_ADDRESS.test(CONTRACT_PAYEE)).toBe(true);
  });

  it('still refuses anything else', () => {
    for (const bad of ['', 'not-valid', `S${'A'.repeat(55)}`, `C${'A'.repeat(54)}`, `C${'A'.repeat(56)}`, `C${'a'.repeat(55)}`, `C${'1'.repeat(55)}`]) {
      expect(PAYEE_ADDRESS.test(bad)).toBe(false);
    }
  });

  it('classifies a contract address as eligible in a bulk list', () => {
    expect(parseAndDedupe(`${CONTRACT_PAYEE}\n${CONTRACT_PAYEE}`)).toEqual([
      { address: CONTRACT_PAYEE, status: 'eligible' },
      { address: CONTRACT_PAYEE, status: 'duplicate' },
    ]);
  });
});

describe('chunkAddresses', () => {
  it('does not split a batch at or under the limit', () => {
    expect(chunkAddresses([VALID_A, VALID_B], 50)).toEqual([[VALID_A, VALID_B]]);
  });

  it('splits a batch larger than the limit, in order, with nothing dropped', () => {
    const addresses = Array.from({ length: 5 }, (_, i) => `addr-${i}`);
    expect(chunkAddresses(addresses, 2)).toEqual([
      ['addr-0', 'addr-1'],
      ['addr-2', 'addr-3'],
      ['addr-4'],
    ]);
  });

  it('returns an empty array for no addresses', () => {
    expect(chunkAddresses([], 50)).toEqual([]);
  });
});

// --- Issue #482: the sentences a run announces -----------------------------

describe('countBulkAddresses', () => {
  it('tallies each status, treating both skip reasons as skipped', () => {
    const results = [
      { address: VALID_A, status: 'eligible' as const },
      { address: VALID_B, status: 'invalid' as const },
      { address: VALID_C, status: 'duplicate' as const },
      { address: 'GSKIP', status: 'already-verified' as const },
      { address: 'GSKIP2', status: 'not-verified' as const },
      { address: 'GUNCHECKED', status: 'unchecked' as const },
    ];
    expect(countBulkAddresses(results)).toEqual({ eligible: 1, invalid: 1, duplicate: 1, skipped: 2, unchecked: 1 });
  });

  it('returns zeroes for nothing yet', () => {
    expect(countBulkAddresses(null)).toEqual({ eligible: 0, invalid: 0, duplicate: 0, skipped: 0, unchecked: 0 });
  });
});

describe('bulkCheckSummary', () => {
  const counts = { eligible: 60, invalid: 1, duplicate: 2, skipped: 3, unchecked: 0 };

  it('lists what was found and how it will be sent', () => {
    expect(bulkCheckSummary(counts, 'verify', 2)).toBe(
      '60 to verify, 1 invalid, 2 duplicate, 3 already verified — sent as 2 batches of up to 50.',
    );
  });

  it('says how many could not be checked', () => {
    expect(bulkCheckSummary({ ...counts, unchecked: 4 }, 'verify', 1)).toContain('4 couldn’t check');
  });

  it('mentions batches only when there is more than one', () => {
    expect(bulkCheckSummary({ ...counts, invalid: 0, duplicate: 0, skipped: 0 }, 'remove', 1)).toBe(
      '60 to remove.',
    );
  });

  it('says "already unverified" when removing', () => {
    expect(bulkCheckSummary(counts, 'remove', 1)).toBe('60 to remove, 1 invalid, 2 duplicate, 3 already unverified.');
  });
});

describe('bulk batch announcements', () => {
  it('names the batch, its position and its size when it starts', () => {
    expect(bulkBatchStart(1, 2, 50, 'verify')).toBe('Sending batch 1 of 2: 50 payees to verify…');
    expect(bulkBatchStart(2, 3, 10, 'remove')).toBe('Sending batch 2 of 3: 10 payees to remove…');
  });

  it('reports what a confirmed batch moved', () => {
    expect(bulkBatchDone(1, 2, 50, 'verify')).toBe('Batch 1 of 2 confirmed: 50 payees verified.');
    expect(bulkBatchDone(3, 3, 7, 'remove')).toBe('Batch 3 of 3 confirmed: 7 payees removed.');
  });

  it('carries how many succeeded into the failure message', () => {
    expect(bulkBatchFailed(2, 3, 50, 110, 'verify')).toBe(
      'Batch 2 of 3 failed. 50 of 110 payees verified before it failed; the rest were not sent.',
    );
  });

  it('appends the explained reason when there is one', () => {
    expect(bulkBatchFailed(1, 1, 0, 10, 'remove', 'Could not reach the network.')).toContain(
      '0 of 10 payees removed before it failed',
    );
    expect(bulkBatchFailed(1, 1, 0, 10, 'remove', 'Could not reach the network.')).toMatch(
      /Could not reach the network\.$/,
    );
  });
});

// --- Component: the end-to-end bulk flow ----------------------------------

const CREATOR = 'GCREATOREXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPX';
const PROGRAMME_ID = `C${'A'.repeat(55)}`;

const mocks = vi.hoisted(() => ({
  address: null as string | null,
  announce: vi.fn(),
  metadata: {
    status: 'ok' as const,
    doc: {
      schema_version: '1.1.0',
      name: 'Clinic grants',
      description: 'Clinic stipends',
      vertical: 'health',
      contact: { name: 'Kano', email: 'kano@example.org' },
      labels: [
        { address: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', role: 'payee', label: 'St Jude Hospital' },
        { address: 'GBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB', role: 'payee', label: 'City Clinic' },
        { address: 'GCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC', role: 'reviewer', label: 'Reviewer Account' },
      ],
    },
  } as ResolvedMetadata | null,
}));

vi.mock('../hooks/useProgrammeMetadata', () => ({
  useProgrammeMetadata: () => mocks.metadata,
}));

vi.mock('../context/useWallet', () => ({
  useWallet: () => ({
    address: mocks.address,
    status: mocks.address ? 'connected' : 'disconnected',
    connect: vi.fn(),
    signTransaction: vi.fn().mockResolvedValue({ signedTxXdr: '', signerAddress: mocks.address }),
  }),
}));

// The shared announcer is how batch progress reaches a screen reader (#482),
// so the component tests assert on what it was told rather than on a live
// region rendered per page (which the brief forbids).
vi.mock('../context/useAnnouncer', () => ({
  useAnnouncer: () => mocks.announce,
}));

function unwrap<T>(value: T) {
  return Promise.resolve({ result: { unwrap: () => value } });
}

function sendable<T>(result: T) {
  return Promise.resolve({ signAndSend: vi.fn().mockResolvedValue({ result }) });
}

function makeProgramme() {
  return {
    get_config: vi.fn(() => unwrap({ creator: CREATOR, metadata_hash: new Uint8Array(32) })),
    is_payee: vi.fn(async ({ payee }: { payee: string }) => ({ result: payee === VALID_C })),
    allow_payees: vi.fn<(args: { payees: string[] }) => ReturnType<typeof sendable>>(() => sendable(undefined)),
    deny_payees: vi.fn<(args: { payees: string[] }) => ReturnType<typeof sendable>>(() => sendable(undefined)),
    allow_payee: vi.fn(() => sendable(undefined)),
    deny_payee: vi.fn(() => sendable(undefined)),
  };
}

let programme = makeProgramme();

vi.mock('../context/useSoroban', () => ({
  useSoroban: () => ({
    programmeAt: () => programme,
    registry: { is_programme: vi.fn(async () => ({ result: true })) },
  }),
}));

vi.mock('../fixtures/payeeFixtures', () => ({
  FIXTURE_PAYEES: {
    CBJWECZ3EUVNAE73YIMT2KWWNRHRF7NNWVKOLQRVOHSKYRYE32XBRPW7: [
      { address: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', label: 'Sample Payee Clinic' },
    ],
    CD6X33SKLUEMANS67ID3LJL572FFGERMMJCIFRW7P7EKZQLH35XT67C6: [
      { address: 'GBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB', label: 'Real Programme Fixture' },
    ],
  },
}));

async function renderPage() {
  const view = render(
    <MemoryRouter initialEntries={[`/admin/payees?programme=${PROGRAMME_ID}`]}>
      <PayeeManagement />
    </MemoryRouter>,
  );
  await screen.findByLabelText('Payee addresses');
  return view;
}

describe('PayeeManagement bulk verify/remove', () => {
  beforeEach(() => {
    mocks.address = CREATOR;
    programme = makeProgramme();
    mocks.announce.mockClear();
    window.localStorage.clear();
  });

  it('starts empty when the URL does not name a programme', () => {
    mocks.address = CREATOR;
    render(
      <MemoryRouter initialEntries={['/admin/payees']}>
        <PayeeManagement />
      </MemoryRouter>,
    );
    expect((screen.getByLabelText('Programme address') as HTMLInputElement).value).toBe('');
    expect(screen.getByText('Choose a programme')).toBeTruthy();
    expect(programme.get_config).not.toHaveBeenCalled();
  });

  it('takes the programme from the URL', async () => {
    await renderPage();
    expect((screen.getByLabelText('Programme address') as HTMLInputElement).value).toBe(
      PROGRAMME_ID,
    );
  });

  it('checks pasted addresses and shows one classified per line', async () => {
    await renderPage();
    const textarea = screen.getByLabelText('Payee addresses');
    fireEvent.change(textarea, { target: { value: `${VALID_A}\n${VALID_C}\nnot-valid` } });
    fireEvent.click(screen.getByRole('button', { name: 'Check addresses' }));

    await screen.findByText('Will be verified');
    expect(screen.getByText('Already verified — skipped')).toBeTruthy();
    expect(screen.getByText('Not a valid address')).toBeTruthy();
    expect(screen.getByText(/1 to verify, 1 invalid, 1 already verified/)).toBeTruthy();
  });

  it('verifies a contract address in a bulk list', async () => {
    await renderPage();
    fireEvent.change(screen.getByLabelText('Payee addresses'), { target: { value: `${CONTRACT_PAYEE}\nnot-valid` } });
    fireEvent.click(screen.getByRole('button', { name: 'Check addresses' }));
    await screen.findByText('Will be verified');
    expect(screen.getByText('Not a valid address')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Verify 1 payee' }));
    await waitFor(() => expect(programme.allow_payees).toHaveBeenCalledWith({ payees: [CONTRACT_PAYEE] }));
  }, 15000);

  it('removes a contract address in a bulk list', async () => {
    programme.is_payee.mockResolvedValue({ result: true });
    await renderPage();
    fireEvent.click(screen.getByRole('radio', { name: /Remove/ }));
    fireEvent.change(screen.getByLabelText('Payee addresses'), { target: { value: CONTRACT_PAYEE } });
    fireEvent.click(screen.getByRole('button', { name: 'Check addresses' }));
    await screen.findByText('Will be removed');

    fireEvent.click(screen.getByRole('button', { name: 'Remove 1 payee' }));
    await waitFor(() => expect(programme.deny_payees).toHaveBeenCalledWith({ payees: [CONTRACT_PAYEE] }));
  }, 15000);

  it('shows a failed read as couldn’t check, not as verified or unverified, and does not send it', async () => {
    programme.is_payee.mockImplementation(async ({ payee }: { payee: string }) => {
      if (payee === VALID_B) throw new Error('rate limited');
      return { result: payee === VALID_C };
    });
    await renderPage();
    fireEvent.change(screen.getByLabelText('Payee addresses'), {
      target: { value: `${VALID_A}\n${VALID_B}\n${VALID_C}` },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Check addresses' }));

    await screen.findByText('Couldn’t check — not sent');
    expect(screen.getByText('Will be verified')).toBeTruthy();
    expect(screen.getByText('Already verified — skipped')).toBeTruthy();
    expect(screen.queryByText('Not currently verified — skipped')).toBeNull();
    expect(screen.getByText(/1 to verify, 1 already verified, 1 couldn’t check/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Verify 1 payee' })).toBeTruthy();
  });

  it('checks a long list at most four reads at a time', async () => {
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
    const many = Array.from({ length: 12 }, (_, i) => `G${alphabet[i]}${'A'.repeat(54)}`);
    let inFlight = 0;
    let peak = 0;
    programme.is_payee.mockImplementation(async () => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 1));
      inFlight -= 1;
      return { result: false };
    });
    await renderPage();
    fireEvent.change(screen.getByLabelText('Payee addresses'), { target: { value: many.join('\n') } });
    programme.is_payee.mockClear();
    peak = 0;
    fireEvent.click(screen.getByRole('button', { name: 'Check addresses' }));
    await screen.findByText('12 to verify.');
    expect(programme.is_payee).toHaveBeenCalledTimes(12);
    expect(peak).toBeLessThanOrEqual(MAX_CONCURRENT);
  });

  it('sends only the eligible addresses via allow_payees, then clears the form', async () => {
    await renderPage();
    fireEvent.change(screen.getByLabelText('Payee addresses'), {
      target: { value: `${VALID_A}\n${VALID_C}` },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Check addresses' }));
    await screen.findByText('Will be verified');

    fireEvent.click(screen.getByRole('button', { name: 'Verify 1 payee' }));

    await waitFor(() => expect(programme.allow_payees).toHaveBeenCalledWith({ payees: [VALID_A] }));
    await waitFor(() => expect((screen.getByLabelText('Payee addresses') as HTMLTextAreaElement).value).toBe(''));
  }, 15000);

  it('switches to remove mode and calls deny_payees', async () => {
    await renderPage();
    fireEvent.click(screen.getByRole('radio', { name: /Remove/ }));
    fireEvent.change(screen.getByLabelText('Payee addresses'), { target: { value: VALID_C } });
    fireEvent.click(screen.getByRole('button', { name: 'Check addresses' }));
    await screen.findByText('Will be removed');

    fireEvent.click(screen.getByRole('button', { name: 'Remove 1 payee' }));
    await waitFor(() => expect(programme.deny_payees).toHaveBeenCalledWith({ payees: [VALID_C] }));
  });

  it('splits more than the batch limit into multiple calls', async () => {
    programme.is_payee.mockResolvedValue({ result: false });
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
    const many = Array.from({ length: 60 }, (_, i) =>
      ('G' + alphabet[i % 32] + alphabet[Math.floor(i / 32) % 32] + 'A'.repeat(53)).slice(0, 56),
    );
    await renderPage();
    fireEvent.change(screen.getByLabelText('Payee addresses'), { target: { value: many.join('\n') } });
    fireEvent.click(screen.getByRole('button', { name: 'Check addresses' }));
    await screen.findByText(/sent as 2 batches/);

    fireEvent.click(screen.getByRole('button', { name: 'Verify 60 payees' }));
    await waitFor(() => expect(programme.allow_payees).toHaveBeenCalledTimes(2));
    expect(programme.allow_payees.mock.calls[0][0].payees).toHaveLength(50);
    expect(programme.allow_payees.mock.calls[1][0].payees).toHaveLength(10);
  }, 15000);

  it('disables the send button when nothing is eligible', async () => {
    await renderPage();
    fireEvent.change(screen.getByLabelText('Payee addresses'), { target: { value: 'not-valid' } });
    fireEvent.click(screen.getByRole('button', { name: 'Check addresses' }));
    await screen.findByText('Not a valid address');
    expect(screen.getByRole('button', { name: 'Verify 0 payees' }).hasAttribute('disabled')).toBe(true);
  });

  it('hides bulk controls behind the creator gate for a non-creator wallet', async () => {
    mocks.address = 'GNOTCREATOREXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLEEXA';
    await renderPage();
    expect((await screen.findAllByText(/Only the programme.s creator can verify or remove payees/)).length).toBeGreaterThan(0);
    fireEvent.change(screen.getByLabelText('Payee addresses'), { target: { value: VALID_A } });
    fireEvent.click(screen.getByRole('button', { name: 'Check addresses' }));
    await screen.findByText('Will be verified');
    expect(screen.getByRole('button', { name: 'Verify 1 payee' }).hasAttribute('disabled')).toBe(true);
  });

  // --- Issue #482: every batch is announced ---------------------------------

  /** 60 syntactically valid, distinct addresses — two batches of 50 + 10. */
  const manyAddresses = (count: number) => {
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
    return Array.from({ length: count }, (_, i) =>
      ('G' + alphabet[i % 32] + alphabet[Math.floor(i / 32) % 32] + 'A'.repeat(53)).slice(0, 56),
    );
  };

  async function pasteAndCheck(count: number) {
    await renderPage();
    fireEvent.change(screen.getByLabelText('Payee addresses'), {
      target: { value: manyAddresses(count).join('\n') },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Check addresses' }));
    await screen.findByText(/sent as 2 batches/);
  }

  it('announces each batch start and result exactly once', async () => {
    programme.is_payee.mockResolvedValue({ result: false });
    await pasteAndCheck(60);

    // The pasted list is not a live region, so nothing is read back twice.
    expect(document.querySelector('.payee-mgmt__bulk-results[aria-live]')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Verify 60 payees' }));
    await waitFor(
      () => expect(mocks.announce).toHaveBeenCalledWith(expect.stringContaining('Batch 2 of 2 confirmed')),
      { timeout: 15000 },
    );

    const said = mocks.announce.mock.calls.map((call) => String(call[0]));
    for (const once of [
      'Sending batch 1 of 2',
      'Batch 1 of 2 confirmed',
      'Sending batch 2 of 2',
      'Batch 2 of 2 confirmed',
    ]) {
      expect(said.filter((text) => text.includes(once))).toHaveLength(1);
    }
    // A run that lands is polite throughout — alerts are for failures only.
    expect(mocks.announce.mock.calls.filter((call) => call[1] === 'alert')).toHaveLength(0);
  }, 15000);

  it('announces a failed batch as an alert, with how many succeeded', async () => {
    programme.is_payee.mockResolvedValue({ result: false });
    programme.allow_payees
      .mockImplementationOnce(() => sendable(undefined))
      .mockImplementationOnce(() => Promise.reject(new Error('network timeout')));
    await pasteAndCheck(60);

    fireEvent.click(screen.getByRole('button', { name: 'Verify 60 payees' }));

    await waitFor(
      () =>
        expect(mocks.announce).toHaveBeenCalledWith(
          expect.stringContaining('Batch 2 of 2 failed'),
          'alert',
        ),
      { timeout: 15000 },
    );

    const failure = mocks.announce.mock.calls.find((call) =>
      String(call[0]).includes('Batch 2 of 2 failed'),
    )!;
    expect(failure[1]).toBe('alert');
    expect(failure[0]).toContain('50 of 60 payees verified');
    // Exactly one assertive announcement for the whole run.
    expect(mocks.announce.mock.calls.filter((call) => call[1] === 'alert')).toHaveLength(1);

    // The failure is still shown on screen — through explain(), visually only.
    expect(await screen.findByText('Could not reach the network.')).toBeTruthy();
    expect(document.querySelector('.payee-mgmt__bulk-progress')).not.toBeNull();
    expect(document.querySelector('.payee-mgmt__bulk-progress[role="status"]')).toBeNull();
    expect(document.querySelector('.payee-mgmt__bulk-results[aria-live]')).toBeNull();
  }, 15000);

  it('stops on the failing batch in a multi-batch run without sending later batches or clearing the list', async () => {
    programme.is_payee.mockResolvedValue({ result: false });
    programme.allow_payees
      .mockImplementationOnce(() => sendable(undefined))
      .mockImplementationOnce(() => Promise.reject(new Error('network timeout')))
      .mockImplementationOnce(() => sendable(undefined));
    await renderPage();
    fireEvent.change(screen.getByLabelText('Payee addresses'), {
      target: { value: manyAddresses(110).join('\n') },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Check addresses' }));
    await screen.findByText(/sent as 3 batches/);

    fireEvent.click(screen.getByRole('button', { name: 'Verify 110 payees' }));

    await waitFor(
      () =>
        expect(mocks.announce).toHaveBeenCalledWith(
          expect.stringContaining('Batch 2 of 3 failed. 50 of 110 payees verified before it failed'),
          'alert',
        ),
      { timeout: 15000 },
    );

    expect(programme.allow_payees).toHaveBeenCalledTimes(2);
    expect(screen.getByText(/Sending batch 2 of 3 \(1 done\)/)).toBeTruthy();
    expect((screen.getByLabelText('Payee addresses') as HTMLTextAreaElement).value).not.toBe('');
  }, 15000);

  it('announces 0 succeeded when the first batch fails in remove mode and skips the second batch', async () => {
    programme.is_payee.mockResolvedValue({ result: true });
    programme.deny_payees
      .mockImplementationOnce(() => Promise.reject(new Error('network timeout')))
      .mockImplementationOnce(() => sendable(undefined));
    await renderPage();
    fireEvent.click(screen.getByRole('radio', { name: /Remove/ }));
    fireEvent.change(screen.getByLabelText('Payee addresses'), {
      target: { value: manyAddresses(60).join('\n') },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Check addresses' }));
    await screen.findByText(/sent as 2 batches/);

    fireEvent.click(screen.getByRole('button', { name: 'Remove 60 payees' }));

    await waitFor(
      () =>
        expect(mocks.announce).toHaveBeenCalledWith(
          expect.stringContaining('Batch 1 of 2 failed. 0 of 60 payees removed before it failed'),
          'alert',
        ),
      { timeout: 15000 },
    );
    expect(programme.deny_payees).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/Sending batch 1 of 2/)).toBeTruthy();
  }, 15000);
});

describe('Issue #439 - Real vs Sample programmes payee management', () => {
  beforeEach(() => {
    mocks.address = CREATOR;
    programme = makeProgramme();
    window.localStorage.clear();
  });

  it('shows no fixture payees on real programmes and checks any address with is_payee', async () => {
    await renderPage();

    // Must not show invented fixture payees
    expect(screen.queryByText('Real Programme Fixture')).toBeNull();
    expect(screen.getByText(/Payees you verify or remove here are listed for this tab/)).toBeDefined();

    // Check single address
    const checkInput = screen.getByLabelText('Check payee address');
    fireEvent.change(checkInput, { target: { value: VALID_C } });
    fireEvent.click(screen.getByRole('button', { name: 'Check address' }));

    await waitFor(() => {
      expect(programme.is_payee).toHaveBeenCalledWith({ payee: VALID_C });
    });
    expect(screen.getByText('Verified on-chain')).toBeDefined();
  });

  it('verifies a contract address singly, and refuses a malformed one', async () => {
    await renderPage();
    const form = screen.getByRole('button', { name: 'Verify payee' }).closest('form')!;

    fireEvent.change(screen.getByLabelText('Payee address'), { target: { value: `C${'D'.repeat(54)}` } });
    expect((screen.getByRole('button', { name: 'Verify payee' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.submit(form);
    expect(await screen.findByText('Enter a valid account (G…) or contract (C…) address.')).toBeTruthy();
    expect(programme.allow_payee).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('Payee address'), { target: { value: CONTRACT_PAYEE } });
    fireEvent.submit(form);
    await waitFor(() => expect(programme.allow_payee).toHaveBeenCalledWith({ payee: CONTRACT_PAYEE }));
  });

  it('removes a verified contract payee singly', async () => {
    const before = mocks.metadata;
    mocks.metadata = {
      status: 'ok',
      doc: {
        ...(before as Extract<ResolvedMetadata, { status: 'ok' }>).doc,
        labels: [{ address: CONTRACT_PAYEE, role: 'payee', label: 'Escrow contract' }],
      },
    } as ResolvedMetadata;
    programme.is_payee.mockResolvedValue({ result: true });
    try {
      await renderPage();
      fireEvent.click(await screen.findByRole('button', { name: 'Remove' }));
      await waitFor(() => expect(programme.deny_payee).toHaveBeenCalledWith({ payee: CONTRACT_PAYEE }));
    } finally {
      mocks.metadata = before;
    }
  });

  it('checks a contract address on chain', async () => {
    programme.is_payee.mockResolvedValue({ result: true });
    await renderPage();
    fireEvent.change(screen.getByLabelText('Check payee address'), { target: { value: CONTRACT_PAYEE } });
    fireEvent.click(screen.getByRole('button', { name: 'Check address' }));
    await waitFor(() => expect(programme.is_payee).toHaveBeenCalledWith({ payee: CONTRACT_PAYEE }));
    expect(await screen.findByText('Verified on-chain')).toBeDefined();
  });

  it('labels addresses added or removed this session as session-only', async () => {
    await renderPage();

    // Add address in this session
    fireEvent.change(screen.getByLabelText('Payee address'), { target: { value: VALID_A } });
    fireEvent.change(screen.getByLabelText('Label'), { target: { value: 'Session Clinic' } });
    const verifyButton = screen.getByRole('button', { name: 'Verify payee' });
    fireEvent.submit(verifyButton.closest('form')!);

    await waitFor(() => {
      expect(programme.allow_payee).toHaveBeenCalledWith({ payee: VALID_A });
    });

    fireEvent.click(await screen.findByRole('button', { name: 'Sign and send' }));

    await waitFor(() => {
      expect(screen.getByText('Session Clinic')).toBeDefined();
      expect(screen.getByText('Session-only')).toBeDefined();
    });
  });

  it('shows fixture payees with sample data tag on a sample programme', async () => {
    await renderPage();

    const progInput = screen.getByLabelText('Programme address');
    fireEvent.change(progInput, { target: { value: 'CBJWECZ3EUVNAE73YIMT2KWWNRHRF7NNWVKOLQRVOHSKYRYE32XBRPW7' } });
    fireEvent.click(screen.getByRole('button', { name: 'Look up' }));

    await waitFor(() => {
      expect(screen.getByText('Sample Payee Clinic')).toBeDefined();
      expect(screen.getByText('Sample data')).toBeDefined();
    });
  });

  describe('creator payee names (Issue #632)', () => {
    it('shows creator payee names beside addresses with on-chain verification status', async () => {
      // VALID_C is verified; VALID_A is verified; VALID_B is not verified
      programme.is_payee.mockImplementation(async ({ payee }: { payee: string }) => ({
        result: payee === VALID_A,
      }));

      await renderPage();

      await waitFor(() => {
        expect(screen.getByText('Named by the creator')).toBeDefined();
      });

      // VALID_A is named and verified
      expect(screen.getByText('St Jude Hospital')).toBeDefined();
      expect(screen.getByText('Verified payee')).toBeDefined();

      // VALID_B is named but not verified, says so in words
      expect(screen.getByText('City Clinic')).toBeDefined();
      expect(screen.getByText('Not a verified payee')).toBeDefined();

      // VALID_C has role reviewer, so it is ignored and not listed under named payees
      expect(screen.queryByText('Reviewer Account')).toBeNull();
    });

    it('shows creator name beside address in check address result and ignores other roles', async () => {
      programme.is_payee.mockImplementation(async ({ payee }: { payee: string }) => ({
        result: payee === VALID_A,
      }));

      await renderPage();

      const input = screen.getByLabelText('Check payee address');
      // Check VALID_A (named payee)
      fireEvent.change(input, { target: { value: VALID_A } });
      fireEvent.click(screen.getByRole('button', { name: 'Check address' }));

      // The creator's list also names payees, so read the check result alone.
      const result = () => document.querySelector('.payee-mgmt__check-result') as HTMLElement;
      await waitFor(() => {
        expect(within(result()).getByText('St Jude Hospital')).toBeDefined();
        expect(within(result()).getByText('Verified on-chain')).toBeDefined();
      });

      // Check VALID_B (named but not verified)
      fireEvent.change(input, { target: { value: VALID_B } });
      fireEvent.click(screen.getByRole('button', { name: 'Check address' }));

      await waitFor(() => {
        expect(within(result()).getByText('City Clinic')).toBeDefined();
        expect(within(result()).getByText('Not a verified payee')).toBeDefined();
      });

      // Check unnamed address
      const UNNAMED = 'GD6X33SKLUEMANS67ID3LJL572FFGERMMJCIFRW7P7EKZQLH35XT67C6';
      fireEvent.change(input, { target: { value: UNNAMED } });
      fireEvent.click(screen.getByRole('button', { name: 'Check address' }));

      await waitFor(() => {
        expect(within(result()).getByText('Not a verified payee')).toBeDefined();
        expect(within(result()).queryByText('St Jude Hospital')).toBeNull();
        expect(within(result()).queryByText('City Clinic')).toBeNull();
      });
    });

    it('does not display creator names when metadata is unavailable or loading', async () => {
      mocks.metadata = { status: 'unavailable', reason: 'failed' };
      await renderPage();

      expect(screen.queryByText('Named by the creator')).toBeNull();
      expect(screen.queryByText('St Jude Hospital')).toBeNull();
    });
  });
});
