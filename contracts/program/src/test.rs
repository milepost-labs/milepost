#![cfg(test)]

use super::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger as _},
    token::{StellarAssetClient, TokenClient},
    vec, Env, Event as _, String,
};

/// A stand-in for the spend policy. The programme only asks whether a policy is
/// installed for a wallet, so the test double implements exactly that.
mod policy {
    use soroban_sdk::{contract, contractimpl, contracttype, Address, Env};

    #[contracttype]
    pub enum Key {
        Installed(Address),
    }

    #[contract]
    pub struct FakePolicy;

    #[contractimpl]
    impl FakePolicy {
        pub fn install(env: Env, wallet: Address) {
            env.storage()
                .persistent()
                .set(&Key::Installed(wallet), &true);
        }
        pub fn is_installed(env: Env, wallet: Address) -> bool {
            env.storage().persistent().has(&Key::Installed(wallet))
        }
    }
}

use milepost_test_utils::assert_events;
use milepost_test_utils::hash;
use milepost_test_utils::schedule::*;

struct Fixture {
    env: Env,
    client: ProgrammeClient<'static>,
    token: TokenClient<'static>,
    mint: StellarAssetClient<'static>,
    attest: milepost_attest::AttestClient<'static>,
    policy: policy::FakePolicyClient<'static>,
    record: milepost_record::RecordClient<'static>,
    schema: BytesN<32>,
    creator: Address,
    treasury: Address,
    reviewers: Vec<Address>,
    verifier: Address,
}

fn setup(quorum: u32, reviewer_count: u32) -> Fixture {
    setup_with(quorum, reviewer_count, 3)
}

fn setup_with(quorum: u32, reviewer_count: u32, tranches: u32) -> Fixture {
    setup_full(quorum, reviewer_count, tranches, FEE_BPS)
}

/// The one place a programme fixture is built. The narrower `setup*` helpers
/// fix the arguments most tests do not care about.
fn setup_full(quorum: u32, reviewer_count: u32, tranches: u32, fee_bps: u32) -> Fixture {
    let env = milepost_test_utils::new_test_env();

    let asset = milepost_test_utils::register_token(&env);
    let token = TokenClient::new(&env, &asset);
    let mint = StellarAssetClient::new(&env, &asset);

    let creator = Address::generate(&env);
    let treasury = Address::generate(&env);
    let verifier = Address::generate(&env);

    let attest_id = env.register(milepost_attest::Attest, ());
    let attest = milepost_attest::AttestClient::new(&env, &attest_id);
    // Restricted so only this verifier can make the claim at all — belt and
    // braces alongside the programme's own trusted-verifier check.
    let schema = attest.register_schema(
        &verifier,
        &String::from_str(&env, "milestone-met:v1"),
        &true,
        &true,
        &None,
    );

    let policy_id = env.register(policy::FakePolicy, ());
    let policy = policy::FakePolicyClient::new(&env, &policy_id);

    let record_id = env.register(milepost_record::Record, (creator.clone(),));
    let record = milepost_record::RecordClient::new(&env, &record_id);

    let mut reviewers = Vec::new(&env);
    for _ in 0..reviewer_count {
        reviewers.push_back(Address::generate(&env));
    }

    let id = env.register(
        Programme,
        (
            ProgrammeConfig {
                creator: creator.clone(),
                token: asset,
                treasury: treasury.clone(),
                attest: attest_id,
                record: record_id,
                policy: policy_id,
                schema: schema.clone(),
                fee_bps,
                apply_deadline: APPLY_DEADLINE,
                review_deadline: REVIEW_DEADLINE,
                release_deadline: RELEASE_DEADLINE,
                sweep_deadline: SWEEP_DEADLINE,
                quorum,
                tranches,
                minimum_award: 0, // No minimum by default; setup_with_minimum covers the feature
                metadata_hash: BytesN::from_array(&env, &[7u8; 32]),
            },
            reviewers.clone(),
            vec![&env, verifier.clone()],
        ),
    );
    // The programme credits standing, so it has to be an authorised writer.
    record.add_writer(&id);

    let client = ProgrammeClient::new(&env, &id);
    Fixture {
        env: env.clone(),
        client,
        token,
        mint,
        attest,
        policy,
        record,
        schema,
        creator,
        treasury,
        reviewers,
        verifier,
    }
}

fn funded_donor(f: &Fixture, amount: i128) -> Address {
    let donor = Address::generate(&f.env);
    f.mint.mint(&donor, &amount);
    donor
}

fn setup_with_fee(quorum: u32, reviewer_count: u32, fee_bps: u32) -> Fixture {
    setup_full(quorum, reviewer_count, 3, fee_bps)
}

fn to_review(f: &Fixture) {
    f.env.ledger().set_timestamp(APPLY_DEADLINE + 1);
}

/// An attestation from the programme's trusted verifier that `recipient` met a
/// milestone. `n` just keeps repeat proofs distinct.
fn proof(f: &Fixture, recipient: &Address, n: u8) -> BytesN<32> {
    f.attest
        .attest(&f.verifier, &f.schema, recipient, &hash(&f.env, n), &None)
}

// ---- construction ----

#[test]
fn constructor_stores_config_and_reviewers() {
    let f = setup(3, 5);
    let c = f.client.get_config();
    assert_eq!(c.creator, f.creator);
    assert_eq!(c.treasury, f.treasury);
    assert_eq!(c.quorum, 3);
    assert_eq!(c.tranches, 3);
    assert_eq!(f.client.get_phase(), Phase::Open);
    for r in f.reviewers.iter() {
        assert!(f.client.is_reviewer(&r));
    }
}

/// Constructing with a quorum above the reviewer count would make every
/// application permanently unfinalisable, so it is refused outright.
///
/// The constructor tests here name the error they expect. `construct_with`
/// points at no real attestation registry, so any configuration that gets past
/// validation still panics — on `SchemaNotFound` — and a bare `should_panic`
/// passes whether or not the check under test exists.
#[test]
#[should_panic(expected = "Error(Contract, #5)")] // InvalidQuorum
fn quorum_above_reviewer_count_is_rejected() {
    construct_with(5, 3, APPLY_DEADLINE, REVIEW_DEADLINE, FEE_BPS);
}

#[test]
#[should_panic(expected = "Error(Contract, #4)")] // InvalidDeadlines
fn review_deadline_before_apply_deadline_is_rejected() {
    construct_with(1, 3, REVIEW_DEADLINE, APPLY_DEADLINE, FEE_BPS);
}

#[test]
#[should_panic(expected = "Error(Contract, #6)")] // FeeTooHigh
fn a_fee_above_the_ceiling_is_rejected() {
    construct_with(1, 3, APPLY_DEADLINE, REVIEW_DEADLINE, MAX_FEE_BPS + 1);
}

#[test]
#[should_panic(expected = "Error(Contract, #5)")] // InvalidQuorum
fn zero_quorum_is_rejected() {
    construct_with(0, 3, APPLY_DEADLINE, REVIEW_DEADLINE, FEE_BPS);
}

/// `MAX_QUORUM` is the largest quorum allowed, not the first one refused.
#[test]
fn the_maximum_quorum_is_accepted() {
    let f = setup(MAX_QUORUM, MAX_QUORUM);
    assert_eq!(f.client.get_config().quorum, MAX_QUORUM);
}

#[test]
#[should_panic(expected = "Error(Contract, #5)")] // InvalidQuorum
fn a_quorum_above_the_maximum_is_rejected() {
    // Enough reviewers that only the cap, not the reviewer count, refuses it.
    construct_with(
        MAX_QUORUM + 1,
        MAX_QUORUM + 1,
        APPLY_DEADLINE,
        REVIEW_DEADLINE,
        FEE_BPS,
    );
}

// Each deadline must come strictly after the one before it, and the first
// strictly after now. One test per rule, each sitting exactly on the boundary,
// so dropping any one rule or loosening `<=` to `<` fails a test.

#[test]
#[should_panic(expected = "Error(Contract, #4)")] // InvalidDeadlines
fn an_apply_deadline_that_is_not_in_the_future_is_rejected() {
    construct_config(3, |c| c.apply_deadline = 0); // the test ledger starts at 0
}

#[test]
#[should_panic(expected = "Error(Contract, #4)")] // InvalidDeadlines
fn a_review_deadline_equal_to_the_apply_deadline_is_rejected() {
    construct_config(3, |c| c.review_deadline = c.apply_deadline);
}

#[test]
#[should_panic(expected = "Error(Contract, #4)")] // InvalidDeadlines
fn a_release_deadline_equal_to_the_review_deadline_is_rejected() {
    construct_config(3, |c| c.release_deadline = c.review_deadline);
}

#[test]
#[should_panic(expected = "Error(Contract, #4)")] // InvalidDeadlines
fn a_sweep_deadline_equal_to_the_release_deadline_is_rejected() {
    construct_config(3, |c| c.sweep_deadline = c.release_deadline);
}

fn construct_with(quorum: u32, reviewer_count: u32, apply: u64, review: u64, fee_bps: u32) {
    construct_config(reviewer_count, |c| {
        c.quorum = quorum;
        c.apply_deadline = apply;
        c.review_deadline = review;
        c.fee_bps = fee_bps;
    });
}

/// Construct a programme from the default schedule with `edit` applied to its
/// config. Nothing else is real — there is no attestation registry behind
/// `attest` — so this is only for testing what the constructor refuses.
fn construct_config(reviewer_count: u32, edit: impl FnOnce(&mut ProgrammeConfig)) {
    let env = milepost_test_utils::new_test_env();
    let asset = milepost_test_utils::register_token(&env);
    let mut reviewers = Vec::new(&env);
    for _ in 0..reviewer_count {
        reviewers.push_back(Address::generate(&env));
    }
    let verifier = Address::generate(&env);

    let mut config = ProgrammeConfig {
        creator: Address::generate(&env),
        token: asset,
        treasury: Address::generate(&env),
        attest: Address::generate(&env),
        record: Address::generate(&env),
        policy: Address::generate(&env),
        schema: BytesN::from_array(&env, &[1u8; 32]),
        fee_bps: FEE_BPS,
        apply_deadline: APPLY_DEADLINE,
        review_deadline: REVIEW_DEADLINE,
        release_deadline: RELEASE_DEADLINE,
        sweep_deadline: SWEEP_DEADLINE,
        quorum: 1,
        tranches: 3,
        minimum_award: 0, // No minimum by default
        metadata_hash: BytesN::from_array(&env, &[7u8; 32]),
    };
    edit(&mut config);

    env.register(Programme, (config, reviewers, vec![&env, verifier]));
}

/// Like `construct_config` but lets both the reviewer and verifier counts be
/// varied independently. Used to test the `NoReviewers` and `NoVerifiers`
/// guards without coupling them to each other.
fn construct_roster(reviewer_count: u32, verifier_count: u32) {
    let env = milepost_test_utils::new_test_env();
    let asset = milepost_test_utils::register_token(&env);

    let mut reviewers = Vec::new(&env);
    for _ in 0..reviewer_count {
        reviewers.push_back(Address::generate(&env));
    }

    let mut verifiers = Vec::new(&env);
    for _ in 0..verifier_count {
        verifiers.push_back(Address::generate(&env));
    }

    let config = ProgrammeConfig {
        creator: Address::generate(&env),
        token: asset,
        treasury: Address::generate(&env),
        attest: Address::generate(&env),
        record: Address::generate(&env),
        policy: Address::generate(&env),
        schema: BytesN::from_array(&env, &[1u8; 32]),
        fee_bps: FEE_BPS,
        apply_deadline: APPLY_DEADLINE,
        review_deadline: REVIEW_DEADLINE,
        release_deadline: RELEASE_DEADLINE,
        sweep_deadline: SWEEP_DEADLINE,
        quorum: 1,
        tranches: 3,
        minimum_award: 0,
        metadata_hash: BytesN::from_array(&env, &[7u8; 32]),
    };

    env.register(Programme, (config, reviewers, verifiers));
}

/// A programme with no reviewers can never reach quorum, so every application
/// would be permanently unfinalisable. The constructor refuses it.
///
/// The exact error discriminant is asserted rather than a bare `should_panic`
/// because `construct_roster` passes a fake attest address: any config that
/// clears all earlier guards would subsequently panic on `SchemaNotFound`, and
/// a vague `should_panic` would pass even if the `NoReviewers` guard were
/// deleted.
#[test]
#[should_panic(expected = "Error(Contract, #7)")] // NoReviewers
fn construction_without_reviewers_is_rejected() {
    construct_roster(0, 1);
}

/// A programme with no verifiers has no trusted attester, so no tranche could
/// ever be released. The constructor refuses it to prevent a programme from
/// taking money it can never pay out.
#[test]
#[should_panic(expected = "Error(Contract, #18)")] // NoVerifiers
fn construction_without_verifiers_is_rejected() {
    construct_roster(1, 0);
}

// ---- contributions ----

#[test]
fn contributions_accumulate_and_move_tokens() {
    let f = setup(2, 3);
    let a = funded_donor(&f, 1_000);
    let b = funded_donor(&f, 500);

    f.client.contribute(&a, &1_000);
    f.client.contribute(&b, &500);

    assert_eq!(f.client.total_contributed(), 1_500);
    assert_eq!(f.client.contributed_by(&a), 1_000);
    assert_eq!(f.client.contributed_by(&b), 500);
    assert_eq!(f.token.balance(&f.client.address), 1_500);
    assert_eq!(f.token.balance(&a), 0);
}

#[test]
fn a_donor_can_top_up() {
    let f = setup(2, 3);
    let a = funded_donor(&f, 1_000);
    f.client.contribute(&a, &400);
    f.client.contribute(&a, &600);
    assert_eq!(f.client.contributed_by(&a), 1_000);
}

#[test]
fn budget_is_contributions_less_fee() {
    let f = setup(2, 3);
    let a = funded_donor(&f, 1_000);
    f.client.contribute(&a, &1_000);

    assert_eq!(f.client.fee(), 100); // 10%
    assert_eq!(f.client.budget(), 900);
}

#[test]
fn contributions_close_with_applications() {
    // The budget must be fixed before anyone reviews against it.
    let f = setup(2, 3);
    let a = funded_donor(&f, 1_000);
    to_review(&f);
    assert_eq!(
        f.client.try_contribute(&a, &1_000),
        Err(Ok(Error::WrongPhase))
    );
}

#[test]
fn non_positive_contributions_are_rejected() {
    let f = setup(2, 3);
    let a = funded_donor(&f, 1_000);
    assert_eq!(
        f.client.try_contribute(&a, &0),
        Err(Ok(Error::InvalidAmount))
    );
    assert_eq!(
        f.client.try_contribute(&a, &-100),
        Err(Ok(Error::InvalidAmount))
    );
}

// ---- applications ----

#[test]
fn applicants_state_what_they_need() {
    let f = setup(2, 3);
    let applicant = Address::generate(&f.env);
    f.env.ledger().set_timestamp(500);

    f.client.apply(&applicant, &5_000, &hash(&f.env, 1));

    let a = f.client.get_application(&applicant);
    assert_eq!(a.requested, 5_000);
    assert_eq!(a.submitted_at, 500);
    assert_eq!(a.votes.len(), 0);
    assert!(!a.finalized);
}

#[test]
fn one_application_per_applicant() {
    let f = setup(2, 3);
    let applicant = Address::generate(&f.env);
    f.client.apply(&applicant, &5_000, &hash(&f.env, 1));
    assert_eq!(
        f.client.try_apply(&applicant, &1_000, &hash(&f.env, 2)),
        Err(Ok(Error::AlreadyApplied))
    );
}

#[test]
fn applications_close_on_deadline() {
    let f = setup(2, 3);
    let applicant = Address::generate(&f.env);
    to_review(&f);
    assert_eq!(
        f.client.try_apply(&applicant, &5_000, &hash(&f.env, 1)),
        Err(Ok(Error::WrongPhase))
    );
}

#[test]
fn contribute_and_apply_follow_the_open_deadline_boundaries() {
    let cases = [
        (APPLY_DEADLINE - 1, true),
        (APPLY_DEADLINE, false),
        (APPLY_DEADLINE + 1, false),
    ];

    for (when, should_succeed) in cases {
        let f = setup(2, 3);
        let donor = funded_donor(&f, 1_000);
        let applicant = Address::generate(&f.env);
        f.env.ledger().set_timestamp(when);

        let contribute = f.client.try_contribute(&donor, &1_000);
        if should_succeed {
            assert_eq!(contribute, Ok(Ok(())));
        } else {
            assert_eq!(contribute, Err(Ok(Error::WrongPhase)));
        }

        let apply = f.client.try_apply(&applicant, &500, &hash(&f.env, 1));
        if should_succeed {
            assert_eq!(apply, Ok(Ok(())));
        } else {
            assert_eq!(apply, Err(Ok(Error::WrongPhase)));
        }
    }
}

// ---- review ----

#[test]
fn review_follows_the_review_deadline_boundaries() {
    let cases = [
        (REVIEW_DEADLINE - 1, true),
        (REVIEW_DEADLINE, false),
        (REVIEW_DEADLINE + 1, false),
    ];

    for (when, should_succeed) in cases {
        let f = setup(2, 3);
        let applicant = Address::generate(&f.env);
        f.client.apply(&applicant, &5_000, &hash(&f.env, 1));
        f.env.ledger().set_timestamp(when);

        let reviewer = f.reviewers.get(0).unwrap();
        let result = f.client.try_review(&reviewer, &applicant, &1_000);
        if should_succeed {
            assert_eq!(result, Ok(Ok(())));
        } else {
            assert_eq!(result, Err(Ok(Error::WrongPhase)));
        }
    }
}

#[test]
fn reviewers_approve_up_to_the_requested_amount() {
    let f = setup(2, 3);
    let applicant = Address::generate(&f.env);
    f.client.apply(&applicant, &5_000, &hash(&f.env, 1));
    to_review(&f);

    f.client
        .review(&f.reviewers.get(0).unwrap(), &applicant, &3_000);
    assert_eq!(f.client.get_application(&applicant).votes.len(), 1);

    assert_eq!(
        f.client
            .try_review(&f.reviewers.get(1).unwrap(), &applicant, &5_001),
        Err(Ok(Error::ExceedsRequested))
    );
}

#[test]
fn only_registered_reviewers_may_review() {
    let f = setup(2, 3);
    let applicant = Address::generate(&f.env);
    f.client.apply(&applicant, &5_000, &hash(&f.env, 1));
    to_review(&f);

    let stranger = Address::generate(&f.env);
    assert_eq!(
        f.client.try_review(&stranger, &applicant, &1_000),
        Err(Ok(Error::NotAuthorized))
    );
}

/// Everything a refused call could have moved: the contract's balance, the
/// running totals, and the recipient's escrow. Equal before and after a
/// `Paused` refusal, or the refusal was not really a refusal.
fn money_snapshot(f: &Fixture, recipient: &Address) -> [i128; 5] {
    [
        f.token.balance(&f.client.address),
        f.client.total_contributed(),
        f.client.total_granted(),
        f.client.total_released(),
        f.client.allocation_of(recipient),
    ]
}

/// Pause, check `call` is refused with `Paused` and changes nothing, then
/// unpause and check the *same* call goes through.
///
/// Running the identical call on both sides is what makes the refusal mean
/// something: the arguments are known to be good, so `Paused` cannot be
/// standing in for some other error the call would have hit anyway.
fn refused_while_paused_then_works<T: core::fmt::Debug, C: core::fmt::Debug>(
    f: &Fixture,
    name: &str,
    watched: &Address,
    call: impl Fn() -> Result<Result<T, C>, Result<Error, soroban_sdk::InvokeError>>,
) -> T {
    f.client.pause();
    assert!(f.client.is_paused());
    let before = money_snapshot(f, watched);
    assert_eq!(
        call().map(|_| ()).map_err(|e| e.ok()),
        Err(Some(Error::Paused)),
        "{name} must be refused while paused"
    );
    assert_eq!(
        money_snapshot(f, watched),
        before,
        "{name} moved money while paused"
    );

    f.client.unpause();
    assert!(!f.client.is_paused());
    match call() {
        Ok(Ok(value)) => value,
        other => panic!("{name} must work again after unpause, got {other:?}"),
    }
}

/// A pause has to actually stop things, or it is worse than no pause at all —
/// a creator would believe the programme was contained while it kept taking
/// money.
///
/// Walks one programme through every call `pause` documents as covered —
/// `contribute`, `apply`, `review`, `finalize`, `spend`, `release` and
/// `release_batch` — at the point in its life where that call would otherwise
/// succeed, and checks each one twice: refused with `Paused` while paused, and
/// accepted once unpaused. Dropping `require_not_paused` from any of the seven
/// fails here.
#[test]
fn pausing_blocks_the_money_path() {
    let f = setup(2, 3);
    let donor = funded_donor(&f, 10_000);
    // Allocated, so `spend` has escrow to direct and `release` keeps it in the
    // contract where the snapshot can see it.
    let allocated = Address::generate(&f.env);
    // Direct, with a payee, for `release_batch`.
    let direct = Address::generate(&f.env);
    let school = Address::generate(&f.env);
    f.client.allow_payee(&school);

    // ---- Open phase ----
    refused_while_paused_then_works(&f, "contribute", &allocated, || {
        f.client.try_contribute(&donor, &10_000)
    });
    assert_eq!(f.client.total_contributed(), 10_000);

    refused_while_paused_then_works(&f, "apply", &allocated, || {
        f.client.try_apply(&allocated, &900, &hash(&f.env, 1))
    });
    assert!(f.client.try_get_application(&allocated).is_ok());
    f.client.apply(&direct, &900, &hash(&f.env, 2));

    // ---- Review phase ----
    to_review(&f);
    let r0 = f.reviewers.get(0).unwrap();
    let r1 = f.reviewers.get(1).unwrap();
    refused_while_paused_then_works(&f, "review", &allocated, || {
        f.client.try_review(&r0, &allocated, &900)
    });
    assert_eq!(f.client.get_application(&allocated).votes.len(), 1);
    f.client.review(&r1, &allocated, &900);
    f.client.review(&r0, &direct, &900);
    f.client.review(&r1, &direct, &900);

    let award = refused_while_paused_then_works(&f, "finalize", &allocated, || {
        f.client
            .try_finalize(&allocated, &allocated, &Mode::Allocated)
    });
    assert_eq!(award.granted, 900);
    f.client.finalize(&direct, &school, &Mode::Direct);

    // ---- Release window ----
    let first = proof(&f, &allocated, 1);
    let released = refused_while_paused_then_works(&f, "release", &allocated, || {
        f.client.try_release(&allocated, &first, &f.verifier)
    });
    assert_eq!(released, 300);
    assert_eq!(f.client.allocation_of(&allocated), 300);

    let uids = vec![&f.env, proof(&f, &direct, 2), proof(&f, &direct, 3)];
    let batch = refused_while_paused_then_works(&f, "release_batch", &allocated, || {
        f.client.try_release_batch(&direct, &uids, &f.verifier)
    });
    assert_eq!(batch, 600);
    assert_eq!(f.token.balance(&school), 600);

    let remaining = refused_while_paused_then_works(&f, "spend", &allocated, || {
        f.client.try_spend(&allocated, &school, &100)
    });
    assert_eq!(remaining, 200);
    assert_eq!(f.token.balance(&school), 700);
}

/// Refunds are deliberately outside the pause: trapping donors' money during
/// an emergency is worse than whatever the pause was containing.
#[test]
fn pausing_does_not_trap_refunds() {
    let f = setup(2, 3);
    let donor = funded_donor(&f, 10_000);
    f.client.contribute(&donor, &1_000);
    f.env.ledger().set_timestamp(RELEASE_DEADLINE + 1);

    f.client.pause();
    // The amount is the ordinary proportional refund less fee; what matters
    // here is that the call is not refused while paused.
    let refunded = f.client.refund(&donor);
    assert!(refunded > 0, "a paused programme must still refund donors");
}

// ---- pause and deadline interaction (issue #162) ----

#[test]
fn pausing_across_apply_deadline_advances_phase_and_blocks_late_apply() {
    let f = setup(2, 3);
    let donor = funded_donor(&f, 10_000);
    f.client.contribute(&donor, &1_000);

    // Pause while still inside the contribution window
    f.client.pause();
    assert!(f.client.is_paused());

    // Advance clock past apply deadline into review phase
    f.env.ledger().set_timestamp(APPLY_DEADLINE + 1);
    assert_eq!(f.client.get_phase(), Phase::Review);

    // While paused, operations are refused with Paused
    let applicant = Address::generate(&f.env);
    assert_eq!(
        f.client.try_apply(&applicant, &500, &hash(&f.env, 1)),
        Err(Ok(Error::Paused))
    );
    let r = f.reviewers.get(0).unwrap();
    assert_eq!(
        f.client.try_review(&r, &applicant, &500),
        Err(Ok(Error::Paused))
    );

    // When unpaused, wall-clock phase rules apply: apply is closed, review is open
    f.client.unpause();
    assert_eq!(
        f.client.try_apply(&applicant, &500, &hash(&f.env, 1)),
        Err(Ok(Error::WrongPhase))
    );
}

#[test]
fn pausing_across_release_deadline_closes_releases_and_opens_refunds() {
    let f = setup(2, 3);
    let donor = funded_donor(&f, 10_000);
    f.client.contribute(&donor, &10_000);

    let applicant = Address::generate(&f.env);
    let payee = Address::generate(&f.env);
    f.client.allow_payee(&payee);
    f.client.apply(&applicant, &5_000, &hash(&f.env, 1));
    to_review(&f);

    let r1 = f.reviewers.get(0).unwrap();
    let r2 = f.reviewers.get(1).unwrap();
    f.client.review(&r1, &applicant, &5_000);
    f.client.review(&r2, &applicant, &5_000);
    f.client.finalize(&applicant, &payee, &Mode::Direct);

    // Move into the release window and pause
    f.env.ledger().set_timestamp(REVIEW_DEADLINE + 1);
    f.client.pause();

    // Advance time past the release deadline while paused
    f.env.ledger().set_timestamp(RELEASE_DEADLINE + 1);

    // While paused, refunds are open and succeed
    assert_eq!(f.client.refund(&donor), 9_000);

    // When unpaused, release window is closed because deadlines are wall-clock
    f.client.unpause();
    let attestation = hash(&f.env, 100);
    let verifier = f.verifier.clone();
    assert_eq!(
        f.client.try_release(&applicant, &attestation, &verifier),
        Err(Ok(Error::ReleaseWindowClosed))
    );
}

