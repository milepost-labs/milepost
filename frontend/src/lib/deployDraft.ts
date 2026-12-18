/**
 * An unfinished deploy wizard kept per connected address (#759).
 *
 * The wizard has four steps and a lot of input (reviewers, verifiers,
 * deadlines, a description), so a reload or a crash should not throw it
 * away. Every read and write is in try/catch: with storage blocked there is
 * simply no draft, and the wizard works exactly as before.
 */

export interface DeployDraftState {
  form: unknown;
  assetChoice: string;
  tokenInput: string;
  schemaChoice: string;
  schemaInput: string;
  savedAt: string;
}

const PREFIX = 'milepost.deploy.draft';

function key(address: string): string {
  return `${PREFIX}:${address}`;
}

export function loadDeployDraft(address: string | null): DeployDraftState | null {
  if (!address) return null;
  try {
    const raw = window.localStorage.getItem(key(address));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<DeployDraftState>;
    if (!parsed.form || typeof parsed.savedAt !== 'string') return null;
    return {
      form: parsed.form,
      assetChoice: parsed.assetChoice ?? '',
      tokenInput: parsed.tokenInput ?? '',
      schemaChoice: parsed.schemaChoice ?? '',
      schemaInput: parsed.schemaInput ?? '',
      savedAt: parsed.savedAt,
    };
  } catch {
    return null;
  }
}

export function saveDeployDraft(address: string | null, state: Omit<DeployDraftState, 'savedAt'>): void {
  if (!address) return;
  try {
    window.localStorage.setItem(key(address), JSON.stringify({ ...state, savedAt: new Date().toISOString() }));
  } catch {
    // Blocked storage: the draft just isn't kept.
  }
}

export function clearDeployDraft(address: string | null): void {
  if (!address) return;
  try {
    window.localStorage.removeItem(key(address));
  } catch {
    // Nothing to clear.
  }
}
