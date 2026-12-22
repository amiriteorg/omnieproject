//! Invented documents for the PDF writer's native tests and the wasm parity run: the JSON the page sends
//! `save_document` (a `Document`, module 2), and what `write_document` must answer for it. No real client data.
#![allow(dead_code, clippy::unwrap_used, clippy::expect_used)]

/// What a case expects: the file's bytes, or the code.
pub enum Want {
    Bytes,
    Code(&'static str),
}

pub struct DocumentCase {
    pub name: &'static str,
    pub json: String,
    pub want: Want,
}

/// A document with these blocks (JSON, comma-separated).
fn with_blocks(blocks: &str) -> String {
    format!(
        r#"{{"title":"Tilbud","lang":"da","sender":{{"name":"Eksempel ApS"}},"blocks":[{blocks}],"footer":{{"text":"Tilbud","page":"Side {{page}} af {{pages}}"}}}}"#
    )
}

pub fn cases() -> Vec<DocumentCase> {
    let ok = |name: &'static str, json: String| DocumentCase {
        name,
        json,
        want: Want::Bytes,
    };
    let bad = |name: &'static str, json: String, code: &'static str| DocumentCase {
        name,
        json,
        want: Want::Code(code),
    };
    let long_rows: Vec<String> = (0..150)
        .map(|i| format!(r#"{{"cells":["Type {i} med æ, ø og å","3","12.345,00","37.035,00"],"note":"Note {i}"}}"#))
        .collect();
    let long_table = format!(
        r#"{{"kind":"table","columns":[{{"label":"Beskrivelse","width":6}},{{"label":"Antal","width":1,"right":true}},{{"label":"Enhedspris","width":2,"right":true}},{{"label":"Beløb","width":2,"right":true}}],"rows":[{}]}}"#,
        long_rows.join(",")
    );
    let too_much: Vec<String> = (0..60)
        .map(|_| format!(r#"{{"kind":"text","text":"{}"}}"#, "ord ".repeat(5_000)))
        .collect();
    vec![
        ok(
            "the webview's offer",
            include_str!("../../../../apps/desktop/src/lib/offer-case.json").to_owned(),
        ),
        ok(
            "the webview's report of the key figures",
            include_str!("../../../../apps/desktop/src/lib/key-figures-case.json").to_owned(),
        ),
        bad("a chart's mark past its ends", with_blocks(r#"{"kind":"chart","ticks":[{"at":0,"label":"0"},{"at":500,"label":"1"}],"columns":[{"label":"a","bars":[{"from":0,"to":501,"tone":"blue"}]}],"key":[]}"#), "invalid-request"),
        bad("a chart in a colour of its own", with_blocks(r##"{"kind":"chart","ticks":[{"at":0,"label":"0"},{"at":500,"label":"1"}],"columns":[{"label":"a","bars":[{"from":0,"to":1,"tone":"#ff0000"}]}],"key":[]}"##), "invalid-request"),
        ok("a draft over many pages", {
            let doc = with_blocks(&long_table);
            doc.replacen(r#""blocks""#, r#""mark":"UDKAST","blocks""#, 1)
        }),
        ok(
            "every block, in English, with letters the fonts haven't",
            r#"{"title":"Offer – Łódź","lang":"en","sender":{"name":"Example Ltd","lines":["1 Test Street","VAT 12345678"]},"blocks":[{"kind":"addressed","to":["Dvořák & Co."],"facts":[{"label":"Date","value":"19 December 2026"}]},{"kind":"title","text":"Offer"},{"kind":"heading","text":"Terms"},{"kind":"text","text":"One.\n\nTwo (with brackets) and a \\ backslash."},{"kind":"totals","rows":[{"label":"Total","amount":"1,000.00","strong":true}]},{"kind":"sign","lines":["Customer"]}],"footer":{"text":"","page":"{page}/{pages}"}}"#.to_owned(),
        ),
        bad("not json", "{".to_owned(), "invalid-request"),
        bad("an unknown field", with_blocks(r#"{"kind":"text","text":"x","link":"https://example.com"}"#), "invalid-request"),
        bad("an unknown block", with_blocks(r#"{"kind":"image","src":"https://example.com/x.png"}"#), "invalid-request"),
        bad("no blocks", with_blocks(""), "invalid-request"),
        bad("a row without a cell for each column", with_blocks(r#"{"kind":"table","columns":[{"label":"A","width":1},{"label":"B","width":1}],"rows":[{"cells":["a"]}]}"#), "invalid-request"),
        bad("more text than a document may hold", with_blocks(&too_much.join(",")), "export-too-large"),
    ]
}