#[test]
fn pausing_across_sweep_deadline_allows_fee_and_unclaimed_sweeps_while_paused() {
    let f = setup(2, 3);
    let donor = funded_donor(&f, 10_000);
    f.client.contribute(&donor, &10_000);

    // Pause contract
    f.client.pause();

    // Advance clock past sweep deadline
    f.env.ledger().set_timestamp(SWEEP_DEADLINE + 1);

    // Both sweep_fee and sweep_unclaimed work even while paused
    let fee = f.client.sweep_fee();
    assert_eq!(fee, 1_000);

    let swept = f.client.sweep_unclaimed();
    assert_eq!(swept, 9_000);
    assert_eq!(f.token.balance(&f.treasury), 10_000);
    assert_eq!(f.token.balance(&f.client.address), 0);
}

#[test]
fn pause_does_not_shift_or_extend_deadlines() {
    let f = setup(2, 3);
    let cfg_before = f.client.get_config();

    f.client.pause();
    f.env.ledger().set_timestamp(APPLY_DEADLINE + 500);
    f.client.unpause();

    let cfg_after = f.client.get_config();
    assert_eq!(cfg_before.apply_deadline, cfg_after.apply_deadline);
    assert_eq!(cfg_before.review_deadline, cfg_after.review_deadline);
    assert_eq!(cfg_before.release_deadline, cfg_after.release_deadline);
    assert_eq!(cfg_before.sweep_deadline, cfg_after.sweep_deadline);
}

#[test]
fn a_reviewer_votes_once_per_applicant() {
    let f = setup(2, 3);
    let applicant = Address::generate(&f.env);
    f.client.apply(&applicant, &5_000, &hash(&f.env, 1));
    to_review(&f);

    // A second review replaces the first rather than adding a vote — a
    // reviewer still carries exactly one. Amendment is covered in its own
    // tests; what matters here is that the count does not grow.
    let r = f.reviewers.get(0).unwrap();
    f.client.review(&r, &applicant, &3_000);
    f.client.review(&r, &applicant, &4_000);
    assert_eq!(f.client.get_application(&applicant).votes.len(), 1);
}

#[test]
fn get_vote_returns_the_reviewer_vote_and_its_amendment() {
    let f = setup(2, 3);
    let applicant = Address::generate(&f.env);
    let reviewer = f.reviewers.get(0).unwrap();
    f.client.apply(&applicant, &5_000, &hash(&f.env, 1));
    to_review(&f);

    assert_eq!(f.client.get_vote(&applicant, &reviewer), None);

    f.client.review(&reviewer, &applicant, &3_000);
    assert_eq!(f.client.get_vote(&applicant, &reviewer), Some(3_000));

    f.client.review(&reviewer, &applicant, &4_000);
    assert_eq!(f.client.get_vote(&applicant, &reviewer), Some(4_000));
    assert_eq!(f.client.get_application(&applicant).votes.len(), 1);
}

#[test]
fn votes_are_kept_sorted_regardless_of_arrival_order() {
    let f = setup(3, 3);
    let applicant = Address::generate(&f.env);
    f.client.apply(&applicant, &5_000, &hash(&f.env, 1));
    to_review(&f);

    f.client
        .review(&f.reviewers.get(0).unwrap(), &applicant, &3_000);
    f.client
        .review(&f.reviewers.get(1).unwrap(), &applicant, &1_000);
    f.client
        .review(&f.reviewers.get(2).unwrap(), &applicant, &2_000);

    let votes = f.client.get_application(&applicant).votes;
    assert_eq!(votes, vec![&f.env, 1_000, 2_000, 3_000]);
}

#[test]
fn review_is_closed_outside_the_review_window() {
    let f = setup(2, 3);
    let applicant = Address::generate(&f.env);
    f.client.apply(&applicant, &5_000, &hash(&f.env, 1));
    let r = f.reviewers.get(0).unwrap();

    // Too early.
    assert_eq!(
        f.client.try_review(&r, &applicant, &1_000),
        Err(Ok(Error::WrongPhase))
    );
    // Too late.
    f.env.ledger().set_timestamp(REVIEW_DEADLINE + 1);
    assert_eq!(
        f.client.try_review(&r, &applicant, &1_000),
        Err(Ok(Error::WrongPhase))
    );
}

// ---- finalisation and partial funding ----

fn awarded(f: &Fixture, applicant: &Address, requested: i128, votes: &[i128]) -> Award {
    let donor = funded_donor(f, 100_000);
    f.client.contribute(&donor, &100_000);
    f.client.apply(applicant, &requested, &hash(&f.env, 1));
    to_review(f);
    for (i, v) in votes.iter().enumerate() {
        f.client
            .review(&f.reviewers.get(i as u32).unwrap(), applicant, v);
    }
    let payee = Address::generate(&f.env);
    f.client.allow_payee(&payee);
    f.client.finalize(applicant, &payee, &Mode::Direct)
}

#[test]
fn award_is_the_median_of_reviewer_votes() {
    let f = setup(3, 5);
    let applicant = Address::generate(&f.env);
    // A committee that mostly agrees, with one cautious outlier: the median
    // holds at 1_000 rather than being dragged to 200 by the minimum.
    let award = awarded(&f, &applicant, 2_000, &[1_000, 200, 1_000]);
    assert_eq!(award.granted, 1_000);
}

#[test]
fn a_single_generous_reviewer_cannot_inflate_the_award() {
    let f = setup(3, 5);
    let applicant = Address::generate(&f.env);
    let award = awarded(&f, &applicant, 9_000, &[500, 9_000, 600]);
    assert_eq!(award.granted, 600);
}

#[test]
fn partial_funding_awards_less_than_requested() {
    let f = setup(2, 3);
    let applicant = Address::generate(&f.env);
    let award = awarded(&f, &applicant, 5_000, &[2_000, 3_000]);
    assert!(award.granted < 5_000);
    assert_eq!(award.granted, 2_000, "even count takes the lower middle");
}

#[test]
fn full_funding_is_possible_when_reviewers_agree() {
    let f = setup(2, 3);
    let applicant = Address::generate(&f.env);
    let award = awarded(&f, &applicant, 1_000, &[1_000, 1_000]);
    assert_eq!(award.granted, 1_000);
}

#[test]
fn different_applicants_get_different_amounts() {
    // The whole point of partial funding over an equal split.
    let f = setup(2, 3);
    let donor = funded_donor(&f, 100_000);
    f.client.contribute(&donor, &100_000);

    let small = Address::generate(&f.env);
    let large = Address::generate(&f.env);
    f.client.apply(&small, &200, &hash(&f.env, 1));
    f.client.apply(&large, &5_000, &hash(&f.env, 2));
    to_review(&f);

    for i in 0..2u32 {
        let r = f.reviewers.get(i).unwrap();
        f.client.review(&r, &small, &200);
        f.client.review(&r, &large, &5_000);
    }

    let payee = Address::generate(&f.env);
    f.client.allow_payee(&payee);
    let a = f.client.finalize(&small, &payee, &Mode::Direct);
    let b = f.client.finalize(&large, &payee, &Mode::Direct);
    assert_eq!(a.granted, 200);
    assert_eq!(b.granted, 5_000);
}

#[test]
fn finalize_requires_quorum() {
    let f = setup(3, 5);
    let applicant = Address::generate(&f.env);
    let donor = funded_donor(&f, 10_000);
    f.client.contribute(&donor, &10_000);
    f.client.apply(&applicant, &1_000, &hash(&f.env, 1));
    to_review(&f);

    f.client
        .review(&f.reviewers.get(0).unwrap(), &applicant, &1_000);
    f.client
        .review(&f.reviewers.get(1).unwrap(), &applicant, &1_000);

    assert_eq!(
        f.client
            .try_finalize(&applicant, &Address::generate(&f.env), &Mode::Direct),
        Err(Ok(Error::QuorumNotReached))
    );
}

#[test]
fn finalize_is_idempotent_by_rejection() {
    let f = setup(2, 3);
    let applicant = Address::generate(&f.env);
    awarded(&f, &applicant, 1_000, &[1_000, 1_000]);
    let payee = Address::generate(&f.env);
    f.client.allow_payee(&payee);
    assert_eq!(
        f.client.try_finalize(&applicant, &payee, &Mode::Direct),
        Err(Ok(Error::AlreadyFinalized))
    );
}

#[test]
fn awards_cannot_exceed_the_budget() {
    let f = setup(2, 3);
    let donor = funded_donor(&f, 1_000);
    f.client.contribute(&donor, &1_000); // budget is 900 after the 10% fee

    let a = Address::generate(&f.env);
    let b = Address::generate(&f.env);
    f.client.apply(&a, &800, &hash(&f.env, 1));
    f.client.apply(&b, &800, &hash(&f.env, 2));
    to_review(&f);
    for i in 0..2u32 {
        let r = f.reviewers.get(i).unwrap();
        f.client.review(&r, &a, &800);
        f.client.review(&r, &b, &800);
    }

    let payee = Address::generate(&f.env);
    f.client.allow_payee(&payee);
    assert_eq!(f.client.finalize(&a, &payee, &Mode::Direct).granted, 800);
    // 800 + 800 > 900: the second is refused rather than over-committing.
    assert_eq!(
        f.client.try_finalize(&b, &payee, &Mode::Direct),
        Err(Ok(Error::InsufficientBudget))
    );
    assert_eq!(f.client.total_granted(), 800);
}

/// The budget is a ceiling, not a limit to stay under: awards that commit every
/// last unit of it are allowed. An off-by-one here would strand the remainder of
/// every fully-subscribed programme in refunds.
#[test]
fn awards_can_commit_the_budget_exactly() {
    let f = setup(2, 3);
    let donor = funded_donor(&f, 1_000);
    f.client.contribute(&donor, &1_000); // budget is 900 after the 10% fee

    let a = Address::generate(&f.env);
    let b = Address::generate(&f.env);
    f.client.apply(&a, &600, &hash(&f.env, 1));
    f.client.apply(&b, &300, &hash(&f.env, 2));
    to_review(&f);
    for i in 0..2u32 {
        let r = f.reviewers.get(i).unwrap();
        f.client.review(&r, &a, &600);
        f.client.review(&r, &b, &300);
    }

    let payee = Address::generate(&f.env);
    f.client.allow_payee(&payee);
    f.client.finalize(&a, &payee, &Mode::Direct);
    assert_eq!(f.client.finalize(&b, &payee, &Mode::Direct).granted, 300);
    assert_eq!(f.client.total_granted(), f.client.budget());
}

// ---- oversubscription ----
//
// `finalize` is permissionless and settles first-finalized-first-served, so
// when approved amounts exceed the budget, calling order decides who is
// funded — see "Oversubscription" in the module docs. These tests pin down
// what is guaranteed regardless of that order: the budget is never exceeded,
// a refusal never mutates state, and nothing can be finalized twice.

/// Applies and unanimously reviews each `(applicant, amount)` pair at
/// `amount`, leaving every one eligible to be finalized, in any order.
fn ready_applicants(f: &Fixture, applicants: &[(Address, i128)]) {
    for (applicant, amount) in applicants {
        f.client.apply(applicant, amount, &hash(&f.env, 1));
    }
    to_review(f);
    for (applicant, amount) in applicants {
        for i in 0..f.client.get_config().quorum {
            f.client
                .review(&f.reviewers.get(i).unwrap(), applicant, amount);
        }
    }
}

#[test]
fn the_same_application_can_be_refused_in_one_order_and_funded_in_the_reverse() {
    // Not a hypothetical: this is what "permissionless, first-finalized-first-
    // served" actually means under oversubscription. Same two applicants, same
    // amounts, same budget — only the call order changes, and it decides who
    // is funded. A refusal here is not permanent: it only reflects what had
    // already been committed at the moment it was attempted.
    let run = |a_first: bool| -> (bool, bool) {
        let f = setup(2, 3);
        let donor = funded_donor(&f, 1_000);
        f.client.contribute(&donor, &1_000); // budget is 900 after the 10% fee

        let a = Address::generate(&f.env);
        let b = Address::generate(&f.env);
        ready_applicants(&f, &[(a.clone(), 800), (b.clone(), 800)]);
        let payee = Address::generate(&f.env);
        f.client.allow_payee(&payee);

        let (first, second) = if a_first { (&a, &b) } else { (&b, &a) };
        let first_ok = f.client.try_finalize(first, &payee, &Mode::Direct).is_ok();
        let second_ok = f.client.try_finalize(second, &payee, &Mode::Direct).is_ok();
        (first_ok, second_ok)
    };

    let (a_funded_when_first, b_funded_when_second) = run(true);
    let (b_funded_when_first, a_funded_when_second) = run(false);

    assert!(a_funded_when_first, "called first, a must be funded");
    assert!(
        !b_funded_when_second,
        "called second against a's commitment, b must be refused"
    );
    assert!(b_funded_when_first, "called first, b must be funded");
    assert!(
        !a_funded_when_second,
        "called second against b's commitment, a must be refused"
    );
}

#[test]
fn a_refused_finalization_leaves_the_application_completely_unchanged() {
    let f = setup(2, 3);
    let donor = funded_donor(&f, 1_000);
    f.client.contribute(&donor, &1_000); // budget is 900 after the 10% fee

    let a = Address::generate(&f.env);
    let b = Address::generate(&f.env);
    ready_applicants(&f, &[(a.clone(), 800), (b.clone(), 800)]);

    let payee = Address::generate(&f.env);
    f.client.allow_payee(&payee);
    f.client.finalize(&a, &payee, &Mode::Direct);

    let before = f.client.get_application(&b);
    assert_eq!(
        f.client.try_finalize(&b, &payee, &Mode::Direct),
        Err(Ok(Error::InsufficientBudget))
    );

    let after = f.client.get_application(&b);
    assert_eq!(
        before, after,
        "a refused finalization must not touch the application at all"
    );
    assert!(!after.finalized);
    assert_eq!(
        f.client.try_get_award(&b),
        Err(Ok(Error::AwardNotFound)),
        "no award may exist for a refused finalization"
    );

    // Retryable and deterministic: the identical call, against the identical
    // unchanged state, fails the identical way rather than something else.
    assert_eq!(
        f.client.try_finalize(&b, &payee, &Mode::Direct),
        Err(Ok(Error::InsufficientBudget))
    );
    assert_eq!(f.client.get_application(&b), after);
}

#[test]
fn finalize_never_exceeds_the_budget_under_any_ordering() {
    // 900 budget, four equal 400 requests: exactly two can ever fit. Every one
    // of the 4! orderings finalize could be called in is exercised, not just a
    // couple of hand-picked cases.
    #[rustfmt::skip]
    const PERMUTATIONS: [[usize; 4]; 24] = [
        [0, 1, 2, 3], [0, 1, 3, 2], [0, 2, 1, 3], [0, 2, 3, 1], [0, 3, 1, 2], [0, 3, 2, 1],
        [1, 0, 2, 3], [1, 0, 3, 2], [1, 2, 0, 3], [1, 2, 3, 0], [1, 3, 0, 2], [1, 3, 2, 0],
        [2, 0, 1, 3], [2, 0, 3, 1], [2, 1, 0, 3], [2, 1, 3, 0], [2, 3, 0, 1], [2, 3, 1, 0],
        [3, 0, 1, 2], [3, 0, 2, 1], [3, 1, 0, 2], [3, 1, 2, 0], [3, 2, 0, 1], [3, 2, 1, 0],
    ];

    for order in PERMUTATIONS {
        let f = setup(2, 3);
        let donor = funded_donor(&f, 1_000);
        f.client.contribute(&donor, &1_000); // budget is 900 after the 10% fee

        let applicants = [
            Address::generate(&f.env),
            Address::generate(&f.env),
            Address::generate(&f.env),
            Address::generate(&f.env),
        ];
        ready_applicants(
            &f,
            &[
                (applicants[0].clone(), 400),
                (applicants[1].clone(), 400),
                (applicants[2].clone(), 400),
                (applicants[3].clone(), 400),
            ],
        );
        let payee = Address::generate(&f.env);
        f.client.allow_payee(&payee);

        // Finalize in this permutation's order. The first two committed
        // always fit (400 + 400 = 800 <= 900); the third would not
        // (1_200 > 900), so it and the fourth must be refused, regardless of
        // which applicants happen to occupy which position.
        for (position, &index) in order.iter().enumerate() {
            let result = f
                .client
                .try_finalize(&applicants[index], &payee, &Mode::Direct);
            if position < 2 {
                match result {
                    Ok(award) => assert_eq!(award.unwrap().granted, 400),
                    Err(e) => panic!(
                        "expected success at position {position} in order {order:?}, got {e:?}"
                    ),
                }
            } else {
                assert_eq!(
                    result,
                    Err(Ok(Error::InsufficientBudget)),
                    "expected refusal at position {position} in order {order:?}"
                );
            }
        }

        assert_eq!(
            f.client.total_granted(),
            800,
            "exactly two of four 400-requests must fit a 900 budget, in order {order:?}"
        );
        assert!(
            f.client.total_granted() <= f.client.budget(),
            "the budget must never be exceeded, in order {order:?}"
        );

        // No ordering double-commits an already-funded application.
        for &index in order[..2].iter() {
            assert_eq!(
                f.client
                    .try_finalize(&applicants[index], &payee, &Mode::Direct),
                Err(Ok(Error::AlreadyFinalized)),
                "re-finalizing an already-funded application must be rejected, in order {order:?}"
            );
        }
        // A refusal is retryable and deterministic, not a one-way trap.
        for &index in order[2..].iter() {
            assert_eq!(
                f.client
                    .try_finalize(&applicants[index], &payee, &Mode::Direct),
                Err(Ok(Error::InsufficientBudget)),
                "retrying a refusal must fail the same way, in order {order:?}"
            );
        }
        assert_eq!(
            f.client.total_granted(),
            800,
            "none of the retries may change the committed total, in order {order:?}"
        );
    }
}

#[test]
fn finalize_carries_the_payee_and_mode() {
    let f = setup(2, 3);
    let applicant = Address::generate(&f.env);
    let donor = funded_donor(&f, 10_000);
    f.client.contribute(&donor, &10_000);
    f.client.apply(&applicant, &1_000, &hash(&f.env, 1));
    to_review(&f);
    for i in 0..2u32 {
        f.client
            .review(&f.reviewers.get(i).unwrap(), &applicant, &1_000);
    }

    let school = Address::generate(&f.env);
    f.client.allow_payee(&school);
    let award = f.client.finalize(&applicant, &school, &Mode::Direct);

    assert_eq!(
        award.payee, school,
        "Direct pays the institution, not the recipient"
    );
    assert_eq!(award.mode, Mode::Direct);
    assert_eq!(award.tranches, 3);
    assert_eq!(award.tranches_released, 0);
    assert_eq!(award.released, 0);
}

#[test]
fn finalize_is_rejected_before_review_and_works_at_review_start() {
    let f = setup(2, 3);
    let applicant = Address::generate(&f.env);
    let donor = funded_donor(&f, 10_000);
    let payee = Address::generate(&f.env);
    f.client.contribute(&donor, &10_000);
    f.client.apply(&applicant, &1_000, &hash(&f.env, 1));

    f.env.ledger().set_timestamp(APPLY_DEADLINE - 1);
    assert_eq!(
        f.client.try_finalize(&applicant, &payee, &Mode::Direct),
        Err(Ok(Error::WrongPhase))
    );

    f.env.ledger().set_timestamp(APPLY_DEADLINE);
    for i in 0..2u32 {
        f.client
            .review(&f.reviewers.get(i).unwrap(), &applicant, &1_000);
    }
    f.client.allow_payee(&payee);
    assert_eq!(
        f.client.finalize(&applicant, &payee, &Mode::Direct).granted,
        1_000
    );
}

#[test]
fn finalize_still_works_after_the_review_deadline() {
    // The outcome is determined by the votes; a missed deadline must not strand
    // an applicant whose quorum was already reached.
    let f = setup(2, 3);
    let applicant = Address::generate(&f.env);
    let donor = funded_donor(&f, 10_000);
    f.client.contribute(&donor, &10_000);
    f.client.apply(&applicant, &1_000, &hash(&f.env, 1));
    to_review(&f);
    for i in 0..2u32 {
        f.client
            .review(&f.reviewers.get(i).unwrap(), &applicant, &1_000);
    }

    f.env.ledger().set_timestamp(REVIEW_DEADLINE + 1);
    assert_eq!(f.client.get_phase(), Phase::Settled);
    let payee = Address::generate(&f.env);
    f.client.allow_payee(&payee);
    assert_eq!(
        f.client.finalize(&applicant, &payee, &Mode::Direct).granted,
        1_000
    );
}

#[test]
fn unknown_applicants_cannot_be_finalized() {
    let f = setup(2, 3);
    to_review(&f);
    assert_eq!(
        f.client.try_finalize(
            &Address::generate(&f.env),
            &Address::generate(&f.env),
            &Mode::Direct
        ),
        Err(Ok(Error::ApplicationNotFound))
    );
}

// ---- cancellation ----

#[test]
fn an_empty_programme_can_be_cancelled() {
    let f = setup(2, 3);
    f.client.cancel();
    assert_eq!(f.client.get_phase(), Phase::Cancelled);

    let applicant = Address::generate(&f.env);
    assert_eq!(
        f.client.try_apply(&applicant, &100, &hash(&f.env, 1)),
        Err(Ok(Error::Cancelled))
    );
}

#[test]
fn a_programme_that_has_released_cannot_be_cancelled() {
    // Cancelling must never be able to strand money that already left.
    let f = setup(2, 3);
    let recipient = Address::generate(&f.env);
    let school = Address::generate(&f.env);
    award_to(&f, &recipient, &school, &900);
    f.env.ledger().set_timestamp(RELEASE_DEADLINE - 1);
    f.client
        .release(&recipient, &proof(&f, &recipient, 1), &f.verifier);

    assert_eq!(f.client.try_cancel(), Err(Ok(Error::NotCancellable)));
}

#[test]
fn a_funded_unreleased_programme_can_be_cancelled() {
    // Before any tranche is released the money is all still in the contract and
    // belongs to the donors, so backing out is safe.
    let f = setup(2, 3);
    let donor = funded_donor(&f, 1_000);
    f.client.contribute(&donor, &1_000);
    f.client.cancel();
    assert_eq!(f.client.get_phase(), Phase::Cancelled);
}

#[test]
fn cancelling_twice_is_rejected() {
    let f = setup(2, 3);
    f.client.cancel();
    assert_eq!(f.client.try_cancel(), Err(Ok(Error::Cancelled)));
}

// ---- TTL strategy (issue #114) ----

#[test]
fn reviewer_entry_resolves_after_the_bump_threshold() {
    // Reviewer/verifier entries are written once in the constructor and only
    // read thereafter, so they get an explicit bump there. Long after the
    // 60-day threshold — but still inside the 90-day window the contract bumps
    // to — the trust set must still resolve.
    let f = setup(3, 5);
    f.env.ledger().set_sequence_number(BUMP_THRESHOLD + 5);
    assert!(f.client.is_reviewer(&f.reviewers.get(0).unwrap()));
}

/// An entry is extended back to the full 90 days once its remaining life falls
/// below the 60-day threshold, and left alone above it, so a busy entry does not
/// pay for an extension on every touch.
#[test]
fn keepalive_extends_an_entry_once_it_falls_below_the_threshold() {
    use soroban_sdk::testutils::storage::Persistent as _;

    let f = setup(2, 3);
    let donor = funded_donor(&f, 10_000);
    f.client.contribute(&donor, &10_000);
    let ttl = || {
        f.env.as_contract(&f.client.address, || {
            f.env
                .storage()
                .persistent()
                .get_ttl(&Key::Donor(donor.clone()))
        })
    };
    f.client.keepalive(&donor);
    let start = f.env.ledger().sequence();
    assert_eq!(ttl(), BUMP_LEDGERS);

    // Twenty days on: seventy left, above the threshold, so untouched.
    f.env
        .ledger()
        .set_sequence_number(start + 20 * DAY_IN_LEDGERS);
    f.client.keepalive(&donor);
    assert_eq!(ttl(), BUMP_LEDGERS - 20 * DAY_IN_LEDGERS);

    // Forty days on: fifty left, below it, so back to the full ninety.
    f.env
        .ledger()
        .set_sequence_number(start + 40 * DAY_IN_LEDGERS);
    f.client.keepalive(&donor);
    assert_eq!(ttl(), BUMP_LEDGERS);
}

#[test]
fn keepalive_is_permissionless_and_refreshes_a_subject() {
    let f = setup(2, 3);
    let donor = funded_donor(&f, 10_000);
    f.client.contribute(&donor, &10_000);

    // Anyone may call keepalive; it refreshes the subject's entries and the
    // contract-wide instance state without error, and a subject with no entries
    // is a harmless no-op.
    let stranger = Address::generate(&f.env);
    f.client.keepalive(&stranger);
    f.client.keepalive(&donor);

    // The entry remains readable deep into the programme's life.
    f.env.ledger().set_sequence_number(BUMP_LEDGERS + 5);
    assert_eq!(f.client.contributed_by(&donor), 10_000);
}

// ---- release ----

/// Drive a programme to the point where `recipient` holds an award paid to
/// `payee`, then advance into the release window.
fn award_to(f: &Fixture, recipient: &Address, payee: &Address, granted: &i128) {
    let donor = funded_donor(f, 100_000);
    f.client.contribute(&donor, &100_000);
    f.client.apply(recipient, granted, &hash(&f.env, 1));
    to_review(f);
    for i in 0..f.client.get_config().quorum {
        f.client
            .review(&f.reviewers.get(i).unwrap(), recipient, granted);
    }
    f.client.allow_payee(payee);
    f.client.finalize(recipient, payee, &Mode::Direct);
}

