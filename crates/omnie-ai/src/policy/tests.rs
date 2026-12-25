//! The disclosure rules, checked on every figure source and missing reason, in every slot, for every kind of
//! row, for both audiences and both settings of the switch. All names and figures are invented.

use omnie_core::Amount;
use omnie_core::overview::{EconomicRef, Plan, PlanProblem, Unknown};
use proptest::prelude::*;

use super::*;
use crate::provider::{Kind, ProviderConfig};

const SLOTS: [Slot; 6] = [
    Slot::Revenue,
    Slot::CostBudget,
    Slot::CostToDate,
    Slot::Invoiced,
    Slot::LeftToInvoice,
    Slot::BudgetLeft,
];

const SOURCES: [Source; 3] = [Source::Budgetark, Source::Economic, Source::Calculated];
const REASONS: [Missing; 7] = [
    Missing::NotProvided,
    Missing::NoBudgetark,
    Missing::CurrencyMismatch,
    Missing::SheetError,
    Missing::Incomplete,
    Missing::Overflow,
    Missing::NotRead,
];

fn a(text: &str) -> Amount {
    Amount::parse(text).unwrap()
}

/// Every state a figure can have: each source, and each missing reason.
fn every_figure() -> Vec<Figure> {
    let known = SOURCES.iter().map(|&source| Figure::Known {
        amount: a("1234.5"),
        source,
    });
    let missing = REASONS.iter().map(|&reason| Figure::Missing { reason });
    known.chain(missing).collect()
}

fn plan() -> Plan {
    Plan {
        number: "4021".into(),
        name: "Skolebyggeri Nord".into(),
        file: "4021 Skolebyggeri Nord.xlsx".into(),
        revenue: Some(a("2500000")),
        revenue_unknown: Default::default(),
        cost_budget_unknown: Default::default(),
        cost_to_date_unknown: Default::default(),
        invoiced_to_date_unknown: Default::default(),
        cost_budget: Some(a("2100000")),
        cost_budget_project: Some(a("2100000")),
        unsigned: Default::default(),
        cost_to_date: Some(a("900000")),
        invoiced_to_date: None,
        needs_attention: true,
        problems: Vec::new(),
        more_problems: 0,
        finances: Default::default(),
        payment_plan: None,
        hours: None,
        offer: None,
        change_orders: None,
    }
}

fn economic() -> EconomicRef {
    EconomicRef {
        connection_id: "e-conomic-1".into(),
        connection_name: "Fortrolig Byg ApS".into(),
        source_project_id: "7731".into(),
        number: "E-4711".into(),
        name: "Hemmeligt Navn".into(),
        closed: true,
        by_number: false,
    }
}

fn row(plan: Option<Plan>, economic: Option<EconomicRef>, figure: Figure) -> ProjectRow {
    let (number, name) = match (&plan, &economic) {
        (Some(p), _) => (p.number.clone(), p.name.clone()),
        (None, Some(e)) => (e.number.clone(), e.name.clone()),
        (None, None) => (String::new(), String::new()),
    };
    ProjectRow {
        key: "test".into(),
        number,
        name,
        plan,
        economic,
        revenue: figure,
        cost_budget: figure,
        cost_to_date: figure,
        invoiced: figure,
        left_to_invoice: figure,
        budget_left: figure,
        status: Status::OnTrack,
    }
}

fn set(row: &mut ProjectRow, slot: Slot, figure: Figure) {
    *match slot {
        Slot::Revenue => &mut row.revenue,
        Slot::CostBudget => &mut row.cost_budget,
        Slot::CostToDate => &mut row.cost_to_date,
        Slot::Invoiced => &mut row.invoiced,
        Slot::LeftToInvoice => &mut row.left_to_invoice,
        Slot::BudgetLeft => &mut row.budget_left,
    } = figure;
}

fn sent(project: &SentProject, slot: Slot) -> SentFigure {
    let f = &project.figures;
    match slot {
        Slot::Revenue => f.revenue,
        Slot::CostBudget => f.cost_budget,
        Slot::CostToDate => f.cost_to_date,
        Slot::Invoiced => f.invoiced,
        Slot::LeftToInvoice => f.left_to_invoice,
        Slot::BudgetLeft => f.budget_left,
    }
}

