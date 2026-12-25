#!/usr/bin/env node
/**
 * Runs every check CI runs on the app, in CI's order, and stops at the first
 * failure, naming it (#846).
 *
 * Usage (from frontend/):
 *   npm run check:all            # everything that can run here
 *   npm run check:all -- --list  # print the checks and the CI step each mirrors
 *
 * The checks and their order are CHECKS below. Each names the CI job and the
 * exact `run:` command it mirrors, and scripts/check-all.test.mjs fails when a
 * job in .github/workflows/ci.yml gains an app check that is not listed here,
 * so this cannot quietly fall behind CI.
 *
 * Two groups need something extra and are skipped, with a message, without it:
 *   - browser checks need Playwright's Chromium (npx playwright install chromium)
 *   - sheet screenshots need Docker (see "Sheet screenshots" in CONTRIBUTING.md)
 *
 * One difference from CI: the `bindings` job first builds the @milepost/*
 * bindings from this checkout's contracts. This runs against the bindings
 * installed in node_modules; for a contract change, run
 * ../scripts/frontend-with-local-bindings.sh first.
 */

import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const frontend = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const root = path.resolve(frontend, '..');

/**
 * `ci` is the job's `run:` command exactly as ci.yml writes it (the test reads
 * ci.yml and compares). `run` is the same command from frontend/; `cwd: 'root'`
 * runs it from the repository root instead. `needs` names what must be
 * installed for it to run.
 */
export const CHECKS = [
  { job: 'bindings', name: 'The app explains every contract error', ci: 'python3 ./scripts/check-error-parity.py', run: 'python3 ./scripts/check-error-parity.py', cwd: 'root' },
  { job: 'bindings', name: 'Build', ci: 'npm run build --prefix frontend', run: 'npm run build' },
  {
    job: 'bindings',
    name: 'Enforce the app bundle size budget',
    ci: './frontend/scripts/check-bundle-size.sh >> "$GITHUB_STEP_SUMMARY"',
    run: './scripts/check-bundle-size.sh >> "$GITHUB_STEP_SUMMARY"',
  },
  { job: 'bindings', name: 'No development-only pages in the build', ci: './frontend/scripts/check-no-dev-pages.sh', run: './scripts/check-no-dev-pages.sh' },
  { job: 'bindings', name: 'Page and component CSS uses design tokens', ci: 'node frontend/scripts/check-design-system.mjs', run: 'node scripts/check-design-system.mjs' },
  { job: 'bindings', name: 'Design-system guard tests', ci: 'npm run test:design-system --prefix frontend', run: 'npm run test:design-system' },
  { job: 'bindings', name: 'Fixtures carry the sample tag', ci: 'npm run check:sample-tags --prefix frontend', run: 'npm run check:sample-tags' },
  { job: 'bindings', name: 'Sample-tag check tests', ci: 'npm run test:sample-tags --prefix frontend', run: 'npm run test:sample-tags' },
  { job: 'bindings', name: 'CSP allows every host the app connects to', ci: 'npm run check:csp --prefix frontend', run: 'npm run check:csp' },
  { job: 'bindings', name: 'CSP check tests', ci: 'npm run test:csp --prefix frontend', run: 'npm run test:csp' },
  { job: 'bindings', name: 'check:all is in step with CI', ci: 'npm run test:check-all --prefix frontend', run: 'npm run test:check-all' },
  { job: 'bindings', name: 'Lint', ci: 'npm run lint --prefix frontend', run: 'npm run lint' },
  { job: 'bindings', name: 'Tests, with coverage floors', ci: 'npm run test:coverage --prefix frontend', run: 'npm run test:coverage' },
  { job: 'bindings', name: 'npm advisories', ci: './frontend/scripts/check-npm-advisories.sh', run: './scripts/check-npm-advisories.sh' },
  { job: 'accessibility', name: 'Every route with axe, light and dark', ci: 'npm run test:a11y --prefix frontend', run: 'npm run test:a11y' },
  { job: 'network', name: 'Test the app\'s local lint rules', ci: 'npm run test:lint-rules --prefix frontend', run: 'npm run test:lint-rules' },
  { job: 'network', name: 'Lint, including no testnet literals', ci: 'npm run lint --prefix frontend', run: null, note: 'same command as Lint above' },
  { job: 'network', name: 'Mainnet build carries no sample ids', ci: 'npm run check:mainnet-build --prefix frontend', run: 'npm run check:mainnet-build' },
  { job: 'browser', name: 'Signed-in and signed-out builds', ci: 'npm run build:browser', run: 'npm run build:browser', needs: 'playwright' },
  { job: 'browser', name: 'Browser checks (smoke, reflow, contrast, keyboard)', ci: 'npm run test:browser', run: 'npm run test:browser', needs: 'playwright' },
  { job: 'screenshots', name: 'Sheet screenshots', ci: './scripts/update-snapshots.sh sheets --check', run: './scripts/update-snapshots.sh sheets --check', needs: 'docker' },
];

