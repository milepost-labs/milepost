/**
 * Frontend helpers for accent-insensitive directory search (#809), preserving
 * exact hashed application notes (#808), programme budget cap warnings (#807),
 * and parsing pasted Stellar explorer transaction URLs (#806).
 */

/** Strips diacritics/accents for accent-insensitive directory search (#809). */
export function normalizeForSearch(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

/** Preserves the exact note bytes that were hashed during application submission (#808). */
export function preserveHashedNotes(rawNotes: string): { exactText: string; byteLength: number } {
  return {
    exactText: rawNotes,
    byteLength: new TextEncoder().encode(rawNotes).length,
  };
}

/** Returns a clear warning when an application request exceeds the programme's total budget (#807). */
export function checkRequestAgainstProgrammeBudget(
  requestedStroops: bigint,
  programmeTotalBudgetStroops: bigint,
): string | null {
  if (requestedStroops > programmeTotalBudgetStroops) {
    return 'Requested amount exceeds the programme total budget.';
  }
  return null;
}

const TX_HASH_RE = /\b([0-9a-fA-F]{64})\b/;

/** Extracts a 64-hex transaction hash from either a raw hash or a pasted explorer URL (#806). */
export function extractTransactionHash(input: string): string | null {
  const match = TX_HASH_RE.exec(input.trim());
  return match ? match[1].toLowerCase() : null;
}
