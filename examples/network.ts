import { resolveNetwork } from '../frontend/src/config/networkSettings.js';

/**
 * The network every example talks to, from the same environment variables as
 * the app (see README.md, "Choosing the network"). Testnet when nothing is set.
 */
export const network = resolveNetwork(process.env);

/**
 * Runs an example's `main` and exits non-zero if it fails, so a shell or CI
 * sees an unreachable RPC or a missing contract as a failure. Prints the
 * error's message, and its cause when there is one.
 */
export function run(main: () => Promise<void>): void {
  main().catch((error: unknown) => {
    console.error(`Error: ${error instanceof Error ? error.message : String(error)}`);
    if (error instanceof Error && error.cause !== undefined) {
      const cause = error.cause;
      console.error(`Cause: ${cause instanceof Error ? cause.message : String(cause)}`);
    }
    process.exitCode = 1;
  });
}