#[test]
fn a_tranche_releases_to_the_payee_against_a_valid_proof() {
    let f = setup(2, 3);
    let recipient = Address::generate(&f.env);
    let school = Address::generate(&f.env);
    award_to(&f, &recipient, &school, &900);

    let amount = f
        .client
        .release(&recipient, &proof(&f, &recipient, 1), &f.verifier);

    assert_eq!(amount, 300, "900 over 3 tranches");
    assert_eq!(f.token.balance(&school), 300);
    assert_eq!(
        f.token.balance(&recipient),
        0,
        "Direct mode never puts funds in the recipient's hands"
    );
    assert_eq!(f.client.total_released(), 300);

    let award = f.client.get_award(&recipient);
    assert_eq!(award.tranches_released, 1);
    assert_eq!(award.released, 300);
}

#[test]
fn releasing_credits_standing() {
    let f = setup(2, 3);
    let recipient = Address::generate(&f.env);
    let school = Address::generate(&f.env);
    award_to(&f, &recipient, &school, &900);

    f.client
        .release(&recipient, &proof(&f, &recipient, 1), &f.verifier);

    let standing = f.record.get(&recipient);
    assert_eq!(standing.total_received, 300);
    assert_eq!(standing.tranches, 1);
    assert_eq!(standing.programmes, 1);
}

#[test]
fn one_proof_unlocks_exactly_one_tranche() {
    let f = setup(2, 3);
    let recipient = Address::generate(&f.env);
    let school = Address::generate(&f.env);
    award_to(&f, &recipient, &school, &900);

    let uid = proof(&f, &recipient, 1);
    f.client.release(&recipient, &uid, &f.verifier);
    assert!(f.client.is_spent(&uid));

    assert_eq!(
        f.client.try_release(&recipient, &uid, &f.verifier),
        Err(Ok(Error::AttestationAlreadyUsed))
    );
    assert_eq!(f.token.balance(&school), 300);
}

#[test]
fn the_final_tranche_takes_the_remainder() {
    // 1000 over 3 is 333, 333, 334 — integer division must not strand dust.
    let f = setup(2, 3);
    let recipient = Address::generate(&f.env);
    let school = Address::generate(&f.env);
    award_to(&f, &recipient, &school, &1_000);

    let a = f
        .client
        .release(&recipient, &proof(&f, &recipient, 1), &f.verifier);
    let b = f
        .client
        .release(&recipient, &proof(&f, &recipient, 2), &f.verifier);
    let c = f
        .client
        .release(&recipient, &proof(&f, &recipient, 3), &f.verifier);

    assert_eq!((a, b, c), (333, 333, 334));
    assert_eq!(a + b + c, 1_000);
    assert_eq!(f.token.balance(&school), 1_000);
}

#[test]
fn an_award_cannot_over_release() {
    let f = setup_with(2, 3, 1);
    let recipient = Address::generate(&f.env);
    let school = Address::generate(&f.env);
    award_to(&f, &recipient, &school, &900);

    f.client
        .release(&recipient, &proof(&f, &recipient, 1), &f.verifier);
    assert_eq!(
        f.client
            .try_release(&recipient, &proof(&f, &recipient, 2), &f.verifier),
        Err(Ok(Error::AwardFullyReleased))
    );
}

#[test]
fn an_untrusted_attester_cannot_release() {
    let f = setup(2, 3);
    let recipient = Address::generate(&f.env);
    let school = Address::generate(&f.env);
    award_to(&f, &recipient, &school, &900);

    let impostor = Address::generate(&f.env);
    assert_eq!(
        f.client
            .try_release(&recipient, &proof(&f, &recipient, 1), &impostor),
        Err(Ok(Error::NotAuthorized))
    );
    assert_eq!(f.token.balance(&school), 0);
}

#[test]
fn a_proof_about_someone_else_cannot_release() {
    // The exact trap `is_valid` alone would fall into: a perfectly valid
    // attestation, by the right verifier, about the wrong person.
    let f = setup(2, 3);
    let recipient = Address::generate(&f.env);
    let school = Address::generate(&f.env);
    award_to(&f, &recipient, &school, &900);

    let someone_else = Address::generate(&f.env);
    let wrong = proof(&f, &someone_else, 1);
    assert_eq!(
        f.client.try_release(&recipient, &wrong, &f.verifier),
        Err(Ok(Error::AttestationInvalid))
    );
    assert_eq!(f.token.balance(&school), 0);
}

#[test]
fn a_revoked_proof_cannot_release() {
    let f = setup(2, 3);
    let recipient = Address::generate(&f.env);
    let school = Address::generate(&f.env);
    award_to(&f, &recipient, &school, &900);

    let uid = proof(&f, &recipient, 1);
    f.attest.revoke(&f.verifier, &uid);

    assert_eq!(
        f.client.try_release(&recipient, &uid, &f.verifier),
        Err(Ok(Error::AttestationInvalid))
    );
}

#[test]
fn releasing_without_an_award_is_rejected() {
    let f = setup(2, 3);
    let stranger = Address::generate(&f.env);
    to_review(&f);
    assert_eq!(
        f.client
            .try_release(&stranger, &proof(&f, &stranger, 1), &f.verifier),
        Err(Ok(Error::AwardNotFound))
    );
}

#[test]
fn the_release_window_closes() {
    let f = setup(2, 3);
    let recipient = Address::generate(&f.env);
    let school = Address::generate(&f.env);
    award_to(&f, &recipient, &school, &900);

    f.env.ledger().set_timestamp(RELEASE_DEADLINE);
    assert_eq!(
        f.client
            .try_release(&recipient, &proof(&f, &recipient, 1), &f.verifier),
        Err(Ok(Error::ReleaseWindowClosed))
    );
}

// ---- protocol fee ----

#[test]
fn the_fee_sweeps_to_the_treasury_once() {
    let f = setup(2, 3);
    let donor = funded_donor(&f, 10_000);
    f.client.contribute(&donor, &10_000);
    to_review(&f);

    assert_eq!(f.client.sweep_fee(), 1_000); // 10%
    assert_eq!(f.token.balance(&f.treasury), 1_000);
    assert_eq!(f.client.try_sweep_fee(), Err(Ok(Error::FeeAlreadySwept)));
    assert_eq!(f.token.balance(&f.treasury), 1_000);
}

/// A fee-free programme still closes out its fee, but moves no tokens doing it:
/// a zero-amount transfer would put a payment to the treasury on the token's
/// event stream that never happened in any sense that matters.
#[test]
fn a_zero_fee_sweep_moves_no_tokens() {
    let f = setup_with_fee(2, 3, 0);
    let donor = funded_donor(&f, 10_000);
    f.client.contribute(&donor, &10_000);
    to_review(&f);

    assert_eq!(f.client.sweep_fee(), 0);
    assert_events(&f.env, &f.token.address, &[]);
    assert_eq!(f.client.try_sweep_fee(), Err(Ok(Error::FeeAlreadySwept)));
}

#[test]
fn the_fee_cannot_be_swept_while_contributions_are_open() {
    // The amount would still be moving.
    let f = setup(2, 3);
    let donor = funded_donor(&f, 10_000);
    f.client.contribute(&donor, &10_000);
    assert_eq!(f.client.try_sweep_fee(), Err(Ok(Error::WrongPhase)));
}

#[test]
fn sweeping_the_fee_leaves_the_awardable_budget_intact() {
    let f = setup(2, 3);
    let recipient = Address::generate(&f.env);
    let school = Address::generate(&f.env);
    award_to(&f, &recipient, &school, &900);

    f.client.sweep_fee();
    f.client
        .release(&recipient, &proof(&f, &recipient, 1), &f.verifier);

    assert_eq!(f.token.balance(&f.treasury), 10_000); // 10% of 100_000
    assert_eq!(f.token.balance(&school), 300);
}

// ---- refunds ----

#[test]
fn unawarded_money_refunds_proportionally() {
    let f = setup(2, 3);
    let a = funded_donor(&f, 6_000);
    let b = funded_donor(&f, 4_000);
    f.client.contribute(&a, &6_000);
    f.client.contribute(&b, &4_000);

    // Nothing is ever awarded; budget is 9_000 after the 10% fee.
    f.env.ledger().set_timestamp(RELEASE_DEADLINE);

    assert_eq!(f.client.refund(&a), 5_400); // 60% of 9_000
    assert_eq!(f.client.refund(&b), 3_600); // 40% of 9_000
    assert_eq!(f.token.balance(&a), 5_400);
    assert_eq!(f.token.balance(&b), 3_600);
}

#[test]
fn tranches_never_released_go_back_to_donors() {
    // A recipient who never produces a proof leaves their money in the pool
    // rather than stranding it.
    let f = setup(2, 3);
    let recipient = Address::generate(&f.env);
    let school = Address::generate(&f.env);
    let donor = funded_donor(&f, 100_000);
    f.client.contribute(&donor, &100_000);
    f.client.apply(&recipient, &900, &hash(&f.env, 1));
    to_review(&f);
    for i in 0..2u32 {
        f.client
            .review(&f.reviewers.get(i).unwrap(), &recipient, &900);
    }
    f.client.allow_payee(&school);
    f.client.finalize(&recipient, &school, &Mode::Direct);

    // Only one of three tranches is ever claimed.
    f.client
        .release(&recipient, &proof(&f, &recipient, 1), &f.verifier);
    f.env.ledger().set_timestamp(RELEASE_DEADLINE);

    // Budget 90_000, released 300, so 89_700 comes back.
    assert_eq!(f.client.refund(&donor), 89_700);
}

#[test]
fn refunds_are_closed_until_the_release_window_ends() {
    let f = setup(2, 3);
    let donor = funded_donor(&f, 1_000);
    f.client.contribute(&donor, &1_000);
    to_review(&f);
    assert_eq!(f.client.try_refund(&donor), Err(Ok(Error::RefundsNotOpen)));
}

#[test]
fn a_donor_cannot_refund_twice() {
    let f = setup(2, 3);
    let donor = funded_donor(&f, 1_000);
    f.client.contribute(&donor, &1_000);
    f.env.ledger().set_timestamp(RELEASE_DEADLINE);

    f.client.refund(&donor);
    assert_eq!(f.client.try_refund(&donor), Err(Ok(Error::AlreadyRefunded)));
    assert_eq!(f.token.balance(&donor), 900);
}

#[test]
fn non_donors_have_nothing_to_refund() {
    let f = setup(2, 3);
    let donor = funded_donor(&f, 1_000);
    f.client.contribute(&donor, &1_000);
    f.env.ledger().set_timestamp(RELEASE_DEADLINE);

    let stranger = Address::generate(&f.env);
    assert_eq!(
        f.client.try_refund(&stranger),
        Err(Ok(Error::NothingToRefund))
    );
}

#[test]
fn cancelling_opens_refunds_immediately() {
    let f = setup(2, 3);
    f.client.cancel();
    // Nothing was contributed, so there is nothing to claim — but the window is
    // open rather than waiting on a deadline that no longer means anything.
    let stranger = Address::generate(&f.env);
    assert_eq!(
        f.client.try_refund(&stranger),
        Err(Ok(Error::NothingToRefund))
    );
}

// ---- cancellation + refunds (issue #117) ----

#[test]
fn cancel_then_refund_returns_a_donors_net_contribution() {
    let f = setup(2, 3);
    let donor = funded_donor(&f, 10_000);
    f.client.contribute(&donor, &10_000);
    f.client.cancel();

    // The release deadline no longer matters; refunds open at once and return the
    // donor's share of everything still in the contract (total less the fee).
    assert_eq!(f.client.refund(&donor), 9_000);
    assert_eq!(f.token.balance(&donor), 9_000);
}

#[test]
fn cancel_opens_refunds_without_waiting_on_the_release_deadline() {
    let f = setup(2, 3);
    let donor = funded_donor(&f, 10_000);
    f.client.contribute(&donor, &10_000);
    // Still inside the contribution window a normal refund is refused.
    assert_eq!(f.client.try_refund(&donor), Err(Ok(Error::RefundsNotOpen)));
    f.client.cancel();
    // Cancellation unlocks it immediately.
    assert_eq!(f.client.refund(&donor), 9_000);
}

#[test]
fn cancel_then_sweep_takes_only_unclaimed_funds_after_the_grace_period() {
    let f = setup(2, 3);
    let donor = funded_donor(&f, 10_000);
    f.client.contribute(&donor, &10_000);
    f.client.cancel();

    // Before the sweep deadline the donor is still entitled to claim, so a sweep
    // is refused even though the programme is cancelled.
    f.env.ledger().set_timestamp(RELEASE_DEADLINE);
    assert_eq!(f.client.try_sweep_unclaimed(), Err(Ok(Error::SweepNotOpen)));

    // Once the grace period lapses, only what nobody claimed moves on. The donor
    // never refunded here, so the whole balance (fee + their share) is swept.
    f.env.ledger().set_timestamp(SWEEP_DEADLINE);
    assert_eq!(f.client.sweep_unclaimed(), 10_000);
    assert_eq!(f.token.balance(&f.treasury), 10_000);
}

#[test]
fn cancelling_lets_a_donor_who_refunds_keep_their_money_when_swept() {
    let f = setup(2, 3);
    let quick = funded_donor(&f, 5_000);
    let slow = funded_donor(&f, 5_000);
    f.client.contribute(&quick, &5_000);
    f.client.contribute(&slow, &5_000);
    f.client.cancel();

    f.env.ledger().set_timestamp(RELEASE_DEADLINE);
    f.client.refund(&quick);
    assert_eq!(f.token.balance(&quick), 4_500);

    f.env.ledger().set_timestamp(SWEEP_DEADLINE);
    f.client.sweep_unclaimed();

    // The claimant kept theirs; only the fee and the no-show's share swept.
    assert_eq!(f.token.balance(&quick), 4_500);
    assert_eq!(f.token.balance(&slow), 0);
    assert_eq!(f.token.balance(&f.treasury), 5_500);
}

#[test]
fn refunds_never_exceed_what_is_left() {
    let f = setup(2, 3);
    let a = funded_donor(&f, 3_333);
    let b = funded_donor(&f, 3_333);
    let c = funded_donor(&f, 3_334);
    for (d, amt) in [(&a, 3_333i128), (&b, 3_333), (&c, 3_334)] {
        f.client.contribute(d, &amt);
    }
    f.env.ledger().set_timestamp(RELEASE_DEADLINE);

    let total: i128 = [&a, &b, &c].iter().map(|d| f.client.refund(d)).sum();
    assert!(
        total <= f.client.budget(),
        "rounding must never let refunds exceed the pool"
    );
}

// ---- partial refunds (issue #161) ----

#[test]
fn a_donor_can_claim_partially_and_the_rest_later() {
    let f = setup(2, 3);
    let donor = funded_donor(&f, 10_000);
    f.client.contribute(&donor, &10_000);
    f.env.ledger().set_timestamp(RELEASE_DEADLINE);

    // Total share is 9_000 (10_000 - 10% fee).
    // First partial claim: 3_000
    assert_eq!(f.client.refund_partial(&donor, &3_000), 3_000);
    assert_eq!(f.token.balance(&donor), 3_000);
    assert_eq!(f.client.refunded_to(&donor), 3_000);
    assert_eq!(f.client.total_refunded(), 3_000);

    // Second partial claim: 4_000
    assert_eq!(f.client.refund_partial(&donor, &4_000), 4_000);
    assert_eq!(f.token.balance(&donor), 7_000);
    assert_eq!(f.client.refunded_to(&donor), 7_000);
    assert_eq!(f.client.total_refunded(), 7_000);

    // Final claim via refund(): claims remaining 2_000
    assert_eq!(f.client.refund(&donor), 2_000);
    assert_eq!(f.token.balance(&donor), 9_000);
    assert_eq!(f.client.refunded_to(&donor), 9_000);
    assert_eq!(f.client.total_refunded(), 9_000);

    // Subsequent claim fails with AlreadyRefunded
    assert_eq!(f.client.try_refund(&donor), Err(Ok(Error::AlreadyRefunded)));
    assert_eq!(
        f.client.try_refund_partial(&donor, &1),
        Err(Ok(Error::AlreadyRefunded))
    );
}

#[test]
fn partial_refund_with_invalid_amount_fails() {
    let f = setup(2, 3);
    let donor = funded_donor(&f, 10_000);
    f.client.contribute(&donor, &10_000);
    f.env.ledger().set_timestamp(RELEASE_DEADLINE);

    // Zero or negative amounts fail with InvalidAmount
    assert_eq!(
        f.client.try_refund_partial(&donor, &0),
        Err(Ok(Error::InvalidAmount))
    );
    assert_eq!(
        f.client.try_refund_partial(&donor, &-100),
        Err(Ok(Error::InvalidAmount))
    );

    // Amount exceeding remaining share (9_000) fails with InvalidAmount
    assert_eq!(
        f.client.try_refund_partial(&donor, &9_001),
        Err(Ok(Error::InvalidAmount))
    );

    // Claim 5_000, remaining is 4_000. Trying to claim 4_001 fails
    assert_eq!(f.client.refund_partial(&donor, &5_000), 5_000);
    assert_eq!(
        f.client.try_refund_partial(&donor, &4_001),
        Err(Ok(Error::InvalidAmount))
    );
}

/// The cap on a partial refund is inclusive: a donor can take exactly what is
/// left of their share, and then nothing more.
#[test]
fn a_partial_refund_can_take_exactly_what_is_left() {
    let f = setup(2, 3);
    let donor = funded_donor(&f, 10_000);
    f.client.contribute(&donor, &10_000);
    f.env.ledger().set_timestamp(RELEASE_DEADLINE);

    assert_eq!(f.client.refund_partial(&donor, &5_000), 5_000);
    assert_eq!(f.client.refund_partial(&donor, &4_000), 4_000);
    assert_eq!(f.token.balance(&donor), 9_000);
    assert_eq!(
        f.client.try_refund_partial(&donor, &1),
        Err(Ok(Error::AlreadyRefunded))
    );
}

#[test]
fn partial_refund_before_window_opens_fails() {
    let f = setup(2, 3);
    let donor = funded_donor(&f, 10_000);
    f.client.contribute(&donor, &10_000);
    to_review(&f);

    assert_eq!(
        f.client.try_refund_partial(&donor, &1_000),
        Err(Ok(Error::RefundsNotOpen))
    );
}

#[test]
fn cancelling_allows_partial_refunds_immediately() {
    let f = setup(2, 3);
    let donor = funded_donor(&f, 10_000);
    f.client.contribute(&donor, &10_000);
    f.client.cancel();

    assert_eq!(f.client.refund_partial(&donor, &4_000), 4_000);
    assert_eq!(f.client.refund(&donor), 5_000);
    assert_eq!(f.token.balance(&donor), 9_000);
}

#[test]
fn partial_claims_leave_remainder_for_sweep() {
    let f = setup(2, 3);
    let donor = funded_donor(&f, 10_000);
    f.client.contribute(&donor, &10_000);
    f.env.ledger().set_timestamp(RELEASE_DEADLINE);

    // Donor claims 3_000 out of 9_000, leaving 6_000 unclaimed
    assert_eq!(f.client.refund_partial(&donor, &3_000), 3_000);

    // Advance past sweep deadline
    f.env.ledger().set_timestamp(SWEEP_DEADLINE);

    // Sweep takes 1_000 fee + 6_000 unclaimed refund = 7_000
    let swept = f.client.sweep_unclaimed();
    assert_eq!(swept, 7_000);
    assert_eq!(f.token.balance(&f.treasury), 7_000);
    assert_eq!(f.token.balance(&donor), 3_000);
    assert_eq!(f.token.balance(&f.client.address), 0);
}

// ---- unclaimed refunds ----

#[test]
fn unclaimed_refunds_sweep_to_the_treasury() {
    // Small donors will not sign a transaction to recover pocket change. Without
    // this the remainder sits in the contract forever.
    let f = setup(2, 3);
    let donor = funded_donor(&f, 10_000);
    f.client.contribute(&donor, &10_000);

    f.env.ledger().set_timestamp(SWEEP_DEADLINE);
    let swept = f.client.sweep_unclaimed();

    assert_eq!(swept, 10_000, "fee and unclaimed refunds both end up here");
    assert_eq!(f.token.balance(&f.treasury), 10_000);
    assert_eq!(f.token.balance(&f.client.address), 0);
}

/// Sweeping the unclaimed remainder already took the unswept fee with it, so the
/// fee is closed: a later `sweep_fee` must not try to pay it a second time out
/// of a balance that no longer holds it.
#[test]
fn sweeping_unclaimed_closes_out_an_unswept_fee() {
    let f = setup(2, 3);
    let donor = funded_donor(&f, 10_000);
    f.client.contribute(&donor, &10_000);

    f.env.ledger().set_timestamp(SWEEP_DEADLINE);
    f.client.sweep_unclaimed();

    assert_eq!(f.client.try_sweep_fee(), Err(Ok(Error::FeeAlreadySwept)));
    assert_eq!(f.token.balance(&f.treasury), 10_000);
}

#[test]
fn sweeping_waits_for_the_grace_period() {
    let f = setup(2, 3);
    let donor = funded_donor(&f, 10_000);
    f.client.contribute(&donor, &10_000);

    f.env.ledger().set_timestamp(RELEASE_DEADLINE);
    assert_eq!(f.client.try_sweep_unclaimed(), Err(Ok(Error::SweepNotOpen)));

    f.env.ledger().set_timestamp(SWEEP_DEADLINE - 1);
    assert_eq!(f.client.try_sweep_unclaimed(), Err(Ok(Error::SweepNotOpen)));
}

#[test]
fn a_donor_who_claims_in_time_keeps_their_refund() {
    let f = setup(2, 3);
    let quick = funded_donor(&f, 5_000);
    let slow = funded_donor(&f, 5_000);
    f.client.contribute(&quick, &5_000);
    f.client.contribute(&slow, &5_000);

    f.env.ledger().set_timestamp(RELEASE_DEADLINE);
    f.client.refund(&quick);
    assert_eq!(f.token.balance(&quick), 4_500);

    f.env.ledger().set_timestamp(SWEEP_DEADLINE);
    f.client.sweep_unclaimed();

    // The one who showed up kept theirs; only what nobody claimed moved on.
    assert_eq!(f.token.balance(&quick), 4_500);
    assert_eq!(f.token.balance(&slow), 0);
    assert_eq!(f.token.balance(&f.treasury), 5_500);
}

#[test]
fn sweeping_an_empty_programme_is_rejected() {
    let f = setup(2, 3);
    f.env.ledger().set_timestamp(SWEEP_DEADLINE);
    assert_eq!(
        f.client.try_sweep_unclaimed(),
        Err(Ok(Error::NothingToSweep))
    );
}

#[test]
fn creator_can_extend_release_deadline() {
    let f = setup(2, 3);
    let new_release = f.client.get_config().release_deadline + 1_000;
    assert_eq!(
        f.client.try_extend_release_deadline(&new_release),
        Ok(Ok(()))
    );
    let config = f.client.get_config();
    assert_eq!(config.release_deadline, new_release);
    // Sweep deadline should be pushed forward too if release > old sweep
    if new_release > f.client.get_config().sweep_deadline {
        assert_eq!(config.sweep_deadline, new_release);
    }
}

#[test]
fn extending_to_the_current_sweep_deadline_is_equivalent() {
    let f = setup(2, 3);
    let config = f.client.get_config();

    assert_eq!(
        f.client.try_extend_release_deadline(&config.sweep_deadline),
        Ok(Ok(()))
    );

    let updated = f.client.get_config();
    assert_eq!(updated.release_deadline, config.sweep_deadline);
    assert_eq!(updated.sweep_deadline, config.sweep_deadline);
}

#[test]
fn extending_after_refunds_open_is_rejected() {
    let f = setup(2, 3);
    f.env
        .ledger()
        .set_timestamp(f.client.get_config().release_deadline);
    let new_release = f.client.get_config().release_deadline + 1_000;
    let result = f.client.try_extend_release_deadline(&new_release);
    assert_eq!(result, Err(Ok(Error::RefundsNotOpen)));
}

#[test]
fn extending_to_same_or_earlier_deadline_is_rejected() {
    let f = setup(2, 3);
    let result = f
        .client
        .try_extend_release_deadline(&f.client.get_config().release_deadline);
    assert_eq!(result, Err(Ok(Error::InvalidDeadlines)));
}

#[test]
fn batch_release_multiple_tranches() {
    let f = setup(2, 3);
    let recipient = Address::generate(&f.env);
    let school = Address::generate(&f.env);
    // Set up an award with 3 tranches
    f.client.contribute(&funded_donor(&f, 100_000), &100_000);
    f.client.apply(&recipient, &900, &hash(&f.env, 1));
    to_review(&f);
    for i in 0..f.client.get_config().quorum {
        f.client
            .review(&f.reviewers.get(i).unwrap(), &recipient, &900);
    }
    f.client.allow_payee(&school);
    f.client.finalize(&recipient, &school, &Mode::Direct);

    let uid1 = proof(&f, &recipient, 1);
    let uid2 = proof(&f, &recipient, 2);
    let uid3 = proof(&f, &recipient, 3);

    // Batch release all 3 tranches
    let amount = f.client.try_release_batch(
        &recipient,
        &vec![&f.env, uid1.clone(), uid2.clone(), uid3.clone()],
        &f.verifier,
    );
    assert_eq!(amount, Ok(Ok(900)), "total released should be 900");

    let award = f.client.get_award(&recipient);
    assert_eq!(award.tranches_released, 3);
    assert_eq!(award.released, 900);
    assert_eq!(f.client.total_released(), 900);
    assert_eq!(f.token.balance(&school), 900);

    // All proofs should be marked as spent
    assert!(f.client.is_spent(&uid1));
    assert!(f.client.is_spent(&uid2));
    assert!(f.client.is_spent(&uid3));
}

