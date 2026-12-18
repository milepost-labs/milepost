/**
 * Verify an attestation exists for a subject.
 *
 * Usage: npx tsx verify-attestation.ts [uid_hex] [subject] [schema_hex] [attester]
 * All arguments are required for a real verification; defaults are placeholders.
 * No funded keys needed — read-only against testnet.
 */

import { Client as AttestClient } from "@milepost/attest";
import { network, run } from "./network.js";

async function main() {
  // verify() requires uid, subject, schema (all as Buffer), and attester (string).
  // For illustration, encode hex strings as buffers.
  const uidHex = process.argv[2] || "00".repeat(32);
  const subject = process.argv[3] || "GABC...";
  const schemaHex = process.argv[4] || "00".repeat(32);
  const attester = process.argv[5] || "GABC...";

  const uid = Buffer.from(uidHex, "hex");
  const schema = Buffer.from(schemaHex, "hex");

  const client = new AttestClient({
    contractId: network.contracts.attest,
    networkPassphrase: network.passphrase,
    rpcUrl: network.rpcUrl,
  });

  try {
    const result = await client.verify({ uid, subject, schema, attester });

    console.log(`Attestation verification for ${subject}:`);
    console.log(`  UID: ${uidHex}`);
    console.log(`  Valid: ${result.result}`);
  } catch (err) {
    throw new Error(`Could not verify attestation ${uidHex} for ${subject}.`, { cause: err });
  }
}

run(main);
