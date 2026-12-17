/**
 * Contribute to a registry-deployed programme.
 *
 * Usage: MILEPOST_SECRET_KEY=<secret> npx tsx contribute.ts <programme_id> <amount> [--dry-run]
 * The secret key is read only from MILEPOST_SECRET_KEY, never from arguments.
 */

import { Keypair, TransactionBuilder } from '@stellar/stellar-sdk';
import { Client as ProgramClient } from '@milepost/program';
import { Client as RegistryClient } from '@milepost/registry';
import { network } from './network.js';

const STROOPS_PER_UNIT = 10_000_000n;
const MAX_I128 = (1n << 127n) - 1n;

function parseAmount(value: string): bigint {
  const match = /^(\d+)(?:\.(\d{1,7}))?$/.exec(value);
  if (!match) throw new Error('Amount must be a positive number with at most 7 decimal places.');
  const amount =
    BigInt(match[1]) * STROOPS_PER_UNIT + BigInt((match[2] ?? '').padEnd(7, '0') || '0');
  if (amount <= 0n || amount > MAX_I128) throw new Error('Amount is outside the supported positive range.');
  return amount;
}

function signWith(keypair: Keypair) {
  return async (xdr: string) => {
    const transaction = TransactionBuilder.fromXDR(xdr, network.passphrase);
    transaction.sign(keypair);
    return { signedTxXdr: transaction.toXDR(), signerAddress: keypair.publicKey() };
  };
}

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const positional = args.filter((arg) => arg !== '--dry-run');
  if (positional.length !== 2) {
    throw new Error('Usage: npx tsx contribute.ts <programme_id> <amount> [--dry-run]');
  }
  const [programmeId, amountText] = positional;
  const secret = process.env.MILEPOST_SECRET_KEY;
  if (!secret) throw new Error('Set MILEPOST_SECRET_KEY in the environment.');

  const donor = Keypair.fromSecret(secret);
  const amount = parseAmount(amountText);
  const clientOptions = {
    networkPassphrase: network.passphrase,
    rpcUrl: network.rpcUrl,
  };
  const registry = new RegistryClient({ ...clientOptions, contractId: network.contracts.registry });
  if (!(await registry.is_programme({ addr: programmeId })).result) {
    throw new Error('The registry has not deployed this programme address.');
  }

  const programme = new ProgramClient({ ...clientOptions, contractId: programmeId });
  const phase = (await programme.get_phase()).result.unwrap();
  if (phase.tag !== 'Open') throw new Error(`Contributions are only available during Open; this programme is ${phase.tag}.`);

  const assembled = await programme.contribute({ donor: donor.publicKey(), amount });
  assembled.result.unwrap();
  if (dryRun) {
    console.log(`Dry run simulated ${amountText} to programme ${programmeId}; nothing was sent.`);
    return;
  }

  const sent = await assembled.signAndSend({ signTransaction: signWith(donor) });
  const hash = sent.sendTransactionResponse?.hash;
  if (!hash) throw new Error('The transaction was sent but the RPC did not return its hash.');
  console.log(`Contribution sent to ${programmeId}. Transaction hash: ${hash}`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