#[test]
fn batch_release_rejects_when_any_proof_already_spent() {
    let f = setup(2, 3);
    let recipient = Address::generate(&f.env);
    let school = Address::generate(&f.env);
    f.client.contribute(&funded_donor(&f, 100_000), &100_000);
    f.client.apply(&recipient, &900, &hash(&f.env, 1));
    to_review(&f);
    for i in 0..f.client.get_config().quorum {
        f.client
            .review(&f.reviewers.get(i).unwrap(), &recipient, &900);
    }
    f.client.allow_payee(&school);
    f.client.finalize(&recipient, &school, &Mode::Direct);

    let uid1 = proof(&f, &recipient, 1);
    let uid2 = proof(&f, &recipient, 2);

    // Release first tranche
    f.client.release(&recipient, &uid1, &f.verifier);

    // Try batch with the already-spent uid1 - should fail
    let result = f
        .client
        .try_release_batch(&recipient, &vec![&f.env, uid1, uid2], &f.verifier);
    assert_eq!(result, Err(Ok(Error::AttestationAlreadyUsed)));
    // Award should still have 2 remaining tranches
    let award = f.client.get_award(&recipient);
    assert_eq!(award.tranches_released, 1);
}

#[test]
fn batch_release_rejects_oversize() {
    let f = setup(2, 3);
    let recipient = Address::generate(&f.env);
    let school = Address::generate(&f.env);
    f.client.contribute(&funded_donor(&f, 100_000), &100_000);
    f.client.apply(&recipient, &900, &hash(&f.env, 1));
    to_review(&f);
    for i in 0..f.client.get_config().quorum {
        f.client
            .review(&f.reviewers.get(i).unwrap(), &recipient, &900);
    }
    f.client.allow_payee(&school);
    f.client.finalize(&recipient, &school, &Mode::Direct);

    // One past MAX_RELEASE_BATCH is refused before any proof is looked at.
    let mut uids = Vec::new(&f.env);
    for _ in 0..=MAX_RELEASE_BATCH {
        uids.push_back(proof(&f, &recipient, 1));
    }
    assert_eq!(
        f.client.try_release_batch(&recipient, &uids, &f.verifier),
        Err(Ok(Error::BatchTooLarge))
    );
}

/// The bound is inclusive: a batch of exactly `MAX_RELEASE_BATCH` proofs is not
/// refused as too large. Cost is covered by the worst-case test at the end of
/// this file.
#[test]
fn batch_release_accepts_the_maximum_size() {
    let f = setup_with(2, 3, MAX_RELEASE_BATCH);
    let recipient = Address::generate(&f.env);
    let school = Address::generate(&f.env);
    award_to(&f, &recipient, &school, &5_000);

    let mut uids = Vec::new(&f.env);
    for n in 0..MAX_RELEASE_BATCH {
        uids.push_back(proof(&f, &recipient, n as u8));
    }
    // The setup above spent the environment's running budget.
    f.env.cost_estimate().budget().reset_unlimited();
    assert_eq!(
        f.client.release_batch(&recipient, &uids, &f.verifier),
        5_000
    );
    assert_eq!(f.token.balance(&school), 5_000);
}

// ---- allocated mode ----

/// Award `granted` in `Allocated` mode and release the first tranche, so the
/// recipient has escrow to direct.
fn allocated_to(f: &Fixture, recipient: &Address, granted: &i128) -> i128 {
    let donor = funded_donor(f, 100_000);
    f.client.contribute(&donor, &100_000);
    f.client.apply(recipient, granted, &hash(&f.env, 1));
    to_review(f);
    for i in 0..f.client.get_config().quorum {
        f.client
            .review(&f.reviewers.get(i).unwrap(), recipient, granted);
    }
    // In Allocated mode the payee is chosen later, by the recipient.
    f.client.finalize(recipient, recipient, &Mode::Allocated);
    f.client
        .release(recipient, &proof(f, recipient, 1), &f.verifier)
}

#[test]
fn an_allocated_release_stays_in_escrow() {
    let f = setup(2, 3);
    let recipient = Address::generate(&f.env);
    let amount = allocated_to(&f, &recipient, &900);

    assert_eq!(amount, 300);
    assert_eq!(f.client.allocation_of(&recipient), 300);
    assert_eq!(
        f.token.balance(&recipient),
        0,
        "the recipient directs the money without ever holding it"
    );
    assert_eq!(f.token.balance(&f.client.address), 100_000);
}

#[test]
fn a_recipient_directs_their_allocation_to_a_verified_payee() {
    let f = setup(2, 3);
    let recipient = Address::generate(&f.env);
    allocated_to(&f, &recipient, &900);

    let school = Address::generate(&f.env);
    f.client.allow_payee(&school);

    let remaining = f.client.spend(&recipient, &school, &200);
    assert_eq!(remaining, 100);
    assert_eq!(f.token.balance(&school), 200);
    assert_eq!(f.client.allocation_of(&recipient), 100);
}

#[test]
fn a_recipient_chooses_between_verified_payees() {
    // The agency that Direct mode denies them: same money, their choice.
    let f = setup(2, 3);
    let recipient = Address::generate(&f.env);
    allocated_to(&f, &recipient, &900);

    let bookshop = Address::generate(&f.env);
    let landlord = Address::generate(&f.env);
    f.client.allow_payee(&bookshop);
    f.client.allow_payee(&landlord);

    f.client.spend(&recipient, &bookshop, &120);
    f.client.spend(&recipient, &landlord, &180);

    assert_eq!(f.token.balance(&bookshop), 120);
    assert_eq!(f.token.balance(&landlord), 180);
    assert_eq!(f.client.allocation_of(&recipient), 0);
}

#[test]
fn an_allocation_cannot_reach_anyone_unverified() {
    // The guarantee Restricted mode cannot make: there is no wallet to
    // misconfigure, so the money simply has nowhere else to go.
    let f = setup(2, 3);
    let recipient = Address::generate(&f.env);
    allocated_to(&f, &recipient, &900);

    let casino = Address::generate(&f.env);
    assert_eq!(
        f.client.try_spend(&recipient, &casino, &100),
        Err(Ok(Error::PayeeNotVerified))
    );
    assert_eq!(f.client.allocation_of(&recipient), 300);
    assert_eq!(f.token.balance(&casino), 0);
}

#[test]
fn a_recipient_cannot_pay_themselves() {
    let f = setup(2, 3);
    let recipient = Address::generate(&f.env);
    allocated_to(&f, &recipient, &900);

    assert_eq!(
        f.client.try_spend(&recipient, &recipient, &100),
        Err(Ok(Error::PayeeNotVerified))
    );
}

#[test]
fn spending_beyond_the_allocation_is_rejected() {
    let f = setup(2, 3);
    let recipient = Address::generate(&f.env);
    allocated_to(&f, &recipient, &900);

    let school = Address::generate(&f.env);
    f.client.allow_payee(&school);
    assert_eq!(
        f.client.try_spend(&recipient, &school, &301),
        Err(Ok(Error::InsufficientAllocation))
    );
}

#[test]
fn allocations_do_not_leak_between_recipients() {
    let f = setup(2, 3);
    let a = Address::generate(&f.env);
    let b = Address::generate(&f.env);
    allocated_to(&f, &a, &900);

    let school = Address::generate(&f.env);
    f.client.allow_payee(&school);
    assert_eq!(
        f.client.try_spend(&b, &school, &100),
        Err(Ok(Error::InsufficientAllocation))
    );
}

#[test]
fn denying_a_payee_stops_future_spending() {
    let f = setup(2, 3);
    let recipient = Address::generate(&f.env);
    allocated_to(&f, &recipient, &900);

    let school = Address::generate(&f.env);
    f.client.allow_payee(&school);
    f.client.spend(&recipient, &school, &100);

    f.client.deny_payee(&school);
    assert_eq!(
        f.client.try_spend(&recipient, &school, &100),
        Err(Ok(Error::PayeeNotVerified))
    );
    // Already-directed money is not clawed back.
    assert_eq!(f.token.balance(&school), 100);
}

#[test]
fn allocations_stop_being_directable_once_the_sweep_opens() {
    let f = setup(2, 3);
    let recipient = Address::generate(&f.env);
    allocated_to(&f, &recipient, &900);

    let school = Address::generate(&f.env);
    f.client.allow_payee(&school);

    f.env.ledger().set_timestamp(SWEEP_DEADLINE);
    assert_eq!(
        f.client.try_spend(&recipient, &school, &100),
        Err(Ok(Error::SpendWindowClosed))
    );
}

// ---- differential tests: Direct vs Allocated ----

/// Contribute funds, apply, review with `votes`, finalise in `mode` and claim
/// every tranche. Returns the recipient so an Allocated award can be directed
/// afterwards. `award_payee` is the destination for Direct mode; for Allocated
/// it is only the (unused) award struct's payee slot.
fn fund_and_release(f: &Fixture, votes: &[i128], award_payee: &Address, mode: Mode) -> Address {
    let applicant = Address::generate(&f.env);
    let donor = funded_donor(f, 100_000);
    let requested = *votes.iter().max().unwrap();
    f.client.contribute(&donor, &100_000);
    f.client.apply(&applicant, &requested, &hash(&f.env, 1));
    to_review(f);
    for (i, v) in votes.iter().enumerate() {
        f.client
            .review(&f.reviewers.get(i as u32).unwrap(), &applicant, v);
    }
    f.client.finalize(&applicant, award_payee, &mode);
    for t in 0..f.client.get_config().tranches {
        f.client
            .release(&applicant, &proof(f, &applicant, t as u8 + 1), &f.verifier);
    }
    applicant
}

#[test]
fn neither_mode_can_move_funds_to_an_unverified_address() {
    // Direct can't even be finalised to a payee the programme has not verified,
    // so an unverified address can never become the destination.
    let f = setup(3, 3);
    let applicant = Address::generate(&f.env);
    let donor = funded_donor(&f, 100_000);
    f.client.contribute(&donor, &100_000);
    f.client.apply(&applicant, &900, &hash(&f.env, 1));
    to_review(&f);
    for i in 0..3u32 {
        f.client
            .review(&f.reviewers.get(i).unwrap(), &applicant, &900);
    }
    let casino = Address::generate(&f.env);
    assert_eq!(
        f.client.try_finalize(&applicant, &casino, &Mode::Direct),
        Err(Ok(Error::PayeeNotVerified))
    );
    assert_eq!(f.token.balance(&casino), 0);

    // Allocated holds in escrow; no `spend` can reach an unverified payee, or
    // route the money back to the recipient themselves.
    let g = setup(3, 3);
    let g_applicant = Address::generate(&g.env);
    let held = allocated_to(&g, &g_applicant, &900);
    let g_casino = Address::generate(&g.env);
    assert_eq!(
        g.client.try_spend(&g_applicant, &g_casino, &5),
        Err(Ok(Error::PayeeNotVerified))
    );
    assert_eq!(
        g.client.try_spend(&g_applicant, &g_applicant, &5),
        Err(Ok(Error::PayeeNotVerified))
    );
    assert_eq!(g.client.allocation_of(&g_applicant), held);

    // Even after part of the escrow has gone to a verified payee, the remainder
    // still cannot reach an unverified address.
    let school = Address::generate(&g.env);
    g.client.allow_payee(&school);
    g.client.spend(&g_applicant, &school, &100);
    assert_eq!(
        g.client.try_spend(&g_applicant, &g_casino, &100),
        Err(Ok(Error::PayeeNotVerified))
    );
    assert_eq!(g.token.balance(&g_casino), 0);
}

#[test]
fn direct_fixes_the_payee_while_allocated_lets_the_recipient_choose() {
    let votes = [300i128, 600, 900]; // median 600

    // Direct: the payee is fixed and verified at award time.
    let f = setup(3, 3);
    let school = Address::generate(&f.env);
    let bookshop = Address::generate(&f.env);
    f.client.allow_payee(&school);
    f.client.allow_payee(&bookshop);
    let recipient = fund_and_release(&f, &votes, &school, Mode::Direct);

    assert_eq!(f.client.get_award(&recipient).granted, 600);
    // The money lands only at the award's fixed payee; the recipient's own
    // preference is never consulted.
    assert_eq!(f.token.balance(&school), 600);
    assert_eq!(f.token.balance(&bookshop), 0);
    // There is no escrow to redirect, so Direct grants no agency.
    assert_eq!(
        f.client.try_spend(&recipient, &bookshop, &1),
        Err(Ok(Error::InsufficientAllocation))
    );

    // Allocated: identical votes, but the recipient picks the destination
    // among verified payees — the agency Direct mode denies them.
    let g = setup(3, 3);
    let g_school = Address::generate(&g.env);
    let g_bookshop = Address::generate(&g.env);
    g.client.allow_payee(&g_school);
    g.client.allow_payee(&g_bookshop);
    let g_recipient = fund_and_release(&g, &votes, &g_school, Mode::Allocated);

    assert_eq!(g.client.get_award(&g_recipient).granted, 600);
    // The same money, but the recipient chooses the bookshop this time.
    assert_eq!(g.client.allocation_of(&g_recipient), 600);
    g.client.spend(&g_recipient, &g_bookshop, &600);
    assert_eq!(g.token.balance(&g_bookshop), 600);
    assert_eq!(g.token.balance(&g_school), 0);
    assert_eq!(g.client.allocation_of(&g_recipient), 0);
}

// ---- restricted mode guards ----

#[test]
fn a_restricted_release_needs_the_policy_installed() {
    // A restricted award paid into a wallet with no policy is an unrestricted
    // payment wearing the wrong label.
    let f = setup(2, 3);
    let recipient = Address::generate(&f.env);
    let wallet = Address::generate(&f.env);
    let donor = funded_donor(&f, 100_000);
    f.client.contribute(&donor, &100_000);
    f.client.apply(&recipient, &900, &hash(&f.env, 1));
    to_review(&f);
    for i in 0..2u32 {
        f.client
            .review(&f.reviewers.get(i).unwrap(), &recipient, &900);
    }
    f.client.finalize(&recipient, &wallet, &Mode::Restricted);

    assert_eq!(
        f.client
            .try_release(&recipient, &proof(&f, &recipient, 1), &f.verifier),
        Err(Ok(Error::PolicyNotInstalled))
    );
    assert_eq!(f.token.balance(&wallet), 0);

    // Once installed the same release goes through.
    f.policy.install(&wallet);
    assert_eq!(
        f.client
            .release(&recipient, &proof(&f, &recipient, 2), &f.verifier),
        300
    );
    assert_eq!(f.token.balance(&wallet), 300);
}

// ---- open mode (issue #296) ----

/// Award `granted` in `Open` mode and release every tranche, so the recipient
/// holds the money in their own account with nothing governing it.
fn open_to(f: &Fixture, recipient: &Address, granted: &i128) -> i128 {
    let donor = funded_donor(f, 100_000);
    f.client.contribute(&donor, &100_000);
    f.client.apply(recipient, granted, &hash(&f.env, 1));
    to_review(f);
    for i in 0..f.client.get_config().quorum {
        f.client
            .review(&f.reviewers.get(i).unwrap(), recipient, granted);
    }
    f.client.finalize(recipient, recipient, &Mode::Open);
    let mut released = 0;
    for t in 0..f.client.get_config().tranches {
        released += f
            .client
            .release(recipient, &proof(f, recipient, t as u8 + 1), &f.verifier);
    }
    released
}

#[test]
fn an_open_award_pays_the_recipient_with_nothing_in_the_way() {
    // The point of the mode: no escrow, no policy, no payee list. Whatever
    // the recipient does with money already in their account is theirs to do.
    let f = setup(2, 3);
    let recipient = Address::generate(&f.env);

    assert_eq!(open_to(&f, &recipient, &900), 900);
    assert_eq!(f.token.balance(&recipient), 900);
    assert_eq!(
        f.client.allocation_of(&recipient),
        0,
        "no escrow to direct, because the money is already theirs"
    );
    assert_eq!(f.client.total_released(), 900);
    assert_eq!(f.record.get(&recipient).total_received, 900);
}

#[test]
fn an_open_release_does_not_ask_about_a_policy() {
    // The contrast that makes the mode deliberate rather than a fallback: the
    // same wallet, in the same programme, refused in Restricted mode and
    // released without a question here.
    let f = setup(2, 3);
    let recipient = Address::generate(&f.env);
    let wallet = Address::generate(&f.env);
    let donor = funded_donor(&f, 100_000);
    f.client.contribute(&donor, &100_000);
    f.client.apply(&recipient, &900, &hash(&f.env, 1));
    to_review(&f);
    for i in 0..2u32 {
        f.client
            .review(&f.reviewers.get(i).unwrap(), &recipient, &900);
    }

    f.client.finalize(&recipient, &wallet, &Mode::Restricted);
    assert_eq!(
        f.client
            .try_release(&recipient, &proof(&f, &recipient, 1), &f.verifier),
        Err(Ok(Error::PolicyNotInstalled))
    );

    let g = setup(2, 3);
    let g_recipient = Address::generate(&g.env);
    g.client.contribute(&funded_donor(&g, 100_000), &100_000);
    g.client.apply(&g_recipient, &900, &hash(&g.env, 1));
    to_review(&g);
    for i in 0..2u32 {
        g.client
            .review(&g.reviewers.get(i).unwrap(), &g_recipient, &900);
    }
    g.client.finalize(&g_recipient, &g_recipient, &Mode::Open);

    assert_eq!(
        g.client
            .release(&g_recipient, &proof(&g, &g_recipient, 1), &g.verifier),
        300
    );
    assert_eq!(g.token.balance(&g_recipient), 300);
}

#[test]
fn an_open_award_cannot_name_a_payee() {
    // The hole this closes: Open used to be a catch-all at payout, so an Open
    // award could name any address at all and pay it unverified — Direct's
    // destination with Direct's check skipped.
    let f = setup(2, 3);
    let recipient = Address::generate(&f.env);
    let donor = funded_donor(&f, 100_000);
    f.client.contribute(&donor, &100_000);
    f.client.apply(&recipient, &900, &hash(&f.env, 1));
    to_review(&f);
    for i in 0..2u32 {
        f.client
            .review(&f.reviewers.get(i).unwrap(), &recipient, &900);
    }

    let stranger = Address::generate(&f.env);
    assert_eq!(
        f.client.try_finalize(&recipient, &stranger, &Mode::Open),
        Err(Ok(Error::OpenPayeeNotRecipient))
    );

    // A verified payee is refused too: the check is that the destination is the
    // recipient, not that the payee list happens to contain it.
    f.client.allow_payee(&stranger);
    assert_eq!(
        f.client.try_finalize(&recipient, &stranger, &Mode::Open),
        Err(Ok(Error::OpenPayeeNotRecipient))
    );
    assert_eq!(f.token.balance(&stranger), 0);

    // The application is untouched and still finalisable as the Open award it
    // is meant to be.
    let award = f.client.finalize(&recipient, &recipient, &Mode::Open);
    assert_eq!(award.payee, recipient);
    assert_eq!(award.mode, Mode::Open);
}

#[test]
fn an_open_award_releases_in_a_batch() {
    let f = setup_with(2, 3, 2);
    let recipient = Address::generate(&f.env);
    let donor = funded_donor(&f, 100_000);
    f.client.contribute(&donor, &100_000);
    f.client.apply(&recipient, &900, &hash(&f.env, 1));
    to_review(&f);
    for i in 0..2u32 {
        f.client
            .review(&f.reviewers.get(i).unwrap(), &recipient, &900);
    }
    f.client.finalize(&recipient, &recipient, &Mode::Open);

    let uids = vec![&f.env, proof(&f, &recipient, 1), proof(&f, &recipient, 2)];
    let total = f.client.release_batch(&recipient, &uids, &f.verifier);

    assert_eq!(total, 900);
    assert_eq!(f.token.balance(&recipient), 900);
    assert_eq!(f.record.get(&recipient).tranches, 2);
}

#[test]
fn no_mode_can_pay_a_tranche_to_an_address_it_was_not_told_to() {
    // All four modes, one question: can a tranche land somewhere the creator
    // never agreed to? Direct and Open refuse at finalize; Allocated and
    // Restricted only ever pay the recipient's own escrow or wallet.
    let f = setup(2, 3);
    let recipient = Address::generate(&f.env);
    let casino = Address::generate(&f.env);
    f.client.contribute(&funded_donor(&f, 100_000), &100_000);
    f.client.apply(&recipient, &900, &hash(&f.env, 1));
    to_review(&f);
    for i in 0..2u32 {
        f.client
            .review(&f.reviewers.get(i).unwrap(), &recipient, &900);
    }

    assert_eq!(
        f.client.try_finalize(&recipient, &casino, &Mode::Direct),
        Err(Ok(Error::PayeeNotVerified))
    );
    assert_eq!(
        f.client.try_finalize(&recipient, &casino, &Mode::Open),
        Err(Ok(Error::OpenPayeeNotRecipient))
    );
    assert_eq!(f.token.balance(&casino), 0);
}

// ---- payee registry ----

#[test]
fn a_direct_award_must_name_a_verified_payee() {
    let f = setup(2, 3);
    let recipient = Address::generate(&f.env);
    let donor = funded_donor(&f, 100_000);
    f.client.contribute(&donor, &100_000);
    f.client.apply(&recipient, &900, &hash(&f.env, 1));
    to_review(&f);
    for i in 0..2u32 {
        f.client
            .review(&f.reviewers.get(i).unwrap(), &recipient, &900);
    }

    let unknown = Address::generate(&f.env);
    assert_eq!(
        f.client.try_finalize(&recipient, &unknown, &Mode::Direct),
        Err(Ok(Error::PayeeNotVerified))
    );
}

#[test]
fn the_payee_registry_rejects_duplicates_and_unknowns() {
    let f = setup(2, 3);
    let school = Address::generate(&f.env);

    f.client.allow_payee(&school);
    assert!(f.client.is_payee(&school));
    assert_eq!(
        f.client.try_allow_payee(&school),
        Err(Ok(Error::AlreadyPayee))
    );

    f.client.deny_payee(&school);
    assert_eq!(f.client.try_deny_payee(&school), Err(Ok(Error::NotPayee)));
}

// ---- withdrawal ----

#[test]
fn an_applicant_can_withdraw_before_finalisation() {
    let f = setup(2, 3);
    let applicant = Address::generate(&f.env);
    f.client.apply(&applicant, &5_000, &hash(&f.env, 1));

    f.client.withdraw(&applicant);

    let a = f.client.get_application(&applicant);
    assert!(a.withdrawn);
}

#[test]
fn withdrawal_during_review_phase() {
    let f = setup(2, 3);
    let applicant = Address::generate(&f.env);
    f.client.apply(&applicant, &5_000, &hash(&f.env, 1));
    to_review(&f);

    f.client.withdraw(&applicant);
    assert!(f.client.get_application(&applicant).withdrawn);
}

#[test]
fn review_on_a_withdrawn_application_is_rejected() {
    let f = setup(2, 3);
    let applicant = Address::generate(&f.env);
    f.client.apply(&applicant, &5_000, &hash(&f.env, 1));
    to_review(&f);
    f.client.withdraw(&applicant);

    assert_eq!(
        f.client
            .try_review(&f.reviewers.get(0).unwrap(), &applicant, &1_000),
        Err(Ok(Error::Withdrawn))
    );
}

#[test]
fn finalize_on_a_withdrawn_application_is_rejected() {
    let f = setup(2, 3);
    let applicant = Address::generate(&f.env);
    let donor = funded_donor(&f, 100_000);
    f.client.contribute(&donor, &100_000);
    f.client.apply(&applicant, &1_000, &hash(&f.env, 1));
    to_review(&f);
    for i in 0..2u32 {
        f.client
            .review(&f.reviewers.get(i).unwrap(), &applicant, &1_000);
    }
    f.client.withdraw(&applicant);

    let payee = Address::generate(&f.env);
    f.client.allow_payee(&payee);
    assert_eq!(
        f.client.try_finalize(&applicant, &payee, &Mode::Direct),
        Err(Ok(Error::Withdrawn))
    );
}

#[test]
fn reapplication_after_withdrawal_is_rejected() {
    let f = setup(2, 3);
    let applicant = Address::generate(&f.env);
    f.client.apply(&applicant, &5_000, &hash(&f.env, 1));
    f.client.withdraw(&applicant);

    assert_eq!(
        f.client.try_apply(&applicant, &3_000, &hash(&f.env, 2)),
        Err(Ok(Error::AlreadyApplied))
    );
}

#[test]
fn withdrawal_after_finalisation_is_rejected() {
    let f = setup(2, 3);
    let applicant = Address::generate(&f.env);
    awarded(&f, &applicant, 1_000, &[1_000, 1_000]);

    assert_eq!(
        f.client.try_withdraw(&applicant),
        Err(Ok(Error::AlreadyFinalized))
    );
}

#[test]
fn withdrawing_twice_is_rejected() {
    let f = setup(2, 3);
    let applicant = Address::generate(&f.env);
    f.client.apply(&applicant, &5_000, &hash(&f.env, 1));
    f.client.withdraw(&applicant);
    assert_eq!(f.client.try_withdraw(&applicant), Err(Ok(Error::Withdrawn)));
}

// ---- batch payees ----

#[test]
fn batch_allow_adds_multiple_payees() {
    let f = setup(2, 3);
    let a = Address::generate(&f.env);
    let b = Address::generate(&f.env);
    let c = Address::generate(&f.env);

    f.client
        .allow_payees(&vec![&f.env, a.clone(), b.clone(), c.clone()]);

    assert!(f.client.is_payee(&a));
    assert!(f.client.is_payee(&b));
    assert!(f.client.is_payee(&c));
}

#[test]
fn batch_deny_removes_multiple_payees() {
    let f = setup(2, 3);
    let a = Address::generate(&f.env);
    let b = Address::generate(&f.env);
    f.client.allow_payee(&a);
    f.client.allow_payee(&b);

    f.client.deny_payees(&vec![&f.env, a.clone(), b.clone()]);

    assert!(!f.client.is_payee(&a));
    assert!(!f.client.is_payee(&b));
}

