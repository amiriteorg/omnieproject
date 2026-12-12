//! What a question may send, and to whom (ADR-0008 decision 8).
//!
//! - Nothing read from e-conomic goes to any AI model, even one on this machine, until e-conomic's answer to
//!   D-5 covers AI: the request as drafted tells e-conomic that Omnie Project uses no generative AI. See
//!   [`ECONOMIC_DATA_TO_AI`]. Until then a provider on this machine gets what one on the internet gets.
//! - Once it does, a provider on this machine may receive every figure.
//! - A provider on the internet needs the organization's recorded consent, given for that provider (its ID
//!   and base URL). Without it nothing is built.
//! - Even with consent, what was read from e-conomic stays on this machine until e-conomic's answer to D-5
//!   covers sending it: e-conomic's terms bind those figures to the purpose e-conomic approved, and the
//!   organization can't consent for e-conomic. See [`ECONOMIC_DATA_MAY_LEAVE_THE_MACHINE`].
//! - The MCP server follows the internet rules always: another agent sends what it reads to its own model
//!   provider, usually on the internet. It needs the organization's consent for `mcp`.
//!
//! A withheld field says so, with the reason. It is never left out without a word and never becomes a zero.

use serde::{Deserialize, Serialize, Serializer};

use omnie_core::contract::Currency;
use omnie_core::overview::{Figure, Missing, Plan, ProjectRow, Source, Status, Unknown, portfolio};

use crate::provider::{Location, Provider, ProviderId};

/// Whether what Omnie Project read from e-conomic may go to an AI model at all, even one on this machine.
///
/// `false` until e-conomic answers D-5 and the answer covers AI. The request as drafted
/// (`docs/compliance/e-conomic-purpose-request.md`) tells e-conomic that Omnie Project uses no generative AI
/// in this phase, so until the owner changes the request and e-conomic agrees, e-conomic's figures go to no
/// model. While `false`, a provider on this machine is given exactly what one on the internet is given.
///
/// Turning it on is a reviewed change that records e-conomic's answer next to it.
pub const ECONOMIC_DATA_TO_AI: bool = false;

/// Whether what Omnie Project read from e-conomic may leave this machine: go to a model provider on the
/// internet, or to another agent through the MCP server.
///
/// `false` until e-conomic answers D-5 (MASTER_PLAN §14; the request is in
/// `docs/compliance/e-conomic-purpose-request.md`) and the answer covers that purpose and recipient. The
/// request as drafted tells e-conomic that Omnie Project uses no generative AI, so the answer to it will
/// not cover this by itself.
///
/// While `false`, a recipient off this machine, consent or not, gets the projects as their Budgetarks alone
/// describe them ([`budgetark_only`]): nothing in what it gets depends on what e-conomic lists. Not its
/// figures, not which projects it has or which are paired with them, not its projects' names or numbers,
/// and not projects that exist only in e-conomic.
///
/// Turning it on is a reviewed change that records e-conomic's answer next to it.
pub const ECONOMIC_DATA_MAY_LEAVE_THE_MACHINE: bool = false;

/// Why a field isn't in what is sent.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Withheld {
    /// Read from e-conomic, or worked out from what was: e-conomic's terms don't yet allow sending it
    /// (D-5, [`ECONOMIC_DATA_MAY_LEAVE_THE_MACHINE`]).
    EconomicTerms,
}

/// Someone the organization has agreed may receive its figures.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(tag = "recipient", rename_all_fields = "camelCase")]
pub enum Consent {
    /// A model provider on the internet, by its ID and its normalized base URL. A provider whose URL has
    /// changed since needs consent again.
    #[serde(rename = "provider")]
    Provider { id: ProviderId, base_url: String },
    /// Other agents, through the MCP server.
    #[serde(rename = "mcp")]
    Mcp,
}

/// The organization's recorded consents.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Consents(Vec<Consent>);

impl Consents {
    pub fn new(consents: impl IntoIterator<Item = Consent>) -> Consents {
        Consents(consents.into_iter().collect())
    }

    pub fn none() -> Consents {
        Consents::default()
    }

    /// Consent for this provider as it is configured now: the same ID and the same base URL.
    pub fn covers(&self, provider: &Provider) -> bool {
        self.0.iter().any(|consent| {
            matches!(consent, Consent::Provider { id, base_url }
                if id == provider.id() && crate::provider::base_url(base_url)
                    .is_ok_and(|(normalized, _)| normalized == provider.base_url()))
        })
    }

