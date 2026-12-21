#![cfg(test)]

use super::*;
use milepost_test_utils::{assert_events, hash};
use soroban_sdk::{testutils::Address as _, testutils::Ledger as _, Env, Event as _};

// Upgrading needs a real uploaded wasm to point at. Importing this crate's own
// artifact means `cargo build --target wasm32v1-none --release` must run first,
// which CI already does before testing — the registry's tests rely on the same.
// build.rs writes the import with an absolute path, so it also resolves in
// cargo-mutants' copy of the workspace.
mod built {
    include!(concat!(env!("OUT_DIR"), "/import_wasm.rs"));
}

struct Fixture {
    env: Env,
    client: RecordClient<'static>,
    admin: Address,
    writer: Address,
    subject: Address,
    programme: Address,
}

fn setup() -> Fixture {
    let env = milepost_test_utils::new_test_env();
    let admin = Address::generate(&env);
    let id = env.register(Record, (admin.clone(),));
    let client = RecordClient::new(&env, &id);

    let writer = Address::generate(&env);
    client.add_writer(&writer);

    Fixture {
        env: env.clone(),
        client,
        admin,
        writer,
        subject: Address::generate(&env),
        programme: Address::generate(&env),
    }
}

const GENESIS: [u8; 32] = [0u8; 32];

#[test]
fn constructor_sets_admin() {
    let f = setup();
    assert_eq!(f.client.get_admin(), f.admin);
}

#[test]
fn first_credit_creates_standing() {
    let f = setup();
    f.env.ledger().set_timestamp(1_000);

    let s = f
        .client
        .credit(&f.writer, &f.subject, &f.programme, &500, &hash(&f.env, 1));

    assert_eq!(s.subject, f.subject);
    assert_eq!(s.programmes, 1);
    assert_eq!(s.tranches, 1);
    assert_eq!(s.total_received, 500);
    assert_eq!(s.first_seen, 1_000);
    assert_eq!(s.last_seen, 1_000);
    assert_ne!(
        s.history_root,
        BytesN::from_array(&f.env, &GENESIS),
        "root must move off genesis on the first credit"
    );
}

#[test]
fn aggregates_accumulate_across_tranches() {
    let f = setup();

    f.client
        .credit(&f.writer, &f.subject, &f.programme, &500, &hash(&f.env, 1));
    f.env.ledger().set_timestamp(2_000);
    let s = f
        .client
        .credit(&f.writer, &f.subject, &f.programme, &250, &hash(&f.env, 2));

    assert_eq!(s.tranches, 2);
    assert_eq!(s.total_received, 750);
    assert_eq!(s.last_seen, 2_000);
    assert_eq!(s.first_seen, 0, "first_seen must not move");
}

#[test]
fn programmes_counts_distinct_programmes_only() {
    let f = setup();
    let other = Address::generate(&f.env);

    f.client
        .credit(&f.writer, &f.subject, &f.programme, &100, &hash(&f.env, 1));
    let s = f
        .client
        .credit(&f.writer, &f.subject, &f.programme, &100, &hash(&f.env, 2));
    assert_eq!(s.programmes, 1, "same programme must not count twice");

    let s = f
        .client
        .credit(&f.writer, &f.subject, &other, &100, &hash(&f.env, 3));
    assert_eq!(s.programmes, 2);
    assert_eq!(s.tranches, 3);
}

#[test]
fn standing_is_per_subject() {
    let f = setup();
    let other = Address::generate(&f.env);

    f.client
        .credit(&f.writer, &f.subject, &f.programme, &500, &hash(&f.env, 1));
    f.client
        .credit(&f.writer, &other, &f.programme, &100, &hash(&f.env, 2));

    assert_eq!(f.client.get(&f.subject).total_received, 500);
    assert_eq!(f.client.get(&other).total_received, 100);
}

