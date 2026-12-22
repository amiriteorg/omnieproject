//! The PDF writer (module 2): an offer as a file every reader opens, which holds text and lines and nothing that
//! runs, the same for the same document, and refused where it can't be written. Invented data only.
#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic, clippy::indexing_slicing)]

use omnie_files::pdf_write::{
    Bar, Block, ChartColumn, Column, Document, Fact, FigureItem, Footer, KeyItem, MAX_ROWS, MAX_SPANS, PdfError,
    Sender, Span, TableRow, Tick, Tone, TotalRow, write_pdf,
};

fn text(s: &str) -> String {
    s.to_owned()
}

fn column(label: &str, width: u8, right: bool) -> Column {
    Column {
        label: text(label),
        width,
        right,
    }
}

fn row(cells: [&str; 4], note: &str) -> TableRow {
    TableRow {
        cells: cells.iter().map(|c| text(c)).collect(),
        note: text(note),
    }
}

fn columns() -> Vec<Column> {
    vec![
        column("Beskrivelse", 6, false),
        column("Antal", 1, true),
        column("Enhedspris", 2, true),
        column("Beløb", 2, true),
    ]
}

/// An invented offer, as the page writes one.
fn offer() -> Document {
    Document {
        title: text("Tilbud: Altaner, Testvej 12"),
        lang: text("da"),
        sender: Sender {
            name: text("Eksempel Altaner ApS"),
            lines: vec![text("Prøvegade 1, 8000 Aarhus C"), text("CVR 12345678")],
        },
        mark: Some(text("UDKAST")),
        blocks: vec![
            Block::Addressed {
                to: vec![text("Andelsboligforeningen Testgården"), text("Testvej 12")],
                facts: vec![
                    Fact {
                        label: text("Dato"),
                        value: text("19.12.2026"),
                    },
                    Fact {
                        label: text("Gyldigt til"),
                        value: text("18.01.2027"),
                    },
                ],
            },
            Block::Title {
                text: text("Tilbud: Altaner, Testvej 12"),
            },
            Block::Text {
                text: text("Vi har hermed fornøjelsen at give tilbud.\nPriserne er faste."),
            },
            Block::Table {
                columns: columns(),
                rows: vec![
                    row(
                        ["Type A, hængealtan", "12", "48.600,00", "583.200,00"],
                        "Galvaniseret stål, glasværn.",
                    ),
                    row(["Byggeplads", "1", "62.500,00", "62.500,00"], ""),
                ],
            },
            Block::Totals {
                rows: vec![
                    TotalRow {
                        label: text("I alt ekskl. moms"),
                        amount: text("645.700,00 kr."),
                        strong: false,
                    },
                    TotalRow {
                        label: text("Moms 25 %"),
                        amount: text("161.425,00 kr."),
                        strong: false,
                    },
                    TotalRow {
                        label: text("I alt inkl. moms"),
                        amount: text("807.125,00 kr."),
                        strong: true,
                    },
                ],
            },
            Block::Heading {
                text: text("Forbehold"),
            },
            Block::Text {
                text: text("Tilbuddet er givet efter AB 18."),
            },
            Block::Sign {
                lines: vec![
                    text("Dato og underskrift, kunden"),
                    text("Dato og underskrift, Eksempel Altaner ApS"),
                ],
            },
        ],
        footer: Footer {
            text: text("Tilbud K-7f3a2c · version 3"),
            page: text("Side {page} af {pages}"),
        },
    }
}

fn as_text(bytes: &[u8]) -> &str {
    std::str::from_utf8(bytes).expect("the file is ASCII")
}

/// The objects as the cross-reference table says they are: each offset is where `<n> 0 obj` starts.
fn objects(pdf: &str) -> Vec<String> {
    let start: usize = pdf
        .rsplit("startxref\n")
        .next()
        .and_then(|t| t.lines().next())
        .and_then(|n| n.parse().ok())
        .expect("startxref");
    let xref = pdf.get(start..).expect("xref offset");
    assert!(xref.starts_with("xref\n0 "), "startxref points at the table");
    let mut lines = xref.lines().skip(1);
    let count: usize = lines
        .next()
        .and_then(|l| l.split(' ').nth(1))
        .and_then(|n| n.parse().ok())
        .expect("count");
    assert_eq!(lines.next(), Some("0000000000 65535 f "));
    (1..count)
        .map(|n| {
            let entry = lines.next().expect("an entry per object");
            assert_eq!(entry.len(), 19, "each entry is 20 bytes with its line feed");
            let offset: usize = entry.get(..10).and_then(|o| o.parse().ok()).expect("offset");
            let object = pdf.get(offset..).expect("object offset");
            assert!(object.starts_with(&format!("{n} 0 obj\n")), "object {n} at {offset}");
            object.split("\nendobj\n").next().expect("endobj").to_owned()
        })
        .collect()
}