    pub fn covers_mcp(&self) -> bool {
        self.0.contains(&Consent::Mcp)
    }
}

/// Who will receive a context, which decides what it may hold.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Audience {
    /// A provider on this machine: everything.
    ThisMachine,
    /// A provider on the internet, or another agent through MCP: consent was checked, and e-conomic's
    /// figures are withheld unless the switch allows them.
    OffTheMachine,
}

impl From<Location> for Audience {
    fn from(location: Location) -> Audience {
        match location {
            Location::ThisMachine => Audience::ThisMachine,
            Location::Internet => Audience::OffTheMachine,
        }
    }
}

/// A value that is either there or withheld with its reason. Serialized as the value itself, or as
/// `{"withheld": "<reason>"}`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Field<T> {
    Shown(T),
    Withheld(Withheld),
}

impl<T: Serialize> Serialize for Field<T> {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        #[derive(Serialize)]
        struct Marker {
            withheld: Withheld,
        }
        match self {
            Field::Shown(value) => value.serialize(serializer),
            Field::Withheld(reason) => Marker { withheld: *reason }.serialize(serializer),
        }
    }
}

/// A figure as it is sent: known with its amount and source, missing with the reason, or withheld with
/// the reason. An amount is the exact decimal string, never a JSON number.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase", tag = "state")]
pub enum SentFigure {
    Known { amount: omnie_core::Amount, source: Source },
    Missing { reason: Missing },
    Withheld { reason: Withheld },
}

impl From<Figure> for SentFigure {
    fn from(figure: Figure) -> SentFigure {
        match figure {
            Figure::Known { amount, source } => SentFigure::Known { amount, source },
            Figure::Missing { reason } => SentFigure::Missing { reason },
        }
    }
}

/// The six figures of a project row (`omnie_core::overview::ProjectRow`), as sent.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Figures {
    pub revenue: SentFigure,
    pub cost_budget: SentFigure,
    pub cost_to_date: SentFigure,
    pub invoiced: SentFigure,
    pub left_to_invoice: SentFigure,
    pub budget_left: SentFigure,
}

/// The e-conomic project a row is paired with, field by field.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EconomicProject {
    pub number: Field<String>,
    pub name: Field<String>,
    /// The company's name in e-conomic.
    pub connection_name: Field<String>,
    pub closed: Field<bool>,
    pub paired_by_number: Field<bool>,
}

/// What the Budgetark itself says, next to the row's figures, which come from e-conomic when the project
/// is paired.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BudgetarkToDate {
    pub cost_to_date: SentFigure,
    pub invoiced_to_date: SentFigure,
    pub needs_attention: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SentProject {
    pub number: String,
    pub name: String,
    pub status: Field<Status>,
    pub figures: Figures,
    /// Present when the project has a Budgetark.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub budgetark: Option<BudgetarkToDate>,
    /// Present when the project is paired with, or exists only in, e-conomic.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub economic_project: Option<EconomicProject>,
}

/// Exactly the figures a question sends, or an MCP tool returns.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Context {
    /// Every amount is in this currency, excluding VAT.
    pub currency: Currency,
    pub projects: Vec<SentProject>,
    /// Present when what was read from e-conomic is withheld: the projects are then their Budgetarks' own,
    /// and nothing e-conomic has (its figures, its projects, their pairing) is sent, so the recipient can
    /// say nothing about it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub economic: Option<Field<()>>,
}

/// The six figure slots of a row, for the tests.
#[cfg(test)]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Slot {
    Revenue,
    CostBudget,
    CostToDate,
    Invoiced,
    LeftToInvoice,
    BudgetLeft,
}

#[cfg(test)]
impl Slot {
    fn of(self, row: &ProjectRow) -> Figure {
        match self {
            Slot::Revenue => row.revenue,
            Slot::CostBudget => row.cost_budget,
            Slot::CostToDate => row.cost_to_date,
            Slot::Invoiced => row.invoiced,
            Slot::LeftToInvoice => row.left_to_invoice,
            Slot::BudgetLeft => row.budget_left,
        }
    }
}

/// A Budgetark's own figure, and where it is unknown, why (FIN-011), as the read model gives it.
fn budgetark_figure(value: Option<omnie_core::Amount>, why: Unknown) -> SentFigure {
    value.map_or(SentFigure::Missing { reason: why.missing() }, |amount| {
        SentFigure::Known {
            amount,
            source: Source::Budgetark,
        }
    })
}