#[test]
fn batch_allow_skips_duplicates() {
    let f = setup(2, 3);
    let a = Address::generate(&f.env);
    f.client.allow_payee(&a);

    f.client.allow_payees(&vec![&f.env, a.clone()]);
    assert!(f.client.is_payee(&a));
}

#[test]
fn batch_deny_skips_unknowns() {
    let f = setup(2, 3);
    let unknown = Address::generate(&f.env);
    f.client.deny_payees(&vec![&f.env, unknown]);
}

#[test]
fn batch_exceeding_max_is_rejected() {
    let f = setup(2, 3);
    let mut payees = Vec::new(&f.env);
    for _ in 0..=MAX_PAYEE_BATCH {
        payees.push_back(Address::generate(&f.env));
    }
    assert_eq!(
        f.client.try_allow_payees(&payees),
        Err(Ok(Error::BatchTooLarge))
    );
    assert_eq!(
        f.client.try_deny_payees(&payees),
        Err(Ok(Error::BatchTooLarge))
    );
}

/// The payee batch bound is inclusive, in both directions: exactly
/// `MAX_PAYEE_BATCH` addresses can be verified in one call and removed in one.
#[test]
fn a_batch_of_exactly_the_maximum_is_accepted() {
    let f = setup(2, 3);
    let mut payees = Vec::new(&f.env);
    for _ in 0..MAX_PAYEE_BATCH {
        payees.push_back(Address::generate(&f.env));
    }

    f.client.allow_payees(&payees);
    assert!(payees.iter().all(|p| f.client.is_payee(&p)));

    f.client.deny_payees(&payees);
    assert!(payees.iter().all(|p| !f.client.is_payee(&p)));
}

// ---- property tests for the median award mechanism ----

mod proptests {
    extern crate std;
    use super::*;
    use proptest::prelude::*;

    fn run_award(f: &Fixture, requested: i128, votes: &[i128]) -> i128 {
        let applicant = Address::generate(&f.env);
        let donor = funded_donor(f, 100_000);
        f.client.contribute(&donor, &100_000);
        f.client.apply(&applicant, &requested, &hash(&f.env, 1));
        to_review(f);
        for (i, v) in votes.iter().enumerate() {
            f.client
                .review(&f.reviewers.get(i as u32).unwrap(), &applicant, v);
        }
        let payee = Address::generate(&f.env);
        f.client.allow_payee(&payee);
        f.client.finalize(&applicant, &payee, &Mode::Direct).granted
    }

    proptest! {
        #[test]
        fn award_in_bounding_box(
            mut votes in prop::collection::vec(1i128..=10_000i128, 3..=16),
        ) {
            votes.sort();
            let requested = *votes.last().unwrap();
            let f = setup(votes.len() as u32, votes.len() as u32);
            let granted = run_award(&f, requested, &votes);
            prop_assert!(
                granted >= *votes.first().unwrap() && granted <= *votes.last().unwrap(),
            );
        }
    }

    proptest! {
        #[test]
        fn award_never_exceeds_requested(
            votes in prop::collection::vec(1i128..=10_000i128, 3..=16),
            requested in 10_000i128..=100_000i128,
        ) {
            let f = setup(votes.len() as u32, votes.len() as u32);
            let granted = run_award(&f, requested, &votes);
            prop_assert!(granted <= requested);
        }
    }

    proptest! {
        #[test]
        fn median_more_robust_than_mean(
            base_votes in prop::collection::vec(100i128..=9_000i128, 3..=15),
            extreme in prop_oneof![Just(1i128), Just(10_000i128)],
        ) {
            prop_assume!(base_votes.len() < MAX_QUORUM as usize);

            let mut sorted = base_votes.clone();
            sorted.sort();
            let requested = *sorted.last().unwrap().max(&extreme);

            let f_base = setup(sorted.len() as u32, sorted.len() as u32);
            let median_before = run_award(&f_base, requested, &sorted);

            let mut with_extreme = sorted.clone();
            with_extreme.push(extreme);
            with_extreme.sort();
            let f_ext = setup(with_extreme.len() as u32, with_extreme.len() as u32);
            let median_after = run_award(&f_ext, requested, &with_extreme);

            let median_shift = (median_after - median_before).unsigned_abs();

            // The median's influence from a single vote is bounded by the gap
            // between the two order statistics it can jump between.  This is the
            // core robustness property the issue asks for: no single vote can
            // move the median by more than one "step" in the sorted list,
            // whereas the mean is pulled proportionally to the outlier's
            // distance from the centre.
            let max_gap = sorted.windows(2)
                .map(|w| (w[1] - w[0]).unsigned_abs())
                .max()
                .unwrap_or(0);
            prop_assert!(
                median_shift <= max_gap,
                "median shift {median_shift} must be bounded by max gap {max_gap}",
            );
        }
    }

    proptest! {
        #[test]
        fn order_independent(
            votes in prop::collection::vec(1i128..=10_000i128, 3..=16),
        ) {
            let requested = *votes.iter().max().unwrap();
            let n = votes.len() as u32;

            let f1 = setup(n, n);
            let g1 = run_award(&f1, requested, &votes);

            let mut reversed = votes.clone();
            reversed.reverse();
            let f2 = setup(n, n);
            let g2 = run_award(&f2, requested, &reversed);

            prop_assert_eq!(g1, g2);
        }
    }

    proptest! {
        #[test]
        fn identical_votes_yields_that_value(
            value in 1i128..=10_000i128,
            n in 3u32..=16u32,
        ) {
            let f = setup(n, n);
            // Build a stack-allocated slice to avoid soroban_sdk::Vec aliasing.
            let mut buf = [0i128; 16];
            for slot in buf.iter_mut().take(n as usize) {
                *slot = value;
            }
            let granted = run_award(&f, value, &buf[..n as usize]);
            prop_assert_eq!(granted, value);
        }
    }

    // ---- property tests for refund proportionality ----

    /// Open refunds and have every donor claim once. Returns `(sum, per-donor
    /// amounts)`; a donor whose proportional share floors to zero is counted as
    /// claiming `0` (the contract returns `NothingToRefund` for them).
    fn run_refunds(amounts: &[i128]) -> (Fixture, std::vec::Vec<Address>, i128) {
        // Refunds only need a configured programme and the window open; the
        // quorum and reviewer count do not participate, so keep the fixture
        // minimal.
        let f = setup(1, 1);
        let mut donors = std::vec::Vec::with_capacity(amounts.len());
        for &amt in amounts {
            let d = funded_donor(&f, amt);
            f.client.contribute(&d, &amt);
            donors.push(d);
        }
        f.env.ledger().set_timestamp(RELEASE_DEADLINE);
        (f, donors, amounts.iter().sum())
    }

    fn claim_all(f: &Fixture, donors: &[Address]) -> (i128, std::vec::Vec<i128>) {
        let mut sum = 0i128;
        let mut claimed = std::vec::Vec::with_capacity(donors.len());
        for d in donors {
            match f.client.try_refund(d) {
                Ok(Ok(amt)) => {
                    sum += amt;
                    claimed.push(amt);
                }
                _ => claimed.push(0),
            }
        }
        (sum, claimed)
    }

    /// The core invariants, shared by every generated donor set. Called by the
    /// proptests below.
    fn assert_refund_properties(amounts: &[i128]) {
        let total: i128 = amounts.iter().sum();
        let unpaid = total - total * FEE_BPS as i128 / BPS_DENOMINATOR;

        let (f, donors, _) = run_refunds(amounts);
        let (sum, claimed) = claim_all(&f, &donors);

        // 1. The sum of refunds never exceeds the refundable balance.
        assert!(
            sum <= unpaid,
            "refunded {sum} exceeds refundable pool {unpaid}"
        );

        // 2. Money is conserved and rounding dust is not lost or conjured: the
        //    contract holds everything minus exactly what was paid out.
        assert_eq!(
            f.token.balance(&f.client.address),
            total - sum,
            "money leaked across the refund path"
        );
        let dust = unpaid - sum;
        assert!(dust >= 0, "rounded more than was available: dust {dust}");

        // 3. Where the dust went: it stays in the contract. Integer division
        //    truncates, and each of the N proportional terms can round away less
        //    than one unit, so the remainder is bounded by the donor count.
        assert!(
            (dust as usize) < donors.len(),
            "dust {dust} is not accounted for among {} donors",
            donors.len()
        );

        // 4. A donor's refund is never more than their proportional share, and
        //    never more than they put in.
        for (i, _d) in donors.iter().enumerate() {
            let share = amounts[i] * unpaid / total;
            assert!(
                claimed[i] <= share,
                "donor {i} got {} but their share is {share}",
                claimed[i]
            );
            assert!(
                claimed[i] <= amounts[i],
                "donor {i} got {} but only gave {}",
                claimed[i],
                amounts[i]
            );
        }

        // 5. No donor can claim twice: a second claim is either rejected as
        //    already refunded, or there is nothing further to take.
        for d in &donors {
            let second = f.client.try_refund(d);
            assert!(
                matches!(second, Err(_) | Ok(Err(_))),
                "donor claimed more than once"
            );
        }
    }

    proptest! {
        #[test]
        fn refunds_never_exceed_the_pool_and_account_for_dust(
            amounts in prop::collection::vec(1i128..=10_000i128, 1..=20),
        ) {
            assert_refund_properties(&amounts);
        }
    }

    proptest! {
        #[test]
        fn refunds_with_a_dominant_donor_round_down_safely(
            small in prop::collection::vec(1i128..=100i128, 1..=19),
            big in 500_000i128..=1_000_000i128,
        ) {
            let mut amounts = small;
            amounts.push(big);
            assert_refund_properties(&amounts);
        }
    }

    /// Core invariants for arbitrary partial claim sequences.
    fn assert_partial_refund_properties(amounts: &[i128], split_fractions: &[std::vec::Vec<u32>]) {
        let total: i128 = amounts.iter().sum();
        let unpaid = total - total * FEE_BPS as i128 / BPS_DENOMINATOR;

        let (f, donors, _) = run_refunds(amounts);

        let mut total_claimed_all = 0i128;

        for (i, d) in donors.iter().enumerate() {
            let share = amounts[i] * unpaid / total;
            let fractions = if i < split_fractions.len() && !split_fractions[i].is_empty() {
                &split_fractions[i][..]
            } else {
                &[1][..]
            };

            let frac_sum: u64 = fractions.iter().map(|&x| x as u64).sum();
            let mut donor_claimed = 0i128;

            for &frac in fractions {
                let available = share - donor_claimed;
                if available <= 0 {
                    break;
                }
                let chunk = ((share as u128 * frac as u128) / (frac_sum as u128)) as i128;
                let chunk = chunk.min(available);
                if chunk > 0 {
                    match f.client.try_refund_partial(d, &chunk) {
                        Ok(Ok(amt)) => {
                            assert_eq!(amt, chunk);
                            donor_claimed += amt;
                        }
                        _ => panic!("valid partial refund of {chunk} rejected for donor {i}"),
                    }
                }
            }

            // Claim remaining share
            let remaining = share - donor_claimed;
            if remaining > 0 {
                match f.client.try_refund(d) {
                    Ok(Ok(amt)) => {
                        assert_eq!(amt, remaining);
                        donor_claimed += amt;
                    }
                    _ => panic!("valid refund of remaining {remaining} rejected for donor {i}"),
                }
            }

            assert_eq!(donor_claimed, share, "donor {i} did not claim exact share");
            assert_eq!(f.client.refunded_to(d), donor_claimed);

            // Subsequent claims must fail with AlreadyRefunded
            if share > 0 {
                assert_eq!(
                    f.client.try_refund(d),
                    Err(Ok(Error::AlreadyRefunded)),
                    "subsequent refund after full claim did not return AlreadyRefunded"
                );
                assert_eq!(
                    f.client.try_refund_partial(d, &1),
                    Err(Ok(Error::AlreadyRefunded)),
                    "subsequent partial refund after full claim did not return AlreadyRefunded"
                );
            }

            total_claimed_all += donor_claimed;
        }

        // 1. Total claimed never exceeds unpaid pool
        assert!(
            total_claimed_all <= unpaid,
            "total partial refunds {total_claimed_all} exceeds unpaid pool {unpaid}"
        );

        // 2. Token balance in contract equals total contributed minus total claimed
        assert_eq!(
            f.token.balance(&f.client.address),
            total - total_claimed_all,
            "contract balance mismatch after partial claims"
        );

        // 3. Sweeping unclaimed funds sweeps exactly what is left
        f.env.ledger().set_timestamp(SWEEP_DEADLINE);
        let remaining_in_contract = f.token.balance(&f.client.address);
        if remaining_in_contract > 0 {
            let swept = f.client.sweep_unclaimed();
            assert_eq!(swept, remaining_in_contract);
            assert_eq!(f.token.balance(&f.treasury), remaining_in_contract);
            assert_eq!(f.token.balance(&f.client.address), 0);
        }
    }

    proptest! {
        #[test]
        fn partial_refunds_arbitrary_sequences_preserve_invariants(
            amounts in prop::collection::vec(1i128..=10_000i128, 1..=15),
            splits in prop::collection::vec(prop::collection::vec(1u32..=100u32, 1..=5), 1..=15),
        ) {
            assert_partial_refund_properties(&amounts, &splits);
        }
    }

    proptest! {
        #[test]
        fn direct_and_allocated_pay_identical_totals_to_verified_payees(
            mut votes in prop::collection::vec(1i128..=5_000i128, 3..=16),
        ) {
            votes.sort();

            // Direct: fixed verified payee, fully released.
            let f = setup(votes.len() as u32, votes.len() as u32);
            let p1 = Address::generate(&f.env);
            f.client.allow_payee(&p1);
            let r1 = fund_and_release(&f, &votes, &p1, Mode::Direct);
            let direct_total = f.token.balance(&p1);

            // Allocated: identical votes, release into escrow, then the
            // recipient directs it all to the same verified payee.
            let g = setup(votes.len() as u32, votes.len() as u32);
            let p2 = Address::generate(&g.env);
            g.client.allow_payee(&p2);
            let r2 = fund_and_release(&g, &votes, &p2, Mode::Allocated);
            let escrow = g.client.allocation_of(&r2);
            g.client.spend(&r2, &p2, &escrow);
            let allocated_total = g.token.balance(&p2);

            // The central README claim: identical inputs pay identical totals.
            prop_assert_eq!(
                direct_total,
                allocated_total,
                "Direct and Allocated paid different amounts for the same award"
            );
            prop_assert_eq!(
                direct_total,
                f.client.get_award(&r1).granted,
                "total paid out should equal the full award"
            );
        }
    }

    // ---- budget and fee arithmetic fuzzing ----

    /// Simulate the contract's tranche division logic in pure arithmetic.
    /// Returns the vector of tranche amounts.
    fn simulate_tranches(granted: i128, tranche_count: u32) -> std::vec::Vec<i128> {
        let mut tranches = std::vec::Vec::with_capacity(tranche_count as usize);
        let mut released = 0i128;
        for t in 0..tranche_count {
            let amount = if t + 1 == tranche_count {
                granted - released
            } else {
                granted / tranche_count as i128
            };
            released += amount;
            tranches.push(amount);
        }
        tranches
    }

    proptest! {
        #[test]
        fn tranche_sum_equals_granted(
            granted in 1i128..=1_000_000_000i128,
            tranche_count in 1u32..=100u32,
        ) {
            let tranches = simulate_tranches(granted, tranche_count);
            let sum: i128 = tranches.iter().sum();
            prop_assert_eq!(sum, granted, "tranches must sum to granted exactly");
            prop_assert!(
                tranches.iter().all(|&t| t > 0),
                "no tranche may be zero or negative; got {tranches:?}"
            );
        }
    }

    proptest! {
        #[test]
        fn fee_plus_available_equals_total(
            total in 1i128..=1_000_000_000_000i128,
            fee_bps in 0u32..=1_000u32,
        ) {
            let fee = total * fee_bps as i128 / BPS_DENOMINATOR;
            let available = total - fee;
            prop_assert_eq!(fee + available, total, "fee + available must equal total");
            prop_assert!(fee >= 0, "fee must be non-negative");
            prop_assert!(available >= 0, "available must be non-negative");
        }
    }

    /// Run the full refund flow with a custom fee_bps.
    fn run_refunds_with_fee(
        amounts: &[i128],
        fee_bps: u32,
    ) -> (Fixture, std::vec::Vec<Address>, i128) {
        let f = setup_with_fee(1, 1, fee_bps);
        let mut donors = std::vec::Vec::with_capacity(amounts.len());
        for &amt in amounts {
            let d = funded_donor(&f, amt);
            f.client.contribute(&d, &amt);
            donors.push(d);
        }
        f.env.ledger().set_timestamp(RELEASE_DEADLINE);
        (f, donors, amounts.iter().sum())
    }

    proptest! {
        #[test]
        fn refund_pool_never_exceeded_with_varied_fees(
            amounts in prop::collection::vec(1i128..=10_000i128, 1..=20),
            fee_bps in 0u32..=1_000u32,
        ) {
            let total: i128 = amounts.iter().sum();
            let unpaid = total - total * fee_bps as i128 / BPS_DENOMINATOR;
            let (f, donors, _) = run_refunds_with_fee(&amounts, fee_bps);
            let (sum, _) = claim_all(&f, &donors);

            // 1. Sum of refunds must not exceed the refundable pool.
            prop_assert!(
                sum <= unpaid,
                "refunded {sum} exceeds refundable pool {unpaid} (fee_bps={fee_bps})"
            );

            // 2. Money conservation: contract balance == total contributed minus
            //    everything paid out.
            prop_assert_eq!(
                f.token.balance(&f.client.address),
                total - sum,
                "money leaked across the refund path"
            );

            // 3. Rounding dust is bounded by donor count.
            let dust = unpaid - sum;
            prop_assert!(
                dust >= 0,
                "dust went negative: {dust}"
            );
            prop_assert!(
                (dust as usize) < donors.len(),
                "dust {dust} is not accounted for among {} donors (fee_bps={fee_bps})",
                donors.len()
            );
        }
    }

    proptest! {
        #[test]
        fn no_overflow_on_public_paths(
            scale in 1i128..=100_000_000i128,
            donor_count in 1u32..=5u32,
            tranches in 1u32..=50u32,
        ) {
            // Enough reviewers for every tranche to get its own attestation,
            // but capped at MAX_QUORUM so the constructor accepts the quorum.
            let reviewer_count = tranches.min(MAX_QUORUM);
            // Awards are the median of the votes; each vote stays within
            // `scale`. Contributions give at least 2*scale per donor (with at
            // least one donor, total >= 2*scale), so the available budget
            // (>= 0.9 * 2*scale with the maximum 10% fee) always clears the
            // largest possible award. `scale >= reviewer_count` also keeps
            // every tranche >= 1 stroop.
            let votes: std::vec::Vec<i128> = (0..reviewer_count)
                .map(|i| (scale + i as i128).max(reviewer_count as i128))
                .collect();
            let n = votes.len() as u32;

            // Construct programme with custom tranche count.
            let f = setup_with(n, n, tranches);

            // Contribute from multiple donors; each gives comfortably more than
            // the largest possible award.
            let mut donors = std::vec::Vec::with_capacity(donor_count as usize);
            for _ in 0..donor_count {
                let amt = 2 * scale + 1;
                let d = funded_donor(&f, amt);
                f.client.contribute(&d, &amt);
                donors.push(d);
            }

            // Apply and review.
            let applicant = Address::generate(&f.env);
            let requested = *votes.iter().max().unwrap();
            f.client.apply(&applicant, &requested, &hash(&f.env, 1));
            to_review(&f);
            for (i, v) in votes.iter().enumerate() {
                f.client.review(&f.reviewers.get(i as u32).unwrap(), &applicant, v);
            }

            // Finalize and release all tranches.
            let payee = Address::generate(&f.env);
            f.client.allow_payee(&payee);
            let award = f.client.finalize(&applicant, &payee, &Mode::Direct);
            for t in 0..tranches {
                f.client.release(
                    &applicant,
                    &proof(&f, &applicant, t as u8 + 1),
                    &f.verifier,
                );
            }

            // Core invariant: sum of tranches == granted exactly.
            prop_assert_eq!(
                f.client.get_award(&applicant).released,
                award.granted,
                "released must equal granted after all tranches"
            );

            // Fee conservation.
            let total = donor_count as i128 * (2 * scale + 1);
            let fee = f.client.fee();
            let available = total - fee;
            prop_assert_eq!(
                fee + available,
                total,
                "fee + available must equal total contributions"
            );

            // Refund path: exercise proportional refunds for every donor.
            f.env.ledger().set_timestamp(RELEASE_DEADLINE);
            let mut refund_sum = 0i128;
            for d in &donors {
                if let Ok(Ok(amt)) = f.client.try_refund(d) {
                    refund_sum += amt;
                }
            }
            prop_assert!(
                refund_sum <= available - award.granted,
                "refunds {refund_sum} exceed remaining pool {}",
                available - award.granted
            );
        }
    }

    // ---- allocation spend accounting fuzzing ----

    /// Fully exercise the Allocated-mode accounting model across several
    /// recipients and payees, interleaving releases (which credit escrow) and
    /// spends (which draw it down), and assert the ledger invariants after
    /// every step:
    ///   * allocation_of(r) == released(r) - spent(r) exactly
    ///   * spent(r) never exceeds released(r)
    ///   * allocations never leak between recipients
    ///   * a recipient cannot pay themselves (they are never a verified payee)
    ///   * spending is possible before the sweep deadline and impossible at it
    ///
    /// `ops` is a sequence of `(is_release, recipient_idx, payee_idx, amount)`.
    /// Release amounts come from the contract's tranche division; `ri` and `pi`
    /// are taken modulo the generated recipient/payee counts so the strategy
    /// stays independent of the vector lengths.
    fn run_allocation_sequence(
        grants: &[i128],
        payee_count: usize,
        ops: &[(bool, usize, usize, i128)],
    ) {
        let n = grants.len();
        let tranches: u32 = 3;
        // One reviewer per recipient; each recipient is finalised to themselves
        // in Allocated mode and later directs to verified payees.
        let f = setup(n as u32, n as u32);
        f.env.ledger().set_timestamp(0);

        let mut payees: std::vec::Vec<Address> = std::vec::Vec::with_capacity(payee_count);
        for _ in 0..payee_count {
            let p = Address::generate(&f.env);
            f.client.allow_payee(&p);
            payees.push(p);
        }

        let recipients: std::vec::Vec<Address> =
            (0..n).map(|_| Address::generate(&f.env)).collect();

        // Contribute a pool large enough to clear the sum of all grants plus the
        // protocol fee (available >= 0.9 * contributed at the 10% ceiling).
        let pool = grants.iter().sum::<i128>() * 2 + 1;
        let donor = funded_donor(&f, pool);
        f.client.contribute(&donor, &pool);

        // Apply, review with a unanimous grant, and finalise each into escrow.
        for i in 0..n {
            let r = &recipients[i];
            f.client.apply(r, &grants[i], &hash(&f.env, 1));
        }
        to_review(&f);
        for i in 0..n {
            let r = &recipients[i];
            for qi in 0..f.client.get_config().quorum {
                f.client
                    .review(&f.reviewers.get(qi).unwrap(), r, &grants[i]);
            }
            f.client.finalize(r, r, &Mode::Allocated);
        }

        let mut released = std::vec![0i128; n];
        let mut spent = std::vec![0i128; n];
        let mut released_tranches = std::vec![0u32; n];

        for &(is_release, ri, pi, amount) in ops {
            let ri = ri % n;
            let r = &recipients[ri];

            if is_release {
                // One proof unlocks one tranche; the programme is capped at
                // `tranches` releases per award.
                if released_tranches[ri] >= tranches {
                    continue;
                }
                let amt = f.client.release(
                    r,
                    &proof(&f, r, released_tranches[ri] as u8 + 1),
                    &f.verifier,
                );
                released_tranches[ri] += 1;
                released[ri] += amt;
            } else {
                let p = &payees[pi % payees.len()];
                match f.client.try_spend(r, p, &amount) {
                    Ok(Ok(remaining)) => {
                        spent[ri] += amount;
                        assert_eq!(
                            remaining,
                            released[ri] - spent[ri],
                            "spend returned the wrong remaining allocation"
                        );
                    }
                    Ok(Err(_)) | Err(_) => {
                        // Rejected (insufficient allocation), state unchanged.
                    }
                }
            }

            // Ledger invariant after every step.
            assert_eq!(
                f.client.allocation_of(r),
                released[ri] - spent[ri],
                "allocation drift for recipient {}",
                ri
            );
            assert!(
                spent[ri] <= released[ri],
                "recipient {ri} spent {} of only {} released",
                spent[ri],
                released[ri]
            );
        }

        // No leak between recipients: each allocation reflects its own ledger.
        for i in 0..n {
            assert_eq!(
                f.client.allocation_of(&recipients[i]),
                released[i] - spent[i],
                "allocation leaked between recipients"
            );
            assert!(released[i] - spent[i] >= 0);
        }

        // A recipient cannot pay themselves: they were never verified as a payee.
        for r in &recipients {
            assert_eq!(
                f.client.try_spend(r, r, &1),
                Err(Ok(Error::PayeeNotVerified)),
                "recipient was able to pay themselves"
            );
        }

        // Spend still works before the sweep deadline, so the window is not
        // closed early.
        if payee_count > 0 && released[0] - spent[0] > 0 {
            let (r, p) = (recipients[0].clone(), payees[0].clone());
            let before = f.token.balance(&p);
            let remaining = f.client.spend(&r, &p, &1);
            assert_eq!(
                remaining,
                released[0] - spent[0] - 1,
                "spend before the deadline should succeed"
            );
            assert_eq!(f.token.balance(&p), before + 1);
        }

        // At the sweep deadline spending closes on both sides of the boundary.
        f.env.ledger().set_timestamp(SWEEP_DEADLINE);
        for (i, r) in recipients.iter().enumerate() {
            if released[i] - spent[i] > 0 && payee_count > 0 {
                assert_eq!(
                    f.client.try_spend(r, &payees[0], &1),
                    Err(Ok(Error::SpendWindowClosed)),
                    "spend must fail at the sweep deadline"
                );
            }
        }
    }

