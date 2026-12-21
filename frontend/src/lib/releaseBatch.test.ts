import { Buffer } from 'buffer';
import { describe, expect, it } from 'vitest';
import {
  MAX_RELEASE_BATCH,
  checkBatch,
  describeRefusedProof,
  findRefusedProof,
  normaliseProofId,
  parseProofList,
  proofIdToBuffer,
  releaseBatchGate,
  shortProof,
  type ProofList,
} from './releaseBatch';

/** A valid 64-character lowercase hex id, distinguishable by its repeated byte. */
const uid = (n: number) => n.toString(16).padStart(2, '0').repeat(32);

const list = (overrides: Partial<ProofList> = {}): ProofList => ({
  uids: [],
  invalid: [],
  duplicates: [],
  ...overrides,
});

describe('normaliseProofId', () => {
  it('accepts 64 hex characters, lowercased', () => {
    const id = uid(1);
    expect(normaliseProofId(id)).toBe(id);
    expect(normaliseProofId(id.toUpperCase())).toBe(id);
  });

  it('strips a 0x prefix', () => {
    expect(normaliseProofId(`0x${uid(2)}`)).toBe(uid(2));
  });

  it('trims surrounding whitespace', () => {
    expect(normaliseProofId(`  ${uid(3)}\n`)).toBe(uid(3));
  });

  it('refuses junk: wrong length, non-hex and empty', () => {
    expect(normaliseProofId('abc')).toBeNull();
    expect(normaliseProofId(uid(1).slice(0, 63))).toBeNull();
    expect(normaliseProofId(`${uid(1)}0`)).toBeNull();
    expect(normaliseProofId('g'.repeat(64))).toBeNull();
    expect(normaliseProofId('')).toBeNull();
    expect(normaliseProofId('0x')).toBeNull();
  });
});

describe('parseProofList', () => {
  it('splits on spaces, newlines, commas and semicolons', () => {
    const a = uid(1);
    const b = uid(2);
    const parsed = parseProofList(`${a}\n${b}, ${a};  ${b}`);
    expect(parsed.uids).toEqual([a, b]);
    expect(parsed.duplicates).toEqual([a, b]);
  });

  it('normalises 0x prefixes and case, and reports junk', () => {
    const a = uid(1);
    const b = uid(2);
    const parsed = parseProofList(`0x${a.toUpperCase()} ${b} not-a-proof`);
    expect(parsed.uids).toEqual([a, b]);
    expect(parsed.invalid).toEqual(['not-a-proof']);
    expect(parsed.duplicates).toEqual([]);
  });

  it('reports each invalid token only once, and each duplicate only once', () => {
    const a = uid(1);
    const parsed = parseProofList(`junk junk ${a} ${a} ${a}`);
    expect(parsed.uids).toEqual([a]);
    expect(parsed.invalid).toEqual(['junk', 'junk']);
    expect(parsed.duplicates).toEqual([a]);
  });

  it('treats blank input as an empty list', () => {
    expect(parseProofList('')).toEqual({ uids: [], invalid: [], duplicates: [] });
    expect(parseProofList('   \n ')).toEqual({ uids: [], invalid: [], duplicates: [] });
  });
});

describe('proofIdToBuffer and shortProof', () => {
  it('encodes a hex id into bytes and back', () => {
    const id = uid(9);
    expect(proofIdToBuffer(id).toString('hex')).toBe(id);
  });

  it('shortens a long id to both ends', () => {
    expect(shortProof(uid(1))).toBe(`${uid(1).slice(0, 4)}…${uid(1).slice(-4)}`);
    expect(shortProof('abc')).toBe('abc');
  });
});

describe('checkBatch', () => {
  it('accepts a list of two or more ids within the cap', () => {
    const ok = checkBatch(list({ uids: [uid(1), uid(2)] }), 10);
    expect(ok.ready).toBe(true);
    expect(ok.error).toBeNull();
  });

  it('names the first invalid entry', () => {
    const bad = 'x'.repeat(40);
    const result = checkBatch(list({ uids: [uid(1)], invalid: [bad] }), 10);
    expect(result.ready).toBe(false);
    expect(result.error).toContain('is not an attestation id');
  });

  it('refuses a proof listed more than once', () => {
    const result = checkBatch(list({ uids: [uid(1), uid(2)], duplicates: [uid(1)] }), 10);
    expect(result.ready).toBe(false);
    expect(result.error).toContain('listed more than once');
  });

  it('refuses more ids than tranches left, capped at the contract maximum', () => {
    const many = list({ uids: Array.from({ length: 11 }, (_, i) => uid(i + 1)) });
    const result = checkBatch(many, 11);
    expect(result.ready).toBe(false);
    expect(result.error).toContain(`only ${MAX_RELEASE_BATCH} tranches are left`);
  });

  it('refuses an empty list without an inline error', () => {
    const empty = checkBatch(list(), 10);
    expect(empty.ready).toBe(false);
    expect(empty.error).toBeNull();
  });

  it('asks for a second id when only one is given', () => {
    const one = checkBatch(list({ uids: [uid(1)] }), 10);
    expect(one.ready).toBe(false);
    expect(one.error).toContain('Add at least two ids');
  });
});

