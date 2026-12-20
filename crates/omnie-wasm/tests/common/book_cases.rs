//! Invented workbooks for the export's native tests and the wasm parity run: the JSON the page sends `save_workbook`
//! (a `Book`), and what `write_workbook` must answer for it. No real client data.
#![allow(dead_code, clippy::unwrap_used, clippy::expect_used)]

/// What a case expects: the file's bytes, or the code the desktop answers with.
pub enum Want {
    Bytes,
    Code(&'static str),
}

pub struct BookCase {
    pub name: &'static str,
    pub json: String,
    pub want: Want,
}

fn sheet_named(name: &str) -> String {
    format!(
        r#"{{"sheets":[{{"name":{name},"rows":[{{"cells":[{{"kind":"text","text":"Nr."}},{{"kind":"text","text":"Beløb"}}],"look":"header"}},{{"cells":[{{"kind":"text","text":"001 Prøvevej"}},{{"kind":"amount","amount":"1250000.50"}}]}}]}}]}}"#,
        name = serde_json::to_string(name).unwrap()
    )
}

pub fn cases() -> Vec<BookCase> {
    let ok = |name: &'static str, json: String| BookCase {
        name,
        json,
        want: Want::Bytes,
    };
    let bad = |name: &'static str, json: String, code: &'static str| BookCase {
        name,
        json,
        want: Want::Code(code),
    };
    let many_sheets = {
        let sheets: Vec<String> = (1..=9).map(|i| format!(r#"{{"name":"Ark {i}","rows":[]}}"#)).collect();
        format!(r#"{{"sheets":[{}]}}"#, sheets.join(","))
    };
    vec![
        // What the webview builds for a report: six sheets, every look, amounts, counts and empty cells.
        ok(
            "the webview's own book",
            include_str!("../../../../apps/desktop/src/lib/book-case.json").to_owned(),
        ),
        // What the webview builds for a sales calculation (module 1c): formulas, inputs, the keys' column hidden.
        ok(
            "the webview's calculation",
            include_str!("../../../../apps/desktop/src/lib/calculation-case.json").to_owned(),
        ),
        // What the webview builds for a revised project budget (module 3): beside the budget it revises, with a line
        // added and one removed.
        ok(
            "the webview's budget",
            include_str!("../../../../apps/desktop/src/lib/budget-case.json").to_owned(),
        ),
        ok("one small sheet", sheet_named("Projekter")),
        ok(
            "every kind of cell, frozen, with empty cells",
            r#"{"sheets":[{"name":"Tidslinje","freezeRows":1,"freezeColumns":1,"rows":[{"cells":[{"kind":"text","text":"Titel"}],"look":"title"},{"cells":[{"kind":"text","text":"Sektion"}],"look":"section"},{"cells":[{"kind":"text","text":"Nr."},null,{"kind":"text","text":"Måneder"}],"look":"header"},{"cells":[{"kind":"text","text":"=SUM(A1)"},null,{"kind":"count","count":12}]},{"cells":[{"kind":"amount","amount":"-1234.5"},{"kind":"amount","amount":"0"},{"kind":"count","count":0}],"look":"strong"},{"cells":[{"kind":"text","text":"Note med æ, ø og å <&>"}],"look":"note"}]},{"name":"Anden","rows":[]}]}"#.to_owned(),
        ),
        ok(
            "formulas with Omnie's figures, inputs and a hidden column",
            r#"{"sheets":[{"name":"Kalkulation","freezeRows":2,"hiddenColumns":[0],"rows":[{"cells":[{"kind":"text","text":"omnie-calculation"},{"kind":"text","text":"Prøvevej 1"}],"look":"title"},{"cells":[null,{"kind":"text","text":"Antal"},{"kind":"text","text":"Enhedspris"},{"kind":"text","text":"I alt"}],"look":"header"},{"cells":[{"kind":"text","text":"item"},{"kind":"number","number":"2.4","input":true},{"kind":"amount","amount":"12.5","input":true},{"kind":"formula","formula":"B3*C3","amount":"30"}]},{"cells":[{"kind":"text","text":"group"},{"kind":"count","count":4,"input":true},null,{"kind":"formula","formula":"IF(D3>0,D3*B4,\"\")"}],"look":"strong"}]}]}"#.to_owned(),
        ),
        bad("not json", "{".to_owned(), "invalid-request"),
        bad(
            "a formula Omnie doesn't write",
            r#"{"sheets":[{"name":"A","rows":[{"cells":[{"kind":"formula","formula":"HYPERLINK(\"https://example.com\")"}]}]}]}"#.to_owned(),
            "invalid-request",
        ),
        bad("an unknown field", r#"{"sheets":[],"extra":1}"#.to_owned(), "invalid-request"),
        bad("no sheets", r#"{"sheets":[]}"#.to_owned(), "invalid-request"),
        bad("nine sheets", many_sheets, "invalid-request"),
        bad("a sheet name Excel refuses", sheet_named("A/B"), "invalid-request"),
        bad(
            "an amount that is not an exact decimal",
            r#"{"sheets":[{"name":"A","rows":[{"cells":[{"kind":"amount","amount":"1e5"}]}]}]}"#.to_owned(),
            "invalid-request",
        ),
    ]
}
