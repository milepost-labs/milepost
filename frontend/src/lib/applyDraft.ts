/**
 * An unsent application kept in this browser, per programme and per
 * connected address. Every read and write is in try/catch: with storage
 * blocked there are simply no drafts, and the form works as before.
 */

export interface ApplyDraft {
  amount: string;
  notes: string;
}

const PREFIX = 'milepost.apply.draft';

export function draftKey(programmeId: string, address: string): string {
  return `${PREFIX}:${programmeId}:${address}`;
}

export function loadDraft(programmeId: string, address: string | null): ApplyDraft | null {
  if (!programmeId || !address) return null;
  try {
    const raw = window.localStorage.getItem(draftKey(programmeId, address));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ApplyDraft>;
    if (typeof parsed.amount !== 'string' || typeof parsed.notes !== 'string') return null;
    if (!parsed.amount && !parsed.notes) return null;
    return { amount: parsed.amount, notes: parsed.notes };
  } catch {
    return null;
  }
}

export function saveDraft(programmeId: string, address: string | null, draft: ApplyDraft): void {
  if (!programmeId || !address) return;
  try {
    if (!draft.amount.trim() && !draft.notes.trim()) {
      window.localStorage.removeItem(draftKey(programmeId, address));
    } else {
      window.localStorage.setItem(draftKey(programmeId, address), JSON.stringify(draft));
    }
  } catch {
    // Blocked storage: the draft just isn't kept.
  }
}

export function clearDraft(programmeId: string, address: string | null): void {
  if (!programmeId || !address) return;
  try {
    window.localStorage.removeItem(draftKey(programmeId, address));
  } catch {
    // Nothing to clear.
  }
}