describe('releaseBatchGate', () => {
  const base = {
    phase: 'Settled' as const,
    releaseDeadline: 2_000n,
    nowMs: 1_000_000,
    tranchesLeft: 3,
    signedIn: true,
    isRecipient: true,
  };

  it('waits while the phase and deadline are still being read', () => {
    expect(releaseBatchGate({ ...base, phase: null })).toMatchObject({
      enabled: false,
      reason: expect.stringContaining('phase and release window'),
    });
    expect(releaseBatchGate({ ...base, releaseDeadline: null })).toMatchObject({
      enabled: false,
      reason: expect.stringContaining('phase and release window'),
    });
  });

  it('refuses a cancelled programme', () => {
    const gate = releaseBatchGate({ ...base, phase: 'Cancelled' });
    expect(gate.enabled).toBe(false);
    expect(gate.reason).toContain('cancelled');
  });

  it('names the phase it requires for any non-settled phase', () => {
    for (const phase of ['Open', 'Review'] as const) {
      const gate = releaseBatchGate({ ...base, phase });
      expect(gate.enabled).toBe(false);
      expect(gate.reason).toContain('This programme is');
    }
  });

  it('refuses once the release deadline has passed', () => {
    const gate = releaseBatchGate({ ...base, nowMs: 2_000_000 });
    expect(gate.enabled).toBe(false);
    expect(gate.reason).toContain('release window closed');
  });

  it('refuses while the programme is paused', () => {
    const gate = releaseBatchGate({ ...base, paused: true });
    expect(gate.enabled).toBe(false);
    expect(gate.reason).toContain('paused by its creator');
  });

  it('refuses when only one tranche is left', () => {
    const gate = releaseBatchGate({ ...base, tranchesLeft: 1 });
    expect(gate.enabled).toBe(false);
    expect(gate.reason).toContain('Only one tranche is left');
  });

  it('asks the visitor to sign in', () => {
    const gate = releaseBatchGate({ ...base, signedIn: false });
    expect(gate.enabled).toBe(false);
    expect(gate.reason).toContain('Sign in');
  });

  it('asks for the recipient wallet', () => {
    const gate = releaseBatchGate({ ...base, isRecipient: false });
    expect(gate.enabled).toBe(false);
    expect(gate.reason).toContain('recipient');
  });

  it('enables when everything lines up', () => {
    const gate = releaseBatchGate(base);
    expect(gate).toEqual({ enabled: true, reason: 'All of them release, or none do.' });
  });
});

describe('findRefusedProof and describeRefusedProof', () => {
  const uids = [uid(1), uid(2), uid(3)];

  it('reports the first spent proof', async () => {
    const readers = {
      isSpent: async (u: Buffer) => u.toString('hex') === uid(2),
      verifies: async () => true,
    };
    await expect(findRefusedProof(uids, readers)).resolves.toEqual({ index: 1, kind: 'spent' });
  });

  it('reports the first proof that does not verify', async () => {
    const readers = {
      isSpent: async () => false,
      verifies: async (u: Buffer) => u.toString('hex') !== uid(1),
    };
    await expect(findRefusedProof(uids, readers)).resolves.toEqual({ index: 0, kind: 'invalid' });
  });

  it('returns null when every proof passes', async () => {
    const readers = { isSpent: async () => false, verifies: async () => true };
    await expect(findRefusedProof(uids, readers)).resolves.toBeNull();
  });

  it('describes a spent proof, naming its position and the whole batch', () => {
    const sentence = describeRefusedProof({ index: 1, kind: 'spent' }, uids);
    expect(sentence).toContain('Proof 2 of 3');
    expect(sentence).toContain('has already released a tranche');
  });

  it('describes a proof that is not a valid claim', () => {
    const sentence = describeRefusedProof({ index: 0, kind: 'invalid' }, uids);
    expect(sentence).toContain('Proof 1 of 3');
    expect(sentence).toContain('not a valid claim');
  });
});
