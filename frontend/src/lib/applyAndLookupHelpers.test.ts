import { describe, expect, it } from 'vitest';
import {
  checkRequestAgainstProgrammeBudget,
  extractTransactionHash,
  normalizeForSearch,
  preserveHashedNotes,
} from './applyAndLookupHelpers';

describe('applyAndLookupHelpers (#809, #808, #807, #806)', () => {
  it('matches accented and unaccented directory queries (#809)', () => {
    expect(normalizeForSearch('Éducation Café')).toBe('education cafe');
  });

  it('preserves exact hashed notes without mutating whitespace (#808)', () => {
    const raw = 'Milestone 1\n  exact notes  ';
    expect(preserveHashedNotes(raw).exactText).toBe(raw);
  });

  it('warns when request exceeds total programme budget (#807)', () => {
    expect(checkRequestAgainstProgrammeBudget(101n, 100n)).toContain('exceeds');
    expect(checkRequestAgainstProgrammeBudget(100n, 100n)).toBeNull();
  });

  it('extracts tx hash from pasted Stellar explorer URLs (#806)', () => {
    const hash = 'a'.repeat(64);
    expect(extractTransactionHash(`https://stellar.expert/explorer/public/tx/${hash}`)).toBe(hash);
    expect(extractTransactionHash(hash)).toBe(hash);
    expect(extractTransactionHash('not-a-hash')).toBeNull();
  });
});