/** Why a check cannot run here, or null when it can. */
function missing(needs) {
  if (needs === 'playwright') {
    const probe = spawnSync(
      process.execPath,
      ['--input-type=module', '-e', "import { chromium } from '@playwright/test'; import { existsSync } from 'node:fs'; process.exit(existsSync(chromium.executablePath()) ? 0 : 1)"],
      { cwd: frontend, stdio: 'ignore' },
    );
    return probe.status === 0 ? null : "Playwright's Chromium is not installed (npx playwright install chromium --with-deps)";
  }
  if (needs === 'docker') {
    const probe = spawnSync('docker', ['info'], { stdio: 'ignore' });
    return probe.status === 0 ? null : 'Docker is not available (the sheet screenshots run in the pinned Playwright image)';
  }
  return null;
}

function list() {
  for (const [index, check] of CHECKS.entries()) {
    const extra = check.needs ? ` [needs ${check.needs}]` : check.run === null ? ` [${check.note}]` : '';
    console.log(`${String(index + 1).padStart(2)}. ${check.job.padEnd(13)} ${check.name}${extra}`);
    console.log(`    CI: ${check.ci}`);
  }
}

function main() {
  if (process.argv.includes('--list')) {
    list();
    return 0;
  }
  if (!existsSync(path.join(frontend, 'node_modules'))) {
    console.error('check:all: run npm ci in frontend/ first.');
    return 1;
  }

  const skipped = [];
  let ran = 0;
  const started = Date.now();
  for (const [index, check] of CHECKS.entries()) {
    const label = `[${index + 1}/${CHECKS.length}] ${check.job}: ${check.name}`;
    if (check.run === null) continue;
    const reason = check.needs ? missing(check.needs) : null;
    if (reason) {
      console.log(`\n── ${label}\n   skipped: ${reason}`);
      skipped.push(`${check.name}: ${reason}`);
      continue;
    }
    console.log(`\n── ${label}\n   $ ${check.run}`);
    const result = spawnSync(check.run, {
      cwd: check.cwd === 'root' ? root : frontend,
      shell: true,
      stdio: 'inherit',
      env: { ...process.env, GITHUB_STEP_SUMMARY: process.env.GITHUB_STEP_SUMMARY ?? '/dev/null' },
    });
    if (result.status !== 0) {
      console.error(`\n✖ check:all stopped at ${label}`);
      console.error(`  It is the "${check.name}" step of the ${check.job} job in .github/workflows/ci.yml.`);
      console.error(`  Re-run it alone from frontend/: ${check.run}`);
      return result.status ?? 1;
    }
    ran += 1;
  }

  const seconds = Math.round((Date.now() - started) / 1000);
  console.log(`\n✔ check:all: ${ran} checks passed in ${seconds}s.`);
  if (skipped.length > 0) {
    console.log(`  ${skipped.length} skipped, so CI may still fail on them:`);
    for (const line of skipped) console.log(`  - ${line}`);
  }
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