#[test]
fn an_offer_is_a_pdf_every_reader_opens() {
    let bytes = write_pdf(&offer()).expect("written");
    assert!(
        bytes.is_ascii(),
        "every byte is ASCII: letters past it are octal escapes"
    );
    let pdf = as_text(&bytes);
    assert!(pdf.starts_with("%PDF-1.7\n"));
    assert!(pdf.ends_with("%%EOF\n"));
    let objects = objects(pdf);
    assert_eq!(
        objects.len(),
        7,
        "catalog, pages, two fonts, information, one page and its content"
    );
    assert!(objects[0].contains("/Type /Catalog /Pages 2 0 R /Lang (da)"));
    assert!(objects[1].contains("/Kids [6 0 R] /Count 1 /MediaBox [0 0 595.276 841.89]"));
    assert!(objects[2].contains("/BaseFont /Helvetica /Encoding /WinAnsiEncoding"));
    assert!(objects[3].contains("/BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding"));
    assert!(
        objects[4].starts_with("5 0 obj\n<< /Title <FEFF0054"),
        "the title in UTF-16"
    );
    // The stream's length is its bytes up to `endstream`.
    let content = &objects[6];
    let length: usize = content
        .split("/Length ")
        .nth(1)
        .and_then(|t| t.split(' ').next())
        .and_then(|n| n.parse().ok())
        .expect("length");
    let stream = content
        .split("stream\n")
        .nth(1)
        .and_then(|s| s.strip_suffix("endstream"))
        .expect("stream");
    assert_eq!(stream.len(), length);
    // What it says, Danish letters as WinAnsi codes: ø is \370, æ \346, å \345.
    for said in [
        "(Eksempel Altaner ApS)",
        "(Andelsboligforeningen Testg\\345rden)",
        "(583.200,00)",
        "(I alt inkl. moms)",
        "(Side 1 af 1)",
        "(UDKAST)",
    ] {
        assert!(stream.contains(said), "{said}");
    }
    assert!(stream.contains("(Vi har hermed forn\\370jelsen at give tilbud.)"));
}

#[test]
fn nothing_in_it_runs_or_fetches_whatever_the_text_says() {
    let mut doc = offer();
    let hostile = ") Tj ET /OpenAction << /S /JavaScript /JS (app.alert(1)) >> /URI (https://example.invalid) BT (";
    doc.blocks.push(Block::Text { text: text(hostile) });
    doc.title = text(hostile);
    let bytes = write_pdf(&doc).expect("written");
    let pdf = as_text(&bytes);
    let objects = objects(pdf);
    // The structure is the writer's own: no action, link, form, annotation or attachment anywhere in it.
    for object in &objects[..5] {
        for word in [
            "/OpenAction",
            "/AA",
            "/JavaScript",
            "/JS",
            "/URI",
            "/Launch",
            "/AcroForm",
            "/Annots",
            "/EmbeddedFile",
            "/Names",
        ] {
            assert!(!object.contains(word), "{word} in {object}");
        }
    }
    for page in objects.iter().skip(5).step_by(2) {
        assert!(
            page.ends_with("<< /Type /Page /Parent 2 0 R /Contents 7 0 R >>"),
            "{page}"
        );
    }
    // The text is a string drawn on the page: its parentheses are escaped, so it never closes the string.
    assert!(pdf.contains("(\\) Tj ET /OpenAction << /S /JavaScript /JS \\(app.alert\\(1\\)\\) >> /URI \\(https://example.invalid\\) BT \\()"));
}

#[test]
fn the_same_document_gives_the_same_bytes() {
    assert_eq!(
        write_pdf(&offer()).expect("written"),
        write_pdf(&offer()).expect("written")
    );
}

