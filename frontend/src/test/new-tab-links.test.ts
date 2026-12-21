import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

/**
 * Every link that opens a new tab says so to a screen reader (#847).
 *
 * NewTabLink (src/components/ui/NewTabLink.tsx) adds "(opens in a new tab)"
 * for assistive technology. This test reads the source and fails on any other
 * file that sets `target="_blank"` itself, which would open a tab without
 * warning. eslint.config.js has the same rule, for feedback in the editor.
 *
 * Fix a failure by using <NewTabLink href=…> instead of <a target="_blank">.
 */

// Vitest runs from frontend/ (npm test, and CI with --prefix frontend).
const SRC = resolve(process.cwd(), 'src');
const ALLOWED = new Set(['components/ui/NewTabLink.tsx']);
const NEW_TAB = /target\s*=\s*(?:"_blank"|'_blank'|\{\s*["'`]_blank["'`]\s*\})/;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(tsx|ts)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

describe('links that open a new tab', () => {
  it('all go through NewTabLink, so each announces the new tab', () => {
    const offenders = sourceFiles(SRC).flatMap((path) => {
      const file = relative(SRC, path).split('\\').join('/');
      if (ALLOWED.has(file)) return [];
      return readFileSync(path, 'utf8')
        .split('\n')
        .flatMap((line, index) => (NEW_TAB.test(line) ? [`src/${file}:${index + 1}`] : []));
    });
    expect(offenders, 'Use <NewTabLink> from components/ui instead of target="_blank"').toEqual([]);
  });

  it('recognises every way of writing it', () => {
    for (const line of ['target="_blank"', "target='_blank'", "target={'_blank'}", 'target={"_blank"}', 'target={`_blank`}']) {
      expect(NEW_TAB.test(line), line).toBe(true);
    }
    expect(NEW_TAB.test('target="_self"')).toBe(false);
    expect(NEW_TAB.test('target={target}')).toBe(false);
  });
});
