//! A paired project's own e-conomic figures, read when the person asks on its page (ADR-0002: never on a schedule):
//! what it has cost by cost type, and what it has invoiced net and in how many invoices, from the first day e-conomic
//! can hold to today. Shown on the page, never kept. Nothing read from e-conomic goes to an AI model (D-5) or over
//! MCP: the AI's context is built from the list's rows, and this never joins them.

use omnie_connect::{ConnectError, ConnectErrorCode};
use omnie_core::contract::{Currency, ProjectCostTotals, ProjectInvoiced};
use omnie_core::time::BusinessDate;
use serde::Serialize;
use tauri::State;

use crate::AppState;
use crate::commands::live_client;

/// The first day asked about: before any project e-conomic holds, so the sums are the project's to date.
const FROM: &str = "2000-01-01";

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CostLineJson {
    pub number: Option<String>,
    pub name: Option<String>,
    pub amount: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct EconomicProjectJson {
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

/// The answers as the page shows them: either may be missing where the connection can't give it, not both. Both
/// must be about the same currency, as the page adds nothing up.
pub(crate) fn project_json(
    costs: Option<&ProjectCostTotals>,
    invoiced: Option<&ProjectInvoiced>,
) -> Result<EconomicProjectJson, String> {
    let (period, currency, retrieved_at) = match (costs, invoiced) {
        (None, None) => return Err("economic-capability-missing".into()),
        (Some(c), Some(i)) => {
            // Both about the same money and the same days, or not shown together.
            if c.currency != i.currency || c.period != i.period {
                return Err("economic-unavailable".into());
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

/// One read's answer: what it gave, nothing where the connection can't give it, or why it failed.
fn optional<T>(read: Result<T, ConnectError>) -> Result<Option<T>, String> {
    match read {
        Ok(v) => Ok(Some(v)),
        Err(e) if e.code == ConnectErrorCode::CapabilityMissing => Ok(None),
        Err(e) => Err(read_code(&e).to_owned()),
    }
}

/// Why e-conomic couldn't be read, as a code the webview says in words.
pub(crate) fn read_code(error: &ConnectError) -> &'static str {
    match error.code {
        ConnectErrorCode::Unauthorized => "economic-unauthorized",
        // Connect also answers 404 for a connection that isn't the organization's, or a project that is gone.
        ConnectErrorCode::NotFound => "economic-not-found",
        ConnectErrorCode::RateLimited => "economic-rate-limited",
        ConnectErrorCode::NeedsReconnect => "economic-needs-reconnect",
        ConnectErrorCode::CapabilityMissing => "economic-capability-missing",
        ConnectErrorCode::InvalidRequest | ConnectErrorCode::BadRequest => "invalid-request",
        _ => "economic-unavailable",
    }
}

/// The project's costs by type and its net invoicing, read now. `key` is a row of the list last read, which must be
/// paired with an e-conomic project; `to` is today where the person is (YYYY-MM-DD).
#[tauri::command]
pub(crate) async fn economic_project(
    state: State<'_, AppState>,
    key: String,
    to: String,
) -> Result<EconomicProjectJson, String> {
    if BusinessDate::parse(&to).is_err() || to.as_str() < FROM {
        return Err("invalid-request".into());
    }
    let paired = {
        let rows = state.last_rows.lock().await;
        rows.iter().find(|r| r.key == key).and_then(|r| r.economic.clone())
    };
    let Some(paired) = paired else {
        return Err("not-paired".into());
    };
    let live = live_client(&state)
        .await
        .map_err(|_| "economic-not-set-up".to_owned())?;
    let (costs, invoiced) = tokio::join!(
        live.client
            .project_cost_totals(&paired.connection_id, &paired.source_project_id, FROM, &to),
        live.client
            .project_invoiced(&paired.connection_id, &paired.source_project_id, FROM, &to),
    );
    combine(costs, invoiced)
}

/// The two reads as the page gets them: each the connection can't answer left out, any other failure the answer.
fn combine(
    costs: Result<ProjectCostTotals, ConnectError>,
    invoiced: Result<ProjectInvoiced, ConnectError>,
) -> Result<EconomicProjectJson, String> {
    let costs = optional(costs)?;
    let invoiced = optional(invoiced)?;
    project_json(costs.as_ref(), invoiced.as_ref())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn costs(currency: &str, at: &str) -> ProjectCostTotals {
        serde_json::from_value(serde_json::json!({
            "connectionId": "c1", "sourceProjectId": "s1",
            "period": {"from": FROM, "to": "2026-12-08"},
            "currency": currency, "vat": "excl",
            "lines": [
                {"costTypeNumber": "10", "costTypeName": "Materialer", "amount": "1200.50"},
                {"costTypeNumber": null, "costTypeName": null, "amount": "99.50"}
            ],
            "total": "1300.00",
            "fingerprint": {"entryCount": 3, "highestEntryNumber": 17, "sha256": "a".repeat(64)},
            "retrievedAt": at
        }))
        .unwrap()
    }

    fn invoiced(currency: &str, at: &str) -> ProjectInvoiced {
        serde_json::from_value(serde_json::json!({
            "connectionId": "c1", "sourceProjectId": "s1",
            "period": {"from": FROM, "to": "2026-12-08"},
            "currency": currency, "vat": "excl",
            "netInvoiced": "5000.00", "invoiceCount": 2,
            "retrievedAt": at
        }))
        .unwrap()
    }

    #[test]
    fn the_page_gets_each_cost_type_the_total_and_the_invoicing_as_read() {
        let json = project_json(
            Some(&costs("DKK", "2026-12-08T09:00:02Z")),
            Some(&invoiced("DKK", "2026-12-08T09:00:01Z")),
        )
        .unwrap();
        let lines = json.lines.unwrap();
        assert_eq!(lines.len(), 2);
        assert_eq!(
            lines[0],
            CostLineJson {
                number: Some("10".into()),
                name: Some("Materialer".into()),
                amount: "1200.5".into()
            }
        );
        assert_eq!(lines[1].number, None);
        assert_eq!(json.total.as_deref(), Some("1300"));
        assert_eq!(
            (json.net_invoiced.as_deref(), json.invoice_count),
            (Some("5000"), Some(2))
        );
        assert_eq!((json.from.as_str(), json.to.as_str()), (FROM, "2026-12-08"));
        // The older of the two reads is the one said.
        assert_eq!(json.retrieved_at, "2026-12-08T09:00:01Z");
    }

    #[test]
    fn answers_in_two_currencies_are_not_shown_together() {
        assert_eq!(
            project_json(
                Some(&costs("DKK", "2026-12-08T09:00:00Z")),
                Some(&invoiced("EUR", "2026-12-08T09:00:00Z"))
            ),
            Err("economic-unavailable".into())
        );
    }

    #[test]
    fn a_half_left_out_never_hides_the_other_half_s_failure() {
        let err = |code| ConnectError {
            code,
            status: None,
            retry_after_seconds: None,
        };
        let at = "2026-12-08T09:00:00Z";
        assert_eq!(
            combine(
                Err(err(ConnectErrorCode::CapabilityMissing)),
                Err(err(ConnectErrorCode::Unauthorized))
            ),
            Err("economic-unauthorized".into())
        );
        assert_eq!(
            combine(Ok(costs("DKK", at)), Err(err(ConnectErrorCode::RateLimited))),
            Err("economic-rate-limited".into())
        );
        assert_eq!(
            combine(
                Err(err(ConnectErrorCode::CapabilityMissing)),
                Err(err(ConnectErrorCode::CapabilityMissing))
            ),
            Err("economic-capability-missing".into())
        );
        let only = combine(Err(err(ConnectErrorCode::CapabilityMissing)), Ok(invoiced("DKK", at))).unwrap();
        assert_eq!((only.total, only.net_invoiced.as_deref()), (None, Some("5000")));
    }

    #[test]
    fn answers_for_different_periods_are_not_shown_together() {
        let mut later = invoiced("DKK", "2026-12-08T09:00:00Z");
        later.period.to = BusinessDate::parse("2026-12-07").unwrap();
        assert_eq!(
            project_json(Some(&costs("DKK", "2026-12-08T09:00:00Z")), Some(&later)),
            Err("economic-unavailable".into())
        );
    }

    #[test]
    fn a_connection_that_answers_one_half_shows_that_half() {
        let only_invoiced = project_json(None, Some(&invoiced("EUR", "2026-12-08T09:00:01Z"))).unwrap();
        assert_eq!((only_invoiced.lines, only_invoiced.total), (None, None));
        assert_eq!(only_invoiced.net_invoiced.as_deref(), Some("5000"));
        assert_eq!(only_invoiced.currency, Currency::Eur);
        assert_eq!(only_invoiced.retrieved_at, "2026-12-08T09:00:01Z");
        let only_costs = project_json(Some(&costs("DKK", "2026-12-08T09:00:02Z")), None).unwrap();
        assert_eq!((only_costs.net_invoiced, only_costs.invoice_count), (None, None));
        assert_eq!(only_costs.total.as_deref(), Some("1300"));
        assert_eq!(project_json(None, None), Err("economic-capability-missing".into()));
    }

    #[test]
    fn only_a_missing_capability_leaves_a_half_out() {
        let err = |code| -> Result<(), ConnectError> {
            Err(ConnectError {
                code,
                status: None,
                retry_after_seconds: None,
            })
        };
        assert_eq!(optional(err(ConnectErrorCode::CapabilityMissing)), Ok(None));
        assert_eq!(optional(Ok(())), Ok(Some(())));
        // Anything else fails the read, so a half is never quietly dropped.
        assert_eq!(
            optional(err(ConnectErrorCode::Unauthorized)),
            Err("economic-unauthorized".into())
        );
        assert_eq!(
            optional(err(ConnectErrorCode::Timeout)),
            Err("economic-unavailable".into())
        );
    }

    #[test]
    fn each_connect_error_becomes_a_code_the_page_says() {
        let code = |c| {
            read_code(&ConnectError {
                code: c,
                status: None,
                retry_after_seconds: None,
            })
        };
        assert_eq!(code(ConnectErrorCode::Unauthorized), "economic-unauthorized");
        assert_eq!(code(ConnectErrorCode::NotFound), "economic-not-found");
        assert_eq!(code(ConnectErrorCode::RateLimited), "economic-rate-limited");
        assert_eq!(code(ConnectErrorCode::NeedsReconnect), "economic-needs-reconnect");
        assert_eq!(code(ConnectErrorCode::CapabilityMissing), "economic-capability-missing");
        assert_eq!(code(ConnectErrorCode::Timeout), "economic-unavailable");
        assert_eq!(code(ConnectErrorCode::InvalidResponse), "economic-unavailable");
    }
}
