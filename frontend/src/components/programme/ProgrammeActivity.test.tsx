import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ProgrammeActivityPanel } from './ProgrammeActivity';
import { FIXTURE_PROGRAMMES } from '../../fixtures/programmes';
import type { ActivityItem, ProgrammeActivity } from '../../lib/programmeActivity';

const mocks = vi.hoisted(() => ({ read: vi.fn() }));

vi.mock('../../context/useSoroban', () => {
  const soroban = { rpcUrl: 'https://rpc.test', programmeAt: vi.fn() };
  return { useSoroban: () => soroban, useOptionalSoroban: () => soroban };
});
vi.mock('../../lib/txLookup', () => ({ rpcServer: () => ({}) }));
vi.mock('../../hooks/useProgrammeAsset', () => ({ useProgrammeAsset: () => 'USDC' }));
vi.mock('../../lib/programmeActivity', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/programmeActivity')>()),
  readProgrammeActivity: mocks.read,
}));

const item = (over: Partial<ActivityItem> = {}): ActivityItem => ({
  kind: 'contrib',
  ledger: 4_811_400,
  closedAt: '2026-11-18T09:14:00Z',
  actor: null,
  amount: null,
  detail: null,
  ...over,
});

const activity = (over: Partial<ProgrammeActivity> = {}): ProgrammeActivity => ({
  items: [item()],
  window: { fromLedger: 1_000, toLedger: 1_000 + 120_960 },
  truncated: false,
  ...over,
});

describe('ProgrammeActivityPanel', () => {
  beforeEach(() => mocks.read.mockReset());

  it('says it is reading while the events load', async () => {
    let finish!: (value: ProgrammeActivity) => void;
    mocks.read.mockReturnValue(new Promise<ProgrammeActivity>((resolve) => (finish = resolve)));
    render(<ProgrammeActivityPanel programmeId="CPROG" />);
    expect((await screen.findByRole('status')).textContent).toMatch(/Reading this programme.s recent events/);
    expect(screen.queryByRole('list')).toBeNull();

    finish(activity());
    await screen.findByRole('list');
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('says the window is empty rather than implying there is no history', async () => {
    mocks.read.mockResolvedValue(activity({ items: [] }));
    render(<ProgrammeActivityPanel programmeId="CPROG" />);
    expect(await screen.findByText(/No activity in the RPC.s window/)).toBeTruthy();
    expect(screen.queryByRole('list')).toBeNull();
  });

  it('shows an error with a retry that reads again', async () => {
    mocks.read.mockRejectedValueOnce(new Error('rpc down')).mockResolvedValueOnce(activity());
    render(<ProgrammeActivityPanel programmeId="CPROG" />);

    expect((await screen.findByRole('alert')).textContent).toContain('Could not read recent events');
    expect(screen.queryByText(/No activity in the RPC/)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('list', { name: 'Programme activity, newest first' })).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(mocks.read).toHaveBeenCalledTimes(2);
  });

  it('states the window the read covered', async () => {
    mocks.read.mockResolvedValue(activity());
    render(<ProgrammeActivityPanel programmeId="CPROG" />);
    expect(await screen.findByText(/Covers about 7 days of activity · ledgers 1,000–121,960/)).toBeTruthy();
  });

  it('states a window under a day in hours', async () => {
    mocks.read.mockResolvedValue(activity({ window: { fromLedger: 100, toLedger: 100 + 720 } }));
    render(<ProgrammeActivityPanel programmeId="CPROG" />);
    expect(await screen.findByText(/Covers about 1 hour of activity/)).toBeTruthy();
  });

  it('lists each event with its actor, time and ledger', async () => {
    mocks.read.mockResolvedValue(
      activity({
        items: [
          item({ kind: 'refunded', actor: 'GABCDEFGHIJKLMNOPQRSTUVWXYZ234567ABCDEFGHIJKLMNOPQRSTUVW', amount: 5_000_000n }),
          item({ kind: 'cancelled', ledger: 4_811_000, closedAt: 'not a date' }),
        ],
      }),
    );
    render(<ProgrammeActivityPanel programmeId="CPROG" />);

    const rows = await screen.findAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toMatch(/Refund claimed by G/);
    expect(rows[0].textContent).toMatch(/18 Nov|Nov/);
    expect(rows[0].textContent).toMatch(/09:14.*UTC/);
    expect(rows[0].textContent).toContain('ledger 4,811,400');
    expect(rows[1].textContent).toContain('Programme cancelled');
    expect(rows[1].textContent).not.toContain('UTC');
    expect(rows[1].textContent).toContain('ledger 4,811,000');
  });

  it('notes when only the most recent page was read', async () => {
    mocks.read.mockResolvedValue(activity({ truncated: true }));
    render(<ProgrammeActivityPanel programmeId="CPROG" />);
    expect(await screen.findByText('Partial')).toBeTruthy();
    expect(screen.getByText(/Older events in the window were not/)).toBeTruthy();
  });

  it('does not note a partial read for a complete one', async () => {
    mocks.read.mockResolvedValue(activity());
    render(<ProgrammeActivityPanel programmeId="CPROG" />);
    await screen.findByRole('list');
    expect(screen.queryByText('Partial')).toBeNull();
  });

  it('shows the sample timeline, tagged, without reading the network', async () => {
    const sampleId = FIXTURE_PROGRAMMES.find((p) => p.id !== 'CPROG')!.id;
    render(<ProgrammeActivityPanel programmeId={sampleId} isSample />);

    expect(screen.getByText('Sample timeline')).toBeTruthy();
    expect(screen.getByText(/sample data/i)).toBeTruthy();
    expect((await screen.findAllByRole('listitem')).length).toBeGreaterThan(0);
    await waitFor(() => expect(mocks.read).not.toHaveBeenCalled());
    expect(screen.queryByText(/No activity in the RPC/)).toBeNull();
  });
});
