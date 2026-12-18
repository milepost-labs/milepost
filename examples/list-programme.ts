/**
 * List the registry's config and every programme it has deployed.
 *
 * Usage: npx tsx list-programme.ts
 * No funded keys needed: read-only. Testnet unless the environment picks
 * another network (see README.md, "Choosing the network").
 *
 * The registry keeps no list of programmes. `nonce()` is how many it has
 * deployed, and `programme_address(n)` derives the address of deployment `n`
 * from the same salt `create` used, so walking `0..nonce` lists them all.
 */

import { Client as RegistryClient } from "@milepost/registry";
import { network, run } from "./network.js";

/** Address reads in flight at once, so a long list doesn't flood the RPC. */
const CONCURRENCY = 8;

async function main() {
  const client = new RegistryClient({
    contractId: network.contracts.registry,
    networkPassphrase: network.passphrase,
    rpcUrl: network.rpcUrl,
  });

  const config = (await client.get_config()).result.unwrap();

  console.log(`Registry ${network.contracts.registry} (${network.name})`);
  console.log("Config:");
  console.log(`  Admin: ${config.admin}`);
  console.log(`  Treasury: ${config.treasury}`);
  console.log(`  Fee (bps): ${config.fee_bps}`);
  console.log(`  Attest contract: ${config.attest}`);
  console.log(`  Record contract: ${config.record}`);

  const count = (await client.nonce()).result;
  console.log(`Programmes (${count}):`);
  if (count === 0n) {
    console.log("  none deployed yet");
    return;
  }

  // Read in batches but print in deployment order.
  for (let start = 0n; start < count; start += BigInt(CONCURRENCY)) {
    const batch: bigint[] = [];
    for (let n = start; n < count && n < start + BigInt(CONCURRENCY); n += 1n) batch.push(n);
    const addresses = await Promise.all(
      batch.map(async (n) => (await client.programme_address({ n })).result),
    );
    batch.forEach((n, i) => console.log(`  ${n}: ${addresses[i]}`));
  }
}

run(main);
