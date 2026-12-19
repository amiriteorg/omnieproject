//! What a question sends, end to end through `prepare`, on rows built by the read model itself
//! (`omnie_core::overview::portfolio`). Nothing is sent anywhere. Every name and figure is invented; the
//! e-conomic ones are distinctive so that a leak would be found by a plain text search.
#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic, clippy::indexing_slicing)]

use omnie_ai::policy::{self, Audience};
use omnie_ai::{
    AiErrorCode, Consent, Consents, Kind, Location, Provider, ProviderConfig, ProviderId, Question, prepare,
};
use omnie_core::Amount;
use omnie_core::contract::{Currency, Id, ProjectToDate, SourceProject, Text};
use omnie_core::overview::{
    ChangeOrder, ChangeOrders, Pairing, Plan, ProjectRow, Reconciliation, SheetValue, SourceRow, UnsignedChange,
    UnsignedChanges, portfolio,
};
use omnie_core::sheets::{
    HoursPlan, HoursSection, Invoice, Offer, OfferCalculation, OfferLine, OfferLineKind, OfferOption, OfferStep,
    PaymentItem, PaymentKind, PaymentPlan,
};
use serde_json::{Value, json};

fn a(text: &str) -> Amount {
    Amount::parse(text).unwrap()
}

fn plan(number: &str, name: &str) -> Plan {
    Plan {
        number: number.into(),
        name: name.into(),
        file: format!("{number}.xlsx"),
        revenue: Some(a("2500000")),
        revenue_unknown: Default::default(),
        cost_budget_unknown: Default::default(),
        cost_to_date_unknown: Default::default(),
        invoiced_to_date_unknown: Default::default(),
        cost_budget: Some(a("2100000")),
        cost_budget_project: Some(a("2100000")),
        // Shown to the person beside Solgt, never sent: the exact context below has no room for it.
        unsigned: UnsignedChanges {
            count: 1,
            revenue: Some(a("31415.9")),
            changes: vec![UnsignedChange {
                label: "Fortroligt tillæg Østfløj".into(),
                revenue: Some(a("31415.9")),
                cell: "B5".into(),
            }],
        },
        cost_to_date: Some(a("900000")),
        invoiced_to_date: Some(a("750000")),
        needs_attention: false,
        problems: Vec::new(),
        more_problems: 0,
        finances: Default::default(),
        // The payment plan and the hours are shown to the person and exported, never sent.
        payment_plan: Some(PaymentPlan {
            sheet: "Faktureringsskema".into(),
            items: vec![PaymentItem {
                kind: PaymentKind::Milestone,
                label: "Fortrolig rate Vestfløj".into(),
                cell: "A10".into(),
                incl_vat: SheetValue::of(a("27182.5")),
                excl_vat: SheetValue::of(a("21746")),
                invoice: Some(Invoice {
                    date: Some("2026-03-02".into()),
                    number: Some("INV-16180".into()),
                    amount: SheetValue::of(a("21746")),
                }),
            }],
            notes: vec!["Fortrolig betalingsnote".into()],
            ..PaymentPlan::default()
        }),
        hours: Some(HoursPlan {
            budget: Some(SheetValue::of(a("1414.2135"))),
            sections: vec![HoursSection {
                label: Some("Fortrolig sektion".into()),
                hours: SheetValue::of(a("1414.2135")),
                tasks: Vec::new(),
            }],
            ..HoursPlan::default()
        }),
        // The offer and its calculation are shown to the person, never sent.
        offer: Some(Offer {
            sheet: "Tilbud".into(),
            number: Some("TB-27183".into()),
            excl_vat: SheetValue::of(a("57721.5")),
            lines: vec![OfferLine {
                kind: OfferLineKind::Item,
                label: "Fortrolig altantype".into(),
                detail: Some("Fortrolig ophængning".into()),
                cell: "A54".into(),
                quantity: SheetValue::of(a("3")),
                unit: SheetValue::of(a("19240.5")),
                total: SheetValue::of(a("57721.5")),
            }],
            schedule: vec![OfferStep {
                label: "Fortrolig fase".into(),
                duration: "11 - 13 uger".into(),
            }],
            options: vec![OfferOption {
                group: Some("Fortrolig gruppe".into()),
                label: "Fortroligt tilvalgspris".into(),
                cell: "A90".into(),
                price: SheetValue::of(a("4669.2")),
            }],
            terms: vec!["Fortroligt forbehold".into()],
            calculation: Some(OfferCalculation {
                sheet: "Budgetfordeling".into(),
                cost: SheetValue::of(a("36073.4")),
                contribution: SheetValue::of(a("21648.1")),
                margin: SheetValue::of(a("0.3751")),
                hours: SheetValue::of(a("77.7")),
                gearing: SheetValue::of(a("1.6")),
            }),
            ..Offer::default()
        }),
        // The register of change orders (Tillæg) is the person's own, never sent.
        change_orders: Some(ChangeOrders {
            items: vec![ChangeOrder {
                label: "Fortroligt tilvalg Nordfløj".into(),
                cell: "B6".into(),
                signed: true,
                amount: SheetValue::of(a("16180.33")),
                to_date: SheetValue::of(a("2718.28")),
            }],
            more: 0,
            rows_unread: false,
            reconciliation: Some(Reconciliation::Reconciled),
        }),
    }
}