const WITHHELD: SentFigure = SentFigure::Withheld {
    reason: Withheld::EconomicTerms,
};

/// A Budgetark whose Solgt is unknown, for the reason given (the review of #54).
fn plan_unknown(why: Unknown) -> Plan {
    Plan {
        revenue: None,
        revenue_unknown: why,
        ..plan()
    }
}

/// Every row shape: with or without a Budgetark, with or without an e-conomic project; and a Budgetark whose Solgt
/// is unknown for each reason it can be, with and without e-conomic.
fn shapes() -> Vec<(Option<Plan>, Option<EconomicRef>)> {
    vec![
        (Some(plan()), Some(economic())),
        (Some(plan()), None),
        (None, Some(economic())),
        (None, None),
        (Some(plan_unknown(Unknown::Blank)), None),
        (Some(plan_unknown(Unknown::Unreadable)), Some(economic())),
        (Some(plan_unknown(Unknown::TooLarge)), None),
    ]
}

/// What must hold for any row, whatever its figures.
fn check(row: &ProjectRow, audience: Audience, economic_may_leave: bool) {
    let context = context_with(Currency::Dkk, std::slice::from_ref(row), audience, economic_may_leave);
    let withhold = audience == Audience::OffTheMachine && !economic_may_leave;
    let json = serde_json::to_string(&context).unwrap();

    assert_eq!(
        context.economic.is_some(),
        withhold,
        "the marker shows when, and only when, e-conomic is withheld"
    );

    if !withhold {
        // Everything, exactly as the read model has it.
        let [project] = context.projects.as_slice() else {
            panic!("every row is sent: {json}");
        };
        for slot in SLOTS {
            assert_eq!(
                sent(project, slot),
                SentFigure::from(slot.of(row)),
                "{slot:?} in {json}"
            );
        }
        assert_eq!(project.status, Field::Shown(row.status));
        if let Some(e) = &row.economic {
            let sent = project.economic_project.as_ref().unwrap();
            assert_eq!(sent.number, Field::Shown(e.number.clone()));
            assert_eq!(sent.name, Field::Shown(e.name.clone()));
            assert_eq!(sent.connection_name, Field::Shown(e.connection_name.clone()));
            assert_eq!(sent.closed, Field::Shown(e.closed));
            assert_eq!(sent.paired_by_number, Field::Shown(e.by_number));
        }
        return;
    }

    for secret in [
        "E-4711",
        "Hemmeligt Navn",
        "Fortrolig Byg ApS",
        "7731",
        "e-conomic-1",
        r#""source":"economic""#,
        "not-in-economic",
        "economic-not-read",
        "closed",
    ] {
        assert!(!json.contains(secret), "{secret} leaked: {json}");
    }
    // Whatever e-conomic has, or lacks, the context is the same: only the Budgetark decides it, so it can't
    // tell which projects e-conomic lists or which are paired with them.
    let mut alone = row.clone();
    alone.economic = None;
    for slot in SLOTS {
        set(
            &mut alone,
            slot,
            Figure::Missing {
                reason: Missing::NotRead,
            },
        );
    }
    alone.status = Status::EconomicNotRead;
    let control = context_with(Currency::Dkk, &[alone], audience, economic_may_leave);
    assert_eq!(
        serde_json::to_string(&control).unwrap(),
        json,
        "e-conomic changed what is sent"
    );

    let Some(plan) = &row.plan else {
        assert!(context.projects.is_empty(), "only Budgetarks are sent: {json}");
        return;
    };
    let [project] = context.projects.as_slice() else {
        panic!("a row with a Budgetark is sent: {json}");
    };
    assert_eq!((&project.number, &project.name), (&plan.number, &plan.name));
    assert_eq!(project.economic_project, None);
    // The Budgetark's own figures, never withheld, never altered.
    for (slot, own, why) in [
        (Slot::CostBudget, plan.cost_budget, plan.cost_budget_unknown),
        (Slot::CostToDate, plan.cost_to_date, plan.cost_to_date_unknown),
        (Slot::Invoiced, plan.invoiced_to_date, plan.invoiced_to_date_unknown),
    ] {
        assert_eq!(sent(project, slot), budgetark_figure(own, why), "{slot:?}");
    }
    // Solgt says why it is unknown, as the read model gives it (FIN-011).
    let revenue = plan.revenue.map_or(
        SentFigure::Missing {
            reason: plan.revenue_unknown.missing(),
        },
        |amount| SentFigure::Known {
            amount,
            source: Source::Budgetark,
        },
    );
    assert_eq!(sent(project, Slot::Revenue), revenue, "Revenue");
    for slot in SLOTS {
        assert_ne!(sent(project, slot), WITHHELD, "{slot:?}");
    }
    // The status the Budgetark itself gives: over budget on its own figures, else needs attention if the sheet
    // has an error, else on track. Whatever e-conomic says.
    let over = match (plan.cost_budget, plan.cost_to_date) {
        (Some(budget), Some(spent)) => budget.checked_sub(spent).is_ok_and(|left| left.is_negative()),
        _ => false,
    };
    let expected = if over {
        Status::OverBudget
    } else if plan.needs_attention {
        Status::NeedsAttention
    } else {
        Status::OnTrack
    };
    assert_eq!(project.status, Field::Shown(expected), "{json}");
}

