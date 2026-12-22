# Entry Point Reference

Every public function across the five Milepost contracts, with who must authorise it, when it works, and whether a paused programme refuses it.

CI keeps this list complete: `scripts/check-entry-points-docs.py` compares the function names in each contract's `#[contractimpl]` blocks with the first column of the table under that contract's heading, and fails on a function missing here or listed here but gone from the contract. Arguments and the other columns are not checked, so keep them right by hand. See [CONTRIBUTING.md](../CONTRIBUTING.md#entry-points-reference).

- **Authorises** names the address whose `require_auth` the call makes. *Permissionless* means anyone may call it; where money moves, the destination is fixed by the contract, never by the caller.
- **Paused** applies only to programmes. *Refused* means the call returns `Paused` while the creator has paused the programme.
- Error names are the contract's own; each is explained in plain language in `frontend/src/lib/errors.ts`, and listed by code in [error-code-reference.md](./error-code-reference.md).

---

## Registry (`contracts/registry/src/lib.rs`)

| Function | Authorises | When | Errors |
|---|---|---|---|
| `__constructor(admin, treasury, attest, record, policy, fee_bps, program_wasm)` | None (runs once, at deployment) | Deployment only | `FeeTooHigh` |
| `create(creator, token, schema, …, reviewers, verifiers, name, minimum_award)` | `creator` | Any time | Programme constructor errors |
| `set_program_wasm(wasm)` | Admin | Any time; affects programmes created afterwards | `NotInitialized` |
| `upgrade(new_wasm_hash)` | Admin | Any time | `NotInitialized` |
| `set_fee(fee_bps)` | Admin | Any time; affects programmes created afterwards | `FeeTooHigh` |
| `set_policy(policy)` | Admin | Any time; affects programmes created afterwards | `NotInitialized` |
| `set_treasury(treasury)` | Admin | Any time; affects programmes created afterwards | `NotInitialized` |
| `set_admin(admin)` | Admin (current) | Any time | `NotInitialized` |
| `get_config()` | Read-only | Any time | `NotInitialized` |
| `is_programme(addr)` | Read-only | Any time | None |
| `nonce()` | Read-only | Any time | None |
| `programme_address(n)` | Read-only | Any time | None |

---

## Programme (`contracts/program/src/lib.rs`)

| Function | Authorises | When | Paused | Errors |
|---|---|---|---|---|
| `__constructor(config, reviewers, verifiers)` | None (called by the registry's `create`) | Deployment only | — | `FeeTooHigh`, `InvalidDeadlines`, `NoReviewers`, `NoVerifiers`, `InvalidQuorum`, `InvalidAmount`, `SchemaNotFound`, `SchemaAuthorityNotVerifier` |
| `contribute(donor, amount)` | `donor` | Open | Refused | `WrongPhase`, `Cancelled`, `InvalidAmount` |
| `apply(applicant, requested, metadata_hash)` | `applicant` | Open | Refused | `WrongPhase`, `Cancelled`, `InvalidAmount`, `AlreadyApplied` |
| `review(reviewer, applicant, approved)` | `reviewer` (must be a reviewer) | Review | Refused | `WrongPhase`, `Cancelled`, `NotAuthorized`, `AlreadyFinalized`, `Withdrawn`, `InvalidAmount`, `ExceedsRequested` |
| `finalize(applicant, payee, mode)` | Permissionless | Review or Settled | Refused | `WrongPhase`, `Cancelled`, `AlreadyFinalized`, `Withdrawn`, `QuorumNotReached`, `BelowMinimumAward`, `PayeeNotVerified`, `OpenPayeeNotRecipient`, `InsufficientBudget` |
| `cancel()` | Creator | Any time before settlement | Allowed | `NotAuthorized`, `AlreadyCancelled`, `WrongPhase` |
| `withdraw(applicant)` | `applicant` | Before their application is finalized | Allowed | `AlreadyFinalized`, `Withdrawn` |
| `spend(recipient, payee, amount)` | `recipient` | Before the sweep deadline | Refused | `SpendWindowClosed`, `InvalidAmount`, `PayeeNotVerified`, `InsufficientAllocation` |
| `release(recipient, attestation, attester)` | Permissionless (pays the award's payee) | Before the release deadline, not cancelled | Refused | `Cancelled`, `ReleaseWindowClosed`, `NotAuthorized`, `AttestationAlreadyUsed`, `AttestationInvalid`, `AwardFullyReleased`, `PolicyNotInstalled` |
| `release_batch(recipient, uids, attester)` | Permissionless (pays the award's payee) | Before the release deadline, not cancelled | Refused | As `release`, plus `BatchTooLarge`, `InvalidAmount` |
| `refund(donor)` | Permissionless (pays `donor`) | After the release deadline, or once cancelled | Allowed | `RefundsNotOpen`, `NothingToRefund`, `AlreadyRefunded` |
| `refund_partial(donor, amount)` | Permissionless (pays `donor`) | After the release deadline, or once cancelled | Allowed | `InvalidAmount`, `RefundsNotOpen`, `NothingToRefund`, `AlreadyRefunded` |
| `sweep_fee()` | Permissionless (pays the treasury) | Once applications have closed; once only | Allowed | `WrongPhase`, `FeeAlreadySwept` |
| `sweep_unclaimed()` | Permissionless (pays the treasury) | After the sweep deadline | Allowed | `SweepNotOpen`, `NothingToSweep` |
| `allow_payee(payee)` | Creator | Any time | Allowed | `AlreadyPayee` |
| `deny_payee(payee)` | Creator | Any time | Allowed | `NotPayee` |
| `allow_payees(payees)` | Creator | Any time | Allowed | `BatchTooLarge`, `AlreadyPayee` |
| `deny_payees(payees)` | Creator | Any time | Allowed | `BatchTooLarge`, `NotPayee` |
| `add_verifier(verifier)` | Creator | Any time | Allowed | `AlreadyPayee` (already a verifier) |
| `remove_verifier(verifier)` | Creator | Any time | Allowed | `NotPayee` (not a verifier) |
| `extend_release_deadline(new_release_deadline)` | Creator | Before the release deadline | Allowed | `RefundsNotOpen` (window closed), `InvalidDeadlines` (not later) |
| `pause()` | Creator | Any time, unless cancelled | — | `Paused` (already paused), `Cancelled` |
| `unpause()` | Creator | Any time; a no-op when not paused | — | None |
| `keepalive(subject)` | Permissionless | Any time | Allowed | None |
| `config()` | Read-only | Any time | — | None |
| `get_config()` | Read-only | Any time | — | None |
| `is_paused()` | Read-only | Any time | — | None |
| `phase()` | Read-only | Any time | — | None |
| `get_phase()` | Read-only | Any time | — | None |
| `get_application(applicant)` | Read-only | Any time | — | `ApplicationNotFound` |
| `get_vote(applicant, reviewer)` | Read-only | Any time | — | None |
| `get_award(recipient)` | Read-only | Any time | — | `AwardNotFound` |
| `contributed_by(donor)` | Read-only | Any time | — | None |
| `refunded_to(donor)` | Read-only | Any time | — | None |
| `total_contributed()` | Read-only | Any time | — | None |
| `total_granted()` | Read-only | Any time | — | None |
| `total_released()` | Read-only | Any time | — | None |
| `total_refunded()` | Read-only | Any time | — | None |
| `total_swept()` | Read-only | Any time | — | None |
| `allocation_of(recipient)` | Read-only | Any time | — | None |
| `is_payee(payee)` | Read-only | Any time | — | None |
| `is_verifier(addr)` | Read-only | Any time | — | None |
| `is_spent(attestation)` | Read-only | Any time | — | None |
| `is_reviewer(addr)` | Read-only | Any time | — | None |
| `budget()` | Read-only | Any time | — | None |
| `fee()` | Read-only | Any time | — | None |

---

## Attest (`contracts/attest/src/lib.rs`)

| Function | Authorises | When | Errors |
|---|---|---|---|
| `register_schema(authority, definition, revocable, restricted, predecessor)` | `authority` | Any time | `SchemaAlreadyExists`, `AttesterNotAuthorized` (predecessor not theirs), `CycleDetected` |
| `attest(attester, schema_uid, subject, data_hash, expires_at)` | `attester` (the schema's authority, if restricted) | Any time | `SchemaNotFound`, `AttesterNotAuthorized`, `ExpiryInPast` |
| `revoke(attester, uid)` | `attester` (the original attester) | While the schema allows revocation | `AttestationNotFound`, `NotAttester`, `AlreadyRevoked`, `NotRevocable` |
| `get(uid)` | Read-only | Any time | `AttestationNotFound` |
| `get_schema(uid)` | Read-only | Any time | `SchemaNotFound` |
| `verify(uid, subject, schema, attester)` | Read-only | Any time | None (returns `false`) |
| `is_valid(uid)` | Read-only | Any time | None (returns `false`) |
| `keepalive(uid)` | Permissionless | Any time | `AttestationNotFound` |

---

## Record (`contracts/record/src/lib.rs`)

| Function | Authorises | When | Errors |
|---|---|---|---|
| `__constructor(admin)` | None (runs once, at deployment) | Deployment only | None |
| `add_writer(writer)` | Admin (the registry in production) | Any time | `AlreadyWriter` |
| `remove_writer(writer)` | Admin | Any time | `NotWriter` |
| `set_admin(new_admin)` | Admin (current) | Any time | None |
| `upgrade(new_wasm_hash)` | Admin | Any time | None |
| `credit(writer, subject, programme, amount, attestation)` | `writer` (must be a writer) | Any time | `NotAuthorized`, `InvalidAmount` |
| `is_writer(addr)` | Read-only | Any time | None |
| `get_admin()` | Read-only | Any time | None |
| `get(subject)` | Read-only | Any time | `NotFound` |
| `next_root(root, programme, amount, attestation, timestamp)` | Read-only | Any time | None |
| `keepalive(subject)` | Permissionless | Any time | `NotFound` |

---

## Policy Spend (`contracts/policy-spend/src/lib.rs`)

| Function | Authorises | When | Errors |
|---|---|---|---|
| `configure(steward, wallet, token, cap, period)` | `steward`, and `wallet` too on the first call | Any time | `InvalidCap`, `NotSteward` |
| `allow_payee(steward, wallet, payee)` | `steward` (the wallet's steward) | Any time | `NotConfigured`, `NotSteward`, `AlreadyPayee` |
| `deny_payee(steward, wallet, payee)` | `steward` (the wallet's steward) | Any time | `NotConfigured`, `NotSteward`, `NotPayee` |
| `get_policy(wallet)` | Read-only | Any time | `NotConfigured` |
| `is_payee(wallet, payee)` | Read-only | Any time | None |
| `is_installed(wallet)` | Read-only | Any time | None |
| `remaining(wallet)` | Read-only | Any time | `NotConfigured` |
| `policy__(source, signer, contexts)` | `source` (the smart wallet, as it signs) | Every authorisation the policy signer is asked for | Panics with `NotConfigured`, `ForbiddenCall`, `ForbiddenTransfer`, `InvalidAmount`, `PayeeNotAllowed`, `CapExceeded` |
| `install(wallet)` | `wallet` | When the wallet adds the policy as a signer | None |
| `uninstall(wallet)` | Permissionless | Any time | None |

---

## Notes

- **Permissionless functions** (`finalize`, `release`, `release_batch`, `refund`, `refund_partial`, `sweep_fee`, `sweep_unclaimed`, every `keepalive`, `uninstall`) need no authorisation by design: the outcome and where the money goes are already fixed on-chain, so requiring a privileged caller would only let someone withhold it.
- **Pause refuses** the forward money path (`contribute`, `apply`, `review`, `finalize`, `spend`, `release`, `release_batch`) but not reads, refunds, sweeps or the creator's own controls, so a donor is never trapped. Deadlines keep running while paused.
- `contracts/attest-integration` is an example of gating a call on an attestation, not one of the five contracts, so it is not listed.

---

## Linked from

- [README.md](../README.md)
- [error-code-reference.md](./error-code-reference.md)
