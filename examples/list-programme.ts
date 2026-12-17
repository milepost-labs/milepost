/**
 * List the programmes registered in the registry contract.
 *
 * Usage: npx tsx list-programme.ts
 * No funded keys needed — read-only against testnet.
 */

import { Client as RegistryClient } from "@milepost/registry";
import { network } from "./network.js";

async function main() {
  const client = new RegistryClient({
    contractId: network.contracts.registry,
    networkPassphrase: network.passphrase,
    rpcUrl: network.rpcUrl,
  });

  // The registry tracks deployments by nonce: programme addresses for the
  // range [0, nonce) can be derived with programme_address(n).
  const countResult = await client.nonce();
  const count = countResult.result;

  console.log(`Programmes (${count}):`);

  for (let n = 0n; n < count; n += 1n) {
    const addressResult = await client.programme_address({ n });
    console.log(`  ${n}: ${addressResult.result}`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