/// One row as sent when e-conomic's figures may go to this recipient: everything, exactly as the read model
/// has it.
fn project(row: &ProjectRow) -> Option<SentProject> {
    let (number, name) = match (&row.plan, &row.economic) {
        (Some(plan), _) => (plan.number.clone(), plan.name.clone()),
        (None, Some(e)) => (e.number.clone(), e.name.clone()),
        (None, None) => (row.number.clone(), row.name.clone()),
    };
    Some(SentProject {
        number,
        name,
        status: Field::Shown(row.status),
        figures: Figures {
            revenue: row.revenue.into(),
            cost_budget: row.cost_budget.into(),
            cost_to_date: row.cost_to_date.into(),
            invoiced: row.invoiced.into(),
            left_to_invoice: row.left_to_invoice.into(),
            budget_left: row.budget_left.into(),
        },
        budgetark: row.plan.as_ref().map(|plan| BudgetarkToDate {
            cost_to_date: budgetark_figure(plan.cost_to_date, plan.cost_to_date_unknown),
            invoiced_to_date: budgetark_figure(plan.invoiced_to_date, plan.invoiced_to_date_unknown),
            needs_attention: plan.needs_attention,
        }),
        economic_project: row.economic.as_ref().map(|e| EconomicProject {
            number: Field::Shown(e.number.clone()),
            name: Field::Shown(e.name.clone()),
            connection_name: Field::Shown(e.connection_name.clone()),
            closed: Field::Shown(e.closed),
            paired_by_number: Field::Shown(e.by_number),
        }),
    })
}

/// While e-conomic is withheld: each project as its Budgetark alone describes it, built from the plans and
/// nothing else, so it can't tell what e-conomic lists. Its figures are the Budgetark's own, and the
/// differences worked out from them; its status is worked out from them too: over budget, needs attention
/// (the sheet has an error), or on track, never a status about e-conomic. Projects only in e-conomic aren't
/// in it at all.
pub(crate) fn budgetark_only(currency: Currency, rows: &[ProjectRow]) -> Vec<SentProject> {
    let plans: Vec<Plan> = rows.iter().filter_map(|row| row.plan.clone()).collect();
    portfolio(&plans, None, |_| None, currency)
        .iter()
        .filter_map(|row| {
            let plan = row.plan.as_ref()?;
            let status = match row.status {
                Status::OverBudget => Status::OverBudget,
                Status::NeedsAttention => Status::NeedsAttention,
                _ => Status::OnTrack,
            };
            Some(SentProject {
                number: plan.number.clone(),
                name: plan.name.clone(),
                status: Field::Shown(status),
                figures: Figures {
                    revenue: row.revenue.into(),
                    cost_budget: row.cost_budget.into(),
                    cost_to_date: row.cost_to_date.into(),
                    invoiced: row.invoiced.into(),
                    left_to_invoice: row.left_to_invoice.into(),
                    budget_left: row.budget_left.into(),
                },
                budgetark: Some(BudgetarkToDate {
                    cost_to_date: budgetark_figure(plan.cost_to_date, plan.cost_to_date_unknown),
                    invoiced_to_date: budgetark_figure(plan.invoiced_to_date, plan.invoiced_to_date_unknown),
                    needs_attention: plan.needs_attention,
                }),
                economic_project: None,
            })
        })
        .collect()
}

/// The context for an audience, with the switch passed in so both of its settings can be tested.
pub(crate) fn context_with(
    currency: Currency,
    rows: &[ProjectRow],
    audience: Audience,
    economic_may_leave: bool,
) -> Context {
    if audience == Audience::OffTheMachine && !economic_may_leave {
        return Context {
            currency,
            projects: budgetark_only(currency, rows),
            economic: Some(Field::Withheld(Withheld::EconomicTerms)),
        };
    }
    Context {
        currency,
        projects: rows.iter().filter_map(project).collect(),
        economic: None,
    }
}

/// Exactly what may be sent to `audience` from these rows. Consent is checked before this is called: by
/// [`crate::prepare`] for a provider, and by the MCP server for every call.
pub fn context(currency: Currency, rows: &[ProjectRow], audience: Audience) -> Context {
    // Until e-conomic's answer to D-5 covers AI at all, a model on this machine is treated like one off it.
    let audience = if ECONOMIC_DATA_TO_AI {
        audience
    } else {
        Audience::OffTheMachine
    };
    context_with(
        currency,
        rows,
        audience,
        ECONOMIC_DATA_TO_AI && ECONOMIC_DATA_MAY_LEAVE_THE_MACHINE,
    )
}

#[cfg(test)]
mod tests;