#[test]
fn a_long_table_runs_over_pages_with_its_head_on_each() {
    let mut doc = offer();
    let rows = (1..=120).map(|i| {
        row(
            ["Type med en beskrivelse", "3", "12.345,00", "37.035,00"],
            if i % 7 == 0 { "En note." } else { "" },
        )
    });
    doc.blocks[3] = Block::Table {
        columns: columns(),
        rows: rows.collect(),
    };
    // A row taller than a page, which runs on over the next.
    doc.blocks.insert(
        4,
        Block::Table {
            columns: columns(),
            rows: vec![row([&"ord ".repeat(480), "1", "1,00", "1,00"], &"noten ".repeat(330))],
        },
    );
    let bytes = write_pdf(&doc).expect("written");
    let pdf = as_text(&bytes);
    let objects = objects(pdf);
    let pages = (objects.len() - 5) / 2;
    assert!(pages >= 5, "{pages} pages");
    assert!(objects[1].contains(&format!("/Count {pages} ")));
    for (i, content) in objects.iter().skip(6).step_by(2).enumerate() {
        let number = i + 1;
        assert!(
            content.contains(&format!("(Side {number} af {pages})")),
            "page {number}'s number"
        );
        assert!(content.contains("(Eksempel Altaner ApS)"), "page {number}'s sender");
        // Every page but the last few (totals and terms, after the tables) has the table's head.
        if number < pages - 1 {
            assert!(content.contains("(Beskrivelse)"), "page {number}'s head");
        }
        // Nothing is drawn below the text's bottom but the footer: every text's baseline is above 24 mm.
        for line in content
            .lines()
            .filter(|l| l.starts_with("BT ") && !l.contains("/F1 8 Tf"))
        {
            let y: f64 = line
                .split(" Td ")
                .next()
                .and_then(|t| t.rsplit(' ').next())
                .and_then(|n| n.parse().ok())
                .expect("y");
            assert!(y > 68.0, "page {number}: {line}");
        }
    }
    assert_eq!(pdf.matches("(37.035,00)").count(), 120, "every row once");
}

fn ticks(at: &[i32]) -> Vec<Tick> {
    at.iter()
        .map(|&at| Tick {
            at,
            label: at.to_string(),
        })
        .collect()
}

fn key() -> Vec<KeyItem> {
    vec![
        KeyItem {
            label: text("Som solgt"),
            tone: Tone::Ink,
            ring: true,
        },
        KeyItem {
            label: text("Forventet nu"),
            tone: Tone::Ink,
            ring: false,
        },
    ]
}

fn chart(months: usize, from: i32, to: i32) -> Block {
    Block::Chart {
        ticks: ticks(&[-500, 0, 1_000]),
        columns: (0..months)
            .map(|i| ChartColumn {
                label: format!("m{i}"),
                bars: vec![Bar {
                    from,
                    to,
                    tone: Tone::Blue,
                }],
            })
            .collect(),
        key: key(),
    }
}

fn span(i: usize) -> Span {
    Span {
        label: format!("Projekt {i}"),
        from: 0,
        to: 250,
        value: format!("{i} %"),
        bad: i == 0,
    }
}

/// The bars filled on the pages: each `x y wide tall`, in points up from the page's foot.
fn filled(pdf: &str) -> Vec<[f64; 4]> {
    pdf.lines()
        .filter_map(|l| l.strip_suffix(" re f"))
        .map(|l| {
            let n: Vec<f64> = l.rsplit(' ').take(4).map(|n| n.parse().expect("a number")).collect();
            [n[3], n[2], n[1], n[0]]
        })
        .collect()
}

#[test]
fn a_charts_bars_stand_on_its_zero_as_tall_as_their_share_and_side_by_side() {
    let mut doc = offer();
    let Block::Chart {
        ticks,
        mut columns,
        key,
    } = chart(2, 0, 1_000)
    else {
        unreachable!()
    };
    columns[1].bars[0] = Bar {
        from: 0,
        to: -500,
        tone: Tone::Gray,
    };
    // Nothing that month: no bar, not a line of one.
    columns.push(ChartColumn {
        label: text("m2"),
        bars: vec![Bar {
            from: 0,
            to: 0,
            tone: Tone::Ink,
        }],
    });
    doc.blocks = vec![Block::Chart { ticks, columns, key }];
    let bytes = write_pdf(&doc).expect("written");
    let pdf = as_text(&bytes);
    let bars = filled(pdf);
    assert_eq!(bars.len(), 2);
    let ([x1, y1, w1, h1], [x2, y2, w2, h2]) = (bars[0], bars[1]);
    assert!((h1 - 2.0 * h2).abs() < 0.01, "{h1} is twice {h2}");
    assert!((y1 - (y2 + h2)).abs() < 0.01, "both stand on zero");
    assert!(x2 >= x1 + w1 && (w1 - w2).abs() < 0.01, "side by side, as wide");
    for said in ["(m0)", "(m1)", "(m2)", "(-500)", "(1000)", "(Som solgt)"] {
        assert!(pdf.contains(said), "{said}");
    }
}

