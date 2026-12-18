//! Property tests for the application lifecycle (#835): `apply`, `withdraw`,
//! `review`, and `finalize` across phase transitions.
//!
//! Random sequences of the four entrypoints plus deadline advances are run
//! against a small set of applicants and reviewers. A plain Rust model predicts
//! every step's exact outcome (including error code), asserts that any refused
//! step leaves contract state completely unchanged, and verifies full agreement
//! between the model and contract after every step.

extern crate std;

use super::*;
use proptest::prelude::*;
use std::vec::Vec as StdVec;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum ApplicantId {
    Alice,
    Bob,
    Carol,
}

impl ApplicantId {
    const ALL: [ApplicantId; 3] = [ApplicantId::Alice, ApplicantId::Bob, ApplicantId::Carol];

    fn idx(self) -> usize {
        match self {
            ApplicantId::Alice => 0,
            ApplicantId::Bob => 1,
            ApplicantId::Carol => 2,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum ReviewerId {
    R0,
    R1,
    R2,
    Outsider,
}

impl ReviewerId {
    const ALL: [ReviewerId; 4] = [
        ReviewerId::R0,
        ReviewerId::R1,
        ReviewerId::R2,
        ReviewerId::Outsider,
    ];

    fn idx(self) -> usize {
        match self {
            ReviewerId::R0 => 0,
            ReviewerId::R1 => 1,
            ReviewerId::R2 => 2,
            ReviewerId::Outsider => 3,
        }
    }

    fn is_authorised(self) -> bool {
        !matches!(self, ReviewerId::Outsider)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum ReqAmount {
    Zero,
    Negative,
    Small,
    Medium,
    Large,
}

impl ReqAmount {
    fn value(self) -> i128 {
        match self {
            ReqAmount::Zero => 0,
            ReqAmount::Negative => -50,
            ReqAmount::Small => 1_000,
            ReqAmount::Medium => 3_000,
            ReqAmount::Large => 8_000,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum VoteAmount {
    Zero,
    Negative,
    Half,
    Full,
    OverRequested,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum FinalizeTarget {
    OpenSelf,
    OpenWrongPayee,
    DirectVerified,
    DirectUnverified,
}

#[derive(Clone, Debug)]
enum Step {
    Apply(ApplicantId, ReqAmount),
    Withdraw(ApplicantId),
    Review(ReviewerId, ApplicantId, VoteAmount),
    Finalize(ApplicantId, FinalizeTarget),
    AdvanceToReview,
    AdvanceToSettled,
}

fn applicant_strategy() -> impl Strategy<Value = ApplicantId> {
    prop::sample::select(ApplicantId::ALL.to_vec())
}

fn reviewer_strategy() -> impl Strategy<Value = ReviewerId> {
    prop::sample::select(ReviewerId::ALL.to_vec())
}

fn req_amount_strategy() -> impl Strategy<Value = ReqAmount> {
    prop_oneof![
        1 => Just(ReqAmount::Zero),
        1 => Just(ReqAmount::Negative),
        3 => Just(ReqAmount::Small),
        3 => Just(ReqAmount::Medium),
        2 => Just(ReqAmount::Large),
    ]
}

fn vote_amount_strategy() -> impl Strategy<Value = VoteAmount> {
    prop_oneof![
        1 => Just(VoteAmount::Zero),
        1 => Just(VoteAmount::Negative),
        4 => Just(VoteAmount::Half),
        4 => Just(VoteAmount::Full),
        1 => Just(VoteAmount::OverRequested),
    ]
}

fn finalize_target_strategy() -> impl Strategy<Value = FinalizeTarget> {
    prop_oneof![
        4 => Just(FinalizeTarget::OpenSelf),
        1 => Just(FinalizeTarget::OpenWrongPayee),
        3 => Just(FinalizeTarget::DirectVerified),
        1 => Just(FinalizeTarget::DirectUnverified),
    ]
}

fn step_strategy() -> impl Strategy<Value = Step> {
    prop_oneof![
        6 => (applicant_strategy(), req_amount_strategy()).prop_map(|(a, r)| Step::Apply(a, r)),
        3 => applicant_strategy().prop_map(Step::Withdraw),
        9 => (reviewer_strategy(), applicant_strategy(), vote_amount_strategy())
            .prop_map(|(r, a, v)| Step::Review(r, a, v)),
        5 => (applicant_strategy(), finalize_target_strategy())
            .prop_map(|(a, t)| Step::Finalize(a, t)),
        2 => Just(Step::AdvanceToReview),
        1 => Just(Step::AdvanceToSettled),
    ]
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct AppModel {
    requested: i128,
    votes: StdVec<i128>,
    by_reviewer: [Option<i128>; 3],
    finalized: bool,
    withdrawn: bool,
    granted: Option<i128>,
}

struct Model {
    phase: Phase,
    quorum: usize,
    available_budget: i128,
    total_granted: i128,
    apps: [Option<AppModel>; 3],
}

impl Model {
    fn new(available_budget: i128) -> Self {
        Self {
            phase: Phase::Open,
            quorum: 2,
            available_budget,
            total_granted: 0,
            apps: [None, None, None],
        }
    }

    fn apply(&mut self, a: ApplicantId, req: ReqAmount) -> Result<(), Error> {
        if self.phase != Phase::Open {
            return Err(Error::WrongPhase);
        }
        let amount = req.value();
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        if self.apps[a.idx()].is_some() {
            return Err(Error::AlreadyApplied);
        }
        self.apps[a.idx()] = Some(AppModel {
            requested: amount,
            votes: StdVec::new(),
            by_reviewer: [None, None, None],
            finalized: false,
            withdrawn: false,
            granted: None,
        });
        Ok(())
    }

    fn withdraw(&mut self, a: ApplicantId) -> Result<(), Error> {
        let app = self.apps[a.idx()]
            .as_mut()
            .ok_or(Error::ApplicationNotFound)?;
        if app.finalized {
            return Err(Error::AlreadyFinalized);
        }
        if app.withdrawn {
            return Err(Error::Withdrawn);
        }
        app.withdrawn = true;
        Ok(())
    }

    fn review(&mut self, r: ReviewerId, a: ApplicantId, v: VoteAmount) -> Result<i128, Error> {
        if self.phase != Phase::Review {
            return Err(Error::WrongPhase);
        }
        if !r.is_authorised() {
            return Err(Error::NotAuthorized);
        }
        let app = self.apps[a.idx()]
            .as_mut()
            .ok_or(Error::ApplicationNotFound)?;
        if app.finalized {
            return Err(Error::AlreadyFinalized);
        }
        if app.withdrawn {
            return Err(Error::Withdrawn);
        }
        let approved = match v {
            VoteAmount::Zero => 0,
            VoteAmount::Negative => -10,
            VoteAmount::Half => (app.requested / 2).max(1),
            VoteAmount::Full => app.requested,
            VoteAmount::OverRequested => app.requested + 1,
        };
        if approved <= 0 {
            return Err(Error::InvalidAmount);
        }
        if approved > app.requested {
            return Err(Error::ExceedsRequested);
        }
        if let Some(old) = app.by_reviewer[r.idx()] {
            if let Some(pos) = app.votes.iter().position(|&x| x == old) {
                app.votes.remove(pos);
            }
        }
        app.votes.push(approved);
        app.votes.sort();
        app.by_reviewer[r.idx()] = Some(approved);
        Ok(approved)
    }

    fn finalize(&mut self, a: ApplicantId, target: FinalizeTarget) -> Result<i128, Error> {
        if self.phase == Phase::Open {
            return Err(Error::WrongPhase);
        }
        let app = self.apps[a.idx()]
            .as_ref()
            .ok_or(Error::ApplicationNotFound)?;
        if app.finalized {
            return Err(Error::AlreadyFinalized);
        }
        if app.withdrawn {
            return Err(Error::Withdrawn);
        }
        if app.votes.len() < self.quorum {
            return Err(Error::QuorumNotReached);
        }
        let granted = app.votes[(self.quorum - 1) / 2];
        match target {
            FinalizeTarget::DirectUnverified => return Err(Error::PayeeNotVerified),
            FinalizeTarget::OpenWrongPayee => return Err(Error::OpenPayeeNotRecipient),
            FinalizeTarget::OpenSelf | FinalizeTarget::DirectVerified => {}
        }
        if self.total_granted + granted > self.available_budget {
            return Err(Error::InsufficientBudget);
        }
        self.total_granted += granted;
        let app_mut = self.apps[a.idx()].as_mut().unwrap();
        app_mut.finalized = true;
        app_mut.granted = Some(granted);
        Ok(granted)
    }
}

type AppSnapshot = (i128, StdVec<i128>, bool, bool);

#[derive(Clone, Debug, PartialEq, Eq)]
struct Snapshot {
    total_granted: i128,
    apps: [Option<AppSnapshot>; 3],
    votes: [[Option<i128>; 3]; 3],
    awards: [Option<i128>; 3],
}

struct World {
    f: Fixture,
    applicants: [Address; 3],
    outsider: Address,
    verified_payee: Address,
    unverified_payee: Address,
}

impl World {
    fn new(contribution: i128) -> (Self, i128) {
        let f = setup(2, 3);
        let donor = funded_donor(&f, contribution);
        f.client.contribute(&donor, &contribution);
        let available = f.client.budget();
        let verified_payee = Address::generate(&f.env);
        let unverified_payee = Address::generate(&f.env);
        f.client.allow_payee(&verified_payee);
        let applicants = [
            Address::generate(&f.env),
            Address::generate(&f.env),
            Address::generate(&f.env),
        ];
        let outsider = Address::generate(&f.env);
        (
            Self {
                f,
                applicants,
                outsider,
                verified_payee,
                unverified_payee,
            },
            available,
        )
    }

    fn applicant(&self, a: ApplicantId) -> &Address {
        &self.applicants[a.idx()]
    }

    fn reviewer(&self, r: ReviewerId) -> Address {
        match r {
            ReviewerId::Outsider => self.outsider.clone(),
            _ => self.f.reviewers.get(r.idx() as u32).unwrap(),
        }
    }

    fn snapshot(&self) -> Snapshot {
        let mut apps = [None, None, None];
        let mut votes = [[None; 3]; 3];
        let mut awards = [None, None, None];
        for a in ApplicantId::ALL {
            let addr = self.applicant(a);
            if let Ok(Ok(app)) = self.f.client.try_get_application(addr) {
                let v: StdVec<i128> = app.votes.iter().collect();
                apps[a.idx()] = Some((app.requested, v, app.finalized, app.withdrawn));
            }
            for (i, slot) in votes[a.idx()].iter_mut().enumerate() {
                let rev = self.f.reviewers.get(i as u32).unwrap();
                *slot = self.f.client.get_vote(addr, &rev);
            }
            if let Ok(Ok(award)) = self.f.client.try_get_award(addr) {
                awards[a.idx()] = Some(award.granted);
            }
        }
        Snapshot {
            total_granted: self.f.client.total_granted(),
            apps,
            votes,
            awards,
        }
    }

    fn assert_matches_model(&self, m: &Model, step: &dyn core::fmt::Debug) {
        assert_eq!(self.f.client.get_phase(), m.phase, "phase after {step:?}");
        assert_eq!(
            self.f.client.total_granted(),
            m.total_granted,
            "total_granted after {step:?}"
        );
        for a in ApplicantId::ALL {
            let addr = self.applicant(a);
            match &m.apps[a.idx()] {
                None => {
                    assert_eq!(
                        self.f.client.try_get_application(addr),
                        Err(Ok(Error::ApplicationNotFound)),
                        "expected no application for {a:?} after {step:?}"
                    );
                }
                Some(expected) => {
                    let actual = self.f.client.get_application(addr);
                    assert_eq!(actual.requested, expected.requested, "requested {a:?}");
                    let actual_votes: StdVec<i128> = actual.votes.iter().collect();
                    assert_eq!(actual_votes, expected.votes, "votes {a:?} after {step:?}");
                    assert_eq!(actual.finalized, expected.finalized, "finalized {a:?}");
                    assert_eq!(actual.withdrawn, expected.withdrawn, "withdrawn {a:?}");
                    for (i, expected_vote) in expected.by_reviewer.iter().enumerate() {
                        let rev = self.f.reviewers.get(i as u32).unwrap();
                        assert_eq!(
                            self.f.client.get_vote(addr, &rev),
                            *expected_vote,
                            "vote {a:?} r{i} after {step:?}"
                        );
                    }
                    match expected.granted {
                        None => assert_eq!(
                            self.f.client.try_get_award(addr),
                            Err(Ok(Error::AwardNotFound)),
                            "unexpected award for {a:?} after {step:?}"
                        ),
                        Some(g) => assert_eq!(
                            self.f.client.get_award(addr).granted,
                            g,
                            "award granted for {a:?} after {step:?}"
                        ),
                    }
                }
            }
        }
    }

    fn run_step(&mut self, step: &Step, m: &mut Model) -> bool {
        match *step {
            Step::AdvanceToReview => {
                if m.phase == Phase::Open {
                    self.f.env.ledger().set_timestamp(APPLY_DEADLINE + 1);
                    m.phase = Phase::Review;
                }
                true
            }
            Step::AdvanceToSettled => {
                if m.phase != Phase::Settled {
                    self.f.env.ledger().set_timestamp(REVIEW_DEADLINE + 1);
                    m.phase = Phase::Settled;
                }
                true
            }
            Step::Apply(a, req) => {
                let expected = m.apply(a, req);
                let actual =
                    self.f
                        .client
                        .try_apply(self.applicant(a), &req.value(), &hash(&self.f.env, 7));
                match (expected, actual) {
                    (Ok(()), Ok(Ok(()))) => true,
                    (Err(e), Err(Ok(got))) => {
                        assert_eq!(got, e, "apply error mismatch on {step:?}");
                        false
                    }
                    (exp, got) => {
                        panic!("apply mismatch on {step:?}: expected {exp:?}, got {got:?}")
                    }
                }
            }
            Step::Withdraw(a) => {
                let expected = m.withdraw(a);
                let actual = self.f.client.try_withdraw(self.applicant(a));
                match (expected, actual) {
                    (Ok(()), Ok(Ok(()))) => true,
                    (Err(e), Err(Ok(got))) => {
                        assert_eq!(got, e, "withdraw error mismatch on {step:?}");
                        false
                    }
                    (exp, got) => {
                        panic!("withdraw mismatch on {step:?}: expected {exp:?}, got {got:?}")
                    }
                }
            }
            Step::Review(r, a, v) => {
                let requested = m.apps[a.idx()].as_ref().map_or(1_000, |app| app.requested);
                let vote_val = match v {
                    VoteAmount::Zero => 0,
                    VoteAmount::Negative => -10,
                    VoteAmount::Half => (requested / 2).max(1),
                    VoteAmount::Full => requested,
                    VoteAmount::OverRequested => requested + 1,
                };
                let expected = m.review(r, a, v);
                let actual =
                    self.f
                        .client
                        .try_review(&self.reviewer(r), self.applicant(a), &vote_val);
                match (expected, actual) {
                    (Ok(_), Ok(Ok(()))) => true,
                    (Err(e), Err(Ok(got))) => {
                        assert_eq!(got, e, "review error mismatch on {step:?}");
                        false
                    }
                    (exp, got) => {
                        panic!("review mismatch on {step:?}: expected {exp:?}, got {got:?}")
                    }
                }
            }
            Step::Finalize(a, target) => {
                let (payee, mode) = match target {
                    FinalizeTarget::OpenSelf => (self.applicant(a).clone(), Mode::Open),
                    FinalizeTarget::OpenWrongPayee => (self.verified_payee.clone(), Mode::Open),
                    FinalizeTarget::DirectVerified => (self.verified_payee.clone(), Mode::Direct),
                    FinalizeTarget::DirectUnverified => {
                        (self.unverified_payee.clone(), Mode::Direct)
                    }
                };
                let expected = m.finalize(a, target);
                let actual = self.f.client.try_finalize(self.applicant(a), &payee, &mode);
                match (expected, actual) {
                    (Ok(granted), Ok(Ok(award))) => {
                        assert_eq!(award.granted, granted, "granted mismatch on {step:?}");
                        true
                    }
                    (Err(e), Err(Ok(got))) => {
                        assert_eq!(got, e, "finalize error mismatch on {step:?}");
                        false
                    }
                    (exp, got) => {
                        panic!("finalize mismatch on {step:?}: expected {exp:?}, got {got:?}")
                    }
                }
            }
        }
    }
}

fn run(contribution: i128, steps: &[Step]) {
    let (mut w, available) = World::new(contribution);
    let mut m = Model::new(available);
    w.assert_matches_model(&m, &"setup");

    for step in steps {
        let before = w.snapshot();
        let accepted = w.run_step(step, &mut m);
        if !accepted {
            assert_eq!(w.snapshot(), before, "refused {step:?} changed state");
        }
        w.assert_matches_model(&m, step);
    }
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(256))]

    #[test]
    fn application_lifecycle_matches_model(
        contribution in 2_000i128..=15_000,
        steps in prop::collection::vec(step_strategy(), 1..=35),
    ) {
        run(contribution, &steps);
    }
}