fn source(id: &str, number: &str, name: &str, currency: Currency) -> SourceRow {
    SourceRow {
        connection_id: "e-conomic-1".into(),
        connection_name: "Fortrolig Byg ApS".into(),
        project: SourceProject {
            source_project_id: Id::parse(id).unwrap(),
            number: Text::parse(number).unwrap(),
            name: Text::parse(name).unwrap(),
            closed: false,
            to_date: Some(ProjectToDate {
                cost: Some(a("987654.321")),
                invoiced: Some(a("123456.789")),
                agreed_price: Some(a("555555.5")),
            }),
        },
        currency: Some(currency),
    }
}

/// A Budgetark paired with an e-conomic project, a Budgetark alone, an e-conomic project alone, and a
/// Budgetark paired with a project e-conomic answers in another currency.
fn rows() -> Vec<ProjectRow> {
    let plans = [
        plan("4021", "Skolebyggeri Nord"),
        plan("4022", "Børnehave Syd"),
        plan("4023", "Lagerhal Øst"),
    ];
    let sources = [
        source("7731", "E-4711", "Hemmeligt Navn", Currency::Dkk),
        source("7732", "E-4712", "Andet Hemmeligt Navn", Currency::Dkk),
        source("7733", "E-4713", "Tredje Hemmelige Navn", Currency::Eur),
    ];
    portfolio(
        &plans,
        Some(&sources),
        |number| {
            let paired = |id: &str| {
                Some(Pairing {
                    connection_id: "e-conomic-1".into(),
                    source_project_id: id.into(),
                    by_number: false,
                })
            };
            match number {
                "4021" => paired("7731"),
                "4023" => paired("7733"),
                _ => None,
            }
        },
        Currency::Dkk,
    )
}

const ECONOMIC: [&str; 11] = [
    "E-4711",
    "E-4712",
    "E-4713",
    "Hemmeligt Navn",
    "Hemmelige Navn",
    "Fortrolig Byg ApS",
    "987654.321",
    "123456.789",
    "555555.5",
    "7731",
    "e-conomic-1",
];

fn provider(id: &str, base: &str) -> Provider {
    Provider::new(ProviderConfig {
        id: id.into(),
        kind: Kind::Anthropic,
        base_url: base.into(),
        model: "test-model-1".into(),
        key: None,
    })
    .unwrap()
}

fn consent(provider: &Provider) -> Consents {
    Consents::new([Consent::Provider {
        id: provider.id().clone(),
        base_url: provider.base_url().into(),
    }])
}

fn question() -> Question {
    Question::parse("Which projects are over budget?").unwrap()
}