#[test]
fn a_months_names_never_run_into_one_another() {
    let mut doc = offer();
    let Block::Chart {
        ticks,
        mut columns,
        key,
    } = chart(24, 0, 500)
    else {
        unreachable!()
    };
    for (i, c) in columns.iter_mut().enumerate() {
        c.label = format!("sept. 20{i:02}");
    }
    doc.blocks = vec![Block::Chart { ticks, columns, key }];
    let bytes = write_pdf(&doc).expect("written");
    let named = as_text(&bytes).matches("(sept. 20").count();
    assert!((6..24).contains(&named), "{named} of 24 months named");
    assert_eq!(filled(as_text(&bytes)).len(), 24, "and every month drawn");
}

#[test]
fn a_chart_of_rows_says_each_row_and_runs_over_pages_with_its_axis_on_each() {
    let mut doc = offer();
    doc.blocks = vec![Block::Spans {
        ticks: ticks(&[-1_000, 0, 1_000]),
        rows: (0..90).map(span).collect(),
        key: key(),
    }];
    let bytes = write_pdf(&doc).expect("written");
    let pdf = as_text(&bytes);
    let pages = (objects(pdf).len() - 5) / 2;
    assert!(pages >= 3, "{pages} pages");
    assert_eq!(pdf.matches("(-1000)").count(), pages, "the axis on every page");
    for i in 0..90 {
        assert_eq!(pdf.matches(&format!("(Projekt {i})")).count(), 1);
    }
    // One is to be looked at: its line and marks, and what it says, are red. A ring and a dot each, and the key's two.
    assert_eq!(pdf.matches("0.733 0.18 0.11").count(), 4);
    assert_eq!(pdf.matches(" c h ").count(), 2 * 90 + 2);
}

#[test]
fn a_heading_stays_with_the_chart_it_is_over() {
    let mut doc = offer();
    let heading = "Ind og ud";
    for lines in 0..45 {
        doc.blocks = vec![
            Block::Text {
                text: "linje\n".repeat(lines),
            },
            Block::Heading { text: text(heading) },
            Block::Text { text: text("Sagt.") },
            chart(3, 0, 500),
        ];
        let bytes = write_pdf(&doc).expect("written");
        let objects = objects(as_text(&bytes));
        let page = objects.iter().find(|o| o.contains("(Ind og ud)")).expect("the heading");
        assert!(
            page.contains("(m0)"),
            "{lines} lines: the chart is on its heading's page"
        );
    }
}

#[test]
fn figures_stand_side_by_side_each_part_level() {
    let mut doc = offer();
    let figure = |label: &str, bad| FigureItem {
        label: text(label),
        value: text("1.000 kr."),
        note: text("en note"),
        bad,
    };
    doc.blocks = vec![Block::Figures {
        items: vec![
            figure("Kort", false),
            figure(
                "Et navn så langt, at det fylder mere end en enkelt linje i sin kolonne",
                true,
            ),
        ],
    }];
    let bytes = write_pdf(&doc).expect("written");
    let values: Vec<&str> = as_text(&bytes).lines().filter(|l| l.contains("(1.000 kr.)")).collect();
    let y = |l: &str| {
        l.split(" Td ")
            .next()
            .and_then(|t| t.rsplit(' ').next())
            .map(str::to_owned)
    };
    assert_eq!(values.len(), 2);
    assert_eq!(y(values[0]), y(values[1]), "on one line across");
    assert!(!values[0].contains("0.733 0.18 0.11") && values[1].contains("0.733 0.18 0.11"));
}