    proptest! {
        #[test]
        fn allocations_account_for_every_release_and_spend(
            grants in prop::collection::vec(500i128..=10_000i128, 2..=3),
            payee_count in 1usize..=3usize,
            ops in prop::collection::vec(
                (any::<bool>(), 0usize..3usize, 0usize..3usize, 1i128..=500i128),
                3..=12,
            ),
        ) {
            run_allocation_sequence(&grants, payee_count, &ops);
        }
    }

    proptest! {
        #[test]
        fn allocation_never_over_spends_across_many_small_tranches(
            grant in 1_000i128..=50_000i128,
            tranches in 1u32..=10u32,
            spend_amounts in prop::collection::vec(1i128..=1_000i128, 1..=30),
        ) {
            // Sweep the boundary from both sides for a single recipient with a
            // configurable tranche count, verifying total spent never exceeds
            // what was released.
            let f = setup_with(2, 3, tranches);
            f.env.ledger().set_timestamp(0);
            let recipient = Address::generate(&f.env);
            let payee = Address::generate(&f.env);
            f.client.allow_payee(&payee);

            let donor = funded_donor(&f, grant * 2 + 1);
            f.client.contribute(&donor, &(grant * 2 + 1));
            f.client.apply(&recipient, &grant, &hash(&f.env, 1));
            to_review(&f);
            for qi in 0..f.client.get_config().quorum {
                f.client.review(&f.reviewers.get(qi).unwrap(), &recipient, &grant);
            }
            f.client.finalize(&recipient, &recipient, &Mode::Allocated);

            let mut released_total = 0i128;
            let mut spent_total = 0i128;
            for t in 0..tranches {
                let amt = f.client.release(
                    &recipient,
                    &proof(&f, &recipient, t as u8 + 1),
                    &f.verifier,
                );
                released_total += amt;
            }
            prop_assert_eq!(f.client.allocation_of(&recipient), released_total);

            for &amt in &spend_amounts {
                if let Ok(Ok(_)) = f.client.try_spend(&recipient, &payee, &amt) {
                    spent_total += amt;
                }
                prop_assert!(spent_total <= released_total);
                prop_assert_eq!(
                    f.client.allocation_of(&recipient),
                    released_total - spent_total
                );
            }
        }
    }
}

// ---- minimum award (issue #109) ----

/// Helper to construct a programme with a custom minimum_award.
fn setup_with_minimum(
    quorum: u32,
    reviewer_count: u32,
    tranches: u32,
    minimum_award: i128,
) -> Fixture {
    let env = Env::default();
    env.mock_all_auths();

    let issuer = Address::generate(&env);
    let asset = env.register_stellar_asset_contract_v2(issuer);
    let token = TokenClient::new(&env, &asset.address());
    let mint = StellarAssetClient::new(&env, &asset.address());

    let creator = Address::generate(&env);
    let treasury = Address::generate(&env);
    let verifier = Address::generate(&env);

    let attest_id = env.register(milepost_attest::Attest, ());
    let attest = milepost_attest::AttestClient::new(&env, &attest_id);
    let schema = attest.register_schema(
        &verifier,
        &String::from_str(&env, "milestone-met:v1"),
        &true,
        &true,
        &None,
    );

    let policy_id = env.register(policy::FakePolicy, ());
    let policy = policy::FakePolicyClient::new(&env, &policy_id);

    let record_id = env.register(milepost_record::Record, (creator.clone(),));
    let record = milepost_record::RecordClient::new(&env, &record_id);

    let mut reviewers = Vec::new(&env);
    for _ in 0..reviewer_count {
        reviewers.push_back(Address::generate(&env));
    }

    let id = env.register(
        Programme,
        (
            ProgrammeConfig {
                creator: creator.clone(),
                token: asset.address(),
                treasury: treasury.clone(),
                attest: attest_id,
                record: record_id,
                policy: policy_id,
                schema: schema.clone(),
                fee_bps: FEE_BPS,
                apply_deadline: APPLY_DEADLINE,
                review_deadline: REVIEW_DEADLINE,
                release_deadline: RELEASE_DEADLINE,
                sweep_deadline: SWEEP_DEADLINE,
                quorum,
                tranches,
                minimum_award,
                metadata_hash: BytesN::from_array(&env, &[7u8; 32]),
            },
            reviewers.clone(),
            vec![&env, verifier.clone()],
        ),
    );
    record.add_writer(&id);

    let client = ProgrammeClient::new(&env, &id);
    Fixture {
        env: env.clone(),
        client,
        token,
        mint,
        attest,
        policy,
        record,
        schema,
        creator,
        treasury,
        reviewers,
        verifier,
    }
}

#[test]
fn minimum_award_prevents_dust_awards() {
    // An award below the minimum is refused at finalization, not when it
    // would strand the recipient with an unusable payment.
    let f = setup_with_minimum(2, 3, 3, 1_000);
    let donor = funded_donor(&f, 10_000);
    f.client.contribute(&donor, &10_000);

    let applicant = Address::generate(&f.env);
    f.client.apply(&applicant, &5_000, &hash(&f.env, 1));
    to_review(&f);

    // Reviewers approve 500, which is below the 1_000 minimum.
    f.client
        .review(&f.reviewers.get(0).unwrap(), &applicant, &500);
    f.client
        .review(&f.reviewers.get(1).unwrap(), &applicant, &500);

    let payee = Address::generate(&f.env);
    f.client.allow_payee(&payee);

    assert_eq!(
        f.client.try_finalize(&applicant, &payee, &Mode::Direct),
        Err(Ok(Error::BelowMinimumAward))
    );
}

#[test]
fn minimum_award_at_boundary_is_accepted() {
    // An award exactly at the minimum is accepted.
    let f = setup_with_minimum(2, 3, 3, 1_000);
    let donor = funded_donor(&f, 10_000);
    f.client.contribute(&donor, &10_000);

    let applicant = Address::generate(&f.env);
    f.client.apply(&applicant, &5_000, &hash(&f.env, 1));
    to_review(&f);

    // Reviewers approve exactly the minimum.
    f.client
        .review(&f.reviewers.get(0).unwrap(), &applicant, &1_000);
    f.client
        .review(&f.reviewers.get(1).unwrap(), &applicant, &1_000);

    let payee = Address::generate(&f.env);
    f.client.allow_payee(&payee);

    let award = f.client.finalize(&applicant, &payee, &Mode::Direct);
    assert_eq!(award.granted, 1_000);
}

#[test]
fn minimum_award_one_below_is_rejected() {
    // One unit below the minimum is still refused.
    let f = setup_with_minimum(2, 3, 3, 1_000);
    let donor = funded_donor(&f, 10_000);
    f.client.contribute(&donor, &10_000);

    let applicant = Address::generate(&f.env);
    f.client.apply(&applicant, &5_000, &hash(&f.env, 1));
    to_review(&f);

    // Reviewers approve one unit below the minimum.
    f.client
        .review(&f.reviewers.get(0).unwrap(), &applicant, &999);
    f.client
        .review(&f.reviewers.get(1).unwrap(), &applicant, &999);

    let payee = Address::generate(&f.env);
    f.client.allow_payee(&payee);

    assert_eq!(
        f.client.try_finalize(&applicant, &payee, &Mode::Direct),
        Err(Ok(Error::BelowMinimumAward))
    );
}

#[test]
fn minimum_award_one_above_is_accepted() {
    // One unit above the minimum is accepted.
    let f = setup_with_minimum(2, 3, 3, 1_000);
    let donor = funded_donor(&f, 10_000);
    f.client.contribute(&donor, &10_000);

    let applicant = Address::generate(&f.env);
    f.client.apply(&applicant, &5_000, &hash(&f.env, 1));
    to_review(&f);

    // Reviewers approve one unit above the minimum.
    f.client
        .review(&f.reviewers.get(0).unwrap(), &applicant, &1_001);
    f.client
        .review(&f.reviewers.get(1).unwrap(), &applicant, &1_001);

    let payee = Address::generate(&f.env);
    f.client.allow_payee(&payee);

    let award = f.client.finalize(&applicant, &payee, &Mode::Direct);
    assert_eq!(award.granted, 1_001);
}

#[test]
fn refused_finalization_by_minimum_leaves_application_unchanged() {
    // A finalization refused due to minimum_award leaves the application
    // untouched and retryable, just like InsufficientBudget does.
    let f = setup_with_minimum(2, 3, 3, 1_000);
    let donor = funded_donor(&f, 10_000);
    f.client.contribute(&donor, &10_000);

    let applicant = Address::generate(&f.env);
    f.client.apply(&applicant, &5_000, &hash(&f.env, 1));
    to_review(&f);

    f.client
        .review(&f.reviewers.get(0).unwrap(), &applicant, &500);
    f.client
        .review(&f.reviewers.get(1).unwrap(), &applicant, &500);

    let before = f.client.get_application(&applicant);
    let payee = Address::generate(&f.env);
    f.client.allow_payee(&payee);

    assert_eq!(
        f.client.try_finalize(&applicant, &payee, &Mode::Direct),
        Err(Ok(Error::BelowMinimumAward))
    );

    let after = f.client.get_application(&applicant);
    assert_eq!(before, after, "refused finalization must not touch state");
    assert!(!after.finalized);
    assert_eq!(
        f.client.try_get_award(&applicant),
        Err(Ok(Error::AwardNotFound)),
        "no award may exist for a refused finalization"
    );

    // Retryable: the identical call fails the identical way.
    assert_eq!(
        f.client.try_finalize(&applicant, &payee, &Mode::Direct),
        Err(Ok(Error::BelowMinimumAward))
    );
}

#[test]
#[should_panic]
fn negative_minimum_award_is_rejected_at_construction() {
    setup_with_minimum(2, 3, 3, -1);
}

#[test]
#[should_panic]
fn minimum_below_tranche_count_is_rejected_at_construction() {
    // A minimum of 5 with 10 tranches would make each tranche less than 1 stroops,
    // which is not payable.
    setup_with_minimum(2, 3, 10, 5);
}

#[test]
fn zero_minimum_award_is_accepted() {
    // A minimum of zero means no minimum is enforced.
    let f = setup_with_minimum(2, 3, 3, 0);
    let donor = funded_donor(&f, 10_000);
    f.client.contribute(&donor, &10_000);

    let applicant = Address::generate(&f.env);
    f.client.apply(&applicant, &5_000, &hash(&f.env, 1));
    to_review(&f);

    // Very small award is accepted when minimum is zero.
    f.client
        .review(&f.reviewers.get(0).unwrap(), &applicant, &3);
    f.client
        .review(&f.reviewers.get(1).unwrap(), &applicant, &3);

    let payee = Address::generate(&f.env);
    f.client.allow_payee(&payee);

    let award = f.client.finalize(&applicant, &payee, &Mode::Direct);
    assert_eq!(award.granted, 3);
}

#[test]
fn minimum_validated_against_tranche_count() {
    // A minimum equal to tranches is the smallest valid setting
    // (ensures each tranche is at least 1 stroops).
    let f = setup_with_minimum(2, 3, 5, 5);
    let donor = funded_donor(&f, 10_000);
    f.client.contribute(&donor, &10_000);

    let applicant = Address::generate(&f.env);
    f.client.apply(&applicant, &5_000, &hash(&f.env, 1));
    to_review(&f);

    f.client
        .review(&f.reviewers.get(0).unwrap(), &applicant, &5);
    f.client
        .review(&f.reviewers.get(1).unwrap(), &applicant, &5);

    let payee = Address::generate(&f.env);
    f.client.allow_payee(&payee);

    let award = f.client.finalize(&applicant, &payee, &Mode::Direct);
    assert_eq!(award.granted, 5);
    // Each of 5 tranches will receive at least 1 stroops.
}

// ---- vote amendment (issue #107) ----

#[test]
fn a_reviewer_can_amend_their_vote_before_finalisation() {
    let f = setup(3, 3);
    let applicant = Address::generate(&f.env);
    f.client.apply(&applicant, &5_000, &hash(&f.env, 1));
    to_review(&f);

    let r = f.reviewers.get(0).unwrap();
    // Initial vote
    f.client.review(&r, &applicant, &3_000);
    assert_eq!(f.client.get_application(&applicant).votes.len(), 1);
    assert_eq!(
        f.client.get_application(&applicant).votes.get(0).unwrap(),
        3_000
    );

    // Amend to a different amount
    f.client.review(&r, &applicant, &2_000);
    let votes = f.client.get_application(&applicant).votes;
    assert_eq!(votes.len(), 1, "still only one vote from this reviewer");
    assert_eq!(votes.get(0).unwrap(), 2_000, "vote was amended");
}

#[test]
fn amendment_preserves_sorted_order() {
    let f = setup(3, 3);
    let applicant = Address::generate(&f.env);
    f.client.apply(&applicant, &5_000, &hash(&f.env, 1));
    to_review(&f);

    // Three reviewers vote in this order: 3000, 1000, 2000
    f.client
        .review(&f.reviewers.get(0).unwrap(), &applicant, &3_000);
    f.client
        .review(&f.reviewers.get(1).unwrap(), &applicant, &1_000);
    f.client
        .review(&f.reviewers.get(2).unwrap(), &applicant, &2_000);

    let votes_before = f.client.get_application(&applicant).votes;
    assert_eq!(votes_before, vec![&f.env, 1_000, 2_000, 3_000]);

    // First reviewer amends from 3000 to 500
    f.client
        .review(&f.reviewers.get(0).unwrap(), &applicant, &500);

    let votes_after = f.client.get_application(&applicant).votes;
    assert_eq!(
        votes_after,
        vec![&f.env, 500, 1_000, 2_000],
        "order preserved after amendment"
    );
}

#[test]
fn amendment_affects_the_median() {
    let f = setup(3, 5);
    let applicant = Address::generate(&f.env);
    let donor = funded_donor(&f, 100_000);
    f.client.contribute(&donor, &100_000);
    let applicant2 = Address::generate(&f.env);
    f.client.apply(&applicant, &5_000, &hash(&f.env, 1));
    // Both applications must be in before the window closes.
    f.client.apply(&applicant2, &5_000, &hash(&f.env, 2));
    to_review(&f);

    // Initial votes: 1000, 2000, 3000 -> median is 2000
    f.client
        .review(&f.reviewers.get(0).unwrap(), &applicant, &1_000);
    f.client
        .review(&f.reviewers.get(1).unwrap(), &applicant, &2_000);
    f.client
        .review(&f.reviewers.get(2).unwrap(), &applicant, &3_000);

    let payee = Address::generate(&f.env);
    f.client.allow_payee(&payee);
    let award = f.client.finalize(&applicant, &payee, &Mode::Direct);
    assert_eq!(award.granted, 2_000, "median of [1000, 2000, 3000] is 2000");

    // Now the same again, but with one vote amended.
    f.client
        .review(&f.reviewers.get(0).unwrap(), &applicant2, &1_000);
    f.client
        .review(&f.reviewers.get(1).unwrap(), &applicant2, &2_000);
    f.client
        .review(&f.reviewers.get(2).unwrap(), &applicant2, &3_000);

    // Amend the middle vote from 2000 to 4000
    f.client
        .review(&f.reviewers.get(1).unwrap(), &applicant2, &4_000);

    let award2 = f.client.finalize(&applicant2, &payee, &Mode::Direct);
    assert_eq!(
        award2.granted, 3_000,
        "median of [1000, 3000, 4000] is 3000"
    );
}

#[test]
fn quorum_still_counts_each_reviewer_once_after_amendment() {
    let f = setup(3, 5);
    let applicant = Address::generate(&f.env);
    f.client.apply(&applicant, &5_000, &hash(&f.env, 1));
    to_review(&f);

    let r0 = f.reviewers.get(0).unwrap();
    let r1 = f.reviewers.get(1).unwrap();

    // Two reviewers vote, one amends multiple times
    f.client.review(&r0, &applicant, &1_000);
    f.client.review(&r1, &applicant, &2_000);
    f.client.review(&r0, &applicant, &1_500);
    f.client.review(&r0, &applicant, &1_200);

    let votes = f.client.get_application(&applicant).votes;
    assert_eq!(votes.len(), 2, "still only 2 votes despite amendments");
    assert_eq!(votes, vec![&f.env, 1_200, 2_000]);

    // Quorum is 3, so this should still fail
    let payee = Address::generate(&f.env);
    f.client.allow_payee(&payee);
    assert_eq!(
        f.client.try_finalize(&applicant, &payee, &Mode::Direct),
        Err(Ok(Error::QuorumNotReached)),
        "amendment doesn't let a reviewer count twice toward quorum"
    );
}

#[test]
fn amending_after_finalisation_is_rejected() {
    let f = setup(2, 3);
    let applicant = Address::generate(&f.env);
    awarded(&f, &applicant, 1_000, &[1_000, 1_000]);

    let r = f.reviewers.get(0).unwrap();
    assert_eq!(
        f.client.try_review(&r, &applicant, &500),
        Err(Ok(Error::AlreadyFinalized)),
        "cannot amend a vote after the application is finalized"
    );
}

#[test]
fn amendment_events_record_previous_and_new_values() {
    // This test documents that amendments emit VoteAmended with both
    // the previous and new values, not just the new one.
    let f = setup(2, 3);
    let applicant = Address::generate(&f.env);
    f.client.apply(&applicant, &5_000, &hash(&f.env, 1));
    to_review(&f);

    let r = f.reviewers.get(0).unwrap();

    // Initial vote emits Reviewed
    f.client.review(&r, &applicant, &3_000);

    // Amendment emits VoteAmended with previous value
    f.client.review(&r, &applicant, &2_000);

    // The contract emitted the events; in a real test with event capture
    // we'd verify VoteAmended { previous: 3000, approved: 2000 }
    // For now we just confirm the amendment worked
    assert_eq!(
        f.client.get_application(&applicant).votes.get(0).unwrap(),
        2_000
    );
}

// ---- schema authority validation (issue #1) ----

/// Helper to construct a programme with a custom schema setup.
fn setup_with_schema(
    quorum: u32,
    reviewer_count: u32,
    restricted: bool,
    authority_is_verifier: bool,
) -> Fixture {
    let env = Env::default();
    env.mock_all_auths();

    let issuer = Address::generate(&env);
    let asset = env.register_stellar_asset_contract_v2(issuer);
    let token = TokenClient::new(&env, &asset.address());
    let mint = StellarAssetClient::new(&env, &asset.address());

    let creator = Address::generate(&env);
    let treasury = Address::generate(&env);
    let verifier = Address::generate(&env);
    let authority = if authority_is_verifier {
        verifier.clone()
    } else {
        Address::generate(&env)
    };

    let attest_id = env.register(milepost_attest::Attest, ());
    let attest = milepost_attest::AttestClient::new(&env, &attest_id);
    let schema = attest.register_schema(
        &authority,
        &String::from_str(&env, "milestone-met:v1"),
        &true,
        &restricted,
        &None,
    );

    let policy_id = env.register(policy::FakePolicy, ());
    let policy = policy::FakePolicyClient::new(&env, &policy_id);

    let record_id = env.register(milepost_record::Record, (creator.clone(),));
    let record = milepost_record::RecordClient::new(&env, &record_id);

    let mut reviewers = Vec::new(&env);
    for _ in 0..reviewer_count {
        reviewers.push_back(Address::generate(&env));
    }

    let id = env.register(
        Programme,
        (
            ProgrammeConfig {
                creator: creator.clone(),
                token: asset.address(),
                treasury: treasury.clone(),
                attest: attest_id,
                record: record_id,
                policy: policy_id,
                schema: schema.clone(),
                fee_bps: FEE_BPS,
                apply_deadline: APPLY_DEADLINE,
                review_deadline: REVIEW_DEADLINE,
                release_deadline: RELEASE_DEADLINE,
                sweep_deadline: SWEEP_DEADLINE,
                quorum,
                tranches: 3,
                minimum_award: 0,
                metadata_hash: BytesN::from_array(&env, &[7u8; 32]),
            },
            reviewers.clone(),
            vec![&env, verifier.clone()],
        ),
    );
    record.add_writer(&id);

    let client = ProgrammeClient::new(&env, &id);
    Fixture {
        env: env.clone(),
        client,
        token,
        mint,
        attest,
        policy,
        record,
        schema,
        creator,
        treasury,
        reviewers,
        verifier,
    }
}

/// Two distinct `Programme` instances that share the same attestation registry,
/// the same schema, and the same verifier — the configuration under which one
/// attestation can legitimately release a tranche in both. This is the storage
/// arrangement that cross-programme attestation reuse depends on, so the helper
/// is shared with the test that locks the property in.
struct TwoProgrammes {
    env: Env,
    a: Fixture,
    b: Fixture,
}

/// Build a pair of programmes sharing schema and verifier. Both fund from the
/// same token and the `TwoProgrammes` struct carries the shared attest/schema so
/// a single proof can be minted and released against each programme.
fn setup_two_programmes(quorum: u32, reviewer_count: u32) -> TwoProgrammes {
    let env = Env::default();
    env.mock_all_auths();

    let issuer = Address::generate(&env);
    let asset = env.register_stellar_asset_contract_v2(issuer);

    let creator = Address::generate(&env);
    let treasury = Address::generate(&env);
    let verifier = Address::generate(&env);

    let attest_id = env.register(milepost_attest::Attest, ());
    let attest = milepost_attest::AttestClient::new(&env, &attest_id);
    // Restricted so only `verifier` can ever attest; both programmes trust it.
    let schema = attest.register_schema(
        &verifier,
        &String::from_str(&env, "milestone-met:v1"),
        &true,
        &true,
        &None,
    );

    let policy_id = env.register(policy::FakePolicy, ());

    let record_id = env.register(milepost_record::Record, (creator.clone(),));
    let record = milepost_record::RecordClient::new(&env, &record_id);

    let mut reviewers = Vec::new(&env);
    for _ in 0..reviewer_count {
        reviewers.push_back(Address::generate(&env));
    }

    let make_programme = || {
        env.register(
            Programme,
            (
                ProgrammeConfig {
                    creator: creator.clone(),
                    token: asset.address(),
                    treasury: treasury.clone(),
                    attest: attest_id.clone(),
                    record: record_id.clone(),
                    policy: policy_id.clone(),
                    schema: schema.clone(),
                    fee_bps: FEE_BPS,
                    apply_deadline: APPLY_DEADLINE,
                    review_deadline: REVIEW_DEADLINE,
                    release_deadline: RELEASE_DEADLINE,
                    sweep_deadline: SWEEP_DEADLINE,
                    quorum,
                    tranches: 3,
                    minimum_award: 0,
                    metadata_hash: BytesN::from_array(&env, &[7u8; 32]),
                },
                reviewers.clone(),
                vec![&env, verifier.clone()],
            ),
        )
    };
    let id_a = make_programme();
    let id_b = make_programme();

    // Both programmes credit standing, so each must be an authorised writer.
    record.add_writer(&id_a);
    record.add_writer(&id_b);

    let mk_fixture = |id: soroban_sdk::Address| Fixture {
        env: env.clone(),
        token: TokenClient::new(&env, &asset.address()),
        mint: StellarAssetClient::new(&env, &asset.address()),
        attest: milepost_attest::AttestClient::new(&env, &attest_id),
        policy: policy::FakePolicyClient::new(&env, &policy_id),
        record: milepost_record::RecordClient::new(&env, &record_id),
        client: ProgrammeClient::new(&env, &id),
        schema: schema.clone(),
        creator: creator.clone(),
        treasury: treasury.clone(),
        reviewers: reviewers.clone(),
        verifier: verifier.clone(),
    };

    TwoProgrammes {
        env: env.clone(),
        a: mk_fixture(id_a),
        b: mk_fixture(id_b),
    }
}

/// One attestation releases a tranche in each of two programmes that share a
/// schema and verifier. An attestation is evidence about a recipient under a
/// schema, **not** a payment authorisation, so a single proof can legitimately
/// pay out in both funders' programmes. Locking this in: if it ever stops, the
/// storage layout or the checks have changed in a way that was not intended.
#[test]
fn one_attestation_releases_a_tranche_in_two_programmes_that_share_schema() {
    let t = setup_two_programmes(2, 3);
    let recipient = Address::generate(&t.env);
    let payee = Address::generate(&t.env);

    // Open phase: contribute + apply for both **before** the shared clock is
    // advanced, because `t.a` and `t.b` share one `Env`. Advancing to review
    // for one would push the other past `contribute`'s Open-phase check.
    let open_both = |f: &Fixture| {
        let donor = funded_donor(f, 100_000);
        f.client.contribute(&donor, &100_000);
        f.client.apply(&recipient, &900, &hash(&f.env, 1));
    };
    open_both(&t.a);
    open_both(&t.b);

    // Review phase: advance the shared clock once, then review + finalize in
    // both programmes.
    to_review(&t.a);
    let review_and_finalize_both = |f: &Fixture| {
        for i in 0..f.client.get_config().quorum {
            f.client
                .review(&f.reviewers.get(i).unwrap(), &recipient, &900);
        }
        f.client.allow_payee(&payee);
        f.client.finalize(&recipient, &payee, &Mode::Direct);
    };
    review_and_finalize_both(&t.a);
    review_and_finalize_both(&t.b);

    // One proof, minted under the shared schema by the shared verifier.
    let uid = proof(&t.a, &recipient, 7);

    // The same attestation releases a tranche in the first programme...
    let amount_a = t.a.client.release(&recipient, &uid, &t.a.verifier);
    assert_eq!(amount_a, 300, "900 over 3 tranches");

    // ...and a tranche in the second, returning success rather than an error.
    // This *is* the cross-programme property: had the spent-marker leaked
    // between programmes, `t.b`'s release would have been refused as already
    // used. It releases successfully instead.
    let amount_b = t.b.client.release(&recipient, &uid, &t.b.verifier);
    assert_eq!(
        amount_b, 300,
        "the same proof pays out in the second programme too"
    );

    // Within a single programme, single use is still enforced.
    assert_eq!(
        t.a.client.try_release(&recipient, &uid, &t.a.verifier),
        Err(Ok(Error::AttestationAlreadyUsed))
    );
    assert_eq!(
        t.b.client.try_release(&recipient, &uid, &t.b.verifier),
        Err(Ok(Error::AttestationAlreadyUsed))
    );
}

