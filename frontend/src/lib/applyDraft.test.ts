import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearDraft, loadDraft, saveDraft } from './applyDraft';

const A = 'G' + 'A'.repeat(55);
const B = 'G' + 'B'.repeat(55);

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
});

describe('apply drafts', () => {
  it('restores the draft for the same programme and address', () => {
    saveDraft('CPROG', A, { amount: '200', notes: 'Exam fees' });
    expect(loadDraft('CPROG', A)).toEqual({ amount: '200', notes: 'Exam fees' });
  });

  it('never shows it to another address or programme', () => {
    saveDraft('CPROG', A, { amount: '200', notes: 'Exam fees' });
    expect(loadDraft('CPROG', B)).toBeNull();
    expect(loadDraft('COTHER', A)).toBeNull();
  });

  it('is gone once cleared', () => {
    saveDraft('CPROG', A, { amount: '200', notes: 'Exam fees' });
    clearDraft('CPROG', A);
    expect(loadDraft('CPROG', A)).toBeNull();
  });

  it('works without drafts when storage throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(() => saveDraft('CPROG', A, { amount: '1', notes: 'x' })).not.toThrow();
    expect(loadDraft('CPROG', A)).toBeNull();
  });
});
