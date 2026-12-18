import { describe, expect, it, vi, beforeEach } from 'vitest';
import { Address, nativeToScVal, xdr, type rpc } from '@milepost/program';
import { activitySentence, readProgrammeActivity, type ActivityItem } from './programmeActivity';

// Nothing touches the network: `readRecentEvents` (which would call the RPC) is
// faked, while the decoding this module owns — turning event topics and values
// into ActivityItems — runs for real against SDK-built fixtures.
const readRecentEventsMock = vi.hoisted(() => vi.fn());

vi.mock('./contractEvents', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./contractEvents')>();
  return { ...actual, readRecentEvents: readRecentEventsMock };
});

const ADDRESS = 'GCFIRY65OQE7DFP5KLNS2PF2LVZMUZYJX4OZIEQ36N2IQANUB5XVYOJR';
const PROGRAMME = `C${'A'.repeat(55)}`;

const server = {} as Parameters<typeof readProgrammeActivity>[0];

/** An event shaped like the RPC returns them: a symbol topic plus a value map. */
function event(kind: string, value: unknown, ledger: number): rpc.Api.EventResponse {
  return {
    ledger,
    ledgerClosedAt: `2026-01-01T00:00:${String(ledger % 60).padStart(2, '0')}Z`,
    topic: [xdr.ScVal.scvSymbol(kind)],
    value: nativeToScVal(value),
  } as unknown as rpc.Api.EventResponse;
}

function resolve(events: rpc.Api.EventResponse[], overrides: { truncated?: boolean } = {}) {
  readRecentEventsMock.mockResolvedValue({
    events,
    window: { fromLedger: 1_000, toLedger: 2_000 },
    truncated: overrides.truncated ?? false,
  });
}

const item = (kind: ActivityItem['kind'], overrides: Partial<ActivityItem> = {}): ActivityItem => ({
  kind,
  ledger: 1,
  closedAt: '2026-01-01T00:00:00Z',
  actor: null,
  amount: null,
  detail: null,
  ...overrides,
});

const AMOUNT = 12_345_678n; // 1.23 units

describe('readProgrammeActivity', () => {
  beforeEach(() => {
    readRecentEventsMock.mockReset();
  });

  it('decodes every event kind the panel handles', async () => {
    const fields: Array<[string, Record<string, unknown>]> = [
      ['contrib', { contributor: new Address(ADDRESS), amount: 100n }],
      ['applied', { applicant: new Address(ADDRESS), requested: 100n }],
      ['reviewed', { reviewer: new Address(ADDRESS), application_id: 3, approved_amount: 100n }],
      ['vote_amended', { reviewer: new Address(ADDRESS), application_id: 3, new_amount: 100n }],
      ['awarded', { recipient: new Address(ADDRESS), amount: 100n, mode: 1 }],
      ['released', { tranche_id: 4, amount: 100n }],
      ['released_batch', { count: 2 }],
      ['refunded', { contributor: new Address(ADDRESS), amount: 100n }],
      ['swept', { amount: 100n }],
      ['allocd', { recipient: new Address(ADDRESS), award_id: 7, payee: new Address(ADDRESS), amount: 100n }],
      ['directd', { award_id: 8, payee: new Address(ADDRESS), amount: 100n }],
      ['cancelled', {}],
      ['paused', {}],
      ['unpaused', {}],
      ['deadline', { new_deadline: 4102444800 }],
      ['kept', { award_id: 7 }],
      ['withdrawn', { amount: 100n }],
    ];
    resolve(fields.map(([kind, value], i) => event(kind, value, fields.length - i)));

    const read = await readProgrammeActivity(server, PROGRAMME);

    expect(read.items.map((i) => i.kind)).toEqual(fields.map(([kind]) => kind));
    expect(read.truncated).toBe(false);
    expect(read.window).toEqual({ fromLedger: 1_000, toLedger: 2_000 });

    const contrib = read.items.find((i) => i.kind === 'contrib')!;
    expect(contrib.actor).toBe(ADDRESS);
    expect(contrib.amount).toBe(100n);

    const awarded = read.items.find((i) => i.kind === 'awarded')!;
    expect(awarded.detail).toBe('payment mode Allocated');

    const reviewed = read.items.find((i) => i.kind === 'reviewed')!;
    expect(reviewed.detail).toBe('application 3');

    const batch = read.items.find((i) => i.kind === 'released_batch')!;
    expect(batch.detail).toBe('2 tranches');
    expect(batch.actor).toBeNull();
  });

  it('returns items newest first', async () => {
    resolve([
      event('contrib', { contributor: new Address(ADDRESS), amount: 100n }, 100),
      event('swept', { amount: 100n }, 300),
      event('paused', {}, 200),
    ]);

    const read = await readProgrammeActivity(server, PROGRAMME);
    expect(read.items.map((i) => i.ledger)).toEqual([300, 200, 100]);
  });

  it('skips events with an unknown topic or an undecodable value', async () => {
    const undecodable = {
      ledger: 400,
      ledgerClosedAt: '2026-01-01T00:00:00Z',
      topic: [xdr.ScVal.scvSymbol('contrib')],
      value: undefined,
    } as unknown as rpc.Api.EventResponse;
    const noTopic = {
      ledger: 500,
      ledgerClosedAt: '2026-01-01T00:00:00Z',
      topic: undefined,
      value: nativeToScVal({}),
    } as unknown as rpc.Api.EventResponse;

    resolve([
      event('contrib', { contributor: new Address(ADDRESS), amount: 100n }, 300),
      undecodable,
      event('not_an_activity', {}, 200),
      noTopic,
    ]);

    const read = await readProgrammeActivity(server, PROGRAMME);
    expect(read.items).toHaveLength(1);
    expect(read.items[0].kind).toBe('contrib');
  });

  it('propagates the page cap (truncated) flag', async () => {
    resolve([event('paused', {}, 1)], { truncated: true });
    const read = await readProgrammeActivity(server, PROGRAMME);
    expect(read.truncated).toBe(true);
  });

  it('propagates an RPC failure', async () => {
    readRecentEventsMock.mockRejectedValue(new Error('network down'));
    await expect(readProgrammeActivity(server, PROGRAMME)).rejects.toThrow('network down');
  });

  it('reads an amount written as a string, and treats a non-numeric one as none', async () => {
    resolve([
      event('swept', { amount: '123' }, 1),
      event('withdrawn', { amount: 'not-a-number' }, 2),
    ]);
    const read = await readProgrammeActivity(server, PROGRAMME);
    expect(read.items.find((i) => i.kind === 'swept')?.amount).toBe(123n);
    expect(read.items.find((i) => i.kind === 'withdrawn')?.amount).toBeNull();
  });
});

