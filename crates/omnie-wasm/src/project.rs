//! A paired project's own e-conomic figures in the web build (ADR-0009 W5b), from the two answers the web worker fetched
//! through the portal (cost totals and invoiced), and the invoices one by one where it asked for them (PAY-001), as the
//! desktop's `economic_project` command builds them
//! (apps/desktop/src-tauri/src/economic.rs): each answer checked against the contract, the clock and the question asked;
//! a half the connection can't give left out; any other failure the answer, in the desktop's codes. Nothing is kept.

use omnie_core::contract::{
    ErrorBody, ErrorCode, Period, ProjectCostTotals, ProjectInvoiced, ProjectInvoices, retrieved_too_late,
};
use omnie_core::project_figures::{EconomicProjectJson, FROM, answers, code_of, project_json, with_invoices};
use omnie_core::time::BusinessDate;
use serde::Deserialize;
use serde::de::DeserializeOwned;

use crate::live::Answered;

/// What the worker gives [`economic_project`]: the paired e-conomic project, the last day asked about (today where the
/// person is), the two answers, and the page's clock.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProjectInput {
    pub connection_id: String,
    pub source_project_id: String,
    pub to: String,
    pub costs: Answered,
    pub invoiced: Answered,
    /// The invoices one by one, where the worker asked for them.
    #[serde(default)]
    pub invoices: Option<Answered>,
    pub now_ms: i64,
}

/// The period every figure answer must be about: from [`FROM`] to `to`; `invalid-request` where `to` isn't a date on or
/// after it, as the desktop refuses it.
pub fn asked_period(to: &str) -> Result<Period, &'static str> {
    let to_date = BusinessDate::parse(to).map_err(|_| "invalid-request")?;
    let from = BusinessDate::parse(FROM).map_err(|_| "invalid-request")?;
    if to < FROM {
        return Err("invalid-request");
    }
    Ok(Period { from, to: to_date })
}

/// The fields every figure answer has, to check it answers the question asked and wasn't read in the future.
trait Figures {
    fn about(&self) -> (&omnie_core::contract::Id, &omnie_core::contract::Id, &Period);
    fn retrieved(&self) -> &omnie_core::time::Timestamp;
}

impl Figures for ProjectCostTotals {
    fn about(&self) -> (&omnie_core::contract::Id, &omnie_core::contract::Id, &Period) {
        (&self.connection_id, &self.source_project_id, &self.period)
    }
    fn retrieved(&self) -> &omnie_core::time::Timestamp {
        &self.retrieved_at
    }
}

impl Figures for ProjectInvoices {
    fn about(&self) -> (&omnie_core::contract::Id, &omnie_core::contract::Id, &Period) {
        (&self.connection_id, &self.source_project_id, &self.period)
    }
    fn retrieved(&self) -> &omnie_core::time::Timestamp {
        &self.retrieved_at
    }
}

impl Figures for ProjectInvoiced {
    fn about(&self) -> (&omnie_core::contract::Id, &omnie_core::contract::Id, &Period) {
        (&self.connection_id, &self.source_project_id, &self.period)
    }
    fn retrieved(&self) -> &omnie_core::time::Timestamp {
        &self.retrieved_at
    }
}

/// One answer as the desktop's `optional` takes its client's result: the figures, nothing where the connection can't give
/// them (capability_missing), or the code of why it failed.
fn optional<T: DeserializeOwned + Figures>(
    answer: &Answered,
    input: &ProjectInput,
    asked: &Period,
) -> Result<Option<T>, &'static str> {
    if answer.status == 200 {
        let value: T = omnie_core::strict::from_slice(answer.body.as_bytes()).map_err(|_| "economic-unavailable")?;
        if retrieved_too_late(value.retrieved(), input.now_ms)
            || !answers(value.about(), &input.connection_id, &input.source_project_id, asked)
        {
            return Err("economic-unavailable");
        }
        return Ok(Some(value));
    }
    if let Ok(body) = omnie_core::strict::from_slice::<ErrorBody>(answer.body.as_bytes()) {
        return match body.error.code {
            ErrorCode::CapabilityMissing => Ok(None),
            code => Err(code_of(&code)),
        };
    }
    // The portal's own answers: its 502 `connect_unavailable` is the stored token Connect refuses.
    let portal = serde_json::from_str::<serde_json::Value>(&answer.body)
        .ok()
        .and_then(|v| v.get("error").and_then(|e| e.as_str()).map(str::to_owned));
    Err(match (answer.status, portal.as_deref()) {
        (502, Some("connect_unavailable")) => "economic-unauthorized",
        (429, _) => "economic-rate-limited",
        _ => "economic-unavailable",
    })
}

/// The project's figures as its page shows them, or the code of why they can't be shown (the desktop's `combine`: the
/// costs' failure first, then the invoicing's).
pub fn economic_project(input: &ProjectInput) -> Result<EconomicProjectJson, &'static str> {
    let asked = asked_period(&input.to)?;
    let costs = optional::<ProjectCostTotals>(&input.costs, input, &asked)?;
    let invoiced = optional::<ProjectInvoiced>(&input.invoiced, input, &asked)?;
    let json = project_json(costs.as_ref(), invoiced.as_ref())?;
    // The invoices' failure is their own, as on the desktop (economic.rs `attach`).
    let invoices = input
        .invoices
        .as_ref()
        .map(|answer| optional::<ProjectInvoices>(answer, input, &asked));
    let invoices = match invoices {
        None | Some(Ok(None)) => None,
        Some(Ok(Some(v))) => Some(Ok(v)),
        Some(Err(code)) => Some(Err(code)),
    };
    Ok(with_invoices(
        json,
        invoices.as_ref().map(|r| r.as_ref().map_err(|c| *c)),
    ))
}