#[test]
fn a_chart_that_cant_be_drawn_is_refused() {
    let refused = |block: Block| {
        let mut doc = offer();
        doc.blocks = vec![block];
        write_pdf(&doc).expect_err("refused")
    };
    let spans = |at: &[i32], rows: Vec<Span>| Block::Spans {
        ticks: ticks(at),
        rows,
        key: vec![],
    };
    assert_eq!(refused(chart(0, 0, 1)), PdfError::Chart(0));
    assert_eq!(refused(chart(37, 0, 1)), PdfError::Chart(0));
    assert_eq!(refused(chart(1, 0, 1_001)), PdfError::Chart(0));
    assert_eq!(refused(chart(1, -501, 0)), PdfError::Chart(0));
    assert_eq!(refused(spans(&[0], vec![span(1)])), PdfError::Chart(0));
    assert_eq!(refused(spans(&[0, 0, 500], vec![span(1)])), PdfError::Chart(0));
    assert_eq!(refused(spans(&[500, 0], vec![span(1)])), PdfError::Chart(0));
    assert_eq!(refused(spans(&[i32::MIN, i32::MAX], vec![span(1)])), PdfError::Chart(0));
    assert_eq!(refused(spans(&[0, 500], vec![])), PdfError::Chart(0));
    assert_eq!(
        refused(spans(&[0, 500], (0..=MAX_SPANS).map(span).collect())),
        PdfError::Chart(0)
    );
    assert_eq!(refused(Block::Figures { items: vec![] }), PdfError::Lines(0));
}

#[test]
fn what_cant_be_written_is_refused() {
    let refused = |change: &dyn Fn(&mut Document)| {
        let mut doc = offer();
        change(&mut doc);
        write_pdf(&doc).expect_err("refused")
    };
    assert_eq!(refused(&|d| d.blocks.clear()), PdfError::Blocks);
    assert_eq!(refused(&|d| d.lang = text("de")), PdfError::Lang);
    // A row without a cell for each column, a column of width 0, and one too narrow beside the others.
    assert_eq!(
        refused(&|d| d.blocks[3] = Block::Table {
            columns: columns(),
            rows: vec![TableRow {
                cells: vec![text("a")],
                note: text("")
            }]
        }),
        PdfError::Table(3)
    );
    assert_eq!(
        refused(&|d| d.blocks[3] = Block::Table {
            columns: vec![column("a", 0, false)],
            rows: vec![]
        }),
        PdfError::Table(3)
    );
    assert_eq!(
        refused(&|d| d.blocks[3] = Block::Table {
            columns: vec![column("a", 12, false), column("b", 12, false), column("c", 1, true)],
            rows: vec![]
        }),
        PdfError::Table(3)
    );
    assert_eq!(
        refused(&|d| d.blocks[3] = Block::Table {
            columns: columns(),
            rows: (0..=MAX_ROWS).map(|_| row(["a", "1", "1", "1"], "")).collect()
        }),
        PdfError::Table(3)
    );
    assert_eq!(
        refused(&|d| d.blocks[0] = Block::Addressed {
            to: vec![text("a"); 7],
            facts: vec![]
        }),
        PdfError::Lines(0)
    );
    assert_eq!(
        refused(&|d| d.blocks[7] = Block::Sign { lines: vec![] }),
        PdfError::Lines(7)
    );
    assert_eq!(
        refused(&|d| d.blocks[1] = Block::Title { text: "a".repeat(301) }),
        PdfError::TooLong
    );
    assert_eq!(refused(&|d| d.mark = Some("a".repeat(41))), PdfError::TooLong);
    // A megabyte of text: more than the pages a document may run to.
    assert_eq!(
        refused(&|d| d.blocks = (0..50)
            .map(|_| Block::Text {
                text: "WWW ".repeat(5_000)
            })
            .collect()),
        PdfError::Pages
    );
    assert_eq!(
        refused(&|d| d.blocks = (0..60)
            .map(|_| Block::Text {
                text: "ord ".repeat(5_000)
            })
            .collect()),
        PdfError::TooLarge
    );
}

#[test]
fn the_document_is_read_strictly() {
    let json = r#"{"title":"T","lang":"da","sender":{"name":"S"},"blocks":[{"kind":"text","text":"x"}],"footer":{"text":"","page":"{page}"}}"#;
    let doc: Document = serde_json::from_str(json).expect("read");
    assert!(write_pdf(&doc).is_ok());
    for bad in [
        r#"{"title":"T","lang":"da","sender":{"name":"S"},"blocks":[{"kind":"text","text":"x","link":"https://x"}],"footer":{"text":"","page":""}}"#,
        r#"{"title":"T","lang":"da","sender":{"name":"S"},"blocks":[{"kind":"image","src":"x"}],"footer":{"text":"","page":""}}"#,
        r#"{"title":"T","lang":"da","sender":{"name":"S"},"blocks":[],"footer":{"text":"","page":""},"script":"x"}"#,
    ] {
        assert!(serde_json::from_str::<Document>(bad).is_err(), "{bad}");
    }
}

