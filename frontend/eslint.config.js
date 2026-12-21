import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'
import { defineConfig, globalIgnores } from 'eslint/config'
import noLiteralXlmUnit from './eslint-rules/no-literal-xlm-unit.js'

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

// A link that opens a new tab has to say so to a screen reader, or Back stops
// working as they expect. NewTabLink in src/components/ui adds the notice, so
// it is the one place allowed to write target="_blank" (#847).
const NEW_TAB_HINT = 'Use <NewTabLink> from src/components/ui, which tells screen reader users the link opens a new tab.'
const noRawNewTabLinks = [
  {
    selector: "JSXAttribute[name.name='target'] > Literal[value='_blank']",
    message: `target="_blank" outside NewTabLink. ${NEW_TAB_HINT}`,
  },
  {
    selector: "JSXAttribute[name.name='target'] > JSXExpressionContainer > Literal[value='_blank']",
    message: `target="_blank" outside NewTabLink. ${NEW_TAB_HINT}`,
  },
  {
    selector: "JSXAttribute[name.name='target'] > JSXExpressionContainer > TemplateLiteral[quasis.0.value.raw='_blank']",
    message: `target="_blank" outside NewTabLink. ${NEW_TAB_HINT}`,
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
      'no-restricted-syntax': ['error', ...noTestnetLiterals, ...noTxPhaseOutcome, ...noRawNewTabLinks],
    },
  },
  {
    // Exceptions to noTxPhaseOutcome, each with its reason. They keep the
    // other checks: this block replaces the rule's options, not the rule.
    files: [
      // The hook that owns the phase machine: it sets and reads its own phase.
      'src/hooks/useTransaction.ts',
      // Shared transaction UI: TxSheet decides failure with txFailed and
      // TxStatus renders the pending steps from the phase it is handed.
      'src/components/state/TxSheet.tsx',
      'src/components/state/TxStatus.tsx',
    ],
    rules: {
      'no-restricted-syntax': ['error', ...noTestnetLiterals, ...noRawNewTabLinks],
    },
  },
  {
    // The one component that may open a new tab itself. It keeps the other
    // checks: this block replaces the rule's options, not the rule.
    files: ['src/components/ui/NewTabLink.tsx'],
    rules: {
      'no-restricted-syntax': ['error', ...noTestnetLiterals, ...noTxPhaseOutcome],
    },
  },
  {
    // Programme amounts are in the programme's own asset, never a fixed
    // "XLM" (#844). See eslint-rules/no-literal-xlm-unit.js for what is
    // reported, and frontend/CONTRIBUTING.md for how to run it.
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/**/*.test.{ts,tsx}', 'src/test/**'],
    plugins: { milepost: { rules: { 'no-literal-xlm-unit': noLiteralXlmUnit } } },
    rules: { 'milepost/no-literal-xlm-unit': 'error' },
  },
  {
    // Allowlist: code where XLM really is the unit. Every entry needs a
    // reason. A file that also shows programme amounts does not belong here:
    // disable the rule on the one line instead, with a `-- reason`.
    files: [
      // Network fees are always paid in XLM, whatever the programme's asset.
      'src/lib/txFee.ts',
      // Shows a transaction's network fee, in XLM.
      'src/components/state/TxStatus.tsx',
      // The wallet's native (XLM) balance and the testnet Friendbot top-up.
      'src/components/layout/AccountMenu.tsx',
      // Friendbot funds testnet accounts in XLM.
      'src/lib/friendbot.ts',
      // Dev-only component gallery with made-up figures; never built for
      // production (scripts/check-no-dev-pages.sh).
      'src/pages/dev/**',
    ],
    rules: { 'milepost/no-literal-xlm-unit': 'off' },
  },
])
