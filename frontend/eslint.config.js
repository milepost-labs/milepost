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
      'no-restricted-syntax': ['error', ...noTestnetLiterals],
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
