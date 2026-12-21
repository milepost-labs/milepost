import { useCallback, useEffect, useRef, useState } from 'react';
import type { ContractName } from '../lib/errors';
import { isRpcFailure, reportRpcFailure, reportRpcSuccess } from '../lib/rpcHealth';

/**
 * One way to read from a contract.
 *
 * Without this every screen writes its own `useEffect` + `useState` +
 * `try/catch`, and they disagree about the things that matter: whether a stale
 * response can overwrite a fresh one, whether an unmounted component still
 * calls `setState`, and whether a refetch shows a spinner over data that is
 * already on screen.
 *
 * Reads simulate against RPC and take seconds on testnet, so those races are
 * routine rather than theoretical.
 */

export interface ContractRead<T> {
  data: T | null;
  error: unknown;
  /** True when the read failed because the entry is archived (TTL expired). `error` is set too. */
  archived: boolean;
  /** True until the read settles for its current key. A refetch of the same key keeps existing data visible. */
  loading: boolean;
  /** True while any request is in flight, including a background refresh. */
  fetching: boolean;
  refetch: () => void;
}

export interface ContractReadOptions {
  /** Which contract's error table explains a failure. */
  contract?: ContractName;
  /** Skip the call — for reads that need a connected wallet or a chosen id. */
  enabled?: boolean;
  /** Stable identity for sharing this simulation with other callers. */
  cacheKey?: string;
  /** How long a successful shared result may be reused. */
  cacheTimeMs?: number;
}

interface ReadCacheEntry {
  promise: Promise<{ result: unknown }>;
  /** `false` means the simulation is still in flight and must always be shared. */
  settled: boolean;
  expiresAt: number;
}

const DEFAULT_CACHE_TIME_MS = 3_000;
const readCache = new Map<string, ReadCacheEntry>();
const objectIds = new WeakMap<object, number>();
let nextObjectId = 1;
const invalidatedEvents = new WeakMap<Event, Set<string>>();

function cacheIdentity(values: unknown[]): string {
  return values
    .map((value) => {
      if ((typeof value === 'object' && value !== null) || typeof value === 'function') {
        let id = objectIds.get(value as object);
        if (!id) {
          id = nextObjectId++;
          objectIds.set(value as object, id);
        }
        return `object:${id}`;
      }
      return `${typeof value}:${String(value)}`;
    })
    .join('|') || 'empty';
}

function scopedKey(contract: ContractName | undefined, cacheKey: string): string {
  return `${contract ?? 'unknown'}:${cacheKey}`;
}

/** Drop cached simulations for a contract after a successful write. */
export function invalidateContractReads(contract?: ContractName): void {
  if (!contract) {
    readCache.clear();
    return;
  }
  for (const key of readCache.keys()) {
    if (key.startsWith(`${contract}:`)) readCache.delete(key);
  }
}

function sharedRead<T>(key: string, run: () => Promise<{ result: T }>, cacheTimeMs: number): Promise<{ result: T }> {
  const now = Date.now();
  const existing = readCache.get(key);
  // A simulation can take longer than the result's cache lifetime. It is still
  // the same in-flight read, so callers must share it until it settles.
  if (existing && (!existing.settled || existing.expiresAt > now)) {
    return existing.promise as Promise<{ result: T }>;
  }
  if (existing) readCache.delete(key);

  const promise = run();
  const entry: ReadCacheEntry = {
    promise: promise as Promise<{ result: unknown }>,
    settled: false,
    expiresAt: Number.POSITIVE_INFINITY,
  };
  readCache.set(key, entry);
  void promise.then(
    () => {
      if (readCache.get(key)?.promise !== promise) return;
      entry.settled = true;
      entry.expiresAt = Date.now() + cacheTimeMs;
    },
    () => {
      if (readCache.get(key)?.promise === promise) readCache.delete(key);
    },
  );
  return promise;
}

/**
 * `call` receives an `AbortSignal`-like generation check via the returned
 * promise being ignored if a newer call started. Keep `deps` accurate: it is
 * what decides when to refetch.
 */
function isArchivedError(caught: unknown): boolean {
  if (caught instanceof Error) {
    const msg = caught.message.toLowerCase();
    if (msg.includes('expiredstate') || msg.includes('expired state')) return true;
    if (msg.includes('restore') && msg.includes('preamble')) return true;
  }
  const obj = caught as Record<string, unknown>;
  if (obj?.name === 'ExpiredState') return true;
  if (obj?.kind === 'expiredstate' || obj?.kind === 'expired') return true;
  return false;
}

/** What one settled read left behind, stored beside the deps it was read for. */
interface Settled<T> {
  deps: unknown[];
  data: T | null;
  error: unknown;
  archived: boolean;
}

function sameDeps(a: unknown[], b: unknown[]): boolean {
  return a.length === b.length && a.every((value, index) => Object.is(value, b[index]));
}