describe('activitySentence', () => {
  it('renders every kind', () => {
    const cases: Array<[ActivityItem, string]> = [
      [item('contrib', { amount: AMOUNT }), 'Contribution · 1.23 XLM'],
      [item('applied', { actor: ADDRESS, amount: AMOUNT }), `Application from ${ADDRESS} · 1.23 XLM`],
      [item('reviewed', { actor: ADDRESS, amount: AMOUNT, detail: 'application 3' }), `Review by ${ADDRESS} · 1.23 XLM · application 3`],
      [item('vote_amended', { actor: ADDRESS, amount: AMOUNT, detail: 'application 3' }), `Vote amended by ${ADDRESS} · 1.23 XLM · application 3`],
      [item('awarded', { amount: AMOUNT, detail: 'payment mode Allocated' }), 'Award finalized · 1.23 XLM · payment mode Allocated'],
      [item('released', { amount: AMOUNT, detail: 'tranche 4' }), 'Tranche released · 1.23 XLM · tranche 4'],
      [item('released_batch', { detail: '2 tranches' }), 'Tranches released · 2 tranches'],
      [item('refunded', { actor: ADDRESS, amount: AMOUNT }), `Refund claimed by ${ADDRESS} · 1.23 XLM`],
      [item('swept', { amount: AMOUNT }), 'Unclaimed funds swept · 1.23 XLM'],
      [item('allocd', { amount: AMOUNT, detail: 'award 7' }), 'Escrow payment · 1.23 XLM · award 7'],
      [item('directd', { amount: AMOUNT, detail: `award 8 to ${ADDRESS}` }), `Direct payment · 1.23 XLM · award 8 to ${ADDRESS}`],
      [item('cancelled'), 'Programme cancelled'],
      [item('paused'), 'Programme paused'],
      [item('unpaused'), 'Programme unpaused'],
      [item('deadline', { detail: 'new deadline at unix 4102444800' }), 'Release deadline extended · new deadline at unix 4102444800'],
      [item('kept', { detail: 'award 7' }), 'Award kept · award 7'],
      [item('withdrawn', { amount: AMOUNT }), 'Funds withdrawn · 1.23 XLM'],
    ];

    for (const [value, expected] of cases) {
      expect(activitySentence(value, 'XLM')).toBe(expected);
    }
  });

  it('keeps every digit above 2^53', () => {
    expect(activitySentence(item('contrib', { amount: 9_000_000_001_234_567n }), 'XLM')).toBe(
      'Contribution · 900,000,000.12 XLM',
    );
  });

  it('omits the amount and actor when there are none', () => {
    expect(activitySentence(item('contrib', { amount: null }), 'XLM')).toBe('Contribution');
    expect(activitySentence(item('applied', { amount: null }), 'XLM')).toBe('Application');
  });
});
