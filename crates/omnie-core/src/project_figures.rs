//! A paired project's own e-conomic figures as its page shows them (the desktop's `economic_project`, and the web build's,
//! ADR-0009 W5b): its costs by cost type and its net invoicing, from the first day e-conomic can hold to today. Moved here
//! from the desktop (apps/desktop/src-tauri/src/economic.rs) unchanged in behaviour, so both build them the same way.
//! Shown on the page, never kept.

use serde::Serialize;

use crate::contract::{Currency, ErrorCode, Id, Period, ProjectCostTotals, ProjectInvoiced};

/// The first day asked about: before any project e-conomic holds, so the sums are the project's to date.
pub const FROM: &str = "2000-01-01";

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CostLineJson {
    pub number: Option<String>,
    pub name: Option<String>,
    pub amount: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EconomicProjectJson {
    pub from: String,
    pub to: String,
    pub currency: Currency,
    /// What it has cost, by cost type, in the order e-conomic gives them; the total is e-conomic's own. None where the
    /// connection can't answer cost totals (Connect's capability_missing).
    pub lines: Option<Vec<CostLineJson>>,
    pub total: Option<String>,
    /// Net invoiced and in how many invoices; None where the connection can't answer it.
    pub net_invoiced: Option<String>,
    pub invoice_count: Option<u64>,
    /// When e-conomic was read: the earlier of the answers.
    pub retrieved_at: String,
}

/// The answers as the page shows them: either may be missing where the connection can't give it, not both. Both must be
/// about the same currency and the same days, as the page adds nothing up.
pub fn project_json(
    costs: Option<&ProjectCostTotals>,
    invoiced: Option<&ProjectInvoiced>,
) -> Result<EconomicProjectJson, &'static str> {
    let (period, currency, retrieved_at) = match (costs, invoiced) {
        (None, None) => return Err("economic-capability-missing"),
        (Some(c), Some(i)) => {
            if c.currency != i.currency || c.period != i.period {
                return Err("economic-unavailable");
            }
            let at = if c.retrieved_at.unix_ms() <= i.retrieved_at.unix_ms() {
                &c.retrieved_at
            } else {
                &i.retrieved_at
            };
            (&c.period, c.currency, at)
        }
        (Some(c), None) => (&c.period, c.currency, &c.retrieved_at),
        (None, Some(i)) => (&i.period, i.currency, &i.retrieved_at),
    };
    Ok(EconomicProjectJson {
        from: period.from.as_str().to_owned(),
        to: period.to.as_str().to_owned(),
        currency,
        lines: costs.map(|c| {
            c.lines
                .iter()
                .map(|l| CostLineJson {
                    number: l.cost_type_number.as_ref().map(|n| n.as_str().to_owned()),
                    name: l.cost_type_name.as_ref().map(|n| n.as_str().to_owned()),
                    amount: l.amount.to_string(),
                })
                .collect()
        }),
        total: costs.map(|c| c.total.to_string()),
        net_invoiced: invoiced.map(|i| i.net_invoiced.to_string()),
        invoice_count: invoiced.map(|i| i.invoice_count.get()),
        retrieved_at: retrieved_at.as_str().to_owned(),
    })
}

/// Why a project's figures couldn't be read, by Connect's error code, as a code the page says in words: the desktop's
/// `read_code` for the codes Connect itself answers (a test there holds the two the same).
pub fn code_of(code: &ErrorCode) -> &'static str {
    match code {
        ErrorCode::Unauthorized => "economic-unauthorized",
        // Connect also answers 404 for a connection that isn't the organization's, or a project that is gone.
        ErrorCode::NotFound => "economic-not-found",
        ErrorCode::RateLimited => "economic-rate-limited",
        ErrorCode::NeedsReconnect => "economic-needs-reconnect",
        ErrorCode::CapabilityMissing => "economic-capability-missing",
        ErrorCode::BadRequest => "invalid-request",
        ErrorCode::SourceUnavailable | ErrorCode::Internal => "economic-unavailable",
    }
}

/// Whether a figure response answers the question asked: the same connection, project and period.
pub fn answers(got: (&Id, &Id, &Period), connection_id: &str, source_project_id: &str, asked: &Period) -> bool {
    let (connection, project, period) = got;
    connection.as_str() == connection_id && project.as_str() == source_project_id && period == asked
}