fn check_everywhere(row: &ProjectRow) {
    for audience in [Audience::ThisMachine, Audience::OffTheMachine] {
        for economic_may_leave in [false, true] {
            check(row, audience, economic_may_leave);
        }
    }
}

// What a model is told of a Budgetark's unknown Solgt, end to end: why, in the read model's words (FIN-011); never
// "not recorded" where the sheet has a problem, whoever the audience.
#[test]
fn a_model_is_told_why_a_budgetarks_solgt_is_unknown() {
    for (why, reason) in [
        (Unknown::Unreadable, Missing::SheetError),
        (Unknown::TooLarge, Missing::Overflow),
        (Unknown::Blank, Missing::NotProvided),
    ] {
        // The row as the app builds it: the read model's, from the Plan.
        let rows = omnie_core::overview::portfolio(&[plan_unknown(why)], None, |_| None, Currency::Dkk);
        for audience in [Audience::ThisMachine, Audience::OffTheMachine] {
            let context = context_with(Currency::Dkk, &rows, audience, false);
            let [project] = context.projects.as_slice() else {
                panic!("a row with a Budgetark is sent");
            };
            assert_eq!(
                sent(project, Slot::Revenue),
                SentFigure::Missing { reason },
                "{why:?} {audience:?}"
            );
        }
    }
}

// The review of #56: the Budgetark's own figures to date, sent beside e-conomic's or in its place, say why they are
// unknown too, in the read model's words; and the cost budget, as a figure, likewise.
#[test]
fn a_model_is_told_why_a_budgetarks_figures_to_date_are_unknown() {
    for (why, reason) in [
        (Unknown::Unreadable, Missing::SheetError),
        (Unknown::TooLarge, Missing::Overflow),
        (Unknown::Blank, Missing::NotProvided),
    ] {
        let plan = Plan {
            cost_budget: None,
            cost_budget_unknown: why,
            cost_to_date: None,
            cost_to_date_unknown: why,
            invoiced_to_date: None,
            invoiced_to_date_unknown: why,
            ..plan()
        };
        let rows = omnie_core::overview::portfolio(&[plan], None, |_| None, Currency::Dkk);
        for audience in [Audience::ThisMachine, Audience::OffTheMachine] {
            for economic_may_leave in [true, false] {
                let context = context_with(Currency::Dkk, &rows, audience, economic_may_leave);
                let [project] = context.projects.as_slice() else {
                    panic!("a row with a Budgetark is sent");
                };
                let missing = SentFigure::Missing { reason };
                let tag = format!("{why:?} {audience:?} {economic_may_leave}");
                assert_eq!(sent(project, Slot::CostBudget), missing, "{tag}");
                assert_eq!(sent(project, Slot::CostToDate), missing, "{tag}");
                assert_eq!(sent(project, Slot::Invoiced), missing, "{tag}");
                if let Some(own) = &project.budgetark {
                    assert_eq!((own.cost_to_date, own.invoiced_to_date), (missing, missing), "{tag}");
                }
            }
        }
    }
}