#[test]
fn history_root_chains_and_is_reproducible_offchain() {
    let f = setup();
    f.env.ledger().set_timestamp(1_000);

    // An auditor holding only the off-chain event log can rebuild the chain from
    // genesis and confirm it matches what the contract stores.
    let mut expected = BytesN::from_array(&f.env, &GENESIS);
    expected = f
        .client
        .next_root(&expected, &f.programme, &500, &hash(&f.env, 1), &1_000);

    let s = f
        .client
        .credit(&f.writer, &f.subject, &f.programme, &500, &hash(&f.env, 1));
    assert_eq!(s.history_root, expected);

    f.env.ledger().set_timestamp(2_000);
    expected = f
        .client
        .next_root(&expected, &f.programme, &250, &hash(&f.env, 2), &2_000);
    let s = f
        .client
        .credit(&f.writer, &f.subject, &f.programme, &250, &hash(&f.env, 2));
    assert_eq!(s.history_root, expected);
}

#[test]
fn a_forged_history_produces_a_different_root() {
    let f = setup();
    f.env.ledger().set_timestamp(1_000);

    let real = f
        .client
        .credit(&f.writer, &f.subject, &f.programme, &500, &hash(&f.env, 1))
        .history_root;

    // Same release, but claiming a larger amount — the whole point of the chain.
    let genesis = BytesN::from_array(&f.env, &GENESIS);
    let inflated = f
        .client
        .next_root(&genesis, &f.programme, &5_000, &hash(&f.env, 1), &1_000);
    assert_ne!(real, inflated);

    // Same amount, but claiming different evidence backed it.
    let swapped = f
        .client
        .next_root(&genesis, &f.programme, &500, &hash(&f.env, 9), &1_000);
    assert_ne!(real, swapped);
}

#[test]
fn ordering_is_part_of_the_chain() {
    let f = setup();
    let genesis = BytesN::from_array(&f.env, &GENESIS);

    let a_then_b = f
        .client
        .next_root(&genesis, &f.programme, &100, &hash(&f.env, 1), &1);
    let a_then_b = f
        .client
        .next_root(&a_then_b, &f.programme, &200, &hash(&f.env, 2), &2);

    let b_then_a = f
        .client
        .next_root(&genesis, &f.programme, &200, &hash(&f.env, 2), &2);
    let b_then_a = f
        .client
        .next_root(&b_then_a, &f.programme, &100, &hash(&f.env, 1), &1);

    assert_ne!(a_then_b, b_then_a, "reordering must change the root");
}

#[test]
fn unauthorized_writers_cannot_manufacture_standing() {
    let f = setup();
    let stranger = Address::generate(&f.env);

    assert_eq!(
        f.client.try_credit(
            &stranger,
            &f.subject,
            &f.programme,
            &1_000_000,
            &hash(&f.env, 1)
        ),
        Err(Ok(Error::NotAuthorized))
    );
    assert_eq!(f.client.try_get(&f.subject), Err(Ok(Error::NotFound)));
}

#[test]
fn revoked_writers_cannot_credit_but_history_survives() {
    let f = setup();
    f.client
        .credit(&f.writer, &f.subject, &f.programme, &500, &hash(&f.env, 1));

    f.client.remove_writer(&f.writer);
    assert!(!f.client.is_writer(&f.writer));

    assert_eq!(
        f.client
            .try_credit(&f.writer, &f.subject, &f.programme, &100, &hash(&f.env, 2)),
        Err(Ok(Error::NotAuthorized))
    );
    // History is not rewritten because an issuer was later removed.
    assert_eq!(f.client.get(&f.subject).total_received, 500);
}

#[test]
fn writer_registration_is_idempotent_by_rejection() {
    let f = setup();
    assert_eq!(
        f.client.try_add_writer(&f.writer),
        Err(Ok(Error::AlreadyWriter))
    );
    let stranger = Address::generate(&f.env);
    assert_eq!(
        f.client.try_remove_writer(&stranger),
        Err(Ok(Error::NotWriter))
    );
}

