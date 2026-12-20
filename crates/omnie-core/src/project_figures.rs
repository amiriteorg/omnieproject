//! A paired project's own e-conomic figures as its page shows them (the desktop's `economic_project`, and the web build's,
//! ADR-0009 W5b): its costs by cost type and its net invoicing, from the first day e-conomic can hold to today. Moved here
//! from the desktop (apps/desktop/src-tauri/src/economic.rs) unchanged in behaviour, so both build them the same way.
//! Shown on the page, never kept. With them, where the page asks and the connection gives them, the project's invoices one
//! by one (project-invoices, PAY-001), for its payment plan to say which instalments are paid.

use serde::Serialize;

use crate::contract::{Currency, ErrorCode, Id, Period, ProjectCostTotals, ProjectInvoiced, ProjectInvoices};
use crate::time::Timestamp;

/// The first day asked about: before any project e-conomic holds, so the sums are the project's to date.
pub const FROM: &str = "2000-01-01";

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CostLineJson {
    pub number: Option<String>,
    pub name: Option<String>,
    pub amount: String,
}

/// One invoice or credit note as the page gets it: amounts in the read's currency, a credit note's negative.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InvoiceJson {
    pub number: String,
    pub date: String,
    pub due_date: Option<String>,
    /// Excluding VAT.
    pub net_amount: String,
    /// Including VAT.
    pub gross_amount: String,
    /// Still to be paid, including VAT, as e-conomic has it: 0 once settled.
    pub remainder: String,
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
    /// The invoices one by one, by number: None where the page didn't ask for them, the connection can't give them, or
    /// they couldn't be read, which `invoices_error` then says. Their failure is never the whole read's.
    pub invoices: Option<Vec<InvoiceJson>>,
    pub invoices_error: Option<&'static str>,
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
        invoices: None,
        invoices_error: None,
    })
}

/// The read with the project's invoices one by one, as asked: `None` where they weren't asked for or the connection can't
/// give them, else the answer or the code of why it failed. Invoices about another currency or other days than the rest
/// of the read are said as unreadable, never shown beside it; read earlier, they make the read's time theirs.
pub fn with_invoices(
    mut json: EconomicProjectJson,
    invoices: Option<Result<&ProjectInvoices, &'static str>>,
) -> EconomicProjectJson {
    match invoices {
        None => {}
        Some(Err(code)) => json.invoices_error = Some(code),
        Some(Ok(i)) => {
            if i.currency != json.currency || i.period.from.as_str() != json.from || i.period.to.as_str() != json.to {
                json.invoices_error = Some("economic-unavailable");
                return json;
            }
            let earlier =
                Timestamp::parse(&json.retrieved_at).map_or(true, |at| i.retrieved_at.unix_ms() < at.unix_ms());
            if earlier {
                json.retrieved_at = i.retrieved_at.as_str().to_owned();
            }
            json.invoices = Some(
                i.items
                    .iter()
                    .map(|v| InvoiceJson {
                        number: v.number.as_str().to_owned(),
                        date: v.date.as_str().to_owned(),
                        due_date: v.due_date.as_ref().map(|d| d.as_str().to_owned()),
                        net_amount: v.net_amount.to_string(),
                        gross_amount: v.gross_amount.to_string(),
                        remainder: v.remainder.to_string(),
                    })
                    .collect(),
            );
        }
    }
    json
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
