import { NETWORK, type NetworkConfig } from '../config/network';

/**
 * The closing line of the sign-in sheet, for the network this build runs on.
 * Testnet warns against real funds; mainnet says plainly that funds are real.
 */
export function signInNetworkNotice(name: NetworkConfig['name'] = NETWORK.name): {
  network: string;
  warning: string;
} {
  return name === 'mainnet'
    ? { network: 'mainnet', warning: 'actions here move real funds.' }
    : { network: 'testnet', warning: 'don’t use real funds.' };
}