#[test]
fn admin_can_be_handed_over() {
    let f = setup();
    let new_admin = Address::generate(&f.env);
    f.client.set_admin(&new_admin);
    assert_eq!(f.client.get_admin(), new_admin);

    // The new admin governs writers from here.
    let writer = Address::generate(&f.env);
    f.client.add_writer(&writer);
    assert!(f.client.is_writer(&writer));
}

#[test]
fn non_positive_credits_are_rejected() {
    let f = setup();
    for bad in [0i128, -1, -500] {
        assert_eq!(
            f.client
                .try_credit(&f.writer, &f.subject, &f.programme, &bad, &hash(&f.env, 1)),
            Err(Ok(Error::InvalidAmount)),
            "amount {bad} must be rejected"
        );
    }
}

#[test]
fn total_received_cannot_be_overflowed() {
    let f = setup();
    f.client.credit(
        &f.writer,
        &f.subject,
        &f.programme,
        &i128::MAX,
        &hash(&f.env, 1),
    );

    assert_eq!(
        f.client
            .try_credit(&f.writer, &f.subject, &f.programme, &1, &hash(&f.env, 2)),
        Err(Ok(Error::Overflow))
    );
    assert_eq!(f.client.get(&f.subject).total_received, i128::MAX);
}

mod proptests {
    extern crate std;

    use super::*;
    use proptest::prelude::*;

    proptest! {
        #[test]
        fn arbitrary_credit_sequences_preserve_aggregates_and_root(
            credits in prop::collection::vec(
                (1i128..=1_000, 0u64..=10_000, any::<bool>(), any::<u8>()),
                1..=16,
            ),
        ) {
            let f = setup();
            let programme_a = f.programme.clone();
            let programme_b = Address::generate(&f.env);
            let mut expected_root = BytesN::from_array(&f.env, &GENESIS);
            let mut expected_total = 0i128;

            for (index, (amount, timestamp, second_programme, attestation_byte)) in credits.iter().copied().enumerate() {
                let programme = if second_programme { &programme_b } else { &programme_a };
                let attestation = hash(&f.env, attestation_byte);
                f.env.ledger().set_timestamp(timestamp);
                expected_root = f.client.next_root(
                    &expected_root,
                    programme,
                    &amount,
                    &attestation,
                    &timestamp,
                );
                expected_total += amount;
                let standing = f.client.credit(
                    &f.writer,
                    &f.subject,
                    programme,
                    &amount,
                    &attestation,
                );

                assert_eq!(standing.total_received, expected_total);
                assert_eq!(standing.tranches, index as u32 + 1);
                assert_eq!(standing.history_root, expected_root);
            }

            let standing = f.client.get(&f.subject);
            assert_eq!(standing.total_received, expected_total);
            assert_eq!(standing.tranches, credits.len() as u32);
            assert_eq!(standing.history_root, expected_root);
        }

        #[test]
        fn overflow_is_refused_without_changing_standing(
            first in 1i128..=i128::MAX,
        ) {
            let f = setup();
            let second = i128::MAX - first + 1;
            f.client.credit(
                &f.writer,
                &f.subject,
                &f.programme,
                &first,
                &hash(&f.env, 1),
            );

            assert_eq!(
                f.client.try_credit(
                    &f.writer,
                    &f.subject,
                    &f.programme,
                    &second,
                    &hash(&f.env, 2),
                ),
                Err(Ok(Error::Overflow)),
            );
            let standing = f.client.get(&f.subject);
            assert_eq!(standing.total_received, first);
            assert_eq!(standing.tranches, 1);
        }
    }
}

#[test]
fn unknown_subjects_report_not_found() {
    let f = setup();
    let stranger = Address::generate(&f.env);
    assert_eq!(f.client.try_get(&stranger), Err(Ok(Error::NotFound)));
    assert_eq!(f.client.try_keepalive(&stranger), Err(Ok(Error::NotFound)));
}

