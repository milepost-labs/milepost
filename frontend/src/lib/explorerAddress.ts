import { NETWORK, type NetworkConfig } from '../config/network';

/**
 * Pull a G… or C… address out of whatever was pasted into an address field:
 * the bare address, or a Stellar Expert link such as
 * `https://stellar.expert/explorer/testnet/account/G…`.
 *
 * A link from the other network is refused rather than quietly accepted: the
 * same address on the wrong network is a different account. The network comes
 * from the app's setting, never a literal.
 */
export type AddressInput = { ok: true; address: string } | { ok: false; reason: string };

const LINK = /explorer\/(testnet|public)\/(?:account|contract)\/([GC][A-Z2-7]{55})(?:[/?#]|$)/;

export function addressFromInput(
  input: string,
  network: NetworkConfig['explorer'] = NETWORK.explorer,
): AddressInput {
  const value = input.trim();
  const match = LINK.exec(value);
  if (!match) return { ok: true, address: value };
  const [, linkNetwork, address] = match;
  if (linkNetwork !== network) {
    const name = (n: string) => (n === 'testnet' ? 'testnet' : 'mainnet');
    return { ok: false, reason: `That link is for ${name(linkNetwork)}; this app is on ${name(network)}.` };
  }
  return { ok: true, address };
}
