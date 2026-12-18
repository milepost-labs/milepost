/**
 * Keeps `npm run check:all` (scripts/check-all.mjs) in step with CI (#846).
 *
 * Reads the app jobs in .github/workflows/ci.yml and fails when one of them
 * runs a check that check-all.mjs does not list, lists one CI no longer runs,
 * or lists them out of CI's order. Also checks the runner itself stops at the
 * first failure and names it.
 *
 * Run: npm run test:check-all (from frontend/)
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHECKS } from './check-all.mjs';

const frontend = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const workflow = path.resolve(frontend, '..', '.github', 'workflows', 'ci.yml');

/** The app jobs, and in `bindings` only the steps about the app. */
const APP_JOBS = ['bindings', 'accessibility', 'network', 'browser', 'screenshots'];
const NOT_CHECKS = [
  /^npm ci --prefix frontend$/, // install
  /^npx playwright install/, // install
  /frontend-with-local-bindings\.sh/, // builds and installs the bindings, checks nothing
  /coverage-summary\.mjs/, // writes the job summary, checks nothing
];
const BINDINGS_APP_STEP = /frontend|check-error-parity/;

/** `run:` commands per job, one per command line, in file order. */
export function runCommands(yaml) {
  const jobs = {};
  let job = null;
  let block = null; // indentation of a `run: |` block's lines
  for (const line of yaml.split('\n')) {
    const jobMatch = line.match(/^ {2}([\w-]+):\s*$/);
    if (jobMatch) {
      job = jobMatch[1];
      jobs[job] = [];
      block = null;
      continue;
    }
    if (!job) continue;
    if (block !== null) {
      const indent = line.match(/^ */)[0].length;
      if (line.trim() === '' || indent >= block) {
        if (line.trim() !== '') jobs[job].push(line.trim());
        continue;
      }
      block = null;
    }
    const run = line.match(/^(\s*)(?:- )?run:\s*(.*)$/);
    if (!run) continue;
    if (run[2] === '|' || run[2] === '>') block = run[1].length + 2;
    else jobs[job].push(run[2].trim());
  }
  return jobs;
}

const COMMAND = /^(npm |npx |node |python3 |\.\/|\.\.\/)/;

function appChecksInCi() {
  const jobs = runCommands(readFileSync(workflow, 'utf8'));
  return APP_JOBS.flatMap((job) =>
    (jobs[job] ?? [])
      .filter((command) => COMMAND.test(command))
      .filter((command) => !NOT_CHECKS.some((pattern) => pattern.test(command)))
      .filter((command) => job !== 'bindings' || BINDINGS_APP_STEP.test(command))
      .map((command) => ({ job, ci: command })),
  );
}

test('every app check CI runs is in check:all, in the same order', () => {
  const inCi = appChecksInCi().map(({ job, ci }) => `${job}: ${ci}`);
  const listed = CHECKS.map(({ job, ci }) => `${job}: ${ci}`);
  for (const check of inCi) {
    assert.ok(listed.includes(check), `CI runs "${check}", but scripts/check-all.mjs does not list it`);
  }
  for (const check of listed) {
    assert.ok(inCi.includes(check), `scripts/check-all.mjs lists "${check}", which CI no longer runs`);
  }
  assert.deepEqual(listed, inCi, 'scripts/check-all.mjs lists the checks in a different order from CI');
});

test('the workflow parser reads single-line and block run steps', () => {
  const yaml = [
    'jobs:',
    '  app:',
    '    steps:',
    '      - name: One',
    '        run: npm run lint --prefix frontend',
    '      - name: Two',
    '        run: |',
    '          set +e',
    '          npm run test:coverage --prefix frontend',
    '          exit $status',
    '      - uses: actions/checkout@abc',
    '  other:',
    '    steps:',
    '      - run: ./scripts/x.sh',
  ].join('\n');
  assert.deepEqual(runCommands(yaml), {
    app: ['npm run lint --prefix frontend', 'set +e', 'npm run test:coverage --prefix frontend', 'exit $status'],
    other: ['./scripts/x.sh'],
  });
});

test('every check that runs has a command, and every skipped one says why', () => {
  for (const check of CHECKS) {
    assert.ok(check.run || check.note, `${check.name} has neither a command nor a note`);
    if (check.needs) assert.match(check.needs, /^(playwright|docker)$/);
  }
});

test('stops at the first failing check and names it', () => {
  // A copy of the runner whose checks are three shell commands, the second failing.
  const dir = mkdtempSync(path.join(tmpdir(), 'check-all-'));
  mkdirSync(path.join(dir, 'scripts'));
  mkdirSync(path.join(dir, 'node_modules'));
  const source = readFileSync(path.join(frontend, 'scripts', 'check-all.mjs'), 'utf8').replace(
    /export const CHECKS = \[[\s\S]*?\n\];/,
    `export const CHECKS = [
  { job: 'bindings', name: 'First', ci: 'a', run: 'echo first-ran' },
  { job: 'bindings', name: 'Second', ci: 'b', run: 'echo second-ran; exit 7' },
  { job: 'network', name: 'Third', ci: 'c', run: 'echo third-ran' },
];`,
  );
  writeFileSync(path.join(dir, 'scripts', 'check-all.mjs'), source);
  const result = spawnSync(process.execPath, [path.join(dir, 'scripts', 'check-all.mjs')], { encoding: 'utf8' });
  assert.equal(result.status, 7);
  assert.match(result.stdout, /first-ran/);
  assert.match(result.stdout, /second-ran/);
  assert.doesNotMatch(result.stdout, /third-ran/);
  assert.match(result.stderr, /check:all stopped at \[2\/3\] bindings: Second/);
  assert.match(result.stderr, /Re-run it alone from frontend\/: echo second-ran; exit 7/);
});