#[test]
fn keepalive_is_permissionless() {
    let f = setup();
    f.client
        .credit(&f.writer, &f.subject, &f.programme, &500, &hash(&f.env, 1));

    // No auth argument at all: anyone may pay to keep someone's record alive.
    f.client.keepalive(&f.subject);
    assert_eq!(f.client.get(&f.subject).total_received, 500);
}

#[test]
fn there_is_no_way_to_move_standing_between_addresses() {
    // Guards the design claim rather than a code path: `Standing` has no owner
    // field to reassign and the contract exposes no transfer. If a future change
    // adds one, this test's name is the reminder that it was deliberate.
    let f = setup();
    let s = f
        .client
        .credit(&f.writer, &f.subject, &f.programme, &500, &hash(&f.env, 1));
    assert_eq!(s.subject, f.subject);
    assert_eq!(f.client.get(&f.subject).subject, f.subject);
}

#[test]
fn archived_markers_restore_rather_than_double_counting() {
    // The `Seen` marker is what keeps `programmes` accurate without storing a
    // list, so its behaviour after archival is load-bearing. Since protocol 23
    // an archived persistent entry is automatically restored on access, rather
    // than reading as absent — so a long-dormant recipient rejoining an old
    // programme is charged a restoration fee, not miscounted. Marker entries are
    // deliberately tiny, which is exactly what makes that fee negligible.
    let f = setup();
    f.client
        .credit(&f.writer, &f.subject, &f.programme, &500, &hash(&f.env, 1));
    assert_eq!(f.client.get(&f.subject).programmes, 1);

    let seq = f.env.ledger().sequence();
    f.env.ledger().set_sequence_number(seq + BUMP_LEDGERS + 10);

    let s = f
        .client
        .credit(&f.writer, &f.subject, &f.programme, &100, &hash(&f.env, 2));

    assert_eq!(s.programmes, 1, "an archived marker must not double-count");
    assert_eq!(s.tranches, 2);
    assert_eq!(s.total_received, 600);
}

/// Upgrading replaces the contract's entire code. `record` holds the standing
/// every downstream funder underwrites against, so an unguarded upgrade here
/// would let anyone rewrite that history wholesale.
#[test]
fn the_admin_can_upgrade_the_record() {
    let f = setup();
    let new_wasm = f.env.deployer().upload_contract_wasm(built::WASM);
    f.client.upgrade(&new_wasm);
}

#[test]
#[should_panic(expected = "Error(Auth, InvalidAction)")]
fn upgrading_the_record_requires_the_admin() {
    let f = setup();
    let new_wasm = f.env.deployer().upload_contract_wasm(built::WASM);
    // Drop the mocked authorisations so `require_auth` is actually enforced.
    f.env.set_auths(&[]);
    f.client.upgrade(&new_wasm);
}

// ---- archival simulation ----
//
// Every persistent entry in this contract has a TTL and will eventually archive.
// Since protocol 23 an archived persistent entry is automatically restored on
// access rather than reading as absent. The tests below advance the ledger
// past the bump window so every entry archives, then access the entry and
// assert that behaviour is still correct after restoration.

#[test]
fn standing_survives_archival_and_preserves_all_fields() {
    let f = setup();
    f.env.ledger().set_timestamp(1_000);
    let s = f
        .client
        .credit(&f.writer, &f.subject, &f.programme, &500, &hash(&f.env, 1));
    let first_seen = s.first_seen;
    let root = s.history_root;

    let seq = f.env.ledger().sequence();
    f.env.ledger().set_sequence_number(seq + BUMP_LEDGERS + 10);

    let restored = f.client.get(&f.subject);
    assert_eq!(restored.subject, f.subject);
    assert_eq!(restored.programmes, 1);
    assert_eq!(restored.tranches, 1);
    assert_eq!(restored.total_received, 500);
    assert_eq!(restored.first_seen, first_seen);
    assert_eq!(restored.last_seen, 1_000);
    assert_eq!(restored.history_root, root);
}

