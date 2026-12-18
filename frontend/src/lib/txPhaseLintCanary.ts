// Deliberate violation to show the tx.phase lint failing CI (#843).
// Reverted in the next commit.
export const canaryFailed = (tx: { phase: string }) => tx.phase === 'error';