#[test]
fn an_internet_provider_without_consent_gets_nothing_built() {
    let internet = provider("anthropic", "https://api.anthropic.com");
    assert_eq!(internet.location(), Location::Internet);
    for consents in [
        Consents::none(),
        Consents::new([Consent::Mcp]),
        Consents::new([Consent::Provider {
            id: ProviderId::parse("anthropic").unwrap(),
            base_url: "https://api.anthropic.example".into(),
        }]),
        Consents::new([Consent::Provider {
            id: ProviderId::parse("another").unwrap(),
            base_url: "https://api.anthropic.com".into(),
        }]),
    ] {
        let error = prepare(&internet, &consents, &question(), Currency::Dkk, &rows()).unwrap_err();
        assert_eq!(error.code, AiErrorCode::RefusedByPolicy, "{consents:?}");
    }
    assert!(prepare(&internet, &consent(&internet), &question(), Currency::Dkk, &rows()).is_ok());
}

#[test]
fn a_provider_on_this_machine_needs_no_consent_but_gets_no_economic_data_until_d5_covers_ai() {
    let local = provider("ollama", "http://127.0.0.1:11434");
    assert_eq!(local.location(), Location::ThisMachine);
    let outgoing = prepare(&local, &Consents::none(), &question(), Currency::Dkk, &rows()).unwrap();
    // The request to e-conomic says Omnie Project uses no generative AI: until that changes, not even a
    // model on this machine sees what was read from e-conomic.
    for value in ECONOMIC {
        assert!(!outgoing.body().contains(value), "{value} went to a model");
    }
    // Nor the register of change orders (Tillæg): the person's own, never sent, to a model here either.
    let preview = serde_json::to_string(&outgoing).unwrap();
    for text in [outgoing.body(), preview.as_str()] {
        for value in ["Fortroligt tilvalg", "16180", "2718"] {
            assert!(
                !text.contains(value),
                "a change order went to a model on this machine: {value}"
            );
        }
    }
    assert!(outgoing.context().economic.is_some());
    assert_eq!(
        outgoing.context(),
        &policy::context(Currency::Dkk, &rows(), Audience::ThisMachine)
    );
}