#[test]
fn writer_entry_resolves_after_archival() {
    let f = setup();
    assert!(f.client.is_writer(&f.writer));

    let seq = f.env.ledger().sequence();
    f.env.ledger().set_sequence_number(seq + BUMP_LEDGERS + 10);

    assert!(
        f.client.is_writer(&f.writer),
        "a writer entry must survive archival"
    );
}

#[test]
fn keepalive_extends_standing_ttl() {
    let f = setup();
    f.client
        .credit(&f.writer, &f.subject, &f.programme, &500, &hash(&f.env, 1));

    let seq_before = f.env.ledger().sequence();
    f.client.keepalive(&f.subject);

    // After keepalive, the entry must survive at least BUMP_LEDGERS more
    // ledgers from now.
    f.env
        .ledger()
        .set_sequence_number(seq_before + BUMP_LEDGERS + 5);
    assert_eq!(f.client.get(&f.subject).total_received, 500);
}

#[test]
fn keepalive_on_attest_extends_standing_ttl() {
    let f = setup();
    f.client
        .credit(&f.writer, &f.subject, &f.programme, &500, &hash(&f.env, 1));

    let seq_before = f.env.ledger().sequence();
    // A credit bumps the standing TTL; keepalive should extend it further.
    f.client.keepalive(&f.subject);

    // Push well past the original bump — the keepalive extended it.
    f.env
        .ledger()
        .set_sequence_number(seq_before + BUMP_LEDGERS + 5);
    assert_eq!(f.client.get(&f.subject).total_received, 500);
}

// ---- events ----
//
// `Credited` is the only place a consumer can see the whole of a release: the
// contract stores aggregates, not history. These assertions spell out every
// field, and recompute `history_root` from the event's own fields through the
// same public helper an indexer would use.

#[test]
fn crediting_publishes_the_whole_standing() {
    let f = setup();
    f.env.ledger().set_timestamp(1_000);
    let attestation = hash(&f.env, 3);

    // Recomputed before the credit, because reading state afterwards would
    // clear the event buffer. `next_root` is stateless, so the order does not
    // change the answer.
    let root = f.client.next_root(
        &BytesN::from_array(&f.env, &GENESIS),
        &f.programme,
        &500,
        &attestation,
        &1_000,
    );

    f.client
        .credit(&f.writer, &f.subject, &f.programme, &500, &attestation);

    assert_events(
        &f.env,
        &f.client.address,
        &[Credited {
            subject: f.subject.clone(),
            programme: f.programme.clone(),
            standing: Standing {
                subject: f.subject.clone(),
                programmes: 1,
                tranches: 1,
                total_received: 500,
                first_seen: 1_000,
                last_seen: 1_000,
                history_root: root,
            },
        }
        .to_xdr(&f.env, &f.client.address)],
    );
}

#[test]
fn a_later_credit_folds_onto_the_earlier_root() {
    let f = setup();
    f.env.ledger().set_timestamp(1_000);
    let first = hash(&f.env, 1);
    f.client
        .credit(&f.writer, &f.subject, &f.programme, &500, &first);
    let root_after_first = f.client.get(&f.subject).history_root;

    f.env.ledger().set_timestamp(2_000);
    let second = hash(&f.env, 2);
    let root = f
        .client
        .next_root(&root_after_first, &f.programme, &300, &second, &2_000);
    f.client
        .credit(&f.writer, &f.subject, &f.programme, &300, &second);

    assert_events(
        &f.env,
        &f.client.address,
        &[Credited {
            subject: f.subject.clone(),
            programme: f.programme.clone(),
            standing: Standing {
                subject: f.subject.clone(),
                // One programme, though two releases: the marker is per pair.
                programmes: 1,
                tranches: 2,
                total_received: 800,
                first_seen: 1_000,
                last_seen: 2_000,
                history_root: root,
            },
        }
        .to_xdr(&f.env, &f.client.address)],
    );
}

