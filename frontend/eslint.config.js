import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'
import { defineConfig, globalIgnores } from 'eslint/config'

// The app names its network in one place, src/config/network.ts. A testnet
// contract id or URL anywhere else is read on mainnet too and quietly points
// a mainnet build at testnet, so outside src/config/ and tests these fail
// lint. Read NETWORK (passphrase, rpcUrl, contracts, explorer) instead.
const TESTNET_URL = /testnet\.stellar\.org|stellar\.expert\/explorer\/testnet/
const NETWORK_SETTING_HINT =
  'Read the network from NETWORK in src/config/network.ts; only src/config/ may name testnet.'
const noTestnetLiterals = [
  {
    // networks.testnet, registryNetworks.testnet, and networks['testnet'].
    selector:
      "MemberExpression[object.name=/[Nn]etworks$/][property.name='testnet'], MemberExpression[object.name=/[Nn]etworks$/][property.value='testnet']",
    message: `networks.testnet outside the network setting. ${NETWORK_SETTING_HINT}`,
  },
  {
    selector: `Literal[value=${TESTNET_URL}]`,
    message: `A testnet URL outside the network setting. ${NETWORK_SETTING_HINT}`,
  },
  {
    selector: `TemplateElement[value.raw=${TESTNET_URL}]`,
    message: `A testnet URL outside the network setting. ${NETWORK_SETTING_HINT}`,
  },
]

// useTransaction can end idle with an error (a declined signature, a refused
// simulation), so a screen that decides a write failed from
// `tx.phase === 'error'` alone misses failures (#843). Use txFailed(tx) from
// src/hooks/useTransaction.ts, the rule TxSheet shows failures by.
const TX_PHASE_HINT =
  "useTransaction can end idle with an error, so tx.phase alone misses failures. Use txFailed(tx) from src/hooks/useTransaction.ts. See 'Deciding a write's outcome' in frontend/CONTRIBUTING.md."
const noTxPhaseOutcome = [
  {
    // x.phase === 'error', 'error' !== x.phase, and the other equality operators.
    selector:
      "BinaryExpression[operator=/^[!=]==?$/][left.type='MemberExpression'][left.property.name='phase'][right.value='error'], BinaryExpression[operator=/^[!=]==?$/][right.type='MemberExpression'][right.property.name='phase'][left.value='error']",
    message: `A write's outcome decided by comparing .phase with 'error'. ${TX_PHASE_HINT}`,
  },
  {
    // switch (tx.phase) { case 'error': … }
    selector: "SwitchStatement[discriminant.property.name='phase'] > SwitchCase[test.value='error']",
    message: `A write's outcome decided from case 'error' on .phase. ${TX_PHASE_HINT}`,
  },
]

export default defineConfig([
  globalIgnores(['dist', 'dist-mainnet']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      globals: globals.browser,
    },
  },
  {
    files: ['**/*.{ts,tsx}'],
    ignores: ['src/config/**', 'src/test/**', '**/*.test.{ts,tsx}'],
    rules: {
      'no-restricted-syntax': ['error', ...noTestnetLiterals, ...noTxPhaseOutcome],
    },
  },
  {
    // Exceptions to noTxPhaseOutcome, each with its reason. They keep the
    // testnet check: this block replaces the rule's options, not the rule.
    files: [
      // The hook that owns the phase machine: it sets and reads its own phase.
      'src/hooks/useTransaction.ts',
      // Shared transaction UI: TxSheet decides failure with txFailed and
      // TxStatus renders the pending steps from the phase it is handed.
      'src/components/state/TxSheet.tsx',
      'src/components/state/TxStatus.tsx',
    ],
    rules: {
      'no-restricted-syntax': ['error', ...noTestnetLiterals],
    },
  },
])
