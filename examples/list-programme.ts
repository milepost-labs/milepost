/**
 * List a programme's config from the registry contract.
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

  // Read the registry config
  const configResult = await client.get_config();
  const config = configResult.result.unwrap();

  console.log("Registry Config:");
  console.log(`  Admin: ${config.admin}`);
  console.log(`  Treasury: ${config.treasury}`);
  console.log(`  Fee (bps): ${config.fee_bps}`);
  console.log(`  Attest contract: ${config.attest}`);
  console.log(`  Record contract: ${config.record}`);
}

main().catch(console.error);