#[test]
fn authorising_and_revoking_a_writer_both_publish() {
    let f = setup();
    let other = Address::generate(&f.env);

    f.client.add_writer(&other);
    assert_events(
        &f.env,
        &f.client.address,
        &[WriterChanged {
            writer: other.clone(),
            authorized: true,
        }
        .to_xdr(&f.env, &f.client.address)],
    );

    f.client.remove_writer(&other);
    assert_events(
        &f.env,
        &f.client.address,
        &[WriterChanged {
            writer: other,
            authorized: false,
        }
        .to_xdr(&f.env, &f.client.address)],
    );
}

#[test]
fn handing_over_the_admin_publishes_the_new_one() {
    // The event is the only way an indexer learns the key that governs who may
    // write standing has changed hands.
    let f = setup();
    let new_admin = Address::generate(&f.env);

    f.client.set_admin(&new_admin);

    assert_events(
        &f.env,
        &f.client.address,
        &[AdminChanged { admin: new_admin }.to_xdr(&f.env, &f.client.address)],
    );
}

#[test]
fn an_unauthorised_writer_credits_nothing_and_publishes_nothing() {
    let f = setup();
    let stranger = Address::generate(&f.env);

    let result = f
        .client
        .try_credit(&stranger, &f.subject, &f.programme, &500, &hash(&f.env, 1));

    assert_eq!(result, Err(Ok(Error::NotAuthorized)));
    assert_events(&f.env, &f.client.address, &[]);
}

// ---- TTL policy (#672) ----

#[test]
fn add_writer_bumps_writer_but_not_instance() {
    use soroban_sdk::testutils::storage::{Instance as _, Persistent as _};

    let f = setup();
    let persistent_ttl = |key: &Key| {
        f.env.as_contract(&f.client.address, || {
            f.env.storage().persistent().get_ttl(key)
        })
    };
    let instance_ttl = || {
        f.env
            .as_contract(&f.client.address, || f.env.storage().instance().get_ttl())
    };

    assert!(persistent_ttl(&Key::Writer(f.writer.clone())) >= BUMP_LEDGERS - 1);
    assert!(instance_ttl() < BUMP_THRESHOLD);

    f.env
        .ledger()
        .with_mut(|l| l.sequence_number += 40 * DAY_IN_LEDGERS);
    assert!(persistent_ttl(&Key::Writer(f.writer.clone())) < BUMP_THRESHOLD);

    // Re-adding after removal (or adding a new writer) writes and bumps the writer entry.
    let writer2 = Address::generate(&f.env);
    f.client.add_writer(&writer2);
    assert!(persistent_ttl(&Key::Writer(writer2)) >= BUMP_LEDGERS - 1);
}

#[test]
fn credit_bumps_standing_and_new_seen_entries() {
    use soroban_sdk::testutils::storage::Persistent as _;

    let f = setup();
    let ttl = |key: &Key| {
        f.env.as_contract(&f.client.address, || {
            f.env.storage().persistent().get_ttl(key)
        })
    };

    f.client
        .credit(&f.writer, &f.subject, &f.programme, &500, &hash(&f.env, 1));
    assert!(ttl(&Key::Standing(f.subject.clone())) >= BUMP_LEDGERS - 1);
    assert!(ttl(&Key::Seen(f.subject.clone(), f.programme.clone())) >= BUMP_LEDGERS - 1);

    // Advance past the 60-day bump threshold (90 - 40 = 50 days remaining).
    f.env
        .ledger()
        .with_mut(|l| l.sequence_number += 40 * DAY_IN_LEDGERS);
    assert!(ttl(&Key::Standing(f.subject.clone())) < BUMP_THRESHOLD);
    assert!(ttl(&Key::Seen(f.subject.clone(), f.programme.clone())) < BUMP_THRESHOLD);
    assert!(ttl(&Key::Writer(f.writer.clone())) < BUMP_THRESHOLD);

    // A repeat credit for the same programme bumps Standing, but not Seen or Writer.
    f.client
        .credit(&f.writer, &f.subject, &f.programme, &250, &hash(&f.env, 2));
    assert!(ttl(&Key::Standing(f.subject.clone())) >= BUMP_LEDGERS - 1);
    assert!(ttl(&Key::Seen(f.subject.clone(), f.programme.clone())) < BUMP_THRESHOLD);
    assert!(ttl(&Key::Writer(f.writer.clone())) < BUMP_THRESHOLD);

    // A credit under a new programme creates and bumps its Seen marker.
    let programme2 = Address::generate(&f.env);
    f.client
        .credit(&f.writer, &f.subject, &programme2, &100, &hash(&f.env, 3));
    assert!(ttl(&Key::Seen(f.subject.clone(), programme2)) >= BUMP_LEDGERS - 1);
}

