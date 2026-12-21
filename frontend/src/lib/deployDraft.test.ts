import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearDeployDraft, loadDeployDraft, saveDeployDraft } from './deployDraft';

const A = 'G' + 'A'.repeat(55);
const B = 'G' + 'B'.repeat(55);

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
});

describe('deploy drafts', () => {
  it('restores the draft for the same address', () => {
    saveDeployDraft(A, { form: { name: 'Clinics' }, assetChoice: 'C1', tokenInput: '', schemaChoice: '', schemaInput: '' });
    const draft = loadDeployDraft(A);
    expect(draft?.form).toEqual({ name: 'Clinics' });
    expect(draft?.assetChoice).toBe('C1');
  });

  it('never shows it to another address', () => {
    saveDeployDraft(A, { form: { name: 'Clinics' }, assetChoice: '', tokenInput: '', schemaChoice: '', schemaInput: '' });
    expect(loadDeployDraft(B)).toBeNull();
  });

  it('is gone once cleared', () => {
    saveDeployDraft(A, { form: { name: 'Clinics' }, assetChoice: '', tokenInput: '', schemaChoice: '', schemaInput: '' });
    clearDeployDraft(A);
    expect(loadDeployDraft(A)).toBeNull();
  });

  it('works without a draft when storage throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(() => saveDeployDraft(A, { form: {}, assetChoice: '', tokenInput: '', schemaChoice: '', schemaInput: '' })).not.toThrow();
    expect(loadDeployDraft(A)).toBeNull();
  });
});