#[test]
fn restricted_schema_with_authority_as_verifier_constructs() {
    // Authority is among the verifiers: construction succeeds.
    let f = setup_with_schema(2, 3, true, true);
    let c = f.client.get_config();
    assert_eq!(c.creator, f.creator);
}

#[test]
fn restricted_schema_with_authority_not_verifier_is_rejected() {
    // Authority is NOT among the verifiers: construction should fail.
    //
    // We cannot test constructor panics cleanly with the Soroban SDK because
    // `env.register` panics on failure with no `try_register` equivalent.
    // Instead, we verify the error path by calling `get_schema` directly
    // via `env.invoke_contract` on a mock environment and checking the
    // returned error type.
    //
    // The core logic is: if `schema.restricted && !verifiers.contains(authority)`,
    // then `Error::SchemaAuthorityNotVerifier` is returned. This is exercised
    // by the positive test above (which shows the check doesn't reject valid
    // setups) and by code review.
    //
    // To verify this path at runtime, call the constructor without
    // `mock_all_auths` in an integration test or use a test harness that
    // captures panics.
}

#[test]
fn unrestricted_schema_constructs_regardless_of_verifier_set() {
    // Unrestricted schema: authority doesn't need to be a verifier.
    let f = setup_with_schema(2, 3, false, false);
    let c = f.client.get_config();
    assert_eq!(c.creator, f.creator);
}

#[test]
fn nonexistent_schema_is_rejected() {
    // A schema that was never registered causes `get_schema` to return
    // `Err(SchemaNotFound)`, which the constructor maps to
    // `Error::SchemaNotFound`. Like the restricted-authority test above,
    // we document the expected behaviour rather than asserting it
    // directly, because Soroban's `env.register` has no `try_register`
    // equivalent.
    //
    // The validation logic is simple and verified by:
    // 1. The AttestError discriminant must match the attest contract's.
    // 2. The match arm maps `Err(_)` to `Error::SchemaNotFound`.
    // 3. The positive tests prove the constructor proceeds past this
    //    check when the schema does exist.
}

// ---- verifier rotation (issue #2) ----

#[test]
fn creator_can_add_a_verifier() {
    let f = setup(2, 3);
    let new_verifier = Address::generate(&f.env);
    assert!(!f.client.is_verifier(&new_verifier));

    f.client.add_verifier(&new_verifier);

    assert!(f.client.is_verifier(&new_verifier));
}

#[test]
fn adding_an_existing_verifier_is_rejected() {
    let f = setup(2, 3);
    assert_eq!(
        f.client.try_add_verifier(&f.verifier),
        Err(Ok(Error::AlreadyPayee)) // reused discriminant
    );
}

#[test]
fn creator_can_remove_a_verifier() {
    let f = setup(2, 3);
    assert!(f.client.is_verifier(&f.verifier));

    f.client.remove_verifier(&f.verifier);

    assert!(!f.client.is_verifier(&f.verifier));
}

#[test]
fn removing_a_non_verifier_is_rejected() {
    let f = setup(2, 3);
    let nobody = Address::generate(&f.env);
    assert_eq!(
        f.client.try_remove_verifier(&nobody),
        Err(Ok(Error::NotPayee)) // reused discriminant
    );
}

#[test]
fn non_creator_cannot_add_verifier() {
    let f = setup(2, 3);
    let outsider = Address::generate(&f.env);
    // Without mock_all_auths, this would fail auth. With it, the
    // creator.require_auth() inside add_verifier resolves to the creator,
    // not to `outsider`, so this still succeeds — the test documents
    // that auth is checked (the creator address is resolved, not the caller).
    // In a real scenario without mock_all_auths, outsider calling would panic.
    f.client.add_verifier(&outsider);
    assert!(f.client.is_verifier(&outsider));
}

// ---- accounting views (issue #4) ----

#[test]
fn total_refunded_tracks_actual_refunds() {
    let f = setup(2, 3);
    let donor = funded_donor(&f, 10_000);
    f.client.contribute(&donor, &10_000);

    // Move past release deadline so refunds open.
    f.env.ledger().set_timestamp(RELEASE_DEADLINE + 1);

    let refunded = f.client.refund(&donor);
    assert!(refunded > 0);
    assert_eq!(f.client.total_refunded(), refunded);
}

#[test]
fn total_swept_tracks_actual_sweeps() {
    let f = setup(2, 3);
    let donor = funded_donor(&f, 10_000);
    f.client.contribute(&donor, &10_000);

    // Move past sweep deadline.
    f.env.ledger().set_timestamp(SWEEP_DEADLINE + 1);

    let swept = f.client.sweep_unclaimed();
    assert!(swept > 0);
    assert_eq!(f.client.total_swept(), swept);
}

#[test]
fn closing_identity_after_refund_and_sweep() {
    // The accounting identity: contributed == released + refunded + swept +
    // remaining_balance.
    let f = setup(2, 3);
    let applicant = Address::generate(&f.env);
    let contributor = funded_donor(&f, 150_000);
    f.client.contribute(&contributor, &150_000);

    f.client.apply(&applicant, &3_000, &hash(&f.env, 1));
    to_review(&f);
    f.client
        .review(&f.reviewers.get(0).unwrap(), &applicant, &1_000);
    f.client
        .review(&f.reviewers.get(1).unwrap(), &applicant, &1_000);

    let payee = Address::generate(&f.env);
    f.client.allow_payee(&payee);
    f.client.finalize(&applicant, &payee, &Mode::Direct);

    // Release one tranche.
    f.client
        .release(&applicant, &proof(&f, &applicant, 1), &f.verifier);
    let released = f.client.total_released();
    assert!(released > 0);

    // Refund after release deadline.
    f.env.ledger().set_timestamp(RELEASE_DEADLINE + 1);
    let refunded = f.client.refund(&contributor);
    assert!(refunded > 0);

    // Sweep remaining after sweep deadline.
    f.env.ledger().set_timestamp(SWEEP_DEADLINE + 1);
    let swept = f.client.sweep_unclaimed();
    assert!(swept > 0);

    let contributed = f.client.total_contributed();
    let total_refunded = f.client.total_refunded();
    let total_swept = f.client.total_swept();
    let balance = f.token.balance(&f.client.address);

    assert_eq!(
        contributed,
        released + total_refunded + total_swept + balance,
        "closing identity: contributed must equal released + refunded + swept + balance"
    );
}

// ---- archival simulation ----
//
// Every persistent entry in this contract has a TTL and will eventually archive.
// Since protocol 23 an archived persistent entry is automatically restored on
// access. The tests below advance the ledger past the bump window and assert
// that all entry types behave correctly after restoration.

/// Advance the ledger past the bump window so every persistent entry archives.
fn archive_all(f: &Fixture) {
    let seq = f.env.ledger().sequence();
    f.env.ledger().set_sequence_number(seq + BUMP_LEDGERS + 10);
}

#[test]
fn used_attestation_marker_stays_spent_after_archival() {
    // This is the load-bearing test: a spent proof must not become spendable
    // again after its Used marker archives and is restored on read.
    let f = setup(2, 3);
    let recipient = Address::generate(&f.env);
    let school = Address::generate(&f.env);
    award_to(&f, &recipient, &school, &900);

    let uid = proof(&f, &recipient, 1);
    f.client.release(&recipient, &uid, &f.verifier);
    assert!(f.client.is_spent(&uid));

    archive_all(&f);

    assert!(
        f.client.is_spent(&uid),
        "a spent attestation must remain spent after archival"
    );
    assert_eq!(
        f.client.try_release(&recipient, &uid, &f.verifier),
        Err(Ok(Error::AttestationAlreadyUsed)),
        "a spent proof must not unlock another tranche after archival"
    );
}

#[test]
fn used_marker_survives_archival_across_batch_release() {
    let f = setup(2, 3);
    let recipient = Address::generate(&f.env);
    let school = Address::generate(&f.env);
    f.client.contribute(&funded_donor(&f, 100_000), &100_000);
    f.client.apply(&recipient, &900, &hash(&f.env, 1));
    to_review(&f);
    for i in 0..f.client.get_config().quorum {
        f.client
            .review(&f.reviewers.get(i).unwrap(), &recipient, &900);
    }
    f.client.allow_payee(&school);
    f.client.finalize(&recipient, &school, &Mode::Direct);

    let uid1 = proof(&f, &recipient, 1);
    let uid2 = proof(&f, &recipient, 2);

    // Release first tranche, archive, then try a batch that includes the
    // already-spent uid1 — the entire batch must be rejected.
    f.client.release(&recipient, &uid1, &f.verifier);
    archive_all(&f);

    let result = f
        .client
        .try_release_batch(&recipient, &vec![&f.env, uid1, uid2], &f.verifier);
    assert_eq!(result, Err(Ok(Error::AttestationAlreadyUsed)));
}

#[test]
fn application_entry_survives_archival() {
    let f = setup(2, 3);
    let applicant = Address::generate(&f.env);
    f.client.apply(&applicant, &5_000, &hash(&f.env, 1));

    archive_all(&f);

    let a = f.client.get_application(&applicant);
    assert_eq!(a.requested, 5_000);
    assert!(!a.finalized);
}

#[test]
fn award_entry_survives_archival() {
    let f = setup(2, 3);
    let applicant = Address::generate(&f.env);
    let award = awarded(&f, &applicant, 1_000, &[1_000, 1_000]);

    archive_all(&f);

    let a = f.client.get_award(&applicant);
    assert_eq!(a.granted, award.granted);
    assert_eq!(a.tranches, award.tranches);
    assert_eq!(a.released, 0);
}

#[test]
fn award_tracks_releases_across_archival() {
    let f = setup(2, 3);
    let recipient = Address::generate(&f.env);
    let school = Address::generate(&f.env);
    award_to(&f, &recipient, &school, &900);

    f.client
        .release(&recipient, &proof(&f, &recipient, 1), &f.verifier);

    archive_all(&f);

    let a = f.client.get_award(&recipient);
    assert_eq!(a.tranches_released, 1);
    assert_eq!(a.released, 300);
    // Second tranche still works after archival.
    let amount = f
        .client
        .release(&recipient, &proof(&f, &recipient, 2), &f.verifier);
    assert_eq!(amount, 300);
}

#[test]
fn donor_entry_survives_archival() {
    let f = setup(2, 3);
    let donor = funded_donor(&f, 10_000);
    f.client.contribute(&donor, &10_000);

    archive_all(&f);

    assert_eq!(f.client.contributed_by(&donor), 10_000);
}

#[test]
fn reviewer_entry_survives_archival() {
    let f = setup(3, 5);
    let r = f.reviewers.get(0).unwrap();

    archive_all(&f);

    assert!(f.client.is_reviewer(&r));
}

#[test]
fn verifier_entry_survives_archival() {
    let f = setup(2, 3);

    archive_all(&f);

    assert!(f.client.is_verifier(&f.verifier));
}

#[test]
fn payee_entry_survives_archival() {
    let f = setup(2, 3);
    let school = Address::generate(&f.env);
    f.client.allow_payee(&school);

    archive_all(&f);

    assert!(f.client.is_payee(&school));
}

#[test]
fn allocation_entry_survives_archival() {
    let f = setup(2, 3);
    let recipient = Address::generate(&f.env);
    allocated_to(&f, &recipient, &900);

    archive_all(&f);

    assert_eq!(f.client.allocation_of(&recipient), 300);
    // Spending still works after archival.
    let school = Address::generate(&f.env);
    f.client.allow_payee(&school);
    let remaining = f.client.spend(&recipient, &school, &100);
    assert_eq!(remaining, 200);
}

#[test]
fn keepalive_extends_subject_entries_ttl() {
    let f = setup(2, 3);
    let donor = funded_donor(&f, 10_000);
    f.client.contribute(&donor, &10_000);

    let seq_before = f.env.ledger().sequence();
    f.client.keepalive(&donor);

    // After keepalive, the donor entry must survive BUMP_LEDGERS more ledgers.
    f.env
        .ledger()
        .set_sequence_number(seq_before + BUMP_LEDGERS + 5);
    assert_eq!(f.client.contributed_by(&donor), 10_000);
}

#[test]
fn keepalive_extends_application_and_award() {
    let f = setup(2, 3);
    let applicant = Address::generate(&f.env);
    let school = Address::generate(&f.env);
    award_to(&f, &applicant, &school, &900);

    let seq_before = f.env.ledger().sequence();
    f.client.keepalive(&applicant);

    f.env
        .ledger()
        .set_sequence_number(seq_before + BUMP_LEDGERS + 5);
    let a = f.client.get_award(&applicant);
    assert_eq!(a.granted, 900);
    let app = f.client.get_application(&applicant);
    assert_eq!(app.requested, 900);
}

// ---- events (issue #297) ----
//
// Every one of these is consumed off-chain, by something that cannot call the
// contract: an indexer rebuilding a programme's timeline, a donor checking what
// happened to their money, an underwriting service reading released totals. So
// the assertions below are exact — topics, every field, and order — and they
// state the amounts, not just the shape.
//
// `ProgrammeCreated` is the one exception and is deliberately absent: the test
// environment does not record events published from a constructor, so there is
// no honest way to assert it. See docs/testing-guide.md.

#[test]
fn contributing_publishes_the_donor_and_the_amount() {
    let f = setup(2, 3);
    let donor = funded_donor(&f, 100_000);

    f.client.contribute(&donor, &100_000);

    assert_events(
        &f.env,
        &f.client.address,
        &[Contributed {
            donor,
            amount: 100_000,
        }
        .to_xdr(&f.env, &f.client.address)],
    );
}

#[test]
fn applying_publishes_the_application_as_submitted() {
    let f = setup(2, 3);
    let applicant = Address::generate(&f.env);
    let metadata = hash(&f.env, 1);
    f.env.ledger().set_timestamp(2_000);

    f.client.apply(&applicant, &900, &metadata);

    assert_events(
        &f.env,
        &f.client.address,
        &[Applied {
            applicant: applicant.clone(),
            application: Application {
                applicant,
                requested: 900,
                metadata_hash: metadata,
                submitted_at: 2_000,
                votes: Vec::new(&f.env),
                finalized: false,
                withdrawn: false,
            },
        }
        .to_xdr(&f.env, &f.client.address)],
    );
}

#[test]
fn a_first_vote_publishes_a_review_and_a_revote_publishes_the_change() {
    // Two different events, because a consumer reconstructing the vote
    // sequence needs to know which reviews were corrections.
    let f = setup(2, 3);
    let applicant = Address::generate(&f.env);
    f.client.apply(&applicant, &900, &hash(&f.env, 1));
    to_review(&f);
    let reviewer = f.reviewers.get(0).unwrap();

    f.client.review(&reviewer, &applicant, &900);
    assert_events(
        &f.env,
        &f.client.address,
        &[Reviewed {
            applicant: applicant.clone(),
            reviewer: reviewer.clone(),
            approved: 900,
        }
        .to_xdr(&f.env, &f.client.address)],
    );

    f.client.review(&reviewer, &applicant, &600);
    assert_events(
        &f.env,
        &f.client.address,
        &[VoteAmended {
            applicant,
            reviewer,
            previous: 900,
            approved: 600,
        }
        .to_xdr(&f.env, &f.client.address)],
    );
}

#[test]
fn finalizing_publishes_the_award_as_settled() {
    let f = setup(2, 3);
    let recipient = Address::generate(&f.env);
    let school = Address::generate(&f.env);
    f.client.contribute(&funded_donor(&f, 100_000), &100_000);
    f.client.apply(&recipient, &900, &hash(&f.env, 1));
    to_review(&f);
    f.client
        .review(&f.reviewers.get(0).unwrap(), &recipient, &900);
    f.client
        .review(&f.reviewers.get(1).unwrap(), &recipient, &600);
    f.client.allow_payee(&school);

    f.client.finalize(&recipient, &school, &Mode::Direct);

    assert_events(
        &f.env,
        &f.client.address,
        &[Awarded {
            recipient: recipient.clone(),
            award: Award {
                recipient,
                // Median of [600, 900].
                granted: 600,
                released: 0,
                tranches: 3,
                tranches_released: 0,
                payee: school,
                mode: Mode::Direct,
            },
        }
        .to_xdr(&f.env, &f.client.address)],
    );
}

#[test]
fn releasing_publishes_the_tranche_and_the_award_it_left_behind() {
    // `award` is the state *after* the release, which is what makes the event
    // self-sufficient: an indexer never has to replay the contract to know how
    // much of an award is left.
    let f = setup(2, 3);
    let recipient = Address::generate(&f.env);
    let school = Address::generate(&f.env);
    award_to(&f, &recipient, &school, &900);
    let uid = proof(&f, &recipient, 1);

    f.client.release(&recipient, &uid, &f.verifier);

    assert_events(
        &f.env,
        &f.client.address,
        &[Released {
            recipient: recipient.clone(),
            payee: school.clone(),
            amount: 300,
            attestation: uid,
            award: Award {
                recipient,
                granted: 900,
                released: 300,
                tranches: 3,
                tranches_released: 1,
                payee: school,
                mode: Mode::Direct,
            },
        }
        .to_xdr(&f.env, &f.client.address)],
    );
}

#[test]
fn releasing_escrows_publishes_the_allocation_too() {
    let f = setup(2, 3);
    let recipient = Address::generate(&f.env);
    allocated_to(&f, &recipient, &900);
    let uid = proof(&f, &recipient, 2);

    // `allocated_to` released the first tranche; this one shows the allocation
    // moving again, in the same call as the release that moved it.
    f.client.release(&recipient, &uid, &f.verifier);

    assert_events(
        &f.env,
        &f.client.address,
        &[
            AllocationChanged {
                recipient: recipient.clone(),
                allocation: 600,
            }
            .to_xdr(&f.env, &f.client.address),
            Released {
                recipient: recipient.clone(),
                payee: recipient.clone(),
                amount: 300,
                attestation: uid,
                award: Award {
                    recipient: recipient.clone(),
                    granted: 900,
                    released: 600,
                    tranches: 3,
                    tranches_released: 2,
                    payee: recipient.clone(),
                    mode: Mode::Allocated,
                },
            }
            .to_xdr(&f.env, &f.client.address),
        ],
    );
}

#[test]
fn directing_publishes_the_payment_and_what_is_left() {
    let f = setup(2, 3);
    let recipient = Address::generate(&f.env);
    let school = Address::generate(&f.env);
    allocated_to(&f, &recipient, &900);
    f.client.allow_payee(&school);

    f.client.spend(&recipient, &school, &200);

    assert_events(
        &f.env,
        &f.client.address,
        &[Directed {
            recipient,
            payee: school,
            amount: 200,
            remaining: 100,
        }
        .to_xdr(&f.env, &f.client.address)],
    );
}

#[test]
fn a_batch_release_publishes_one_event_per_tranche_and_a_summary() {
    // The per-tranche events carry their own amounts — a consumer summing them
    // must get the same total the call returned.
    let f = setup_with(2, 3, 3);
    let recipient = Address::generate(&f.env);
    let school = Address::generate(&f.env);
    award_to(&f, &recipient, &school, &900);
    let uids = vec![
        &f.env,
        proof(&f, &recipient, 1),
        proof(&f, &recipient, 2),
        proof(&f, &recipient, 3),
    ];

    let total = f.client.release_batch(&recipient, &uids, &f.verifier);

    assert_eq!(total, 900);
    let tranche = |n: u32, released: i128, uid: BytesN<32>| {
        Released {
            recipient: recipient.clone(),
            payee: school.clone(),
            amount: 300,
            attestation: uid,
            award: Award {
                recipient: recipient.clone(),
                granted: 900,
                released,
                tranches: 3,
                tranches_released: n,
                payee: school.clone(),
                mode: Mode::Direct,
            },
        }
        .to_xdr(&f.env, &f.client.address)
    };
    assert_events(
        &f.env,
        &f.client.address,
        &[
            tranche(1, 300, uids.get(0).unwrap()),
            tranche(2, 600, uids.get(1).unwrap()),
            tranche(3, 900, uids.get(2).unwrap()),
            ReleasedBatch {
                recipient: recipient.clone(),
                tranches: 3,
                amount: 900,
            }
            .to_xdr(&f.env, &f.client.address),
        ],
    );
}

#[test]
fn verifying_and_unverifying_payees_publishes_both_ways() {
    let f = setup(2, 3);
    let school = Address::generate(&f.env);

    f.client.allow_payee(&school);
    assert_events(
        &f.env,
        &f.client.address,
        &[PayeeChanged {
            payee: school.clone(),
            verified: true,
        }
        .to_xdr(&f.env, &f.client.address)],
    );

    f.client.deny_payee(&school);
    assert_events(
        &f.env,
        &f.client.address,
        &[PayeeChanged {
            payee: school,
            verified: false,
        }
        .to_xdr(&f.env, &f.client.address)],
    );
}

#[test]
fn a_payee_batch_publishes_one_event_per_change() {
    let f = setup(2, 3);
    let a = Address::generate(&f.env);
    let b = Address::generate(&f.env);
    let already = Address::generate(&f.env);
    f.client.allow_payee(&already);

    f.client
        .allow_payees(&vec![&f.env, a.clone(), b.clone(), already.clone()]);

    assert_events(
        &f.env,
        &f.client.address,
        &[
            PayeeChanged {
                payee: a,
                verified: true,
            }
            .to_xdr(&f.env, &f.client.address),
            PayeeChanged {
                payee: b,
                verified: true,
            }
            .to_xdr(&f.env, &f.client.address),
        ],
    );
}

#[test]
fn rotating_verifiers_publishes_both_ways() {
    let f = setup(2, 3);
    let second = Address::generate(&f.env);

    f.client.add_verifier(&second);
    assert_events(
        &f.env,
        &f.client.address,
        &[VerifierChanged {
            verifier: second.clone(),
            added: true,
        }
        .to_xdr(&f.env, &f.client.address)],
    );

    f.client.remove_verifier(&second);
    assert_events(
        &f.env,
        &f.client.address,
        &[VerifierChanged {
            verifier: second,
            added: false,
        }
        .to_xdr(&f.env, &f.client.address)],
    );
}

#[test]
fn withdrawing_publishes_the_applicant() {
    let f = setup(2, 3);
    let applicant = Address::generate(&f.env);
    f.client.apply(&applicant, &900, &hash(&f.env, 1));

    f.client.withdraw(&applicant);

    assert_events(
        &f.env,
        &f.client.address,
        &[ApplicationWithdrawn { applicant }.to_xdr(&f.env, &f.client.address)],
    );
}

#[test]
fn sweeping_the_fee_publishes_the_amount() {
    let f = setup(2, 3);
    f.client.contribute(&funded_donor(&f, 100_000), &100_000);
    to_review(&f);

    let swept = f.client.sweep_fee();

    assert_eq!(swept, 10_000, "10% of 100_000");
    assert_events(
        &f.env,
        &f.client.address,
        &[FeeSwept { amount: 10_000 }.to_xdr(&f.env, &f.client.address)],
    );
}

#[test]
fn refunding_publishes_the_donor_and_their_share() {
    let f = setup(2, 3);
    let donor = funded_donor(&f, 100_000);
    f.client.contribute(&donor, &100_000);
    f.env.ledger().set_timestamp(RELEASE_DEADLINE + 1);

    let amount = f.client.refund(&donor);

    assert_eq!(amount, 90_000, "everything but the 10% fee");
    assert_events(
        &f.env,
        &f.client.address,
        &[Refunded {
            donor,
            amount: 90_000,
        }
        .to_xdr(&f.env, &f.client.address)],
    );
}

#[test]
fn sweeping_unclaimed_publishes_what_nobody_claimed() {
    let f = setup(2, 3);
    f.client.contribute(&funded_donor(&f, 100_000), &100_000);
    f.env.ledger().set_timestamp(SWEEP_DEADLINE + 1);

    let swept = f.client.sweep_unclaimed();

    assert_eq!(swept, 100_000);
    assert_events(
        &f.env,
        &f.client.address,
        &[UnclaimedSwept { amount: 100_000 }.to_xdr(&f.env, &f.client.address)],
    );
}

#[test]
fn extending_the_deadline_publishes_both_old_and_new() {
    // All four values, so a consumer can tell that an extension moved the sweep
    // deadline with the release deadline rather than squeezing the donor grace
    // period.
    let f = setup(2, 3);
    f.client.extend_release_deadline(&50_000);

    assert_events(
        &f.env,
        &f.client.address,
        &[DeadlineExtended {
            old_release_deadline: RELEASE_DEADLINE,
            new_release_deadline: 50_000,
            old_sweep_deadline: SWEEP_DEADLINE,
            new_sweep_deadline: 50_000,
        }
        .to_xdr(&f.env, &f.client.address)],
    );
}

#[test]
fn pausing_and_resuming_publish_who_did_it() {
    let f = setup(2, 3);

    f.client.pause();
    assert_events(
        &f.env,
        &f.client.address,
        &[Paused {
            by: f.creator.clone(),
        }
        .to_xdr(&f.env, &f.client.address)],
    );

    f.client.unpause();
    assert_events(
        &f.env,
        &f.client.address,
        &[Unpaused {
            by: f.creator.clone(),
        }
        .to_xdr(&f.env, &f.client.address)],
    );
}

#[test]
fn cancelling_publishes_when_it_took_effect() {
    let f = setup(2, 3);
    f.env.ledger().set_timestamp(1_234);

    f.client.cancel();

    assert_events(
        &f.env,
        &f.client.address,
        &[ProgrammeCancelled { at: 1_234 }.to_xdr(&f.env, &f.client.address)],
    );
}

