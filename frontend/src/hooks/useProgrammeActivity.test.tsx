import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { useProgrammeActivity } from './useProgrammeActivity';
import type { ProgrammeActivity } from '../lib/programmeActivity';

const mocks = vi.hoisted(() => ({
  read: vi.fn(),
  rpcServer: vi.fn((url: string) => ({ url })),
  rpcUrl: 'https://rpc.test',
}));

vi.mock('../context/useSoroban', () => ({ useSoroban: () => ({ rpcUrl: mocks.rpcUrl }) }));
vi.mock('../lib/txLookup', () => ({ rpcServer: mocks.rpcServer }));
vi.mock('../lib/programmeActivity', () => ({ readProgrammeActivity: mocks.read }));

const activity = (ledger: number): ProgrammeActivity => ({
  items: [{ kind: 'contrib', ledger, closedAt: '2026-11-18T09:14:00Z', actor: null, amount: null, detail: null }],
  window: { fromLedger: 1, toLedger: ledger },
  truncated: false,
});

describe('useProgrammeActivity', () => {
  beforeEach(() => {
    mocks.read.mockReset();
    mocks.rpcServer.mockClear();
  });

  it('reads nothing without a programme id', () => {
    const { result } = renderHook(() => useProgrammeActivity(null));
    expect(result.current).toMatchObject({ data: null, loading: false, error: null });
    expect(mocks.read).not.toHaveBeenCalled();
  });

  it('reads nothing when disabled', () => {
    const { result } = renderHook(() => useProgrammeActivity('CPROG', false));
    expect(result.current.loading).toBe(false);
    expect(mocks.read).not.toHaveBeenCalled();
  });

  it('is loading, then holds the activity read from the RPC', async () => {
    mocks.read.mockResolvedValue(activity(10));
    const { result } = renderHook(() => useProgrammeActivity('CPROG'));
    expect(result.current.loading).toBe(true);

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.data).toEqual(activity(10));
    expect(result.current.error).toBeNull();
    expect(mocks.rpcServer).toHaveBeenCalledWith('https://rpc.test');
    expect(mocks.read).toHaveBeenCalledWith({ url: 'https://rpc.test' }, 'CPROG');
  });

  it('reports a failed read, and a refetch asks the RPC again', async () => {
    const failure = new Error('rpc down');
    mocks.read.mockRejectedValueOnce(failure).mockResolvedValueOnce(activity(20));
    const { result } = renderHook(() => useProgrammeActivity('CPROG'));

    await waitFor(() => expect(result.current.error).toBe(failure));
    expect(result.current.loading).toBe(false);

    act(() => result.current.refetch());
    await waitFor(() => expect(result.current.data).toEqual(activity(20)));
    expect(result.current.error).toBeNull();
    expect(mocks.read).toHaveBeenCalledTimes(2);
  });

  it('ignores a read that settles after unmount', async () => {
    let resolve!: (value: ProgrammeActivity) => void;
    mocks.read.mockReturnValue(new Promise<ProgrammeActivity>((r) => (resolve = r)));
    const { result, unmount } = renderHook(() => useProgrammeActivity('CPROG'));
    unmount();
    await act(async () => resolve(activity(30)));
    expect(result.current.data).toBeNull();
  });

  it('ignores a failure that settles after the programme changed', async () => {
    let reject!: (e: unknown) => void;
    mocks.read
      .mockReturnValueOnce(new Promise<ProgrammeActivity>((_, r) => (reject = r)))
      .mockResolvedValueOnce(activity(40));
    const { result, rerender } = renderHook(({ id }) => useProgrammeActivity(id), { initialProps: { id: 'CONE' } });
    rerender({ id: 'CTWO' });
    await waitFor(() => expect(result.current.data).toEqual(activity(40)));
    await act(async () => reject(new Error('late')));
    expect(result.current.error).toBeNull();
  });
});