#[test]
fn an_internet_provider_with_consent_gets_no_economic_data() {
    let internet = provider("anthropic", "https://api.anthropic.com");
    let outgoing = prepare(&internet, &consent(&internet), &question(), Currency::Dkk, &rows()).unwrap();
    let preview = serde_json::to_string(&outgoing).unwrap();
    for text in [outgoing.body(), preview.as_str()] {
        for value in ECONOMIC {
            assert!(!text.contains(value), "{value} leaked");
        }
        assert!(!text.contains("31415"), "the unsigned changes went to a model");
        assert!(
            !text.contains("Fortroligt tillæg"),
            "an unsigned change's name went to a model"
        );
        assert!(!text.contains(r#"\"source\": \"economic\""#));
        for value in [
            "Fortrolig rate",
            "27182",
            "21746",
            "INV-16180",
            "Fortrolig betalingsnote",
            "1414.2135",
            "Fortrolig sektion",
            "Faktureringsskema",
        ] {
            assert!(
                !text.contains(value),
                "the payment plan or the hours went to a model: {value}"
            );
        }
        for value in ["Fortroligt tilvalg", "16180", "2718"] {
            assert!(!text.contains(value), "a change order went to a model: {value}");
        }
        for value in [
            "TB-27183",
            "57721",
            "Fortrolig altantype",
            "Fortrolig ophængning",
            "19240",
            "Fortrolig fase",
            "Fortrolig gruppe",
            "4669",
            "Fortroligt forbehold",
            "36073",
            "21648",
            "0.3751",
            "77.7",
            "Budgetfordeling",
        ] {
            assert!(!text.contains(value), "the offer went to a model: {value}");
        }
    }
    // The Budgetarks' own names and figures are there.
    for value in [
        "Skolebyggeri Nord",
        "Børnehave Syd",
        "Lagerhal Øst",
        "2100000",
        "750000",
    ] {
        assert!(outgoing.body().contains(value), "{value}");
    }
    let numbers: Vec<&str> = outgoing.context().projects.iter().map(|p| p.number.as_str()).collect();
    assert_eq!(
        numbers,
        ["4021", "4022", "4023"],
        "the e-conomic-only project isn't listed"
    );
}

/// The exact figures an internet provider receives for a paired project: its Budgetark's, as if e-conomic
/// had nothing, because what e-conomic has isn't the provider's to know yet (D-5).
#[test]
fn what_an_internet_provider_receives_for_a_paired_project() {
    let internet = provider("anthropic", "https://api.anthropic.com");
    let outgoing = prepare(&internet, &consent(&internet), &question(), Currency::Dkk, &rows()).unwrap();
    let context = serde_json::to_value(outgoing.context()).unwrap();
    let budgetark = |amount: &str| json!({"state": "known", "amount": amount, "source": "budgetark"});
    let calculated = |amount: &str| json!({"state": "known", "amount": amount, "source": "calculated"});
    assert_eq!(
        context["projects"][0],
        json!({
            "number": "4021",
            "name": "Skolebyggeri Nord",
            "status": "on-track",
            "figures": {
                "revenue": budgetark("2500000"),
                "costBudget": budgetark("2100000"),
                "costToDate": budgetark("900000"),
                "invoiced": budgetark("750000"),
                "leftToInvoice": calculated("1750000"),
                "budgetLeft": calculated("1200000"),
            },
            "budgetark": {
                "costToDate": budgetark("900000"),
                "invoicedToDate": budgetark("750000"),
                "needsAttention": false,
            },
        })
    );
    // Paired, unpaired, or paired with a project e-conomic answers in euros: all three are their Budgetarks.
    assert_eq!(context["projects"][1]["figures"], context["projects"][0]["figures"]);
    assert_eq!(context["projects"][2]["figures"], context["projects"][0]["figures"]);
    assert_eq!(context["currency"], "DKK");
    assert_eq!(context["economic"], json!({"withheld": "economic-terms"}));

    // Without any e-conomic at all, byte for byte the same: what e-conomic lists can't be read from it.
    let plans: Vec<_> = rows().into_iter().filter_map(|r| r.plan).collect();
    let alone = portfolio(&plans, None, |_| None, Currency::Dkk);
    let without = prepare(&internet, &consent(&internet), &question(), Currency::Dkk, &alone).unwrap();
    assert_eq!(without.body(), outgoing.body());

    // The same project on this machine gets the same, until e-conomic's answer to D-5 covers AI.
    let local = provider("ollama", "http://localhost:11434");
    let mine = prepare(&local, &Consents::none(), &question(), Currency::Dkk, &rows()).unwrap();
    assert_eq!(serde_json::to_value(mine.context()).unwrap(), context);
}

#[test]
fn the_body_carries_the_rules_the_figures_and_the_question() {
    let internet = provider("anthropic", "https://api.anthropic.com");
    let outgoing = prepare(&internet, &consent(&internet), &question(), Currency::Dkk, &rows()).unwrap();
    let body: Value = serde_json::from_str(outgoing.body()).unwrap();
    assert_eq!(body["system"], omnie_ai::SYSTEM_PROMPT);
    let content = body["messages"][0]["content"].as_str().unwrap();
    let figures = content
        .strip_prefix("<figures>\n")
        .and_then(|rest| rest.split_once("\n</figures>"))
        .map(|(figures, _)| figures)
        .unwrap();
    assert_eq!(
        serde_json::from_str::<Value>(figures).unwrap(),
        serde_json::to_value(outgoing.context()).unwrap()
    );
    assert!(content.ends_with("<question>\nWhich projects are over budget?\n</question>"));
    assert_eq!(outgoing.destination(), "https://api.anthropic.com/v1/messages");
}

#[test]
fn a_portfolio_too_large_to_send_is_refused_here() {
    let many: Vec<Plan> = (0..6000)
        .map(|n| plan(&n.to_string(), &"Projekt ".repeat(20)))
        .collect();
    let rows = portfolio(&many, Some(&[]), |_| None, Currency::Dkk);
    let local = provider("ollama", "http://localhost:11434");
    let error = prepare(&local, &Consents::none(), &question(), Currency::Dkk, &rows).unwrap_err();
    assert_eq!(error.code, AiErrorCode::Rejected);
}