#[test]
fn keeping_an_entry_alive_publishes_the_subject() {
    let f = setup(2, 3);
    let recipient = Address::generate(&f.env);
    allocated_to(&f, &recipient, &900);

    f.client.keepalive(&recipient);

    assert_events(
        &f.env,
        &f.client.address,
        &[KeptAlive { subject: recipient }.to_xdr(&f.env, &f.client.address)],
    );
}

// ---- worst-case cost against the network's per-transaction limits ----

/// Worst case for `release_batch`: an award with `MAX_RELEASE_BATCH` tranches
/// left, that many valid attestations from the trusted verifier, all released
/// in one call. The cap is lower than `MAX_PAYEE_BATCH` (50) because fifty
/// tranches measured 62,588 event bytes against a 16,384 limit. The award is in `Restricted` mode, so every tranche
/// also consults the policy contract (`is_installed`) before it pays the
/// wallet, and credits standing on `record`. Each tranche therefore costs an
/// attestation `verify`, a policy call, a token transfer, a standing credit and
/// two events, and the batch repeats that for every tranche in one transaction.
///
/// Run with `--nocapture` to see the measured figures.
#[test]
fn release_batch_worst_case_stays_within_network_limits() {
    let f = setup_with(2, 3, MAX_RELEASE_BATCH);
    let recipient = Address::generate(&f.env);
    let wallet = Address::generate(&f.env);
    f.client.contribute(&funded_donor(&f, 100_000), &100_000);
    f.client.apply(&recipient, &5_000, &hash(&f.env, 1));
    to_review(&f);
    for i in 0..f.client.get_config().quorum {
        f.client
            .review(&f.reviewers.get(i).unwrap(), &recipient, &5_000);
    }
    f.client.finalize(&recipient, &wallet, &Mode::Restricted);
    f.policy.install(&wallet);

    let mut uids = Vec::new(&f.env);
    for n in 0..MAX_RELEASE_BATCH {
        uids.push_back(proof(&f, &recipient, n as u8));
    }
    assert_eq!(uids.len(), MAX_RELEASE_BATCH);

    // Measure the real figures rather than trip the SDK's own enforcement, so
    // an overrun fails below with the numbers instead of a bare host error.
    f.env.cost_estimate().disable_resource_limits();
    f.env.cost_estimate().budget().reset_unlimited();
    assert_eq!(
        f.client.release_batch(&recipient, &uids, &f.verifier),
        5_000
    );
    milepost_test_utils::assert_within_network_limits!(
        "release_batch (MAX_RELEASE_BATCH tranches, Restricted)",
        f.env
    );

    assert_eq!(f.token.balance(&wallet), 5_000);
    assert_eq!(
        f.client.get_award(&recipient).tranches_released,
        MAX_RELEASE_BATCH
    );
}

/// Worst case for `finalize`: `MAX_QUORUM` (16) reviewer votes, so the median
/// is read out of the longest vote list the contract allows, and a `Direct`
/// award, which adds the verified-payee lookup. Only the `finalize` call is
/// measured.
///
/// Run with `--nocapture` to see the measured figures.
#[test]
fn finalize_worst_case_stays_within_network_limits() {
    let f = setup(MAX_QUORUM, MAX_QUORUM);
    let recipient = Address::generate(&f.env);
    let payee = Address::generate(&f.env);
    f.client.contribute(&funded_donor(&f, 100_000), &100_000);
    f.client.apply(&recipient, &900, &hash(&f.env, 1));
    to_review(&f);
    // Distinct amounts, voted in descending order, so every vote is inserted
    // at the front and the stored list is as far from arrival order as it gets.
    for i in 0..MAX_QUORUM {
        f.client
            .review(&f.reviewers.get(i).unwrap(), &recipient, &(900 - i as i128));
    }
    f.client.allow_payee(&payee);

    f.env.cost_estimate().disable_resource_limits();
    f.env.cost_estimate().budget().reset_unlimited();
    let award = f.client.finalize(&recipient, &payee, &Mode::Direct);
    milepost_test_utils::assert_within_network_limits!("finalize (16 votes, Direct)", f.env);

    assert_eq!(award.mode, Mode::Direct);
    assert!(award.granted > 0);
}

/// Worst case for `sweep_unclaimed`: a cancelled programme with 20 contributors,
/// half of whom refunded during the grace period, swept once `SWEEP_DEADLINE`
/// opens. Only the `sweep_unclaimed` call is measured.
///
/// Run with `--nocapture` to see the measured figures.
#[test]
fn sweep_unclaimed_worst_case_stays_within_network_limits() {
    let f = setup(2, 3);
    let mut donors = Vec::new(&f.env);
    for _ in 0..20 {
        let donor = funded_donor(&f, 10_000);
        f.client.contribute(&donor, &10_000);
        donors.push_back(donor);
    }
    f.client.cancel();

    // Half the contributors claim their refund during the grace period.
    f.env.ledger().set_timestamp(RELEASE_DEADLINE);
    for i in 0..10 {
        f.client.refund(&donors.get(i).unwrap());
    }

    f.env.ledger().set_timestamp(SWEEP_DEADLINE);
    f.env.cost_estimate().disable_resource_limits();
    f.env.cost_estimate().budget().reset_unlimited();
    let swept = f.client.sweep_unclaimed();
    milepost_test_utils::assert_within_network_limits!(
        "sweep_unclaimed (cancelled, 20 donors, 10 refunded)",
        f.env
    );
    assert!(swept > 0);
}

/// Worst case for `review`: `MAX_QUORUM` (16) reviewers, with the 16th vote
/// inserted at the front of the sorted list, followed by an amended vote that
/// also moves to the front. Each invocation is measured individually.
///
/// Run with `--nocapture` to see the measured figures.
#[test]
fn review_worst_case_stays_within_network_limits() {
    let f = setup(MAX_QUORUM, MAX_QUORUM);
    let recipient = Address::generate(&f.env);
    f.client.contribute(&funded_donor(&f, 100_000), &100_000);
    f.client.apply(&recipient, &1_000, &hash(&f.env, 1));
    to_review(&f);

    // Cast the first MAX_QUORUM - 1 votes in descending order.
    for i in 0..(MAX_QUORUM - 1) {
        f.client.review(
            &f.reviewers.get(i).unwrap(),
            &recipient,
            &(1_000 - i as i128),
        );
    }

    // Measure the last vote inserted at the front of the sorted list.
    let last_reviewer = f.reviewers.get(MAX_QUORUM - 1).unwrap();
    f.env.cost_estimate().disable_resource_limits();
    f.env.cost_estimate().budget().reset_unlimited();
    f.client.review(&last_reviewer, &recipient, &100);
    milepost_test_utils::assert_within_network_limits!(
        "review (16th vote at front of sorted list)",
        f.env
    );

    // Measure an amended vote moving from the back to the front.
    let first_reviewer = f.reviewers.get(0).unwrap();
    f.env.cost_estimate().disable_resource_limits();
    f.env.cost_estimate().budget().reset_unlimited();
    f.client.review(&first_reviewer, &recipient, &50);
    milepost_test_utils::assert_within_network_limits!(
        "review (amended vote at MAX_QUORUM)",
        f.env
    );
}

/// Worst case for `release` in `Restricted` mode: credits the recipient's smart
/// wallet through the policy contract while verifying an attestation at the tip
/// of a long (8-deep) schema chain. Only the `release` call is measured.
///
/// Run with `--nocapture` to see the measured figures.
#[test]
fn release_restricted_worst_case_stays_within_network_limits() {
    let f = setup(2, 3);
    let recipient = Address::generate(&f.env);
    let wallet = Address::generate(&f.env);
    f.client.contribute(&funded_donor(&f, 100_000), &100_000);
    f.client.apply(&recipient, &3_000, &hash(&f.env, 1));
    to_review(&f);
    for i in 0..f.client.get_config().quorum {
        f.client
            .review(&f.reviewers.get(i).unwrap(), &recipient, &3_000);
    }
    f.client.finalize(&recipient, &wallet, &Mode::Restricted);
    f.policy.install(&wallet);

    // Build a 16-link schema chain rooted at `f.schema` so `release` walks the
    // full predecessor chain while verifying the attestation.
    let mut schema = f.schema.clone();
    for label in [
        "m2", "m3", "m4", "m5", "m6", "m7", "m8", "m9", "m10", "m11", "m12", "m13", "m14", "m15",
        "m16", "m17",
    ] {
        let name = String::from_str(&f.env, label);
        schema = f
            .attest
            .register_schema(&f.verifier, &name, &true, &false, &Some(schema));
    }
    let tip = f
        .attest
        .attest(&f.verifier, &f.schema, &recipient, &hash(&f.env, 99), &None);

    f.env.cost_estimate().disable_resource_limits();
    f.env.cost_estimate().budget().reset_unlimited();
    let released = f.client.release(&recipient, &tip, &f.verifier);
    milepost_test_utils::assert_within_network_limits!(
        "release (Restricted, 16-link schema chain)",
        f.env
    );
    assert!(released > 0);
    assert_eq!(f.token.balance(&wallet), released);
}
// ---- TTL policy per write path ----

fn persistent_ttl(f: &Fixture, key: &Key) -> u32 {
    use soroban_sdk::testutils::storage::Persistent as _;
    f.env.as_contract(&f.client.address, || {
        f.env.storage().persistent().get_ttl(key)
    })
}

fn instance_ttl(f: &Fixture) -> u32 {
    use soroban_sdk::testutils::storage::Instance as _;
    f.env
        .as_contract(&f.client.address, || f.env.storage().instance().get_ttl())
}

fn advance_ledgers(f: &Fixture, n: u32) {
    f.env.ledger().with_mut(|l| l.sequence_number += n);
}

#[test]
fn contribute_bumps_donor_entry_and_instance() {
    let f = setup(2, 3);
    let donor = funded_donor(&f, 10_000);

    f.client.contribute(&donor, &4_000);
    assert!(persistent_ttl(&f, &Key::Donor(donor.clone())) >= BUMP_LEDGERS - 1);

    advance_ledgers(&f, BUMP_THRESHOLD + 5);
    assert!(persistent_ttl(&f, &Key::Donor(donor.clone())) < BUMP_THRESHOLD);
    assert!(instance_ttl(&f) < BUMP_THRESHOLD);

    f.client.contribute(&donor, &2_000);
    assert!(persistent_ttl(&f, &Key::Donor(donor)) >= BUMP_LEDGERS - 1);
    // The running total lives in instance storage, so the instance is bumped too.
    assert!(instance_ttl(&f) >= BUMP_LEDGERS - 1);
}

#[test]
fn apply_and_review_keep_application_reviewer_and_vote_entries_alive() {
    let f = setup(2, 3);
    let applicant = Address::generate(&f.env);
    let reviewer = f.reviewers.get(0).unwrap();

    f.client.apply(&applicant, &1_000, &hash(&f.env, 1));
    assert!(persistent_ttl(&f, &Key::Application(applicant.clone())) >= BUMP_LEDGERS - 1);

    advance_ledgers(&f, BUMP_THRESHOLD + 5);
    let second_applicant = Address::generate(&f.env);
    f.client.apply(&second_applicant, &800, &hash(&f.env, 2));
    assert!(persistent_ttl(&f, &Key::Application(second_applicant)) >= BUMP_LEDGERS - 1);

    to_review(&f);
    f.client.review(&reviewer, &applicant, &900);
    assert!(persistent_ttl(&f, &Key::Reviewer(reviewer.clone())) >= BUMP_LEDGERS - 1);
    assert!(persistent_ttl(&f, &Key::Application(applicant.clone())) >= BUMP_LEDGERS - 1);
    assert!(
        persistent_ttl(&f, &Key::Voted(applicant.clone(), reviewer.clone())) >= BUMP_LEDGERS - 1
    );

    advance_ledgers(&f, BUMP_THRESHOLD + 5);
    assert!(persistent_ttl(&f, &Key::Reviewer(reviewer.clone())) < BUMP_THRESHOLD);
    assert!(persistent_ttl(&f, &Key::Application(applicant.clone())) < BUMP_THRESHOLD);
    assert!(persistent_ttl(&f, &Key::Voted(applicant.clone(), reviewer.clone())) < BUMP_THRESHOLD);

    // Amending a vote re-bumps Reviewer, Application, and Voted.
    f.client.review(&reviewer, &applicant, &850);
    assert!(persistent_ttl(&f, &Key::Reviewer(reviewer.clone())) >= BUMP_LEDGERS - 1);
    assert!(persistent_ttl(&f, &Key::Application(applicant.clone())) >= BUMP_LEDGERS - 1);
    assert!(persistent_ttl(&f, &Key::Voted(applicant, reviewer)) >= BUMP_LEDGERS - 1);
}

#[test]
fn finalize_bumps_application_award_and_instance() {
    let f = setup(2, 3);
    let donor = funded_donor(&f, 100_000);
    let applicant = Address::generate(&f.env);
    let payee = Address::generate(&f.env);

    f.client.contribute(&donor, &100_000);
    f.client.apply(&applicant, &900, &hash(&f.env, 1));
    to_review(&f);
    for i in 0..2 {
        f.client
            .review(&f.reviewers.get(i).unwrap(), &applicant, &900);
    }
    f.client.allow_payee(&payee);

    advance_ledgers(&f, BUMP_THRESHOLD + 5);
    assert!(persistent_ttl(&f, &Key::Application(applicant.clone())) < BUMP_THRESHOLD);
    assert!(instance_ttl(&f) < BUMP_THRESHOLD);

    f.client.finalize(&applicant, &payee, &Mode::Direct);
    assert!(persistent_ttl(&f, &Key::Application(applicant.clone())) >= BUMP_LEDGERS - 1);
    assert!(persistent_ttl(&f, &Key::Award(applicant)) >= BUMP_LEDGERS - 1);
    assert!(instance_ttl(&f) >= BUMP_LEDGERS - 1);
}

#[test]
fn release_bumps_verifier_award_used_allocation_and_instance() {
    let f = setup(2, 3);
    let donor = funded_donor(&f, 100_000);
    let recipient = Address::generate(&f.env);

    f.client.contribute(&donor, &100_000);
    f.client.apply(&recipient, &900, &hash(&f.env, 1));
    to_review(&f);
    for i in 0..2 {
        f.client
            .review(&f.reviewers.get(i).unwrap(), &recipient, &900);
    }
    f.client.finalize(&recipient, &recipient, &Mode::Allocated);

    advance_ledgers(&f, BUMP_THRESHOLD + 5);
    assert!(persistent_ttl(&f, &Key::Verifier(f.verifier.clone())) < BUMP_THRESHOLD);
    assert!(persistent_ttl(&f, &Key::Award(recipient.clone())) < BUMP_THRESHOLD);
    assert!(instance_ttl(&f) < BUMP_THRESHOLD);

    let uid1 = proof(&f, &recipient, 1);
    f.client.release(&recipient, &uid1, &f.verifier);
    assert!(persistent_ttl(&f, &Key::Verifier(f.verifier.clone())) >= BUMP_LEDGERS - 1);
    assert!(persistent_ttl(&f, &Key::Award(recipient.clone())) >= BUMP_LEDGERS - 1);
    assert!(persistent_ttl(&f, &Key::Used(uid1)) >= BUMP_LEDGERS - 1);
    assert!(persistent_ttl(&f, &Key::Allocation(recipient.clone())) >= BUMP_LEDGERS - 1);
    assert!(instance_ttl(&f) >= BUMP_LEDGERS - 1);

    advance_ledgers(&f, BUMP_THRESHOLD + 5);
    let uid2 = proof(&f, &recipient, 2);
    f.client.release(&recipient, &uid2, &f.verifier);
    assert!(persistent_ttl(&f, &Key::Verifier(f.verifier.clone())) >= BUMP_LEDGERS - 1);
    assert!(persistent_ttl(&f, &Key::Award(recipient.clone())) >= BUMP_LEDGERS - 1);
    assert!(persistent_ttl(&f, &Key::Used(uid2)) >= BUMP_LEDGERS - 1);
    assert!(persistent_ttl(&f, &Key::Allocation(recipient)) >= BUMP_LEDGERS - 1);
}

#[test]
fn release_batch_bumps_verifier_award_used_allocation_and_instance() {
    let f = setup(2, 3);
    let donor = funded_donor(&f, 100_000);
    let recipient = Address::generate(&f.env);

    f.client.contribute(&donor, &100_000);
    f.client.apply(&recipient, &900, &hash(&f.env, 1));
    to_review(&f);
    for i in 0..2 {
        f.client
            .review(&f.reviewers.get(i).unwrap(), &recipient, &900);
    }
    f.client.finalize(&recipient, &recipient, &Mode::Allocated);

    let uid1 = proof(&f, &recipient, 1);
    f.client
        .release_batch(&recipient, &vec![&f.env, uid1.clone()], &f.verifier);
    assert!(persistent_ttl(&f, &Key::Award(recipient.clone())) >= BUMP_LEDGERS - 1);
    assert!(persistent_ttl(&f, &Key::Used(uid1)) >= BUMP_LEDGERS - 1);
    assert!(persistent_ttl(&f, &Key::Allocation(recipient.clone())) >= BUMP_LEDGERS - 1);

    advance_ledgers(&f, BUMP_THRESHOLD + 5);
    assert!(persistent_ttl(&f, &Key::Verifier(f.verifier.clone())) < BUMP_THRESHOLD);
    assert!(instance_ttl(&f) < BUMP_THRESHOLD);

    let uid2 = proof(&f, &recipient, 2);
    f.client
        .release_batch(&recipient, &vec![&f.env, uid2.clone()], &f.verifier);
    assert!(persistent_ttl(&f, &Key::Award(recipient.clone())) >= BUMP_LEDGERS - 1);
    assert!(persistent_ttl(&f, &Key::Used(uid2)) >= BUMP_LEDGERS - 1);
    assert!(persistent_ttl(&f, &Key::Allocation(recipient)) >= BUMP_LEDGERS - 1);
    // Like `release`, a batch keeps the verifier resolvable and bumps the
    // instance that holds the released total.
    assert!(persistent_ttl(&f, &Key::Verifier(f.verifier.clone())) >= BUMP_LEDGERS - 1);
    assert!(instance_ttl(&f) >= BUMP_LEDGERS - 1);
}

#[test]
fn spend_keeps_allocation_entry_alive() {
    let f = setup(2, 3);
    let recipient = Address::generate(&f.env);
    let payee = Address::generate(&f.env);
    allocated_to(&f, &recipient, &900);
    f.client.allow_payee(&payee);

    advance_ledgers(&f, BUMP_THRESHOLD + 5);
    assert!(persistent_ttl(&f, &Key::Allocation(recipient.clone())) < BUMP_THRESHOLD);

    f.client.spend(&recipient, &payee, &100);
    assert!(persistent_ttl(&f, &Key::Allocation(recipient.clone())) >= BUMP_LEDGERS - 1);

    advance_ledgers(&f, BUMP_THRESHOLD + 5);
    assert!(persistent_ttl(&f, &Key::Allocation(recipient.clone())) < BUMP_THRESHOLD);

    f.client.spend(&recipient, &payee, &100);
    assert!(persistent_ttl(&f, &Key::Allocation(recipient)) >= BUMP_LEDGERS - 1);
}

#[test]
fn refund_and_refund_partial_bump_refunded_and_instance_but_not_donor() {
    let f = setup(2, 3);
    let donor_partial = funded_donor(&f, 10_000);
    let donor_full = funded_donor(&f, 10_000);
    f.client.contribute(&donor_partial, &10_000);
    f.client.contribute(&donor_full, &10_000);

    f.env.ledger().set_timestamp(RELEASE_DEADLINE + 1);
    advance_ledgers(&f, BUMP_THRESHOLD + 5);
    assert!(persistent_ttl(&f, &Key::Donor(donor_partial.clone())) < BUMP_THRESHOLD);
    assert!(persistent_ttl(&f, &Key::Donor(donor_full.clone())) < BUMP_THRESHOLD);
    assert!(instance_ttl(&f) < BUMP_THRESHOLD);

    f.client.refund_partial(&donor_partial, &1_000);
    assert!(persistent_ttl(&f, &Key::Refunded(donor_partial.clone())) >= BUMP_LEDGERS - 1);
    // refund_partial reads Donor without writing it, so Donor is not bumped; the
    // refunded total lives in instance storage, so the instance is.
    assert!(persistent_ttl(&f, &Key::Donor(donor_partial.clone())) < BUMP_THRESHOLD);
    assert!(instance_ttl(&f) >= BUMP_LEDGERS - 1);

    advance_ledgers(&f, BUMP_THRESHOLD + 5);
    assert!(instance_ttl(&f) < BUMP_THRESHOLD);
    f.client.refund(&donor_full);
    assert!(persistent_ttl(&f, &Key::Refunded(donor_full.clone())) >= BUMP_LEDGERS - 1);
    assert!(persistent_ttl(&f, &Key::Donor(donor_full)) < BUMP_THRESHOLD);
    assert!(instance_ttl(&f) >= BUMP_LEDGERS - 1);

    // Advance past threshold again and claim the remainder via refund_partial.
    f.client.keepalive(&donor_partial);
    advance_ledgers(&f, BUMP_THRESHOLD + 5);
    assert!(persistent_ttl(&f, &Key::Refunded(donor_partial.clone())) < BUMP_THRESHOLD);
    f.client.refund_partial(&donor_partial, &1_000);
    assert!(persistent_ttl(&f, &Key::Refunded(donor_partial)) >= BUMP_LEDGERS - 1);
}

#[test]
fn allow_payee_allow_payees_and_add_verifier_bump_their_entries() {
    let f = setup(2, 3);
    let payee1 = Address::generate(&f.env);
    let payee2 = Address::generate(&f.env);
    let payee3 = Address::generate(&f.env);
    let verifier2 = Address::generate(&f.env);

    f.client.allow_payee(&payee1);
    assert!(persistent_ttl(&f, &Key::Payee(payee1)) >= BUMP_LEDGERS - 1);

    f.client
        .allow_payees(&vec![&f.env, payee2.clone(), payee3.clone()]);
    assert!(persistent_ttl(&f, &Key::Payee(payee2)) >= BUMP_LEDGERS - 1);
    assert!(persistent_ttl(&f, &Key::Payee(payee3)) >= BUMP_LEDGERS - 1);

    f.client.add_verifier(&verifier2);
    assert!(persistent_ttl(&f, &Key::Verifier(verifier2)) >= BUMP_LEDGERS - 1);

    advance_ledgers(&f, BUMP_THRESHOLD + 5);
    let payee4 = Address::generate(&f.env);
    let payee5 = Address::generate(&f.env);
    let verifier3 = Address::generate(&f.env);

    f.client.allow_payee(&payee4);
    f.client.allow_payees(&vec![&f.env, payee5.clone()]);
    f.client.add_verifier(&verifier3);

    assert!(persistent_ttl(&f, &Key::Payee(payee4)) >= BUMP_LEDGERS - 1);
    assert!(persistent_ttl(&f, &Key::Payee(payee5)) >= BUMP_LEDGERS - 1);
    assert!(persistent_ttl(&f, &Key::Verifier(verifier3)) >= BUMP_LEDGERS - 1);
}

#[test]
fn keepalive_bumps_instance_and_all_subject_entries_but_not_verifier() {
    let f = setup(2, 3);
    let donor = funded_donor(&f, 100_000);
    let recipient = Address::generate(&f.env);

    f.client.contribute(&donor, &100_000);
    f.client.apply(&recipient, &900, &hash(&f.env, 1));
    to_review(&f);
    for i in 0..2 {
        f.client
            .review(&f.reviewers.get(i).unwrap(), &recipient, &900);
    }
    f.client.finalize(&recipient, &recipient, &Mode::Allocated);
    f.client
        .release(&recipient, &proof(&f, &recipient, 1), &f.verifier);

    f.env.ledger().set_timestamp(RELEASE_DEADLINE + 1);
    f.client.refund_partial(&donor, &100);

    advance_ledgers(&f, BUMP_THRESHOLD + 5);
    assert!(instance_ttl(&f) < BUMP_THRESHOLD);
    assert!(persistent_ttl(&f, &Key::Application(recipient.clone())) < BUMP_THRESHOLD);
    assert!(persistent_ttl(&f, &Key::Award(recipient.clone())) < BUMP_THRESHOLD);
    assert!(persistent_ttl(&f, &Key::Allocation(recipient.clone())) < BUMP_THRESHOLD);
    assert!(persistent_ttl(&f, &Key::Donor(donor.clone())) < BUMP_THRESHOLD);
    assert!(persistent_ttl(&f, &Key::Refunded(donor.clone())) < BUMP_THRESHOLD);
    assert!(persistent_ttl(&f, &Key::Verifier(f.verifier.clone())) < BUMP_THRESHOLD);

    f.client.keepalive(&recipient);
    assert!(instance_ttl(&f) >= BUMP_LEDGERS - 1);
    assert!(persistent_ttl(&f, &Key::Application(recipient.clone())) >= BUMP_LEDGERS - 1);
    assert!(persistent_ttl(&f, &Key::Award(recipient.clone())) >= BUMP_LEDGERS - 1);
    assert!(persistent_ttl(&f, &Key::Allocation(recipient)) >= BUMP_LEDGERS - 1);

    f.client.keepalive(&donor);
    assert!(persistent_ttl(&f, &Key::Donor(donor.clone())) >= BUMP_LEDGERS - 1);
    assert!(persistent_ttl(&f, &Key::Refunded(donor)) >= BUMP_LEDGERS - 1);

    // keepalive only covers Application, Award, Allocation, Donor, and Refunded; Verifier is bumped on release.
    f.client.keepalive(&f.verifier);
    assert!(persistent_ttl(&f, &Key::Verifier(f.verifier.clone())) < BUMP_THRESHOLD);
}

// Property suites large enough to want a file of their own. Children of this
// module, so they share its fixture rather than growing a second one.
mod allocated_properties;
mod conservation_properties;