#[test]
fn the_edges_still_make_a_sound_file() {
    // Empty texts, a mark of spaces, a table with no rows, a footer without the page's number, a text of line breaks only.
    let doc = Document {
        title: text(""),
        lang: text("en"),
        sender: Sender {
            name: text(""),
            lines: vec![],
        },
        mark: Some(text("   ")),
        blocks: vec![
            Block::Addressed {
                to: vec![],
                facts: vec![],
            },
            Block::Title { text: text("") },
            Block::Text { text: text("\n\n\n") },
            Block::Table {
                columns: vec![column("Only", 12, false)],
                rows: vec![],
            },
            Block::Totals {
                rows: vec![TotalRow {
                    label: text(""),
                    amount: text(""),
                    strong: true,
                }],
            },
            Block::Sign { lines: vec![text("")] },
        ],
        footer: Footer {
            text: text(""),
            page: text("no number"),
        },
    };
    let bytes = write_pdf(&doc).expect("written");
    let pdf = as_text(&bytes);
    assert_eq!(objects(pdf).len(), 7, "one page");
    assert!(!pdf.contains("0.7071"), "a mark of spaces is no mark");
    assert!(pdf.contains("(no number)"));
    assert!(pdf.contains("/Lang (en)"));
    // The longest texts each block may have fit, and a cell and a note of the most characters run on over pages.
    let mut most = offer();
    most.title = "W".repeat(300);
    most.blocks[1] = Block::Title { text: "W".repeat(300) };
    most.blocks[0] = Block::Addressed {
        to: vec!["W".repeat(160); 6],
        facts: vec![
            Fact {
                label: "W".repeat(80),
                value: "W".repeat(160)
            };
            6
        ],
    };
    most.blocks[3] = Block::Table {
        columns: columns(),
        rows: vec![row([&"W ".repeat(1000), "1", "1", "1"], &"W ".repeat(1000))],
    };
    // Under a sender with the most it may say, and totals whose amounts are too wide to sit beside their labels.
    most.sender = Sender {
        name: "W".repeat(160),
        lines: vec!["W".repeat(160); 6],
    };
    most.blocks[4] = Block::Totals {
        rows: vec![
            TotalRow {
                label: "W".repeat(80),
                amount: "W".repeat(80),
                strong: true
            };
            6
        ],
    };
    // Lines to sign on with the longest labels, last on a page that is nearly full.
    most.blocks[7] = Block::Sign {
        lines: vec!["W".repeat(160); 3],
    };
    most.blocks.insert(
        7,
        Block::Text {
            text: "ord ".repeat(1_300),
        },
    );
    // The longest footer, which wraps short of the page's number.
    most.footer = Footer {
        text: "W".repeat(80),
        page: text("Side {page} af {pages}"),
    };
    let bytes = write_pdf(&most).expect("written");
    let pdf = as_text(&bytes);
    // The sender's name on the pages after the first is one line, shortened with "…" (\205).
    assert!(pdf.contains("WWW\\205) Tj"));
    for content in objects(pdf).iter().skip(6).step_by(2) {
        // The footer's lines (8 points: "W" is 7.552 wide) end left of the page's number.
        let foot: Vec<(f64, &str)> = content
            .lines()
            .filter(|l| l.contains("/F1 8 Tf"))
            .map(|l| {
                (
                    l.split(" Tf ")
                        .nth(1)
                        .and_then(|t| t.split(' ').next())
                        .and_then(|n| n.parse().ok())
                        .expect("x"),
                    l,
                )
            })
            .collect();
        let number_x = foot
            .iter()
            .find(|(_, l)| l.contains("(Side "))
            .map(|(x, _)| *x)
            .expect("page number");
        for (x, line) in foot.iter().filter(|(_, l)| !l.contains("(Side ")) {
            let ws = line.matches('W').count() as f64;
            assert!(x + ws * 7.552 < number_x, "{line}");
        }
        for line in content
            .lines()
            .filter(|l| l.starts_with("BT ") && !l.contains("/F1 8 Tf"))
        {
            let at: Vec<f64> = line
                .split(" Td ")
                .next()
                .map(|t| t.rsplit(' ').take(2).filter_map(|n| n.parse().ok()).collect())
                .unwrap_or_default();
            let (y, x) = (at[0], at[1]);
            // Inside the text's area: above the footer, below the page's top, right of the margin.
            assert!(y > 68.0 && y < 842.0 && x >= 56.0, "{line}");
        }
    }
}
