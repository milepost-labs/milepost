# Runnable Examples

Small Node scripts that demonstrate how to use the `@milepost/*` packages. Each script reads its network, passphrase, RPC URL and singleton contract ids from the app's network settings in `frontend/src/config/networkSettings.ts`.

## Setup

```sh
cd examples
npm install
```

Each script runs with `npx tsx` and prints a result. No funded keys needed for read-only examples.

## Scripts

| Script | Package | What it does |
|---|---|---|
| `list-programme.ts` | `@milepost/registry` | Lists a programme's config from the registry |
| `read-award.ts` | `@milepost/program` | Reads an award's details (mode, granted amount, tranches) — requires a programme contract address |
| `verify-attestation.ts` | `@milepost/attest` | Verifies an attestation exists for a subject |
| `read-standing.ts` | `@milepost/record` | Reads a recipient's standing from the record contract |
| `contribute.ts` | `@milepost/program`, `@milepost/registry` | Simulates or sends a contribution to an Open, registry-deployed programme |
| `follow-events.ts` | `@milepost/program` | Prints programme events from the RPC retention window and follows new ones |

## Running

```sh
npx tsx list-programme.ts
npx tsx read-award.ts <contract_id> <recipient>
npx tsx verify-attestation.ts [uid_hex] [subject] [schema_hex] [attester]
npx tsx read-standing.ts [subject]
npx tsx follow-events.ts <programme_id>
MILEPOST_SECRET_KEY=<secret> npx tsx contribute.ts <programme_id> <amount> --dry-run
```

The read-only scripts and `follow-events.ts` need no funded key. `contribute.ts` reads the signing secret only from `MILEPOST_SECRET_KEY`; it is never accepted as an argument. Amounts are human-readable asset units with up to seven decimal places. `--dry-run` builds and simulates the transaction but does not sign or send it.

The network defaults to the app's testnet setting. To target mainnet, provide the same `VITE_NETWORK=mainnet`, `VITE_MAINNET_RPC_URL`, `VITE_MAINNET_INDEXER_URL`, `VITE_MAINNET_REGISTRY_ID`, `VITE_MAINNET_ATTEST_ID`, `VITE_MAINNET_RECORD_ID` and `VITE_MAINNET_POLICY_ID` environment values used by the app. A programme id is always supplied explicitly because every programme has its own contract address.

`follow-events.ts` starts at the RPC's oldest retained ledger, prints each decoded event once, then polls the cursor for new events until stopped with Ctrl-C. Older events outside the RPC retention window are unavailable.

## CI

Each script is type-checked in CI against the locally built bindings in the `bindings` job. To run the same check from the repository root:

```bash
./scripts/typecheck-examples.sh
```