#[test]
fn every_source_and_missing_reason_in_every_slot_of_every_kind_of_row() {
    let mut cases = 0;
    for (plan, economic) in shapes() {
        for base in every_figure() {
            for slot in SLOTS {
                for figure in every_figure() {
                    let mut r = row(plan.clone(), economic.clone(), base);
                    set(&mut r, slot, figure);
                    check_everywhere(&r);
                    cases += 1;
                }
            }
        }
    }
    // 7 shapes; each figure is one of 3 sources or 7 reasons; 6 slots.
    let figures = SOURCES.len() + REASONS.len();
    assert_eq!((shapes().len(), figures), (7, 10));
    assert_eq!(cases, shapes().len() * figures * 6 * figures);
}

fn figure_strategy() -> impl Strategy<Value = Figure> {
    let amounts = prop_oneof![Just("0"), Just("-12.5"), Just("987654.321"), Just("999999999999999999")];
    prop_oneof![
        (prop::sample::select(SOURCES.to_vec()), amounts).prop_map(|(source, amount)| Figure::Known {
            amount: a(amount),
            source
        }),
        prop::sample::select(REASONS.to_vec()).prop_map(|reason| Figure::Missing { reason }),
    ]
}

proptest! {
    #[test]
    fn any_mix_of_figures_keeps_the_rules(
        shape in 0..4_usize,
        figures in prop::array::uniform6(figure_strategy()),
        paired_by_number: bool,
        closed: bool,
    ) {
        let (plan, mut economic) = shapes().swap_remove(shape);
        if let Some(e) = economic.as_mut() {
            e.by_number = paired_by_number;
            e.closed = closed;
        }
        let mut r = row(plan, economic, figures[0]);
        for (slot, figure) in SLOTS.iter().zip(figures) {
            set(&mut r, *slot, figure);
        }
        check_everywhere(&r);
    }
}

#[test]
fn the_status_is_the_budgetarks_whatever_economic_says() {
    let mut over_on_its_own = plan();
    over_on_its_own.cost_to_date = Some(a("2200000"));
    over_on_its_own.needs_attention = false;
    let mut under_on_its_own = plan();
    under_on_its_own.needs_attention = false;
    for (plan, economic_says, expected) in [
        (over_on_its_own, Status::OnTrack, Status::OverBudget),
        (under_on_its_own, Status::OverBudget, Status::OnTrack),
    ] {
        let mut paired = row(
            Some(plan),
            Some(economic()),
            Figure::Known {
                amount: a("1"),
                source: Source::Economic,
            },
        );
        paired.status = economic_says;
        let context = context_with(Currency::Dkk, &[paired], Audience::OffTheMachine, false);
        assert_eq!(context.projects[0].status, Field::Shown(expected));
    }
}

// A Budgetark's problems quote the sheet (its labels and cells) for the person fixing it; no model or agent
// gets them, whoever it is and whatever is allowed.
#[test]
fn a_budgetarks_problems_never_reach_a_model() {
    let mut with_problems = plan();
    with_problems.problems = vec![PlanProblem {
        code: "unknown-row".into(),
        cell: Some("Q77".into()),
        params: [("label".to_owned(), "Fortrolig linje".to_owned())].into(),
    }];
    for economic in [None, Some(economic())] {
        let r = row(
            Some(with_problems.clone()),
            economic,
            Figure::Known {
                amount: a("1"),
                source: Source::Budgetark,
            },
        );
        for audience in [Audience::ThisMachine, Audience::OffTheMachine] {
            for economic_may_leave in [false, true] {
                let json = serde_json::to_string(&context_with(
                    Currency::Dkk,
                    std::slice::from_ref(&r),
                    audience,
                    economic_may_leave,
                ))
                .unwrap();
                // The Budgetark itself is sent, so the check below isn't passing on an empty context.
                assert!(json.contains("4021"), "{json}");
                for secret in ["Fortrolig linje", "Q77", "unknown-row"] {
                    assert!(!json.contains(secret), "{secret} reached the model: {json}");
                }
            }
        }
    }
}

