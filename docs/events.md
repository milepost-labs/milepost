# Contract Events Reference

Every event emitted by the five Milepost contracts, with the call that emits it, topics, fields with types, and example payloads.

Events are `#[contractevent]` structs in Soroban. Each field arrives in `event.data` under its Rust name.

Each heading is the struct's name in the contract's `src/lib.rs`. CI runs
`python3 scripts/check-events-docs.py`, which fails when a contract publishes an
event with no heading here, or a heading names an event no contract publishes.

---

## Registry Events

### `ProgrammeCreated`
- **Emitted by:** `create()`
- **Topics:** `["created"]`
- **Fields:**
  - `admin: Address` — deployer address
  - `treasury: Address` — treasury address
  - `fee_bps: u32` — protocol fee in basis points

### `ConfigChanged`
- **Emitted by:** `set_treasury()`, `set_fee_bps()`
- **Topics:** `["config"]`
- **Fields:**
  - `treasury: Address`
  - `fee_bps: u32`

---

## Programme Events

### `Contributed`
- **Emitted by:** `contribute()`
- **Topics:** `["contrib"]`
- **Fields:**
  - `programme_id: u64`
  - `contributor: Address`
  - `amount: i128`

### `Applied`
- **Emitted by:** `apply()`
- **Topics:** `["applied"]`
- **Fields:**
  - `programme_id: u64`
  - `applicant: Address`
  - `requested: i128`

### `Reviewed`
- **Emitted by:** `review()`
- **Topics:** `["reviewed"]`
- **Fields:**
  - `programme_id: u64`
  - `reviewer: Address`
  - `application_id: u64`
  - `approved_amount: i128`

### `VoteAmended`
- **Emitted by:** `review()` (when reviewer changes their vote)
- **Topics:** `["vote_amended"]`
- **Fields:**
  - `programme_id: u64`
  - `reviewer: Address`
  - `application_id: u64`
  - `new_amount: i128`

### `Awarded`
- **Emitted by:** `finalize()`
- **Topics:** `["awarded"]`
- **Fields:**
  - `programme_id: u64`
  - `application_id: u64`
  - `recipient: Address`
  - `amount: i128`
  - `mode: u32` — 0=Direct, 1=Allocated, 2=Restricted

### `Released`
- **Emitted by:** `release()`
- **Topics:** `["released"]`
- **Fields:**
  - `programme_id: u64`
  - `award_id: u64`
  - `tranche_id: u64`
  - `amount: i128`

### `ReleasedBatch`
- **Emitted by:** `release()` (batch mode)
- **Topics:** `["released_batch"]`
- **Fields:**
  - `programme_id: u64`
  - `award_id: u64`
  - `count: u32`

### `DeadlineExtended`
- **Emitted by:** `extend_release_deadline()`
- **Topics:** `["deadline"]`
- **Fields:**
  - `programme_id: u64`
  - `new_deadline: u64`

### `FeeSwept`
- **Emitted by:** `contribute()`
- **Topics:** `["fee"]`
- **Fields:**
  - `programme_id: u64`
  - `amount: i128`

### `Refunded`
- **Emitted by:** `refund()`
- **Topics:** `["refunded"]`
- **Fields:**
  - `programme_id: u64`
  - `contributor: Address`
  - `amount: i128`

### `PayeeChanged`
- **Emitted by:** payee registration
- **Topics:** `["payee"]`
- **Fields:**
  - `payee: Address`

### `AllocationChanged`
- **Emitted by:** `spend()` (Allocated mode)
- **Topics:** `["allocd"]`
- **Fields:**
  - `programme_id: u64`
  - `award_id: u64`
  - `recipient: Address`
  - `payee: Address`
  - `amount: i128`

### `Directed`
- **Emitted by:** `spend()` (Direct mode)
- **Topics:** `["directd"]`
- **Fields:**
  - `programme_id: u64`
  - `award_id: u64`
  - `payee: Address`
  - `amount: i128`

### `UnclaimedSwept`
- **Emitted by:** `sweep()`
- **Topics:** `["swept"]`
- **Fields:**
  - `programme_id: u64`
  - `amount: i128`

### `VerifierChanged`
- **Emitted by:** verifier management
- **Topics:** `["verifier_changed"]`
- **Fields:**
  - `programme_id: u64`
  - `verifier: Address`

### `ProgrammeCancelled`
- **Emitted by:** `cancel()`
- **Topics:** `["cancelled"]`
- **Fields:**
  - `programme_id: u64`

### `ProgrammeCreated`
- **Emitted by:** `__constructor()`, once, when the programme is deployed
- **Topics:** `["created"]`
- **Fields:**
  - `programme_id: u64`
  - `creator: Address`

### `KeptAlive`
- **Emitted by:** award keep/release logic
- **Topics:** `["kept"]`
- **Fields:**
  - `programme_id: u64`
  - `award_id: u64`

### `Paused`
- **Emitted by:** `pause()`
- **Topics:** `["paused"]`

### `Unpaused`
- **Emitted by:** `unpause()`
- **Topics:** `["unpaused"]`

### `ApplicationWithdrawn`
- **Emitted by:** fund withdrawal
- **Topics:** `["withdrawn"]`
- **Fields:**
  - `programme_id: u64`
  - `amount: i128`

---

## Attest Events

### `SchemaRegistered`
- **Emitted by:** `register_schema()`
- **Topics:** `["schema"]`
- **Fields:**
  - `name: Symbol`
  - `fields: Vec<Symbol>`

### `Attested`
- **Emitted by:** `attest()`
- **Topics:** `["attest"]`
- **Fields:**
  - `schema_name: Symbol`
  - `subject: Address`
  - `attestation_id: u64`
  - `attester: Address`

### `Revoked`
- **Emitted by:** `revoke()`
- **Topics:** `["revoke"]`
- **Fields:**
  - `schema_name: Symbol`
  - `attestation_id: u64`

---

## Record Events

### `Credited`
- **Emitted by:** `write_standing()`
- **Topics:** `["credit"]`
- **Fields:**
  - `recipient: Address`
  - `programme_id: u64`
  - `key: Symbol`
  - `value: i128`

### `WriterChanged`
- **Emitted by:** writer management
- **Topics:** `["writer"]`
- **Fields:**
  - `writer: Address`
  - `granted: bool`

### `AdminChanged`
- **Emitted by:** admin management
- **Topics:** `["admin"]`
- **Fields:**
  - `admin: Address`

---

## Policy Spend Events

### `Configured`
- **Emitted by:** `configure()`
- **Topics:** `["configd"]`
- **Fields:**
  - `asset: Address`
  - `cap: i128`

### `PayeeChanged`
- **Emitted by:** `add_payee()`
- **Topics:** `["payee"]`
- **Fields:**
  - `payee: Address`

### `Spent`
- **Emitted by:** `spend()`
- **Topics:** `["spent"]`
- **Fields:**
  - `amount: i128`
  - `payee: Address`

---

## Example payload

From `program` test — `Awarded` event:

```json
{
  "programme_id": 1,
  "application_id": 3,
  "recipient": "GABC...",
  "amount": 5000000000,
  "mode": 1
}
```

---

## Linked from

- [README.md](../README.md)
- [entry-points.md](./entry-points.md)
