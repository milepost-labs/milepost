// Run: npm run test:lint-rules
//
// Lints snippets through the app's real eslint.config.js, so this covers the
// no-restricted-syntax selectors and the list of exceptions together (#843).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';

const cwd = fileURLToPath(new URL('..', import.meta.url));
const eslint = new ESLint({ cwd });

async function phaseErrors(code, filePath = 'src/components/Example.tsx') {
  const [result] = await eslint.lintText(code, { filePath });
  return result.messages.filter(
    (m) => m.ruleId === 'no-restricted-syntax' && m.message.includes('.phase'),
  );
}

describe('no-restricted-syntax: a write outcome from tx.phase alone (#843)', () => {
  for (const code of [
    "export const f = (tx: { phase: string }) => tx.phase === 'error';",
    "export const f = (tx: { phase: string }) => tx.phase !== 'error';",
    "export const f = (tx: { phase: string }) => 'error' == tx.phase;",
    "export const f = (tx: { phase: string }) => { switch (tx.phase) { case 'error': return 1; default: return 0; } };",
    "export const f = (s: { tx: { phase: string } }) => s.tx.phase === 'error';",
  ]) {
    it(`flags: ${code}`, async () => {
      assert.equal((await phaseErrors(code)).length, 1);
    });
  }

  for (const code of [
    "import { txFailed } from '../hooks/useTransaction';\nexport const f = (tx: Parameters<typeof txFailed>[0]) => txFailed(tx);",
    "export const f = (tx: { phase: string }) => tx.phase === 'success';",
    "export const f = (read: { status: string }) => read.status === 'error';",
  ]) {
    it(`allows: ${code}`, async () => {
      assert.equal((await phaseErrors(code)).length, 0);
    });
  }

  for (const file of [
    'src/hooks/useTransaction.ts',
    'src/components/state/TxSheet.tsx',
    'src/components/state/TxStatus.tsx',
  ]) {
    it(`allows the exception ${file}`, async () => {
      const code = "export const f = (tx: { phase: string }) => tx.phase === 'error';";
      assert.equal((await phaseErrors(code, file)).length, 0);
    });
  }

  it('keeps the testnet check in the exception files', async () => {
    const [result] = await eslint.lintText("export const u = 'https://soroban-testnet.stellar.org';", {
      filePath: 'src/hooks/useTransaction.ts',
    });
    assert.ok(result.messages.some((m) => m.ruleId === 'no-restricted-syntax' && /testnet/i.test(m.message)));
  });

  it('does not check tests', async () => {
    const code = "export const f = (tx: { phase: string }) => tx.phase === 'error';";
    assert.equal((await phaseErrors(code, 'src/components/Example.test.tsx')).length, 0);
  });
});