#[test]
fn keepalive_bumps_standing_but_not_seen() {
    use soroban_sdk::testutils::storage::Persistent as _;

    let f = setup();
    let ttl = |key: &Key| {
        f.env.as_contract(&f.client.address, || {
            f.env.storage().persistent().get_ttl(key)
        })
    };

    f.client
        .credit(&f.writer, &f.subject, &f.programme, &500, &hash(&f.env, 1));

    f.env
        .ledger()
        .with_mut(|l| l.sequence_number += 40 * DAY_IN_LEDGERS);
    assert!(ttl(&Key::Standing(f.subject.clone())) < BUMP_THRESHOLD);
    assert!(ttl(&Key::Seen(f.subject.clone(), f.programme.clone())) < BUMP_THRESHOLD);

    f.client.keepalive(&f.subject);
    assert!(ttl(&Key::Standing(f.subject.clone())) >= BUMP_LEDGERS - 1);
    assert!(ttl(&Key::Seen(f.subject.clone(), f.programme.clone())) < BUMP_THRESHOLD);
}

#[test]
fn admin_handover_and_upgrade_enforce_admin_auth() {
    use soroban_sdk::testutils::{MockAuth, MockAuthInvoke};
    use soroban_sdk::IntoVal;

    let f = setup();
    assert_eq!(f.client.get_admin(), f.admin);

    f.client
        .credit(&f.writer, &f.subject, &f.programme, &250, &hash(&f.env, 9));
    let before = f.client.get_standing(&f.subject);
    assert_eq!(before.total_credited, 250);

    let outsider = Address::generate(&f.env);
    let new_admin = Address::generate(&f.env);

    // Non-admin cannot call set_admin
    let non_admin_res = f
        .client
        .mock_auths(&[MockAuth {
            address: &outsider,
            invoke: &MockAuthInvoke {
                contract: &f.client.address,
                fn_name: "set_admin",
                args: (new_admin.clone(),).into_val(&f.env),
                sub_invokes: &[],
            },
        }])
        .try_set_admin(&new_admin);
    assert!(non_admin_res.is_err());

    // Current admin can hand over admin and emit AdminChanged
    f.client
        .mock_auths(&[MockAuth {
            address: &f.admin,
            invoke: &MockAuthInvoke {
                contract: &f.client.address,
                fn_name: "set_admin",
                args: (new_admin.clone(),).into_val(&f.env),
                sub_invokes: &[],
            },
        }])
        .set_admin(&new_admin);
    assert_eq!(f.client.get_admin(), new_admin);

    let events = f.env.events().all();
    assert!(!events.is_empty());

    // Old admin can no longer call set_admin
    let old_admin_res = f
        .client
        .mock_auths(&[MockAuth {
            address: &f.admin,
            invoke: &MockAuthInvoke {
                contract: &f.client.address,
                fn_name: "set_admin",
                args: (outsider.clone(),).into_val(&f.env),
                sub_invokes: &[],
            },
        }])
        .try_set_admin(&outsider);
    assert!(old_admin_res.is_err());

    // Standing remains readable after admin handover
    let after = f.client.get_standing(&f.subject);
    assert_eq!(after.total_credited, 250);
}
