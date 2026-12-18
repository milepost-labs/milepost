import type { TransactionPhase } from '../hooks/useTransaction';
import { NETWORK, type NetworkConfig } from '../config/network';

export type TxStepState = 'done' | 'current' | 'todo';

/** The network's display name, from the app's one network setting. */
export function networkLabel(name: NetworkConfig['name'] = NETWORK.name): string {
  return name === 'mainnet' ? 'Stellar mainnet' : 'Stellar testnet';
}

/**
 * Where a write has got to, in three plain steps. Building also simulates, so
 * contract refusals surface in the first step, before anything is signed.
 */
export function txSteps(phase: TransactionPhase, network = networkLabel()): { label: string; state: TxStepState }[] {
  const order: TransactionPhase[] = ['building', 'signing', 'submitting'];
  const at =
    phase === 'success'
      ? order.length
      : phase === 'confirming'
        ? 1
        : Math.max(0, order.indexOf(phase));
  // The first step names what is happening while it happens, and what was
  // done once it has.
  const labels = [
    phase === 'restoring' ? 'Restoring archived data' : at > 0 ? 'Built and checked' : 'Building and checking',
    'Waiting for your signature',
    `Confirming on ${network}`,
  ];
  return labels.map((label, i) => ({
    label,
    state: i < at ? 'done' : i === at ? 'current' : 'todo',
  }));
}
