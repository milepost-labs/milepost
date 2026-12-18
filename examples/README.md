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
| `list-programme.ts` | `@milepost/registry` | Prints the registry's config, then every programme it has deployed (`programme_address(0..nonce)`) |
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

## Choosing the network

The scripts read the network from the same environment variables as the app (`frontend/src/config/networkSettings.ts`). With nothing set they use testnet: its passphrase, `https://soroban-testnet.stellar.org` and the testnet contract ids.

| Variable | Network | Effect |
|---|---|---|
| `VITE_SOROBAN_RPC_URL` | testnet | Another testnet RPC, e.g. a local one at `http://localhost:8000` |
| `VITE_NETWORK=mainnet` | mainnet | Switches to mainnet and its passphrase. All six variables below are then required |
| `VITE_MAINNET_RPC_URL` | mainnet | The RPC URL, https only |
| `VITE_MAINNET_INDEXER_URL` | mainnet | The index URL, https only |
| `VITE_MAINNET_REGISTRY_ID`, `VITE_MAINNET_ATTEST_ID`, `VITE_MAINNET_RECORD_ID`, `VITE_MAINNET_POLICY_ID` | mainnet | The singleton contract ids, each a valid `C…` contract id |

The passphrase always follows `VITE_NETWORK`, so it can't disagree with the contract ids. A missing or malformed mainnet value stops the script before it calls anything, naming the variable.

```sh
VITE_SOROBAN_RPC_URL=http://localhost:8000 npx tsx list-programme.ts
VITE_NETWORK=mainnet VITE_MAINNET_RPC_URL=https://… VITE_MAINNET_REGISTRY_ID=C… … npx tsx list-programme.ts
```

A programme id is always supplied explicitly, because every programme has its own contract address.

## Exit codes

Every script exits `0` when it did what it says and `1` when it fails, for example when the RPC can't be reached, a contract or award is missing, or an argument is bad. On failure it prints `Error: …` (and `Cause: …` when there is one) to stderr, so a shell or CI step can rely on the exit code:

```sh
$ npx tsx read-award.ts CAAQ…C526 GAAZ…CWN7; echo "exit=$?"
Error: Could not read the award for GAAZ…CWN7 from CAAQ…C526.
Cause: Transaction simulation failed: "HostError: Error(Storage, MissingValue)"
exit=1
```

`follow-events.ts` starts at the RPC's oldest retained ledger, prints each decoded event once, then polls the cursor for new events until stopped with Ctrl-C. Older events outside the RPC retention window are unavailable.

## CI

Each script is type-checked in CI against the locally built bindings in the `bindings` job. To run the same check from the repository root:

```bash
./scripts/typecheck-examples.sh
```
