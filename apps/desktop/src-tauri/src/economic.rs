//! A paired project's own e-conomic figures, read when the person asks on its page (ADR-0002: never on a schedule):
//! what it has cost by cost type, and what it has invoiced net and in how many invoices, from the first day e-conomic
//! can hold to today; and where the page asks, the invoices one by one with what is still to be paid (PAY-001). Shown on the page, never kept. Nothing read from e-conomic goes to an AI model (D-5) or over
//! MCP: the AI's context is built from the list's rows, and this never joins them.

use omnie_connect::{ConnectError, ConnectErrorCode};
use omnie_core::contract::{ProjectCostTotals, ProjectInvoiced, ProjectInvoices};
use omnie_core::time::BusinessDate;
use tauri::State;

use crate::AppState;
use crate::commands::live_client;

// The page's figures are built in omnie-core (ADR-0009 W5b), so the web build builds them the same way.
pub(crate) use omnie_core::project_figures::{EconomicProjectJson, FROM};

/// The answers as the page shows them (omnie_core::project_figures::project_json).
pub(crate) fn project_json(
    costs: Option<&ProjectCostTotals>,
    invoiced: Option<&ProjectInvoiced>,
) -> Result<EconomicProjectJson, String> {
    omnie_core::project_figures::project_json(costs, invoiced).map_err(str::to_owned)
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
/// paired with an e-conomic project; `to` is today where the person is (YYYY-MM-DD). With `invoices`, which the page
/// sets only where the connection says it can answer them (project-invoices), its invoices one by one as well.
#[tauri::command]
pub(crate) async fn economic_project(
    state: State<'_, AppState>,
    key: String,
    to: String,
    invoices: Option<bool>,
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
    let ask_invoices = invoices.unwrap_or(false);
    let (costs, invoiced, invoices) = tokio::join!(
        live.client
            .project_cost_totals(&paired.connection_id, &paired.source_project_id, FROM, &to),
        live.client
            .project_invoiced(&paired.connection_id, &paired.source_project_id, FROM, &to),
        async {
            if ask_invoices {
                Some(
                    live.client
                        .project_invoices(&paired.connection_id, &paired.source_project_id, FROM, &to)
                        .await,
                )
            } else {
                None
            }
        },
    );
    let json = combine(costs, invoiced)?;
    Ok(attach(json, invoices))
}

/// The invoices one by one beside the rest of the read: left out where the connection can't give them, and any other
/// failure said on its own, so the figures still show.
fn attach(json: EconomicProjectJson, invoices: Option<Result<ProjectInvoices, ConnectError>>) -> EconomicProjectJson {
    let invoices = match invoices {
        None => None,
        Some(Err(e)) if e.code == ConnectErrorCode::CapabilityMissing => None,
        Some(Err(e)) => Some(Err(read_code(&e))),
        Some(Ok(v)) => Some(Ok(v)),
    };
    omnie_core::project_figures::with_invoices(json, invoices.as_ref().map(|r| r.as_ref().map_err(|c| *c)))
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
    use omnie_core::contract::{Currency, ErrorCode};
    use omnie_core::project_figures::CostLineJson;

    // The web build says a project's read failure with omnie_core::project_figures::code_of, from Connect's own error code;
    // the desktop with read_code, from its client's. For every code Connect answers, the two say the same.
    #[test]
    fn the_web_build_says_each_connect_error_as_the_desktop_does() {
        for code in [
            ErrorCode::Unauthorized,
            ErrorCode::NotFound,
            ErrorCode::BadRequest,
            ErrorCode::CapabilityMissing,
            ErrorCode::NeedsReconnect,
            ErrorCode::SourceUnavailable,
            ErrorCode::RateLimited,
            ErrorCode::Internal,
        ] {
            let desktop = read_code(&ConnectError {
                code: code.into(),
                status: Some(400),
                retry_after_seconds: None,
            });
            assert_eq!(omnie_core::project_figures::code_of(&code), desktop, "{code:?}");
        }
    }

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

    fn invoices(currency: &str, at: &str) -> ProjectInvoices {
        serde_json::from_value(serde_json::json!({
            "connectionId": "c1", "sourceProjectId": "s1",
            "period": {"from": FROM, "to": "2026-12-08"},
            "currency": currency,
            "items": [
                {"number": "553", "date": "2026-11-02", "dueDate": "2026-11-10", "netAmount": "4000.00", "grossAmount": "5000.00", "remainder": "1250.50"},
                {"number": "554", "date": "2026-11-20", "dueDate": null, "netAmount": "-400", "grossAmount": "-500", "remainder": "0"}
            ],
            "retrievedAt": at
        }))
        .unwrap()
    }

    #[test]
    fn the_invoices_come_one_by_one_beside_the_figures_and_their_failure_is_their_own() {
        let at = "2026-12-08T09:00:02Z";
        let read = || combine(Ok(costs("DKK", at)), Ok(invoiced("DKK", at))).unwrap();
        let json = attach(read(), Some(Ok(invoices("DKK", "2026-12-08T09:00:01Z"))));
        let items = json.invoices.unwrap();
        assert_eq!(
            items[0],
            omnie_core::project_figures::InvoiceJson {
                number: "553".into(),
                date: "2026-11-02".into(),
                due_date: Some("2026-11-10".into()),
                net_amount: "4000".into(),
                gross_amount: "5000".into(),
                remainder: "1250.5".into(),
            }
        );
        assert_eq!(
            (items[1].due_date.as_deref(), items[1].net_amount.as_str()),
            (None, "-400")
        );
        // Read earlier than the rest, so the read's time is theirs.
        assert_eq!(json.retrieved_at, "2026-12-08T09:00:01Z");
        assert_eq!(json.invoices_error, None);
        // Not asked, or not given: nothing, and no error.
        let not_asked = attach(read(), None);
        assert_eq!((not_asked.invoices, not_asked.invoices_error), (None, None));
        let err = |code| ConnectError {
            code,
            status: None,
            retry_after_seconds: None,
        };
        let missing = attach(read(), Some(Err(err(ConnectErrorCode::CapabilityMissing))));
        assert_eq!((missing.invoices, missing.invoices_error), (None, None));
        // Failed: said, and the figures still there.
        let failed = attach(read(), Some(Err(err(ConnectErrorCode::RateLimited))));
        assert_eq!(
            (failed.invoices, failed.invoices_error),
            (None, Some("economic-rate-limited"))
        );
        assert_eq!(failed.net_invoiced.as_deref(), Some("5000"));
        // About another currency or other days: never shown beside the rest.
        let other = attach(read(), Some(Ok(invoices("EUR", at))));
        assert_eq!(
            (other.invoices, other.invoices_error),
            (None, Some("economic-unavailable"))
        );
        let mut shorter = invoices("DKK", at);
        shorter.period.to = BusinessDate::parse("2026-12-07").unwrap();
        let shorter = attach(read(), Some(Ok(shorter)));
        assert_eq!(
            (shorter.invoices, shorter.invoices_error),
            (None, Some("economic-unavailable"))
        );
        assert_eq!(shorter.retrieved_at, at);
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
