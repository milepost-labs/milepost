// Run: npm run test:lint-rules
import { describe, it } from 'node:test';
import { RuleTester } from 'eslint';
import rule from './no-literal-xlm-unit.js';

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const tester = new RuleTester({
  languageOptions: {
    ecmaVersion: 'latest',
    sourceType: 'module',
    parserOptions: { ecmaFeatures: { jsx: true } },
  },
});

const error = { messageId: 'literalXlm' };

tester.run('no-literal-xlm-unit', rule, {
  valid: [
    // The programme's own asset.
    'formatAmount(x, { asset })',
    'describeAmount(x, asset)',
    'formatIn(x, programmeAsset)',
    'const el = <AmountField asset={asset} />',
    'const el = <p>{formatAmount(x, { asset })} {asset}</p>',
    // Prose naming the network coin is not an amount's unit.
    'const el = <p>You pay your own network fees in XLM.</p>',
    'const s = `Each programme pays in its own asset: XLM on ${name}.`',
    // Not an amount formatter.
    "const info = { code: 'XLM', issuer: null }",
    "const native = code === 'XLM'",
  ],
  invalid: [
    { code: "formatAmount(x, { asset: 'XLM' })", errors: [error] },
    { code: "describeAmount(x, 'XLM')", errors: [error] },
    { code: 'formatIn(x, "XLM")', errors: [error] },
    { code: "lib.formatAmount(x, { asset: 'XLM' })", errors: [error] },
    { code: 'const el = <AmountField asset="XLM" />', errors: [error] },
    { code: "const el = <AmountField asset={'XLM'} />", errors: [error] },
    { code: 'const el = <Field placeholder="e.g. 25,000 XLM" />', errors: [error] },
    { code: 'const el = <p>{amount} XLM</p>', errors: [error] },
    { code: 'const el = <p>Raised 1,000 XLM so far</p>', errors: [error] },
    { code: 'const s = `${amount} XLM`', errors: [error] },
    { code: "const el = <p>{ok ? '5 XLM' : ''}</p>", errors: [error] },
  ],
});
