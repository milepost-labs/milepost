// Run: npm run test:unused
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { allowlistProblems, check, unreferencedPublicFiles } from './check-public-assets.mjs';

function fixture(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'public-assets-'));
  for (const [file, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), content);
  }
  return root;
}

describe('check-public-assets (#842)', () => {
  it('passes when every public file is named from src/, index.html or api/', () => {
    const root = fixture({
      'public/favicon.svg': '<svg/>',
      'public/img/hero.webp': 'x',
      'public/og.png': 'x',
      'index.html': '<link rel="icon" href="/favicon.svg">',
      'src/Hero.tsx': "const src = '/img/hero.webp';",
      'api/share.ts': "const og = 'og.png';",
    });
    assert.deepEqual(check(root).unreferenced, []);
  });

  it('fails on a file in public/ that nothing names', () => {
    const root = fixture({
      'public/favicon.svg': '<svg/>',
      'public/unused.png': 'x',
      'index.html': '<link rel="icon" href="/favicon.svg">',
    });
    assert.deepEqual(check(root).unreferenced, ['unused.png']);
  });

  it('does not count a reference from outside src/, index.html and api/', () => {
    const root = fixture({
      'public/only-in-docs.png': 'x',
      'README.md': '![](public/only-in-docs.png)',
      'tests/x.spec.ts': "'/only-in-docs.png'",
    });
    assert.deepEqual(check(root).unreferenced, ['only-in-docs.png']);
  });

  it('skips allowlisted files', () => {
    assert.deepEqual(unreferencedPublicFiles(['a.txt', 'b.txt'], '', { 'a.txt': 'licence' }), ['b.txt']);
  });

  it('rejects an allowlist entry with no reason, or for a file that is gone', () => {
    assert.deepEqual(allowlistProblems(['a.txt'], { 'a.txt': ' ', 'gone.txt': 'old' }), [
      'a.txt: allowlisted without a reason',
      'gone.txt: allowlisted but not in public/; remove the entry',
    ]);
  });

  it('passes on the app as it is', () => {
    const { unreferenced, problems } = check();
    assert.deepEqual(unreferenced, []);
    assert.deepEqual(problems, []);
  });
});
