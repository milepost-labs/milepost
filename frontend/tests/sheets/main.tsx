/**
 * Screenshot harness for the creator and grace-period sheets (#848).
 *
 * Each sheet's confirm step needs a simulated write behind it, and in the app
 * that simulation comes from the Soroban RPC, which a screenshot run must not
 * reach. So this page mounts the real components, unchanged, inside the
 * wallet and Soroban contexts with a stand-in programme client: reads answer
 * at once with fixed values, and writes return an assembled transaction with
 * a fixed network fee that is never signed or sent.
 *
 * Open `/?sheet=<name>` with one of the names in SHEETS. The page shows the
 * same control the app does (the creator row, or a button standing in for
 * the panel row that opens the sheet); tests/sheet-screenshots.spec.ts drives
 * it to the confirm step and takes the screenshot.
 *
 * Built by tests/sheets/vite.config.ts into dist-sheets/, never into the app.
 */

// An entry point, built once and never hot-reloaded, so Fast Refresh does not apply.
/* eslint-disable react-refresh/only-export-components */
import { StrictMode, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import type { Client as Programme } from '@milepost/program';
import '../../src/index.css';
import { ThemeProvider } from '../../src/context/ThemeContext';
import { SorobanContext, type SorobanState } from '../../src/context/sorobanStore';
import { WalletContext, type WalletState } from '../../src/context/walletStore';
import { CancelAction } from '../../src/components/programme/CancelAction';
import { ExtendDeadlineAction } from '../../src/components/programme/ExtendDeadlineAction';
import { PauseAction } from '../../src/components/programme/PauseAction';
import { VerifiersAction } from '../../src/components/programme/VerifiersAction';
import type { CreatorContext } from '../../src/components/programme/CreatorActions';
import { SweepFeeSheet } from '../../src/components/programme/SweepFeeSheet';
import { SweepUnclaimedSheet } from '../../src/components/programme/SweepUnclaimedSheet';
import { PartialRefundSheet } from '../../src/components/funder/PartialRefundSheet';
import { ReleaseBatchSheet } from '../../src/components/recipient/ReleaseBatchSheet';
import type { RecipientAwardFixture } from '../../src/fixtures/recipientFixtures';
import type { ContributionCard } from '../../src/lib/funding';
import { NOW_MS, type SheetName } from './shared';

/** Fixed, made-up addresses: shaped like Stellar ones, owned by nobody. */
const ADDRESS = `GCRE${'A'.repeat(52)}`;
const PROGRAMME = `CPRG${'B'.repeat(52)}`;
const TREASURY = `GTRE${'C'.repeat(52)}`;
const AUTHORITY = `GAUT${'D'.repeat(52)}`;

const NOW_SECONDS = NOW_MS / 1000;
const DAY = 24 * 60 * 60;

/** The simulated network fee every write reports, in stroops. */
const NETWORK_FEE = '1234567';

/** A read that answers at once with `result`. */
const read = <T,>(result: T) => async () => ({ result });
/** A read of a contract `Result`, as `useContractResult` unwraps it. */
const readOk = <T,>(value: T) => async () => ({ result: { unwrap: () => value } });
/** A simulated write: the fee is known, and signing never settles. */
const write = () => async () => ({
  simulationResponse: { minResourceFee: NETWORK_FEE },
  signAndSend: () => new Promise<never>(() => {}),
});
/** Anything the harness does not answer stays loading, as an unanswered RPC would. */
const pending = () => new Promise<never>(() => {});

const methods: Record<string, unknown> = {
  is_paused: read(false),
  total_released: read(0n),
  is_verifier: read(false),
  get_config: readOk({
    release_deadline: BigInt(NOW_SECONDS + 30 * DAY),
    sweep_deadline: BigInt(NOW_SECONDS + 60 * DAY),
    schema: new Uint8Array(32).fill(7),
    treasury: TREASURY,
    creator: ADDRESS,
  }),
  pause: write(),
  cancel: write(),
  extend_release_deadline: write(),
  add_verifier: write(),
  sweep_fee: write(),
  sweep_unclaimed: write(),
  refund_partial: write(),
  release_batch: write(),
};

const programme = new Proxy(
  { options: { contractId: PROGRAMME } },
  { get: (target, key: string) => (key in target ? target[key as 'options'] : (methods[key] ?? pending)) },
) as unknown as Programme;

const soroban = {
  programmeAt: () => programme,
  demoProgramme: programme,
  attest: { get_schema: readOk({ restricted: true, authority: AUTHORITY }), verify: pending },
  rpcUrl: 'http://127.0.0.1:9',
} as unknown as SorobanState;

const wallet: WalletState = {
  status: 'connected',
  address: ADDRESS,
  network: 'TESTNET',
  networkError: null,
  expectedNetwork: 'Testnet',
  connect: async () => {},
  disconnect: () => {},
  recheckNetwork: async () => {},
  signTransaction: pending,
};

const creator: CreatorContext = {
  programmeId: PROGRAMME,
  client: programme,
  phase: 'Open',
  verified: true,
  onChanged: () => {},
};

/** The creator rows render as list items, as they do in the programme page's panel. */
function CreatorRow({ children }: { children: ReactNode }) {
  return <ul className="programme-actions__list">{children}</ul>;
}

/** A button standing in for the panel row that opens a sheet, so focus has somewhere to return. */
function Opened({ label, sheet }: { label: string; sheet: (open: boolean, close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="ui-button ui-button--primary ui-button--sm" onClick={() => setOpen(true)}>
        {label}
      </button>
      {sheet(open, () => setOpen(false))}
    </>
  );
}

const card = {
  programmeId: PROGRAMME,
  name: 'Flood response cash transfers',
  phase: 'Cancelled',
  asset: 'XLM',
  chain: null,
  sample: false,
  amount: 10_000_000_000n,
} as ContributionCard;

const award: RecipientAwardFixture = {
  programmeId: PROGRAMME,
  programmeName: 'Vocational training stipends',
  recipient: ADDRESS,
  granted: '30000000000',
  released: '0',
  tranches: 3,
  tranchesReleased: 0,
  payee: null,
  mode: 'Restricted',
  updatedLedger: 4851002,
  attestationReady: true,
  condition: 'Milestone completed and verified',
};

/** One entry per sheet; the spec opens each name in SHEET_NAMES. */
const SHEETS: Record<SheetName, () => ReactNode> = {
  pause: () => (
    <CreatorRow>
      <PauseAction {...creator} />
    </CreatorRow>
  ),
  cancel: () => (
    <CreatorRow>
      <CancelAction {...creator} />
    </CreatorRow>
  ),
  extend: () => (
    <CreatorRow>
      <ExtendDeadlineAction {...creator} />
    </CreatorRow>
  ),
  verifiers: () => (
    <CreatorRow>
      <VerifiersAction {...creator} />
    </CreatorRow>
  ),
  'sweep-fee': () => (
    <Opened
      label="Send fee"
      sheet={(open, close) =>
        open && (
          <SweepFeeSheet
            programmeId={PROGRAMME}
            open
            onClose={close}
            fee={250_000_000n}
            asset="XLM"
            treasury={TREASURY}
            onSwept={() => {}}
          />
        )
      }
    />
  ),
  'sweep-unclaimed': () => (
    <Opened
      label="Send unclaimed"
      sheet={(open, close) =>
        open && (
          <SweepUnclaimedSheet
            programmeId={PROGRAMME}
            open
            onClose={close}
            asset="XLM"
            treasury={TREASURY}
            onSwept={() => {}}
          />
        )
      }
    />
  ),
  'partial-refund': () => (
    <Opened
      label="Claim part"
      sheet={(open, close) => (
        <PartialRefundSheet
          card={card}
          open={open}
          onClose={close}
          remaining={8_000_000_000n}
          claimedSoFar={2_000_000_000n}
          onClaimed={() => {}}
          sampleDelayMs={0}
        />
      )}
    />
  ),
  'batch-release': () => (
    <Opened
      label="Release several"
      sheet={(open, close) => (
        <ReleaseBatchSheet
          open={open}
          onClose={close}
          award={award}
          asset="XLM"
          tranchesLeft={3}
          reply={null}
          onReleased={() => {}}
        />
      )}
    />
  ),
};

function Harness() {
  const name = new URLSearchParams(window.location.search).get('sheet') ?? '';
  const sheet = name in SHEETS ? SHEETS[name as SheetName] : null;
  return (
    <ThemeProvider>
      <WalletContext.Provider value={wallet}>
        <SorobanContext.Provider value={soroban}>
          <MemoryRouter>
            <main className="sheet-harness" style={{ padding: 'var(--space-6)' }}>
              {sheet ? sheet() : <p>Unknown sheet “{name}”. Use one of: {Object.keys(SHEETS).join(', ')}.</p>}
            </main>
          </MemoryRouter>
        </SorobanContext.Provider>
      </WalletContext.Provider>
    </ThemeProvider>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Harness />
  </StrictMode>,
);
