# Contributing to Milepost

Welcome, and thank you for your interest in contributing to Milepost! This guide covers everything you need to go from a clean checkout to an open pull request: local setup, running checks, documentation standards, and the issue workflow.

## Table of Contents
1. [Prerequisites](#1-prerequisites)
2. [Local Setup](#2-local-setup)
3. [Frontend](#3-frontend)
4. [Running Contract Checks](#4-running-contract-checks)
5. [Documentation Standards](#5-documentation-standards)
6. [Issue and PR Workflow](#6-issue-and-pr-workflow)
7. [Error Code Stability Policy](#7-error-code-stability-policy)
8. [Release Process](#8-release-process)

---

## 1. Prerequisites

| Tool | Minimum version | Notes |
| :--- | :--- | :--- |
| Node.js | 18+ | 22 is recommended for CI alignment |
| npm | 8+ | Do not use pnpm or yarn — it creates lockfile conflicts |
| Rust + Cargo | stable (1.74+) | Install via [rustup.rs](https://rustup.rs/) |
| wasm32v1-none | — | `rustup target add wasm32v1-none` |
| Stellar CLI | 21+ | [Installation guide](https://developers.stellar.org/docs/build/smart-contracts/getting-started/setup) |
| Freighter wallet | latest | [freighter.app](https://www.freighter.app/) — browser extension for UI testing |

---

## 2. Local Setup

**Clone**
```bash
git clone https://github.com/milepost-labs/milepost.git
cd milepost
```

The web app is in [`frontend/`](frontend/), with its own setup guide in
[frontend/CONTRIBUTING.md](frontend/CONTRIBUTING.md).

**Pre-commit hooks (opt-in)**
To automatically check formatting (`rustfmt`) on changed files before each commit:
```bash
./scripts/install-hooks.sh
```
The hook runs only on staged files for speed. If you need to bypass it in an emergency, use `git commit --no-verify`.

**Development Container**
If you use VS Code or GitHub Codespaces, you can open the repository in a pre-configured Dev Container that includes all pinned toolchains (Rust stable with `wasm32v1-none`, Stellar CLI 27.1.0, and Node.js 24):
1. Open the project in VS Code.
2. When prompted, select **Reopen in Container** (or run `Dev Containers: Reopen in Container` from the Command Palette).
Tool versions in `.devcontainer/Dockerfile` match `.github/workflows/ci.yml`. When updating toolchain versions, update both.

**Task Runner (`just` or `make`)**
Common commands and workflows are available via `just` (or standard `make`):
* `just build` / `make build` — Build contract WASM artifacts
* `just test` / `make test` — Run workspace tests (encodes WASM build order dependency)
* `just lint` / `make lint` — Run `cargo fmt` check and `cargo clippy` (encodes WASM build order dependency)
* `just frontend-local-bindings` / `make frontend-local-bindings` — Build and test the app in `frontend/` against this checkout's bindings after changing a contract
* `just deploy` / `make deploy` — Deploy contracts using `./scripts/deploy.sh`
* `just seed` / `make seed` — Seed protocol scenario data using `./scripts/seed.sh`
* `just` / `make help` — List all available tasks

---

## 3. Frontend

The web app lives in [`frontend/`](frontend/), and the indexer that builds the
lists it reads in [milepost-indexer](https://github.com/milepost-labs/milepost-indexer).
Both have their own contributing guides and checks, and both install published
`@milepost/*` versions, so neither sees a contract change until it is released.

If you change a contract's interface, or any event it emits, check them against
your change before opening the PR, with milepost-indexer cloned next to this
repository:

```bash
./scripts/frontend-with-local-bindings.sh frontend ../milepost-indexer
npm run build --prefix frontend && npm test --prefix frontend
npm run typecheck --prefix ../milepost-indexer && npm test --prefix ../milepost-indexer
```

An event rename is the case to watch: the app may not touch the event at all,
while the indexer stops decoding it and quietly publishes shorter lists. Its
tests decode events through the bindings' own specs, so they fail on it.

CI does the same on every PR, in the `bindings` job. The app's tests run there
even when the build's typecheck (or lint) fails, as long as the bindings
installed, so a PR with a type error still shows which tests pass. The job
still fails. To run just the tests the way CI does, after the bindings script:

```bash
npm run test:coverage --prefix frontend   # what CI runs, with the coverage floors
npm test --prefix frontend                # the same tests, without coverage
```

The same job also installs the packages the way an integrator would. If you
change anything in `packages/*/package.json` (`exports`, `typings`, `type`,
`files`), run this after building the packages:

```bash
./scripts/check-bindings-consumable.sh
```

It packs all five packages, installs the tarballs into an empty project,
imports each one under Node ESM and typechecks a file that constructs every
`Client` with `tsc --noEmit` (`module: nodenext`). A broken `exports` map or a
missing type file fails it, even though `npm pack --dry-run` would not notice.
It needs network access to the npm registry. Build the packages first with
`npm ci && npm run build` in each `packages/<name>`, or by running
`./scripts/frontend-with-local-bindings.sh`, which builds them on the way.

The same job fails if a component shows a `FIXTURE_*` stand-in without its
"Sample data" tag. See [Sample data](frontend/CONTRIBUTING.md#sample-data) in
the frontend guide for the rule, the allowlist and how to run the check
locally (`npm run check:sample-tags --prefix frontend`).

CI also checks that every page and component CSS file uses design tokens
(`frontend/scripts/check-design-system.mjs`), failing on hard-coded colours or
spacing off the 4px scale. See [Design-system guard](frontend/CONTRIBUTING.md#design-system-guard)
for details and how to run it locally (`npm run check:design-system --prefix frontend`
or with `--diff-base <commit>` for diff mode).
### Run every app check before you push

CI runs about twenty checks on the app, across the `bindings`, `accessibility`,
`network`, `browser` and `screenshots` jobs: lint, build and tests, but also the
bundle budget, the sample-tag check, the design-system guard, the CSP check, the
mainnet build and more. One command runs them all, in CI's order, and stops at
the first failure, naming the check and the CI step it mirrors:

```bash
cd frontend
npm ci                          # first time, or after a dependency change
npm run check:all               # every app check CI runs
npm run check:all -- --list     # just print them, with the CI command each mirrors
```

Two groups need something extra, and are skipped with a message saying so when
it is missing, so a skipped check can still fail in CI:

- the browser checks need Playwright's Chromium
  (`npx playwright install chromium --with-deps`);
- the sheet screenshots need Docker (see [Sheet screenshots](#sheet-screenshots)).

It runs against the `@milepost/*` bindings installed in `frontend/node_modules`.
If your change touches a contract, run
`./scripts/frontend-with-local-bindings.sh frontend ../milepost-indexer` first,
as the `bindings` job does.

The list lives in `frontend/scripts/check-all.mjs`. The `bindings` job runs
`npm run test:check-all --prefix frontend`, which reads
`.github/workflows/ci.yml` and fails when an app job gains a check the list does
not have, or drops one it does. When you add a check to CI, add it there too.

### Contract error explanations

Every `#[contracterror]` variant in `contracts/` must have a plain-language
explanation in `frontend/src/lib/errors.ts`, so no failure reaches a user as
"unknown error". The `bindings` job checks both directions on every pull
request: a code the app does not explain, and an explanation for a code the
contract no longer has. Run it locally from the repository root:

```bash
python3 scripts/check-error-parity.py
```

It lists each mismatch by contract, code and variant name. When you add an
error variant, add its entry to the matching table in the same pull request.

### Automated accessibility checks

Every route in `frontend/src/routes.ts` is rendered in jsdom, in both the light
and dark themes, and checked with [axe-core](https://github.com/dequelabs/axe-core).
A serious or critical violation fails the build. The contracts, the wallet and
the index are mocked, so the check never touches the network.

Run it locally from `frontend/`:

```bash
cd frontend
npm ci            # first time, or after a dependency change
npm run test:a11y # every route, both themes
```

The `accessibility` job in `.github/workflows/ci.yml` runs the same command on
every pull request to `dev` and on pushes to `dev` and `main`. To silence a
rule, add an entry to `ACCESSIBILITY_EXCEPTIONS` in
`frontend/src/test/accessibility.test.tsx` with a `reason`; the suite fails on
an entry with no reason. Fixing the page is always preferred.

### Browser checks

The `browser` job in [`.github/workflows/ci.yml`](.github/workflows/ci.yml) opens
the built app in Chromium, served with the headers [`frontend/vercel.json`](frontend/vercel.json)
sends in production, and checks these on every pull request:

- **Smoke:** every page loads with no uncaught error, no console error and no
  Content-Security-Policy violation. A page that loads a host the policy does
  not allow fails the job and names the page.
- **Reflow:** no page scrolls sideways at 320 CSS px, which is 400% zoom on a
  1280 px screen (WCAG 1.4.10). The check runs signed in and signed out. A wide
  table may scroll inside its own container; the page itself may not.
- **Contrast:** every page, in light and dark, passes axe-core's `color-contrast`
  rule in Chromium, so text meets 4.5:1 against what is behind it
  (`frontend/tests/browser/contrast.spec.ts`). Fix a colour in
  `frontend/src/styles/tokens.css`, not on the page. A failure that cannot be
  fixed goes in `CONTRAST_EXCEPTIONS` in that file, with a reason. The jsdom suite
  cannot see colours, which is why this check exists.
- **Keyboard:** contribute, apply and release each complete using only Tab,
  Shift+Tab, Enter and typing, and every control the keyboard lands on shows a
  focus ring (`frontend/tests/browser/keyboard.spec.ts`). Vote and attest are not
  covered yet: in the fixture build they submit to the Soroban RPC, so they would
  reach the testnet from CI.
- **Text spacing:** every page conforms to WCAG 1.4.12 by not clipping or
  overlapping text when line height, letter spacing and word spacing are
  increased (`frontend/tests/browser/text-spacing.spec.ts`). Content must remain
  readable and usable for people who override text spacing with a stylesheet.

Run it locally from `frontend/`:

```bash
cd frontend
npm ci                                        # first time, or after a dependency change
npx playwright install chromium --with-deps   # first time
npm run build:browser                         # two builds: signed in, and signed out
npm run test:browser
```

The signed-in build uses fixture mode, so the wallet is connected and the index
is answered from `frontend/tests/fixtures/`. The signed-out build has no
fixtures and is for layout only. A failure names the page and the element. The
HTML report is in `frontend/playwright-report/`.

Each allowed console error needs an entry in `ALLOWED_CONSOLE_ERRORS` in
[`frontend/tests/browser/support.ts`](frontend/tests/browser/support.ts), with a
reason in the comment above it.
A request whose 404 is an expected answer (the description store, which is a
serverless function absent from a static build) goes in `ALLOWED_404_URLS` in the
same file, matched on its URL, also with a reason.

### Local Development Modes
- **Fixture Mode:** Run `VITE_FIXTURES=1 npm --prefix frontend run dev` to run and inspect UI screens locally without requiring an active wallet connection or testnet funds.
- **Component Gallery:** In dev mode, open `/dev/ui` in the browser to inspect all components from `src/components/ui/` and `src/components/state/`. It is left out of production builds, and CI fails if it ever reaches one (`frontend/scripts/check-no-dev-pages.sh`).

---

## 3a. Visual Regression Screenshots

There are two screenshot suites:

- **Main screens** (`frontend/tests/screenshots.spec.ts`): five key screens
  (landing page, programme directory, programme detail, funder dashboard,
  recipient dashboard), in light and dark themes at 360 px and 1280 px. Their
  baselines are not committed yet, so CI does not run this suite; the sections
  below up to [Sheet screenshots](#sheet-screenshots) describe it.
- **Sheets** (`frontend/tests/sheet-screenshots.spec.ts`): the creator and
  grace-period sheets at their confirm step. CI runs it on every pull request
  to `dev`. See [Sheet screenshots](#sheet-screenshots).

### How it works

- The app is built in **fixture mode** (`VITE_FIXTURES=1`) with a local
  indexer stub, so screenshots are fully deterministic: no testnet reads, no
  stale-index warnings, fixed wallet address, fixed programme list.
- [Playwright](https://playwright.dev/) drives a headless Chromium and
  takes full-page screenshots with animations disabled.
- Baselines are committed to `frontend/tests/screenshots/` and versioned with
  the code, so the diff is visible in review exactly like any other file change.

### Running locally

```bash
cd frontend

# First time only — downloads Chromium (~150 MB):
npx playwright install chromium --with-deps

# Run the screenshot suite (builds the app, starts the fixture server,
# compares against committed baselines):
npm run screenshots
```

A mismatch prints the diff path and exits non-zero. Open
`frontend/playwright-report/index.html` to see the pixel diff.

### Updating baselines after an intentional styling change

```bash
cd frontend
./scripts/update-snapshots.sh
```

This rebuilds and re-runs Playwright with `--update-snapshots`, overwrites
the committed PNGs, and prints a `git diff --stat` reminder. Review the diff,
confirm only the intended screens changed, then commit the new baselines in the
same PR as the styling change.

### Sheet screenshots

The creator's sheets (pause, cancel, extend the release deadline, add a
verifier) and the grace-period sheets (send the protocol fee, send unclaimed
refunds, claim part of a refund, release several tranches) each have a baseline
of their confirm step, the last screen before the wallet is asked to sign, in
light and dark, at 1440 px and 360 px: 32 images in
`frontend/tests/screenshots/sheet-screenshots.spec.ts/`.

- A harness page (`frontend/tests/sheets/`) mounts the real sheet components
  with a stand-in contract client, so the confirm step renders with a fixed
  network fee and nothing reaches the RPC. It is built on its own into
  `frontend/dist-sheets/` and never reaches the app's build.
- The clock, the time zone and the locale are fixed, and the fonts are the
  app's own, bundled from the `@fontsource` packages (pinned by
  `package-lock.json`), so every run draws the same pixels.
- The screenshots are taken in the Playwright Docker image pinned (by digest) in
  `frontend/scripts/update-snapshots.sh`, on your machine and in CI alike, so
  the browser build and the fonts are the same. Comparison has no tolerance:
  one changed pixel fails.

Run it locally from `frontend/` (needs Docker; the first run pulls the image,
about 2 GB):

```bash
cd frontend
npm ci                                          # builds the harness on the host
./scripts/update-snapshots.sh sheets --check    # compare, exactly as CI does
./scripts/update-snapshots.sh sheets            # rewrite the baselines after an intended change
```

A mismatch exits non-zero; open `frontend/playwright-report/index.html` for the
expected, actual and diff images. To look at a sheet while working on it, run
`npx vite --config tests/sheets/vite.config.ts` and open `/?sheet=pause` (or
`cancel`, `extend`, `verifiers`, `sweep-fee`, `sweep-unclaimed`,
`partial-refund`, `batch-release`).

The `screenshots` job in `.github/workflows/ci.yml` runs the same `--check` on
every pull request to `dev` and on pushes to `dev` and `main`. On a failure it
uploads the Playwright report and the diff images as artefacts. If the change
is intended, regenerate the baselines with the script, look at every changed
image, and commit them in the same PR. Adding a sheet: give it an entry in
`SHEETS` in `tests/sheets/main.tsx` and `tests/sheets/shared.ts`, and its steps
in `tests/sheet-screenshots.spec.ts`; a sheet with no baseline fails rather than
writing one.

### Typechecking the examples

The scripts in `examples/` show integrators how to use the published `@milepost/*` packages. CI typechecks them against the locally built bindings in the `bindings` job on every pull request, so a binding change that would break them fails the build rather than surprising an integrator.

To run the same check locally after changing a contract or regenerating bindings:

```bash
./scripts/typecheck-examples.sh
```

It builds any binding package that has no `dist/` yet, installs the TypeScript version pinned in `examples/package-lock.json`, overlays the local bindings and typechecks every script.

---

## 4. Running Contract Checks

Milepost's Soroban contracts are structured as a workspace in the root directory (e.g., `contracts/attest`, `contracts/program`, `contracts/registry`, etc.). 

Run these checks from the **root** of the repository:

```bash
# Format check
cargo fmt --all --check

# Lint
cargo clippy --workspace -- -D warnings

# Unit tests
cargo test --workspace
```

To build the WASM artifacts for deployment:
```bash
stellar contract build
```
The compiled outputs will land in `target/wasm32-unknown-unknown/release/`.

**The wasm build must come first.** `registry`'s tests `contractimport!` the
built programme, so running clippy or tests before building produces failures
that look like unrelated logic errors — and a stale artifact silently tests the
wrong contract. See the [testing guide](docs/testing-guide.md) for the ordering
rule, bindings regeneration, and the generated-file and fixture traps that have
cost review rounds.

### Property test partitioning

The `contracts/program` crate includes property-based tests that take significantly
longer than other tests. CI runs these in a separate step in parallel with the
remaining test suite to reduce overall wall-clock time, using
[cargo-nextest](https://nexte.st/) with partitions defined in [`nextest.toml`](nextest.toml).

To run only the property tests locally:

```bash
cargo install cargo-nextest  # once
cargo nextest run --group property-tests
```

To run the remaining tests (excluding property tests):

```bash
cargo nextest run --group unit-tests
```

To run all tests in one command (the original behaviour):

```bash
cargo nextest run
```

### Coverage

CI enforces a minimum line-coverage threshold on every pull request. It uses
[`cargo-llvm-cov`](https://github.com/taiki-e/cargo-llvm-cov), installed as a
prebuilt binary.

To run the same check locally:

```bash
cargo install cargo-llvm-cov --locked   # once, or use a prebuilt binary
cargo llvm-cov --all-features --summary-only --fail-under-lines 90
```

Omit `--fail-under-lines` to see the report without enforcing the threshold.
The threshold and the exact command CI runs are in
[`.github/workflows/ci.yml`](.github/workflows/ci.yml).

### Mutation testing

CI runs [`.github/workflows/mutants.yml`](.github/workflows/mutants.yml) on
every pull request to `dev` (mutating changed lines only) and on a weekly
sharded schedule across all load-bearing contract crates. Configuration lives
in [`.cargo/mutants.toml`](.cargo/mutants.toml), which runs each mutated
package's own deterministic test suite (skipping randomized property tests so
verdicts stay deterministic and fast).

To run mutation testing locally:

```bash
cargo install --locked cargo-mutants     # once, or use a prebuilt binary

# Verify .cargo/mutants.toml exclusion counts
./scripts/mutants.sh --check-excludes

# Mutate a single contract crate (e.g. registry)
./scripts/mutants.sh --jobs 2 -p milepost-registry

# Mutate only lines changed relative to dev
git diff dev...HEAD > /tmp/pr.diff
./scripts/mutants.sh --jobs 2 --in-diff /tmp/pr.diff
```

### Mutation testing

The load-bearing contracts (programme, registry, attest, record, policy-spend)
are mutation-tested with [cargo-mutants](https://mutants.rs): each run makes
small deliberate changes to a contract and checks that a test fails on every
one. On every pull request CI mutates the lines you changed in those contracts,
and the `mutants` check **fails if any of those changes goes unnoticed by the
tests**. A full run over every contract runs weekly and on demand, in eight
shards.

Run the same check locally before pushing a contract change:

```bash
cargo install --locked cargo-mutants   # once
rustup target add wasm32v1-none        # once, if rustup has not already

git diff dev... > /tmp/pr.diff
./scripts/mutants.sh --in-diff /tmp/pr.diff    # what CI runs on your PR
./scripts/mutants.sh -F 'Programme::refund'    # or just the functions you touched
./scripts/mutants.sh --check-excludes          # only check .cargo/mutants.toml
```

The script prints any surviving mutants grouped by function. Each one needs a
test that fails on it, or, if it genuinely cannot change behaviour, an entry in
`.cargo/mutants.toml` saying why. The [testing guide](docs/testing-guide.md#mutation-testing)
covers reading the report, the full run, and how to tell the two apart.

Two things the script does that a bare `cargo mutants` does not:

- **It builds the wasm first.** cargo-mutants builds each mutant in a copy of
  the workspace without `target/`, and the registry and record tests import
  built wasm. Their `build.rs` writes that import with an absolute path taken
  from `MILEPOST_WASM_DIR`, which the script points at this checkout's build.
  Without it no mutant compiles: every one is reported "unviable" and nothing is
  tested. The script fails a run in which more than 5% of mutants are unviable
  (or all of them, for a run under 20), so that cannot pass quietly again.
- **It checks the exclusions.** Entries in `exclude_re` match a mutant by
  operator and function (`'replace < with <= in Programme::review$', # 2`),
  never by line number, so they survive edits. Each ends with the number of
  mutants it is meant to exclude, and the script fails when a pattern matches a
  different number: a new comparison with the same operator in that function is
  a real mutant, and must not be excluded without someone reading it.
- **It lists unviable mutants.** A mutant that does not compile tests nothing,
  so the report lists each one by function, and the run fails when more than 5%
  are unviable. See [Mutants that do not compile](docs/testing-guide.md#mutants-that-do-not-compile)
  for the causes already handled in `.cargo/mutants.toml`.

---

### Licences, duplicate crates and sources

The `check` job runs `cargo deny check licenses bans sources` against
[`deny.toml`](deny.toml):

- **Licences:** each crate's licence must be on the allow-list. An expression
  such as `MIT OR Apache-2.0` passes when any alternative is allowed.
- **Duplicates:** two versions of one crate are reported as warnings, not
  failures.
- **Sources:** crates come from crates.io, and from the one git repository the
  lockfile pins (`stellar/passkey-kit`). Any other source fails the check.

To run it locally, install cargo-deny once and run it from the repository root:

```bash
cargo install cargo-deny --locked   # once
cargo deny check licenses bans sources
```

A new licence or a new git source is a decision for the pull request that needs
it. Add the entry to `deny.toml` in that PR, and say why in the description.

---

## 5. Documentation Standards

* **Code comments:** Only add a comment when the *why* is non-obvious — a hidden constraint, a subtle invariant, or a workaround for a specific bug. Do not comment on what the code does; well-named identifiers already do that.
* **Contract interface changes:** Any change that touches the contract state or upgrade flow must be explicitly documented. Breaking changes require an explicit version bump and testnet verification before the PR can be merged.

### Events reference

[`docs/events.md`](docs/events.md) has a `###` heading for every
`#[contractevent]` struct in `contracts/*/src/lib.rs`, named exactly as the
struct, under its contract's `## ... Events` section. The `check` job fails on
an event with no heading and on a heading for an event no contract publishes.
Field lists are not checked. When you add, rename or remove an event, update
the heading in the same PR, then run:

```bash
python3 scripts/check-events-docs.py        # the check CI runs
python3 scripts/check-events-docs.test.py   # its own tests
```

A new contract that publishes events also needs its section added to
`SECTIONS` in the script.

### Entry points reference

[`docs/entry-points.md`](docs/entry-points.md) has a table row for every
public contract function, saying who must authorise it. The `check` job fails
on a function with no row and on a row for a function no contract has any more.
Public means every `pub fn` in a `#[contractimpl]` block, and every `fn` in a
`#[contractimpl] impl Trait for ...` block (such as `policy__`). The check reads
only the function name at the start of the first column, under the contract's
`## Name (...)` heading; arguments and the other columns are not checked, so
keep who authorises it right by hand. When you add, rename or remove a public
function, update its row in the same PR, then run, from the repository root:

```bash
python3 scripts/check-entry-points-docs.py        # the check CI runs
python3 scripts/check-entry-points-docs.test.py   # its own tests
```

It names each difference by contract and function. A new contract needs its
heading added to `SECTIONS` in the script, or, if it is not part of the
protocol (like `contracts/attest-integration`), an entry with a reason in
`NOT_DOCUMENTED`.

---

## 6. Issue and PR Workflow

**Picking up an issue**
1. Comment on the issue to let others know you are working on it.
2. Fork the repository and clone your fork.
3. Create a branch from `dev` using the convention below, and open your pull
   request against `dev`. `main` only moves when `dev` is released to it.

**Branch naming convention:**
`<type>/<short-description>`
Examples:
* `feat/verifier-dashboard`
* `fix/tranche-unlock-logic`
* `docs/contributing-guide`

**Commit messages**
Write imperative-mood subject lines under 72 characters. Put context in the body when needed.
> feat: add full-screen layout to the landing page
> Replaces the centered hero section with a split-screen design.

**Pull request checklist**
Before marking a PR ready for review:
* Contract checks pass if Rust files were touched (`cargo fmt`, `cargo clippy`, `cargo test`)
* If a contract interface changed, the app in `frontend/` still builds and tests against it (see [Frontend](#3-frontend))
* PR description references the issue number(s) with `Closes #<number>`

**Malware check**
Every PR runs `node scripts/check-malware.mjs`. It fails if a lockfile pins a
package version known to be malicious, if a new dependency runs an install
script, if a package comes from outside the npm or crates.io registries, if a
workflow uses `pull_request_target`, or if a file contains hidden Unicode. If
your dependency is legitimately blocked, say why in the PR. A maintainer
records the exception, with its reason, in `.github/malware-check-allowlist.json`.

**Pinned actions.** Every `uses:` in `.github/workflows/` names a full commit
SHA, with the version in a trailing comment, for example
`uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7`. A moved
tag cannot change the code that runs with the repository's token. To pin a new
action, resolve the tag to its commit, then put that SHA and the tag in the
comment:

```bash
git ls-remote https://github.com/OWNER/ACTION refs/tags/vX refs/tags/vX^{}
```

An annotated tag lists a second `^{}` line; use that commit, not the tag object.
`dtolnay/rust-toolchain` has no version tag, so it is pinned to the commit its
`stable` branch points at, and is the one pin Dependabot cannot bump. Dependabot
(`.github/dependabot.yml`) proposes updates for the rest.

The `check` job fails if any `uses:` in `.github/workflows/` is not pinned to a
full SHA (local `./` actions and `docker://` images are skipped;
`frontend/.github/` is not read by GitHub and is not checked). Run it locally:

```bash
python3 scripts/check-pinned-actions.py        # the check CI runs
python3 scripts/check-pinned-actions.test.py   # its own tests
```

**Workflow permissions.** `ci.yml`, `mutants.yml` and `smoke-test.yml` start with
`permissions: contents: read`, so a job cannot write to the repository, comment
on a pull request or change a release unless it grants that to itself. Only
`release.yml` asks for more, to publish. A new job that needs a write must add
the grant to that job, and say why in the pull request. These checks cannot run
locally, so push the change to your fork and read the Actions run: a step that
needs a write it does not have fails with a 403 or "Resource not accessible by
integration".

---

## 7. Error Code Stability Policy

If you are modifying the Soroban smart contracts, error codes are part of the contract's public API and are matched on by SDK consumers and off-chain monitoring tools.

**Rules**
1. **Never reassign a published discriminant.** Once an error code has been included in a release, that numeric value is permanently reserved — even if the corresponding variant is removed.
2. **Mark removed variants as reserved.** Replace a deleted variant with an underscored placeholder and annotate it with a `// (reserved — removed variant)` comment. This makes the gap self-documenting and prevents accidental reuse.
3. **Always assign new variants the next available integer.** Do not insert variants mid-sequence; append them at the end of the enum.

Why this matters: Stellar contract error codes propagate as `u32` values in the transaction result. If we reused a previously published discriminant, an indexer or bot that matches on that numeric value could silently misinterpret a new error as an old, unrelated one.

### Every error variant needs a test

CI fails if a `#[contracterror]` variant is never asserted by its own contract's tests (`contracts/<name>/src/*test*.rs`). A test counts if it names the variant as `Enum::Variant` (e.g. `Error::FeeTooHigh`) or matches its code as `Error(Contract, #N)`. Mentions in comments do not count, and when two enums in one contract share a code, only the name does. Placeholders for removed variants (underscored names, rule 2 above) are skipped.

Run it locally from the repository root (no build needed):

```bash
./scripts/check-untested-errors.py              # the check CI runs
python3 scripts/check-untested-errors.test.py   # its own tests
```

If you add a variant, add a test that returns it. If a variant genuinely cannot be reached, list it in `scripts/untested-errors-allowlist.txt` as `<contract> <Enum>::<Variant>  <reason>`. An entry without a reason fails, and so does an entry for a variant that is now tested or no longer exists, so when you write the missing test, delete its line in the same PR.

---

## 8. Release Process

A release is a git tag. Pushing a tag matching `vX.Y.Z` (or a pre-release like
`v0.1.0-rc.1`) triggers [`.github/workflows/release.yml`](.github/workflows/release.yml),
which:

1. Builds every contract to `wasm32v1-none` release wasm — the same build CI
   already verified on the PR that merged.
2. Hashes each `.wasm` with SHA-256 (`checksums.txt`). A programme is
   instantiated from a wasm hash (see the root [README](README.md#deployed-testnet)),
   so the hash *is* what downstream teams pin to — not a crate version.
3. Generates a changelog from the commits since the previous tag
   ([git-cliff](https://git-cliff.org/), configured in [`cliff.toml`](cliff.toml)) and
   publishes a GitHub Release with the wasm files, `checksums.txt`, and the
   changelog as the release body. `v*-*` tags (e.g. `-rc.1`, `-beta.2`) are
   published as pre-releases.
4. Builds the five TypeScript binding packages at the tag's version, checks
   that each tarball actually contains `dist/`, and publishes them to npm as
   `@milepost/*` through [trusted publishing](https://docs.npmjs.com/trusted-publishers),
   which also attaches provenance. This runs *before* the GitHub Release is
   created, so a broken release — a package that would ship without `dist/`, or
   a trusted publisher that is missing or misconfigured — stops cleanly instead
   of leaving a GitHub Release with no packages. A pre-release tag publishes
   under the `next` dist-tag, so `npm install @milepost/program` never resolves
   to one, and packages already published at that version are skipped, so a
   failed release can be re-run.

Nothing in the workflow edits `Cargo.toml` or commits back to the repo —
tagging is a manual, deliberate act, not an automated bump.

### Tagging a release

Publishing needs no npm token, and token publishing is disallowed on all five
packages. Each of them on [npmjs.com](https://www.npmjs.com/) has a trusted
publisher for GitHub Actions
— organisation `milepost-labs`, repository `milepost`, workflow `release.yml`,
no environment, direct publishing allowed — and the release job authenticates
with its own short-lived OIDC credential. Those values are case-sensitive and
npm does not check them when they are saved. After adding one, reopen the
package's settings and confirm the connection is listed: the form can be left
without saving, and nothing warns you.

A missing or mismatched trusted publisher does not fail as an authentication
error. npm falls back to an unauthenticated upload, and the publish step fails
with `E404 Not Found` on the `PUT` for that package ("could not be found or you
do not have permission to access it"). Packages later in the loop are never
attempted, nothing is published and the GitHub Release is not created, so fixing
the configuration and re-running the failed job is enough — no new tag.

A package has to exist on npm before a trusted publisher can be added to it, so
a new binding package must be published once by hand before a release can take
it over.

```sh
git tag v0.2.0
git push origin v0.2.0
```

Pick the version by ordinary semver judgement (see below); nothing derives it
for you from commit history.

### Marking interface-breaking changes

Commit subjects already follow `<type>(<scope>): <description>`. To flag a
commit as breaking a contract's public interface — its client-facing
functions, its error codes (section 7), or its storage/upgrade layout — do
either of:

* Append `!` after the type/scope: `feat(program)!: change award() signature`
* Add a `BREAKING CHANGE: <explanation>` footer to the commit body.

Either form makes git-cliff place that commit in its own "⚠ Breaking changes"
section at the top of the release notes, separate from ordinary `Features`/
`Fixes` entries, so a downstream integrator scanning a release can see at a
glance whether upgrading is safe. A deployed Soroban contract can't be
patched in place — a breaking release means existing callers need to
re-integrate against a new deployment, so treat this marker as required, not
decorative.

### Versioning crates vs. tagging releases

The workspace's crates all share `version = "0.1.0"` in the root
`Cargo.toml` and none are bumped automatically by this workflow — the git
tag, not the crate version field, is the source of truth for what a release
is. Bump the workspace version by hand when a tag represents a meaningful
jump (e.g. the first `1.0.0`), but a mismatch between the tag and the crate
field is expected and not a bug: contracts here are consumed as compiled
wasm pinned by hash and as the generated TypeScript bindings in `packages/`
(see the [README](README.md#typescript-bindings)), not as a Rust library
dependency.

### Why these crates are not published to crates.io

This release process produces GitHub Release artifacts only; nothing here
publishes to crates.io. That's a deliberate choice, not a gap:

* `milepost-policy-spend` depends on `smart-wallet-interface` pinned to a git
  revision (see its `Cargo.toml`) because that crate isn't published either —
  crates.io rejects git dependencies, so this crate can't be published as-is.
* The actual integration surface for another Stellar team is a deployed wasm
  hash plus the generated TS bindings, not `cargo add milepost-attest`. None
  of the five contracts expose a Rust API meant to be depended on externally.
* All crates are pre-1.0 and workspace-versioned together; publishing now
  would mean maintaining crates.io semver guarantees before the interfaces
  (and this release process itself) have stabilized.

If a real Rust-dependency use case shows up later, revisit this — starting
with `milepost-types`, the one crate with no unpublished dependency in its
way — but raise it as its own issue rather than folding it into this
workflow.

### Verifying the workflow

Push a pre-release tag (`vX.Y.Z-rc.N`) on your own fork before trusting a
change to this workflow, and check the Actions run produces a pre-release
with wasm files, `checksums.txt`, and a non-empty changelog attached.
