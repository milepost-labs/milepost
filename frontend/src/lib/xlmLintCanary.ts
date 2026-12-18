// Deliberate violation to show milepost/no-literal-xlm-unit failing CI (#844).
// Reverted in the next commit.
import { formatAmount } from './amount';

export const canary = formatAmount(10_000_000n, { asset: 'XLM' });