export function useContractRead<T>(
  call: () => Promise<{ result: T }>,
  deps: unknown[],
  options: ContractReadOptions = {},
): ContractRead<T> {
  const { enabled = true, contract, cacheKey, cacheTimeMs = DEFAULT_CACHE_TIME_MS } = options;

  // The answer is stored beside the deps it belongs to. A render whose deps
  // differ from the stored ones sees no data and no error at once, instead of
  // the previous key's result until the new request lands.
  const [settled, setSettled] = useState<Settled<T> | null>(null);
  // True from a manual refetch until it settles. A change of deps needs no
  // flag: the stored answer simply stops matching.
  const [refetching, setRefetching] = useState(false);

  // Only the newest request may write state. Without this, a slow first
  // response can land after a fast second one and quietly show stale data.
  const generation = useRef(0);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, [cacheKey, cacheTimeMs, contract]);

  // Kept in refs so a caller passing an inline closure does not retrigger the
  // fetch on every render. Synced in an effect rather than during render —
  // mutating a ref while rendering is not safe under concurrent React. This
  // effect is declared before the fetching one, so it runs first.
  const callRef = useRef(call);
  const depsRef = useRef(deps);
  useEffect(() => {
    callRef.current = call;
    depsRef.current = deps;
  });

  const run = useCallback(async () => {
    const current = ++generation.current;
    const runDeps = depsRef.current;

    try {
      const response = cacheKey
        ? await sharedRead(scopedKey(contract, `${cacheKey}:${cacheIdentity(runDeps)}`), callRef.current, cacheTimeMs)
        : await callRef.current();
      reportRpcSuccess();
      if (!mounted.current || current !== generation.current) return;
      setSettled({ deps: runDeps, data: response.result, error: null, archived: false });
    } catch (caught) {
      if (isRpcFailure(caught)) reportRpcFailure();
      if (!mounted.current || current !== generation.current) return;
      // Still an error, so screens that do not check `archived` show it
      // rather than reading an archived entry as absent. A refetch of the same
      // key keeps its last value beside the error.
      setSettled((previous) => ({
        deps: runDeps,
        data: previous && sameDeps(previous.deps, runDeps) ? previous.data : null,
        error: caught,
        archived: isArchivedError(caught),
      }));
    } finally {
      if (mounted.current && current === generation.current) setRefetching(false);
    }
  }, [cacheKey, cacheTimeMs, contract]);

  useEffect(() => {
    if (!enabled) return;
    void run();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, run, ...deps]);

  useEffect(() => {
    if (!enabled || !cacheKey || typeof window === 'undefined') return;
    const refresh = (event: Event) => {
      const detail = (event as CustomEvent<{ contract?: ContractName }>).detail;
      if (detail?.contract && detail.contract !== contract) return;
      // Every read hook hears the same DOM event. Invalidate once, then let all
      // hooks join the newly-started shared simulation instead of each listener
      // deleting the cache immediately before the next listener reads it.
      const scope = contract ?? 'unknown';
      const eventScopes = invalidatedEvents.get(event) ?? new Set<string>();
      if (!eventScopes.has(scope)) {
        eventScopes.add(scope);
        invalidatedEvents.set(event, eventScopes);
        invalidateContractReads(contract);
      }
      setRefetching(true);
      void run();
    };
    window.addEventListener('milepost:transaction-success', refresh);
    return () => window.removeEventListener('milepost:transaction-success', refresh);
  }, [cacheKey, contract, enabled, run]);

  // Refetch is user-initiated rather than an effect, so setting state here is
  // both safe and necessary — the error needs clearing for a second attempt.
  const refetch = useCallback(() => {
    if (cacheKey) readCache.delete(scopedKey(contract, `${cacheKey}:${cacheIdentity(depsRef.current)}`));
    setRefetching(true);
    setSettled((previous) => (previous ? { ...previous, error: null, archived: false } : previous));
    void run();
  }, [cacheKey, contract, run]);

  const current = settled && sameDeps(settled.deps, deps) ? settled : null;

  return {
    data: current ? current.data : null,
    error: current ? current.error : null,
    archived: current ? current.archived : false,
    // Loading from the moment the read is enabled until it first settles for
    // this key, including a read that became enabled after mount.
    loading: enabled && !current,
    fetching: enabled && (!current || refetching),
    refetch,
  };
}

/**
 * For reads the bindings wrap in a `Result` — the contract functions that are
 * fallible in Rust, such as `budget`, `get_phase`, `get_award` and
 * `get_application`. Infallible ones return the value directly and should use
 * `useContractRead`.
 *
 * Getting this backwards is easy and the compiler will tell you: a missing
 * `unwrap` fails to typecheck rather than failing at runtime.
 */
export function useContractResult<T>(
  call: () => Promise<{ result: { unwrap: () => T } }>,
  deps: unknown[],
  options: ContractReadOptions = {},
): ContractRead<T> {
  return useContractRead<T>(
    async () => {
      const response = await call();
      return { result: response.result.unwrap() };
    },
    deps,
    options,
  );
}