// A Budgetark's cost lines and months are on the project's page, not in what a model is sent: sending them is
// a decision of its own, made in the policy, not a side effect of a Plan carrying them.
#[test]
fn a_budgetarks_cost_lines_and_months_dont_reach_a_model() {
    use omnie_core::overview::{
        BudgetSteps, CostFigures, CostGroup, CostLine, Finances, GroupKind, IncomeLine, MonthFigures, PlanMonth,
        SheetValue,
    };
    let mut with_finances = plan();
    with_finances.finances = Finances {
        groups: vec![CostGroup {
            kind: GroupKind::Sheet,
            label: Some("Hemmelig blok".into()),
            lines: vec![CostLine {
                number: Some("77".into()),
                name: "Fortrolig leverandør".into(),
                labour: false,
                figures: CostFigures::new(SheetValue::of(a("918273.64")), SheetValue::of(a("5"))),
                steps: BudgetSteps {
                    sold: SheetValue::of(a("918273.64")),
                    ..Default::default()
                },
            }],
            total: CostFigures::new(SheetValue::of(a("918273.64")), SheetValue::of(a("5"))),
        }],
        total: CostFigures::new(SheetValue::of(a("918273.64")), SheetValue::of(a("5"))),
        total_steps: BudgetSteps {
            project: SheetValue::of(a("918273.64")),
            ..Default::default()
        },
        income: vec![IncomeLine {
            label: "Entreprisesum".into(),
            cell: "B4".into(),
            signed: true,
            steps: BudgetSteps::default(),
            revised: SheetValue::of(a("918273.64")),
            to_date: SheetValue::Blank,
        }],
        more_lines: 0,
        before_start: MonthFigures::default(),
        months: vec![PlanMonth {
            month: Some("2026-03".into()),
            label: "Skjult måned".into(),
            figures: MonthFigures {
                cost: SheetValue::of(a("564738.29")),
                revenue: SheetValue::Blank,
            },
            running: MonthFigures::default(),
        }],
        more_months: 0,
        left_out: false,
        month_problem: false,
        unlabelled_figures: false,
        revenue_totals_disagree: false,
    };
    for economic in [None, Some(economic())] {
        let r = row(
            Some(with_finances.clone()),
            economic,
            Figure::Known {
                amount: a("1"),
                source: Source::Budgetark,
            },
        );
        for audience in [Audience::ThisMachine, Audience::OffTheMachine] {
            for economic_may_leave in [false, true] {
                let json = serde_json::to_string(&context_with(
                    Currency::Dkk,
                    std::slice::from_ref(&r),
                    audience,
                    economic_may_leave,
                ))
                .unwrap();
                // The Budgetark itself is sent, so the check below isn't passing on an empty context.
                assert!(json.contains("4021"), "{json}");
                for secret in [
                    "Hemmelig blok",
                    "Fortrolig leverandør",
                    "918273.64",
                    "Skjult måned",
                    "564738.29",
                ] {
                    assert!(!json.contains(secret), "{secret} reached the model: {json}");
                }
            }
        }
    }
}

#[test]
fn while_economic_is_withheld_a_project_is_its_budgetark_alone() {
    let paired = row(
        Some(plan()),
        Some(economic()),
        Figure::Known {
            amount: a("0"),
            source: Source::Economic,
        },
    );
    let context = context_with(
        Currency::Dkk,
        std::slice::from_ref(&paired),
        Audience::OffTheMachine,
        false,
    );
    let json = serde_json::to_value(&context).unwrap();
    let project = &json["projects"][0];
    assert_eq!(
        project["figures"]["costToDate"],
        serde_json::json!({"state": "known", "amount": "900000", "source": "budgetark"})
    );
    assert_eq!(
        project["figures"]["budgetLeft"],
        serde_json::json!({"state": "known", "amount": "1200000", "source": "calculated"})
    );
    assert_eq!(
        project["figures"]["invoiced"],
        serde_json::json!({"state": "missing", "reason": "not-provided"})
    );
    // The sheet has an error, which the Budgetark says itself.
    assert_eq!(project["status"], "needs-attention");
    assert!(project.get("economicProject").is_none());
    assert_eq!(json["economic"], serde_json::json!({"withheld": "economic-terms"}));

    // The same Budgetark unpaired, whatever its row said, is sent byte for byte the same.
    let unpaired = row(
        Some(plan()),
        None,
        Figure::Missing {
            reason: Missing::NotRead,
        },
    );
    let alone = context_with(Currency::Dkk, &[unpaired], Audience::OffTheMachine, false);
    assert_eq!(
        serde_json::to_string(&alone).unwrap(),
        serde_json::to_string(&context).unwrap()
    );
}

#[test]
fn consent_names_the_provider_and_its_url() {
    let provider = |base: &str| {
        Provider::new(ProviderConfig {
            id: "openai".into(),
            kind: Kind::OpenaiCompatible,
            base_url: base.into(),
            model: "m".into(),
            key: None,
        })
        .unwrap()
    };
    let openai = provider("https://api.openai.com/v1");
    let given = |id: &str, url: &str| {
        Consents::new([Consent::Provider {
            id: ProviderId::parse(id).unwrap(),
            base_url: url.into(),
        }])
    };
    assert!(given("openai", "https://api.openai.com/v1").covers(&openai));
    assert!(given("openai", "https://API.openai.com/v1/").covers(&openai));
    assert!(!given("openai", "https://api.openai.com/v2").covers(&openai));
    assert!(!given("mistral", "https://api.openai.com/v1").covers(&openai));
    assert!(!given("openai", "not a url").covers(&openai));
    assert!(!Consents::new([Consent::Mcp]).covers(&openai));
    assert!(!Consents::none().covers(&openai));
    assert!(Consents::new([Consent::Mcp]).covers_mcp());
    assert!(!given("openai", "https://api.openai.com/v1").covers_mcp());
}

#[test]
fn consents_read_and_write_as_the_app_stores_them() {
    let consents = Consents::new([
        Consent::Mcp,
        Consent::Provider {
            id: ProviderId::parse("anthropic").unwrap(),
            base_url: "https://api.anthropic.com".into(),
        },
    ]);
    let json = serde_json::to_string(&consents).unwrap();
    assert_eq!(
        json,
        r#"[{"recipient":"mcp"},{"recipient":"provider","id":"anthropic","baseUrl":"https://api.anthropic.com"}]"#
    );
    assert_eq!(serde_json::from_str::<Consents>(&json).unwrap(), consents);
    assert!(serde_json::from_str::<Consents>(r#"[{"recipient":"provider","id":"Bad Id","baseUrl":"x"}]"#).is_err());
}

#[test]
fn a_model_on_this_machine_gets_no_economic_data_until_d5_covers_ai() {
    const { assert!(!ECONOMIC_DATA_TO_AI) };
    let r = row(
        Some(plan()),
        Some(economic()),
        Figure::Known {
            amount: a("1"),
            source: Source::Economic,
        },
    );
    assert_eq!(
        context(Currency::Dkk, std::slice::from_ref(&r), Audience::ThisMachine),
        context_with(Currency::Dkk, std::slice::from_ref(&r), Audience::OffTheMachine, false)
    );
}

#[test]
fn the_switch_is_off_until_economic_answers_d5() {
    const { assert!(!ECONOMIC_DATA_MAY_LEAVE_THE_MACHINE) };
    let r = row(
        Some(plan()),
        Some(economic()),
        Figure::Known {
            amount: a("1"),
            source: Source::Economic,
        },
    );
    assert_eq!(
        context(Currency::Dkk, std::slice::from_ref(&r), Audience::OffTheMachine),
        context_with(Currency::Dkk, std::slice::from_ref(&r), Audience::OffTheMachine, false)
    );
}
