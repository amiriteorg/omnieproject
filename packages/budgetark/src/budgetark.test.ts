import { describe, expect, it } from "vitest";
import { findBudgetark } from "./find.ts";
import { excelAmount, plainDecimal, roundDecimal } from "./number.ts";
import { BudgetarkLayoutError, parseBudgetark, readMonthHeader, sumAmounts, UNSIGNED_MARKS } from "./parse.ts";
import { EXAMPLE_PROJECT, SYNTHETIC_PROJECTS, syntheticSheet, syntheticSheets } from "./synthetic.ts";
import { writeXlsx } from "./write.ts";
import { type CellValue, cellRef, crc32, openWorkbook, readFirstSheet, type Sheet, XlsxError } from "./xlsx.ts";

// A tiny .xlsx writer for the tests: real zip archives, stored or deflated, built in memory.
declare const CompressionStream: new (format: "deflate-raw") => { readable: unknown; writable: unknown };
declare class Blob {
  constructor(parts: readonly Uint8Array[]);
  stream(): { pipeThrough(t: unknown): unknown };
}
declare class Response {
  constructor(body: unknown);
  arrayBuffer(): Promise<ArrayBuffer>;
}
declare class TextEncoder {
  encode(s: string): Uint8Array;
}

const enc = new TextEncoder();

async function deflate(data: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer());
}

async function zip(files: Record<string, string | Uint8Array>, options: { deflate?: boolean; corrupt?: string } = {}): Promise<Uint8Array> {
  const parts: number[] = [];
  const central: number[] = [];
  const le = (n: number, bytes: number) => Array.from({ length: bytes }, (_, i) => (n >>> (8 * i)) & 0xff);
  for (const [name, content] of Object.entries(files)) {
    const raw = typeof content === "string" ? enc.encode(content) : content;
    const data = options.deflate ? await deflate(raw) : raw;
    const nameBytes = [...enc.encode(name)];
    const crc = options.corrupt === name ? crc32(raw) ^ 1 : crc32(raw);
    const method = options.deflate ? 8 : 0;
    const offset = parts.length;
    parts.push(...le(0x04034b50, 4), ...le(20, 2), ...le(0, 2), ...le(method, 2), ...le(0, 4), ...le(crc, 4));
    parts.push(...le(data.length, 4), ...le(raw.length, 4), ...le(nameBytes.length, 2), ...le(0, 2), ...nameBytes);
    for (const b of data) parts.push(b);
    central.push(...le(0x02014b50, 4), ...le(20, 2), ...le(20, 2), ...le(0, 2), ...le(method, 2), ...le(0, 4), ...le(crc, 4));
    central.push(...le(data.length, 4), ...le(raw.length, 4), ...le(nameBytes.length, 2), ...le(0, 2), ...le(0, 2), ...le(0, 2));
    central.push(...le(0, 2), ...le(0, 4), ...le(offset, 4), ...nameBytes);
  }
  const count = Object.keys(files).length;
  const eocd = [
    ...le(0x06054b50, 4),
    ...le(0, 4),
    ...le(count, 2),
    ...le(count, 2),
    ...le(central.length, 4),
    ...le(parts.length, 4),
    0,
    0,
  ];
  return new Uint8Array([...parts, ...central, ...eocd]);
}

const col = (c: number) => String.fromCharCode(65 + c);
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");

async function xlsx(sheet: Sheet, options: { deflate?: boolean; corrupt?: string } = {}): Promise<Uint8Array> {
  const strings: string[] = [];
  const rows = sheet.rows
    .map((row, r) => {
      const cells = row
        .map((v, c) => {
          if (!v) return "";
          const ref = `${col(c)}${r + 1}`;
          if (v.kind === "number") return `<c r="${ref}"><f>SUM(A1:A2)</f><v>${v.text}</v></c>`;
          if (v.kind === "error") return `<c r="${ref}" t="e"><f>1/0</f><v>${v.text}</v></c>`;
          if (v.kind === "boolean") return `<c r="${ref}" t="b"><v>${v.value ? 1 : 0}</v></c>`;
          strings.push(v.text);
          return `<c r="${ref}" t="s"><v>${strings.length - 1}</v></c>`;
        })
        .join("");
      return `<row r="${r + 1}">${cells}</row>`;
    })
    .join("");
  return zip(
    {
      "xl/workbook.xml": `<workbook><sheets><sheet name="${sheet.name}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
      "xl/_rels/workbook.xml.rels": `<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>`,
      "xl/sharedStrings.xml": `<sst>${strings.map((s) => `<si><r><t>${esc(s)}</t></r><rPh><t>x</t></rPh></si>`).join("")}</sst>`,
      "xl/worksheets/sheet1.xml": `<worksheet><sheetData>${rows}</sheetData></worksheet>`,
    },
    options,
  );
}

describe("Excel numbers", () => {
  it("turns Excel's float text into exact decimals, rounded half away from zero", () => {
    expect(plainDecimal("-1.0000000009313226E-2")).toBe("-0.010000000009313226");
    expect(plainDecimal("1.5E3")).toBe("1500");
    expect(excelAmount("258144.09999999998")).toBe("258144.1");
    expect(excelAmount("0.005")).toBe("0.01");
    expect(excelAmount("-0.005")).toBe("-0.01");
    expect(excelAmount("-0.004")).toBe("0");
    expect(excelAmount("999.995")).toBe("1000");
    expect(roundDecimal("12.3", 2)).toBe("12.3");
    expect(excelAmount("abc")).toBeNull();
  });

  it("adds amounts exactly, in øre", () => {
    expect(sumAmounts(["0.1", "0.2", null, "-0.3"])).toBe("0");
    expect(sumAmounts(["1620089", "-113367.2", "46400"])).toBe("1553121.8");
  });
});

describe("xlsx reader", () => {
  const sheet: Sheet = {
    name: "Forside",
    rows: [
      [undefined, { kind: "string", text: "Æble & pære <1>" }, { kind: "number", text: "1.5E-2" }],
      [{ kind: "error", text: "#DIV/0!" }],
    ],
  };

  for (const deflate of [false, true]) {
    it(`reads cached values, never formulas (${deflate ? "deflated" : "stored"})`, async () => {
      const read = await readFirstSheet(await xlsx(sheet, { deflate }));
      expect(read.name).toBe("Forside");
      expect(read.rows[0]?.[1]).toEqual({ kind: "string", text: "Æble & pære <1>" });
      expect(read.rows[0]?.[2]).toEqual({ kind: "number", text: "1.5E-2" });
      expect(read.rows[1]?.[0]).toEqual({ kind: "error", text: "#DIV/0!" });
    });
  }

  it("refuses what isn't a sound workbook: not a zip, a bad checksum, a worksheet outside the workbook", async () => {
    await expect(readFirstSheet(new Uint8Array([1, 2, 3]))).rejects.toThrow(XlsxError);
    await expect(readFirstSheet(await xlsx(sheet, { corrupt: "xl/worksheets/sheet1.xml" }))).rejects.toThrow(/corrupt/);
    const escaping = await zip({
      "xl/workbook.xml": `<workbook><sheets><sheet name="x" r:id="rId1"/></sheets></workbook>`,
      "xl/_rels/workbook.xml.rels": `<Relationships><Relationship Id="rId1" Target="../../etc/passwd"/></Relationships>`,
    });
    await expect(readFirstSheet(escaping)).rejects.toThrow(/outside/);
  });

  it("round-trips a whole synthetic Budgetark through a real archive", async () => {
    const original = syntheticSheet(SYNTHETIC_PROJECTS[0] as (typeof SYNTHETIC_PROJECTS)[number]);
    const read = await readFirstSheet(await xlsx(original, { deflate: true }));
    expect(parseBudgetark(read)).toEqual(parseBudgetark(original));
  });
});

describe("Budgetark parser", () => {
  const projects = syntheticSheets().map((s) => parseBudgetark(s));

  it("finds the project, its revenue lines and its 18 cost lines", () => {
    const p = projects[0];
    expect(p?.number).toBe("801");
    expect(p?.name).toBe("AB Solsikkehaven");
    expect(p?.description).toBe("12 altaner");
    expect(p?.contract.revised).toBe("1840000");
    expect(p?.changes.map((c) => [c.kind, c.revised])).toEqual([
      ["tillaeg", "38500"],
      ["aftaleseddel", "12400"],
    ]);
    expect(p?.categories).toHaveLength(18);
    expect(p?.categories.find((c) => c.labour)?.number).toBeNull();
  });

  it("reconciles every synthetic sheet: totals, groups and months add up", () => {
    for (const p of projects) {
      const problems = p.exceptions.filter((e) => e.severity !== "info" && !["no-sold-baseline", "unsigned-change"].includes(e.code));
      expect(problems, p.number).toEqual([]);
      expect(sumAmounts(p.categories.map((c) => c.revised))).toBe(p.costTotal.revised);
    }
  });

  it("works out which lines a TOTAL covers from the amounts, leaving lines between groups on their own", () => {
    const p = projects[0];
    const groupOf = (n: string) => {
      const g = p?.categories.find((c) => c.number === n)?.group;
      return g?.kind === "sheet" ? g.label : g?.kind;
    };
    expect(groupOf("2")).toBe("Altaner");
    expect(groupOf("3")).toBe("other-external");
    expect(groupOf("4")).toBe("other-external");
    expect(groupOf("5")).toBe("Ekstern håndværker");
    expect(groupOf("23")).toBe("other");
  });

  it("flags a change the sheet itself marks as unsigned, and a missing sold baseline", () => {
    const p = projects.find((x) => x.number === "805");
    expect(p?.changes.find((c) => !c.signed)?.label).toMatch(/ikke underskrevet/);
    expect(p?.exceptions.map((e) => e.code)).toEqual(expect.arrayContaining(["unsigned-change", "no-sold-baseline"]));
    expect(projects.find((x) => x.number === "809")?.exceptions.map((e) => e.code)).not.toContain("no-sold-baseline");
  });

  it("reads each way a sheet says a change isn't signed yet, in any case, and not a label that says it is", () => {
    const base = syntheticSheet(SYNTHETIC_PROJECTS[0] as (typeof SYNTHETIC_PROJECTS)[number]);
    const from = "Tillægsaftale nr. 1 Miljøsanering";
    const signedOf = (label: string) => {
      const rows = base.rows.map((r) =>
        r[1]?.kind === "string" && r[1].text === from ? r.map((c, i) => (i === 1 ? { kind: "string" as const, text: label } : c)) : r,
      );
      const p = parseBudgetark({ ...base, rows });
      const change = p.changes.find((c) => c.label === label);
      expect(change, label).toBeDefined();
      return change?.signed;
    };
    expect(signedOf(from), "the premise: the change is signed as it stands").toBe(true);
    for (const label of [
      "Tillægsaftale nr. 1 (ikke underskrevet)",
      "Aftaleseddel Nr. 01 SKAL VÆRE UNDERSKREVET.",
      "Tillæg 1 Skal underskrives",
      "Tillæg 1 (afventer underskrift)",
      "Tillæg 1 MANGLER UNDERSKRIFT",
      "Tillæg 1 (ikke-underskrevet)",
      "Tillæg 1 (ikke\u2011underskrevet)",
      "Tillæg 1 ej underskrevet",
      "Tillæg 1 (ikke godkendt)",
      "Tillæg 1 – IKKE GODKENDT.",
      "Tillæg 1 ikke under\u00adskrevet",
    ]) {
      expect(signedOf(label), label).toBe(false);
    }
    expect(UNSIGNED_MARKS).toHaveLength(7);
    // The review of #71: a mark inside another word, and "ikke godkendt" naming the work rather than the change's status.
    for (const label of [
      "Tillægsaftale nr. 1 (underskrevet)",
      "Tillægsaftale nr. 1 (godkendt og underskrevet)",
      "Tillæg 3 Strandvej underskrevet",
      "Tillæg 7 Rikke godkendt 3/4",
      "Tillæg 4 Udskiftning af ikke godkendt vindue",
      "Tillæg 5 Fjernelse af ikke godkendte materialer",
      "Tillæg 6 (tidl. ikke godkendt, nu underskrevet)",
    ]) {
      expect(signedOf(label), label).toBe(true);
    }
  });

  it("dates month columns: a year carries forward, wraps in January, and is never guessed silently", () => {
    const base = syntheticSheet(SYNTHETIC_PROJECTS[2] as (typeof SYNTHETIC_PROJECTS)[number]);
    expect(parseBudgetark(base).months.map((m) => m.month)).toEqual([
      "2025-08",
      "2025-09",
      "2025-10",
      "2025-11",
      "2025-12",
      "2026-01",
      "2026-02",
      "2026-03",
      "2026-04",
    ]);
    // The same sheet with every year removed from the headers.
    const header = (base.rows[1] ?? []).map((v): CellValue | undefined =>
      v?.kind === "string" ? { kind: "string", text: v.text.replace(/ \d{4}$/, "") } : v,
    );
    const yearless: Sheet = { ...base, rows: [base.rows[0] ?? [], header, ...base.rows.slice(2)] };
    const unknown = parseBudgetark(yearless);
    expect(unknown.months.every((m) => m.month === null)).toBe(true);
    expect(unknown.exceptions.find((e) => e.code === "missing-year")?.severity).toBe("error");
    const hinted = parseBudgetark(yearless, { startYear: 2025 });
    expect(hinted.months.at(-1)?.month).toBe("2026-04");
    expect(hinted.exceptions.find((e) => e.code === "year-inferred")?.params).toEqual({ year: "2025" });
  });

  it("reports a total that doesn't add up, with the total's cell", () => {
    const base = syntheticSheet(SYNTHETIC_PROJECTS[0] as (typeof SYNTHETIC_PROJECTS)[number]);
    const rows = base.rows.map((row) => [...row]);
    const steel = rows.findIndex((r) => r[1]?.kind === "string" && r[1].text === "2 -Stål");
    (rows[steel] as (CellValue | undefined)[])[5] = { kind: "number", text: "1" };
    const p = parseBudgetark({ ...base, rows });
    expect(p.exceptions.filter((e) => e.code === "total-mismatch").map((e) => e.cell)).toContain(
      `B${rows.findIndex((r) => r[1]?.kind === "string" && r[1].text === "Omkostninger i alt") + 1}`,
    );
  });

  it("stops before the remarks, which can hold personal data", () => {
    const base = syntheticSheet(SYNTHETIC_PROJECTS[0] as (typeof SYNTHETIC_PROJECTS)[number]);
    const rows = [
      ...base.rows,
      [undefined, { kind: "string", text: "Ring til kunden på 12345678" } as CellValue, { kind: "number", text: "5" } as CellValue],
    ];
    expect(JSON.stringify(parseBudgetark({ ...base, rows }))).not.toContain("12345678");
  });
});

describe("sheets as they come in", () => {
  const base = () => syntheticSheet(SYNTHETIC_PROJECTS[0] as (typeof SYNTHETIC_PROJECTS)[number]);
  const rowOf = (sheet: Sheet, label: string) => sheet.rows.findIndex((r) => r[1]?.kind === "string" && r[1].text === label);
  const withCell = (sheet: Sheet, label: string, col: number, value: CellValue): Sheet => {
    const rows = sheet.rows.map((r) => [...r]);
    (rows[rowOf(sheet, label)] as (CellValue | undefined)[])[col] = value;
    return { ...sheet, rows };
  };
  const withRowAfter = (sheet: Sheet, label: string, row: (CellValue | undefined)[]): Sheet => {
    const rows = sheet.rows.map((r) => [...r]);
    rows.splice(rowOf(sheet, label) + 1, 0, row);
    return { ...sheet, rows };
  };
  const str = (text: string): CellValue => ({ kind: "string", text });
  const num = (text: string): CellValue => ({ kind: "number", text });

  // The review of #56: a row starting "Indtægter i alt" above the real total was taken as the total, so the change
  // orders under it vanished. The total is the last such row of the revenue section; an earlier one is a problem.
  it("takes the last row starting Indtægter i alt as the total, and says an earlier one is a problem", () => {
    const sheet = withRowAfter(base(), "Entreprisesum (Underskrevet)", [
      undefined,
      str("Indtægter i alt ekskl. tillæg"),
      num("0"),
      num("1"),
    ]);
    const p = parseBudgetark(sheet);
    const changes = parseBudgetark(base()).changes.map((c) => c.label);
    expect(p.changes.map((c) => c.label)).toEqual(changes);
    expect(p.revenueTotal.cell).toBe(`B${rowOf(sheet, "Indtægter i alt") + 1}`);
    const extra = p.exceptions.find((e) => e.code === "extra-revenue-total");
    expect(extra).toEqual({
      code: "extra-revenue-total",
      severity: "error",
      cell: `B${rowOf(sheet, "Indtægter i alt ekskl. tillæg") + 1}`,
      params: { label: "Indtægter i alt ekskl. tillæg" },
    });
  });

  // The review of #57: a memo row starting "Indtægter i alt" past Eksterne omkostninger is never the total, nor are the
  // costs read as change orders; as it can't be told from one, it is said, ambiguous (the second review).
  it("stops looking for the total at Eksterne omkostninger, and says a row past it is ambiguous", () => {
    const sheet = base();
    const rows = sheet.rows.map((r) => [...r]);
    const at = rowOf(sheet, "Omkostninger i alt");
    rows.splice(at, 0, [undefined, str("Indtægter i alt inkl. moms"), num("0"), num("1")]);
    const memo = parseBudgetark({ ...sheet, rows });
    const plain = parseBudgetark(base());
    expect(memo.revenueTotal.cell).toBe(plain.revenueTotal.cell);
    expect(memo.changes.map((c) => c.label)).toEqual(plain.changes.map((c) => c.label));
    expect(memo.exceptions.some((e) => e.code === "extra-revenue-total")).toBe(false);
    expect(memo.exceptions.find((e) => e.code === "ambiguous-revenue-total")).toEqual({
      code: "ambiguous-revenue-total",
      severity: "error",
      cell: `B${at + 1}`,
      params: { label: "Indtægter i alt inkl. moms" },
    });
  });

  // The second review of #57: a change order under an earlier "Indtægter i alt ekskl. tillæg" that looks like a cost
  // row stopped the look there, so the earlier row became the total and the change order a cost.
  it.each([
    "Tillæg 1 ekstra akkordarbejde",
    "Montage af ekstra værn (tillæg 2)",
    "Tillæg 3 timeløn efter regning",
    "2 - Tillæg ekstra værn",
    "Tillæg total",
  ])("a change order like a cost row doesn't stop the look for the total: %s", (label) => {
    const extra = withRowAfter(base(), "Entreprisesum (Underskrevet)", [
      undefined,
      str("Indtægter i alt ekskl. tillæg"),
      num("0"),
      num("1"),
    ]);
    const sheet = withRowAfter(extra, "Indtægter i alt ekskl. tillæg", [undefined, str(label), num("0"), num("60")]);
    const p = parseBudgetark(sheet);
    expect(p.revenueTotal.cell).toBe(`B${rowOf(sheet, "Indtægter i alt") + 1}`);
    expect(p.changes.map((c) => c.label)).toContain(label);
    expect(p.exceptions.find((e) => e.code === "extra-revenue-total")?.cell).toBe(`B${rowOf(sheet, "Indtægter i alt ekskl. tillæg") + 1}`);
    // The other total row is kept, so whether the two agree in Indt. til dato and the months can be told.
    expect(p.revenueTotalsAlso?.map((l) => l.label)).toEqual(["Indtægter i alt ekskl. tillæg"]);
  });

  // The markers the look stops at, each on its own: a sheet with no Eksterne omkostninger heading has the hours.
  it.each(["Eksterne omkostninger", "Antal timer", "Timesats"])("stops at %s, and says a row past it is ambiguous", (marker) => {
    const sheet: Sheet = {
      name: "Forside",
      rows: [
        [undefined, str("001 - Testvej 1")],
        [undefined, str("Altaner"), str("Budget PROJEKT"), str("Revideret projekt"), str("Indt./udg. til dato")],
        [undefined, str("Indtægter")],
        [undefined, str("Entreprisesum"), num("1000"), num("1100"), num("500")],
        [undefined, str("Indtægter i alt"), num("1000"), num("1100"), num("500")],
        [undefined, str(marker)],
        [undefined, str("1 - Materialer"), num("600"), num("650.25"), num("300")],
        [undefined, str("Indtægter i alt inkl. moms"), num("1250"), num("1375"), num("625")],
        [undefined, str("Omkostninger i alt"), num("600"), num("650.25"), num("300")],
      ],
    };
    const p = parseBudgetark(sheet);
    expect(p.revenueTotal.cell).toBe("B5");
    expect(p.changes).toEqual([]);
    expect(p.exceptions.filter((e) => e.code === "ambiguous-revenue-total").map((e) => e.cell)).toEqual(["B8"]);
    expect(p.revenueTotalsAlso?.map((l) => [l.label, l.toDate])).toEqual([["Indtægter i alt inkl. moms", "625"]]);
  });

  it("refuses a figure cell that holds an error or text, but only notes #DIV/0! in the hourly rate", () => {
    const broken = parseBudgetark(withCell(base(), "3 - Døre & Vinduer", 5, { kind: "error", text: "#REF!" }));
    expect(broken.exceptions.find((e) => e.code === "error-cells" && e.params.label === "3 - Døre & Vinduer")?.severity).toBe("error");
    const typed = parseBudgetark(withCell(base(), "2 -Stål", 3, str("1.500")));
    expect(typed.exceptions.find((e) => e.code === "error-cells")?.severity).toBe("error");
    const rate = parseBudgetark(withCell(base(), "Timesats", 12, { kind: "error", text: "#DIV/0!" }));
    expect(rate.exceptions.filter((e) => e.code === "error-cells").map((e) => e.severity)).toEqual(["info"]);
  });

  it("joins two lines that would feed the same cost type, and says so", () => {
    const labour = base();
    const r = labour.rows[rowOf(labour, "Montage altaner (Timeløn)")] ?? [];
    const second = r.map((v, i) => (i === 1 ? str("Værksted (Akkord)") : v));
    const p = parseBudgetark(withRowAfter(labour, "Montage altaner (Timeløn)", second));
    const lab = p.categories.filter((c) => c.labour);
    expect(lab).toHaveLength(1);
    const one = parseBudgetark(labour).categories.find((c) => c.labour)?.revised ?? "0";
    expect(lab[0]?.revised).toBe(sumAmounts([one, one]));
    expect(p.exceptions.map((e) => e.code)).toContain("merged-lines");
  });

  it("keeps a budget line without a number as a line of its own, and reads piecework as in-house labour", () => {
    const buffer = withRowAfter(base(), "23 - Bonus", [undefined, str("Buffer"), undefined, num("325000"), num("-325000"), num("0")]);
    const p = parseBudgetark(buffer);
    const line = p.categories.find((c) => c.name === "Buffer");
    expect(line).toMatchObject({ number: null, labour: false, project: "325000", revised: "0" });
    expect(p.exceptions.map((e) => e.code)).toContain("uncoded-line");
    const akkord = parseBudgetark(withCell(base(), "Montage altaner (Timeløn)", 1, str("Montage altaner (Akkord)")));
    expect(akkord.categories.find((c) => c.labour)?.name).toBe("Montage altaner (Akkord)");
    expect(akkord.exceptions.map((e) => e.code)).not.toContain("unknown-row");
  });

  it("takes the project number from the file name when the title cell has none", () => {
    const untitled = withCell(base(), "801 - AB Solsikkehaven", 1, str("Sags nr."));
    expect(() => parseBudgetark(untitled)).toThrow(BudgetarkLayoutError);
    const p = parseBudgetark(untitled, { fallbackTitle: "812+812.1 - EF Eksempelgade 21 Etape II" });
    expect([p.number, p.name]).toEqual(["812", "EF Eksempelgade 21 Etape II"]);
    expect(p.exceptions.map((e) => e.code)).toContain("title-from-file-name");
  });

  it("reads a new case's placeholder month header as no months yet, not as a year to guess", () => {
    const sheet = syntheticSheet(SYNTHETIC_PROJECTS[9] as (typeof SYNTHETIC_PROJECTS)[number]);
    const header = (sheet.rows[1] ?? []).map((v, i) => (i >= 10 ? (i === 10 ? str("januar") : str("mdr")) : v));
    const p = parseBudgetark({ ...sheet, rows: [sheet.rows[0] ?? [], header, ...sheet.rows.slice(2)] });
    expect(p.months).toEqual([]);
    expect(p.exceptions.map((e) => e.code)).not.toContain("missing-year");
    expect(p.contract.beforeStart).not.toBeNull();
  });
});

describe("xlsx reader, adversarial", () => {
  it("places cells by their own row when Excel writes a formatted empty row self-closing", async () => {
    const xml = `<worksheet><sheetData><row r="1"><c r="A1"><v>1</v></c></row><row r="2" ht="20" customHeight="1"/><row r="3"><c r="A3"><v>3</v></c></row></sheetData></worksheet>`;
    const file = await zip({
      "xl/workbook.xml": `<workbook><sheets><sheet name="S" r:id="rId1"/></sheets></workbook>`,
      "xl/_rels/workbook.xml.rels": `<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>`,
      "xl/worksheets/sheet1.xml": xml,
    });
    const sheet = await readFirstSheet(file);
    expect(sheet.rows[1]).toEqual([]);
    expect(sheet.rows[2]?.[0]).toEqual({ kind: "number", text: "3" });
  });

  it("refuses unterminated elements quickly instead of rescanning the file", async () => {
    const xml = `<worksheet><sheetData>${'<row r="1"><c r="A1"><v>1</v></c>'.repeat(20000)}</sheetData></worksheet>`;
    const file = await zip({
      "xl/workbook.xml": `<workbook><sheets><sheet name="S" r:id="rId1"/></sheets></workbook>`,
      "xl/_rels/workbook.xml.rels": `<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>`,
      "xl/sharedStrings.xml": `<sst>${"<si><t>x</t>".repeat(20000)}</sst>`,
      "xl/worksheets/sheet1.xml": xml,
    });
    const started = Date.now();
    await expect(readFirstSheet(file)).rejects.toThrow(XlsxError);
    expect(Date.now() - started).toBeLessThan(1000);
  });
});

describe("notes and dashes", () => {
  it("reads a dash as nothing and leaves a column with a note header alone", () => {
    const sheet = syntheticSheet(SYNTHETIC_PROJECTS[0] as (typeof SYNTHETIC_PROJECTS)[number]);
    const rows = sheet.rows.map((r) => [...r]);
    const header = rows[1] as (CellValue | undefined)[];
    const noteCol = header.length;
    header[noteCol] = { kind: "string", text: "Bemærkning" };
    const steel = rows.findIndex((r) => r[1]?.kind === "string" && r[1].text === "2 -Stål");
    (rows[steel] as (CellValue | undefined)[])[noteCol] = { kind: "string", text: "aftalt med leverandøren" };
    const glass = rows.findIndex((r) => r[1]?.kind === "string" && r[1].text === "15 - Fragt på altan materialer:");
    (rows[glass] as (CellValue | undefined)[])[4] = { kind: "string", text: "-" };
    const p = parseBudgetark({ ...sheet, rows });
    expect(p.exceptions.filter((e) => e.severity === "error")).toEqual([]);
    expect(p.categories.find((c) => c.number === "15")?.adjustment).toBeNull();
  });
});

describe("sales calculations and month headers", () => {
  const base = () => syntheticSheet(SYNTHETIC_PROJECTS[8] as (typeof SYNTHETIC_PROJECTS)[number]);
  it("reads a whole Budget SALG as a sales calculation, and half of one as none, with a warning", () => {
    expect(parseBudgetark(base()).hasSales).toBe(true);
    const noContract = base();
    const rows = noContract.rows.map((r) =>
      r[1]?.kind === "string" && r[1].text.startsWith("Entreprisesum") ? r.map((v, i) => (i === 2 ? undefined : v)) : r,
    );
    const p = parseBudgetark({ ...noContract, rows });
    expect(p.hasSales).toBe(false);
    expect(p.exceptions.find((e) => e.code === "partial-sales")?.severity).toBe("warning");
  });

  it("stops at a header inside the month run that isn't a month, instead of dropping that month", () => {
    const sheet = syntheticSheet(SYNTHETIC_PROJECTS[2] as (typeof SYNTHETIC_PROJECTS)[number]);
    const header = (sheet.rows[1] ?? []).map((v, i) => (i === 12 ? ({ kind: "string", text: "Q3" } as CellValue) : v));
    const p = parseBudgetark({ ...sheet, rows: [sheet.rows[0] ?? [], header, ...sheet.rows.slice(2)] });
    expect(p.exceptions.find((e) => e.code === "month-header")).toMatchObject({ severity: "error", cell: "M2" });
  });

  it("stops at a month out of place, instead of putting its figures in another month", () => {
    const sheet = syntheticSheet(SYNTHETIC_PROJECTS[2] as (typeof SYNTHETIC_PROJECTS)[number]);
    const header = sheet.rows[1] ?? [];
    const swapped = header.map((v, i) => (i === 12 ? header[13] : i === 13 ? header[12] : v));
    const p = parseBudgetark({ ...sheet, rows: [sheet.rows[0] ?? [], swapped, ...sheet.rows.slice(2)] });
    // Oktober after November, neither with a year: not a new year, a header out of place.
    expect(p.exceptions.find((e) => e.code === "month-order")).toMatchObject({
      severity: "error",
      cell: "N2",
      params: { month: "2026-10", previousMonth: "2025-11" },
    });
  });

  it("doesn't take a month without a year for next year's, except January after December", () => {
    const sheet = syntheticSheet(SYNTHETIC_PROJECTS[0] as (typeof SYNTHETIC_PROJECTS)[number]);
    const n = parseBudgetark(sheet).months.length;
    const header = sheet.rows[1] ?? [];
    const names = ["Januar", "Februar", "Marts", "April", "Maj", "Juni", "Juli", "August", "September", "Oktober", "November", "December"];
    // n month headers: the first with its year, then the given month indexes without one.
    const withMonths = (first: string, rest: number[]) => {
      const labels = [first, ...rest.map((i) => names[i % 12] ?? "")].slice(0, n);
      const h = header.map((v, i) => (i >= 10 && i < 10 + n ? ({ kind: "string", text: labels[i - 10] ?? "" } as CellValue) : v));
      return parseBudgetark({ ...sheet, rows: [sheet.rows[0] ?? [], h, ...sheet.rows.slice(2)] });
    };
    const run = (from: number) => Array.from({ length: n }, (_, k) => from + k);
    const errors = (p: ReturnType<typeof parseBudgetark>) => p.exceptions.filter((e) => e.code === "month-order").map((e) => e.cell);
    expect(errors(withMonths("Marts 2025", [4, 3, ...run(5)]))).toEqual(["M2"]); // Maj, April
    expect(errors(withMonths("Marts 2025", [3, 3, ...run(4)]))).toEqual(["M2"]); // April, April
    const newYear = withMonths("Oktober 2025", run(10));
    expect(errors(newYear)).toEqual([]);
    expect(newYear.months.slice(0, 4).map((m) => m.month)).toEqual(["2025-10", "2025-11", "2025-12", "2026-01"]);
    // A month skipped within the year is still that year: odd, but not misdated.
    expect(errors(withMonths("Marts 2025", run(4)))).toEqual([]);
    // A gap up to a header that says its year is a gap, not a guess.
    const h = header.map((v, i) =>
      i >= 10 && i < 10 + n
        ? ({ kind: "string", text: ["November 2025", "December", "Marts 2026"][i - 10] ?? names[(i - 13 + 3) % 12] ?? "" } as CellValue)
        : v,
    );
    const gap = parseBudgetark({ ...sheet, rows: [sheet.rows[0] ?? [], h, ...sheet.rows.slice(2)] });
    expect(errors(gap)).toEqual([]);
    expect(gap.months.slice(0, 4).map((m) => m.month)).toEqual(["2025-11", "2025-12", "2026-03", "2026-04"]);
    // Before the first year given, too.
    const h2 = header.map((v, i) =>
      i >= 10 && i < 10 + n
        ? ({ kind: "string", text: ["November", "Februar 2026"][i - 10] ?? names[(i - 12 + 2) % 12] ?? "" } as CellValue)
        : v,
    );
    const early = parseBudgetark({ ...sheet, rows: [sheet.rows[0] ?? [], h2, ...sheet.rows.slice(2)] });
    expect(errors(early)).toEqual([]);
    expect(early.months.slice(0, 3).map((m) => m.month)).toEqual(["2025-11", "2026-02", "2026-03"]);
  });

  it("looks for figure columns only left of the months, so a notes column can't take their place", () => {
    const sheet = syntheticSheet(SYNTHETIC_PROJECTS[0] as (typeof SYNTHETIC_PROJECTS)[number]);
    const original = parseBudgetark(sheet);
    const rows = sheet.rows.map((r) => Array.from(r));
    const h = rows[1] as (CellValue | undefined)[];
    h[4] = { kind: "string", text: "Reg." };
    h[h.length] = { kind: "string", text: "Regulering" };
    const p = parseBudgetark({ ...sheet, rows });
    expect(p.months.map((m) => m.month)).toEqual(original.months.map((m) => m.month));
    expect(p.layout.missing).toEqual(["adjustment"]);
    expect(p.layout.ignored.map((x) => x.header)).toEqual(["Regulering"]);
    // A month-like cell left of the figures (a label, a date) doesn't cut the search short.
    const left = sheet.rows.map((r) => Array.from(r));
    (left[1] as (CellValue | undefined)[])[0] = { kind: "number", text: "46023" };
    (left[1] as (CellValue | undefined)[])[1] = { kind: "string", text: "Juni" };
    expect(parseBudgetark({ ...sheet, rows: left }).layout.missing).toEqual([]);
  });
});

describe("headers and months as other versions of the sheet write them", () => {
  const base = () => syntheticSheet(SYNTHETIC_PROJECTS[0] as (typeof SYNTHETIC_PROJECTS)[number]);
  const str = (text: string): CellValue => ({ kind: "string", text });
  const withHeader = (sheet: Sheet, edit: (h: (CellValue | undefined)[]) => void): Sheet => {
    const rows = sheet.rows.map((r) => Array.from(r));
    edit(rows[1] as (CellValue | undefined)[]);
    return { ...sheet, rows };
  };
  const withoutColumn = (sheet: Sheet, c: number): Sheet => ({
    ...sheet,
    rows: sheet.rows.map((r) => Array.from(r).filter((_, i) => i !== c)),
  });
  const amounts = (p: ReturnType<typeof parseBudgetark>) => ({
    contract: [p.contract.project, p.contract.revised, p.contract.toDate, p.contract.months],
    categories: p.categories.map((c) => [c.number, c.project, c.revised, c.toDate, c.months]),
    months: p.months.map((m) => m.month),
  });

  it("matches headers by their letters, and reports a name the template doesn't use", () => {
    const original = parseBudgetark(base());
    const p = parseBudgetark(
      withHeader(base(), (h) => {
        h[2] = str("budget  salg");
        h[3] = str("Projektbudget");
        h[4] = str("Budget reg");
        h[8] = str("Indt/udg til dato");
      }),
    );
    expect(amounts(p)).toEqual(amounts(original));
    expect(p.exceptions.filter((e) => e.code === "header-variant").map((e) => e.params)).toEqual([
      { header: "Budget PROJEKT", found: "Projektbudget" },
    ]);
    expect(p.layout.columns.find((c) => c.role === "project")).toEqual({
      role: "project",
      cell: "D2",
      header: "Projektbudget",
      variant: true,
    });
  });

  it("reads a sheet without a sales column, and says so", () => {
    const original = parseBudgetark(base());
    const p = parseBudgetark(withoutColumn(base(), 2));
    expect(p.hasSales).toBe(false);
    expect(p.layout.missing).toEqual(["sold"]);
    expect(p.layout.labelColumn).toBe("B");
    expect(p.contract.project).toBe(original.contract.project);
    expect(p.exceptions.map((e) => e.code)).toEqual(expect.arrayContaining(["column-missing", "no-sold-baseline"]));
  });

  it("refuses a sheet without a column it can't do without, naming it", () => {
    try {
      parseBudgetark(withoutColumn(base(), 8));
      expect.unreachable();
    } catch (err) {
      expect((err as BudgetarkLayoutError).problem).toEqual({
        code: "missing-columns",
        params: { missing: "Indt./udg. til dato", row: "2" },
      });
    }
    try {
      parseBudgetark({ name: "Ark1", rows: [[str("Faktureringsskema")]] });
      expect.unreachable();
    } catch (err) {
      expect((err as BudgetarkLayoutError).problem.code).toBe("no-header");
    }
  });

  it("reads month headers written as date cells, abbreviations or numbers", () => {
    const original = parseBudgetark(base());
    const months = original.months.map((m) => m.month ?? "");
    const serial = (ym: string) => {
      const [y = 0, m = 1] = ym.split("-").map(Number);
      return String(Date.UTC(y, m - 1, 1) / 86_400_000 + 25569);
    };
    const short = ["jan.", "feb", "mar", "apr", "maj", "jun", "jul", "aug", "sept", "okt", "nov", "dec"];
    const forms = (ym: string, i: number): CellValue => {
      const [y = "", m = ""] = ym.split("-");
      switch (i % 4) {
        case 0:
          return { kind: "number", text: serial(ym) };
        case 1:
          return str(`${short[Number(m) - 1]} ${y.slice(2)}`);
        case 2:
          return str(`${y}-${m}`);
        default:
          return str(`${Number(m)}/${y}`);
      }
    };
    const p = parseBudgetark(
      withHeader(base(), (h) => {
        months.forEach((ym, i) => {
          h[10 + i] = forms(ym, i);
        });
      }),
    );
    expect(p.months.map((m) => m.month)).toEqual(months);
    expect(p.exceptions.filter((e) => e.severity === "error")).toEqual([]);
    expect(p.months[0]?.label).toBe(`${months[0]}-01`);
  });

  it("counts date cells from 1904 when the workbook does", () => {
    const cell = (text: string): CellValue => ({ kind: "number", text });
    expect(readMonthHeader(cell("46023"))).toMatchObject({ kind: "month", index: 0, year: 2026 });
    expect(readMonthHeader(cell("44561"), true)).toMatchObject({ kind: "month", index: 0, year: 2026 });
    expect(readMonthHeader(cell("12"))).toMatchObject({ kind: "other" });
  });

  it("knows Danish and English month names, short or long, with or without a year", () => {
    const read = (text: string) => {
      const h = readMonthHeader(str(text));
      return h.kind === "month" ? [h.index, h.year] : h.kind;
    };
    expect(read("Januar")).toEqual([0, null]);
    expect(read("jan. 26")).toEqual([0, 2026]);
    expect(read("Sept 2025")).toEqual([8, 2025]);
    expect(read("okt-25")).toEqual([9, 2025]);
    expect(read("Oct '25")).toEqual([9, 2025]);
    expect(read("Maj 2026")).toEqual([4, 2026]);
    expect(read("2026-03")).toEqual([2, 2026]);
    expect(read("3/2026")).toEqual([2, 2026]);
    expect(read("31.01.2026")).toEqual([0, 2026]);
    expect(read("mdr")).toBe("unlabelled");
    expect(read("Q3")).toBe("other");
    expect(read("13/2026")).toBe("other");
    expect(read("Bemærkning")).toBe("other");
  });

  it("reads a month header with a note in brackets after it, and keeps the note in its label", () => {
    const header = (text: string) => readMonthHeader(str(text));
    expect(header("November 2026 (foreløbig)")).toEqual({
      kind: "month",
      index: 10,
      year: 2026,
      label: "November 2026 (foreløbig)",
    });
    expect(header("maj (prognose)")).toMatchObject({ kind: "month", index: 4, year: null });
    expect(header("2026-03 (est.)")).toMatchObject({ kind: "month", index: 2, year: 2026 });
    // A note has a letter in it: a year in brackets is not a note, and is not read as the year either.
    expect(header("Januar (2026)").kind).toBe("other");
    expect(header("(foreløbig)").kind).toBe("other");
    expect(header("Q3 (foreløbig)").kind).toBe("other");
    expect(header("Bemærkning (intern)").kind).toBe("other");
    expect(header("Jan (a) (b)").kind).toBe("other");
  });

  it("takes a provisional month's column as the month it names", () => {
    const original = parseBudgetark(base());
    // The second month's column, as the sheet writes it: the case's own text, then a note.
    const label = `${original.months[1]?.label ?? ""} (foreløbig)`;
    const p = parseBudgetark(
      withHeader(base(), (h) => {
        h[11] = str(label);
      }),
    );
    expect(original.exceptions.filter((e) => e.severity === "error")).toEqual([]);
    expect(p.months.map((m) => m.month)).toEqual(original.months.map((m) => m.month));
    expect(p.exceptions.filter((e) => e.severity === "error")).toEqual([]);
    expect(p.months[1]?.label).toBe(label);
  });

  it("says where it found everything, and which totals add up", () => {
    const p = parseBudgetark(base());
    expect(p.layout.headerRow).toBe(2);
    expect(p.layout.labelColumn).toBe("B");
    expect(p.layout.columns.map((c) => [c.role, c.cell])).toEqual([
      ["sold", "C2"],
      ["project", "D2"],
      ["adjustment", "E2"],
      ["revised", "F2"],
      ["toDate", "I2"],
      ["beforeStart", "J2"],
    ]);
    // Unlabelled ("mdr") columns are listed too, without a month.
    expect(p.layout.months.filter((m) => m.month !== null).map((m) => m.month)).toEqual(p.months.map((m) => m.month));
    expect(p.layout.months.filter((m) => m.month === null).every((m) => m.header === "mdr")).toBe(true);
    expect(p.checks.totals.every((t) => t.ok)).toBe(true);
    expect(p.checks.totals.map((t) => t.what)).toEqual(expect.arrayContaining(["revenue", "costs"]));
    expect(p.checks.months).toEqual({ lines: 1 + p.changes.length + p.categories.length, mismatched: 0 });
  });
});

describe("workbooks with several sheets", () => {
  const sheetXml = (sheet: Sheet) =>
    `<worksheet><sheetData>${sheet.rows
      .map(
        (row, r) =>
          `<row r="${r + 1}">${row
            .map((v, c) =>
              v?.kind === "string" ? `<c r="${String.fromCharCode(65 + c)}${r + 1}" t="inlineStr"><is><t>${v.text}</t></is></c>` : "",
            )
            .join("")}</row>`,
      )
      .join("")}</sheetData></worksheet>`;
  const one = (text: string): Sheet => ({ name: text, rows: [[{ kind: "string", text }]] });

  it("lists the worksheets, skips chart sheets, and reads each only when asked", async () => {
    const file = await zip({
      "xl/workbook.xml": `<workbook><workbookPr date1904="1"/><sheets><sheet name="Diagram" r:id="rId3"/><sheet name="Faktura" r:id="rId1"/><sheet name="Forside" state="hidden" r:id="rId2"/></sheets></workbook>`,
      "xl/_rels/workbook.xml.rels": `<Relationships><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="/xl/worksheets/sheet2.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chartsheet" Target="chartsheets/sheet1.xml"/></Relationships>`,
      "xl/worksheets/sheet1.xml": sheetXml(one("Faktura")),
      "xl/worksheets/sheet2.xml": sheetXml(one("Forside")),
    });
    const book = await openWorkbook(file);
    expect(book.sheets).toEqual([
      { name: "Faktura", hidden: false },
      { name: "Forside", hidden: true },
    ]);
    expect(book.date1904).toBe(true);
    const second = await book.read(1);
    expect(second).toMatchObject({ name: "Forside", hidden: true, date1904: true });
    expect(second.rows[0]?.[0]).toEqual({ kind: "string", text: "Forside" });
    await expect(book.read(2)).rejects.toThrow(XlsxError);
  });
});

describe("the example workbook writer", () => {
  it("writes sheets the reader reads back cell for cell, hidden state and all", async () => {
    const forside = syntheticSheet(EXAMPLE_PROJECT);
    const notes: Sheet = {
      name: "Noter & <andet>",
      hidden: true,
      rows: [
        [
          { kind: "string", text: "  fri tekst  " },
          { kind: "boolean", value: true },
        ],
      ],
    };
    const book = await openWorkbook(writeXlsx([forside, notes]));
    expect(book.sheets).toEqual([
      { name: "Forside", hidden: false },
      { name: "Noter & <andet>", hidden: true },
    ]);
    const read = await book.read(0);
    expect(parseBudgetark(read)).toEqual(parseBudgetark(forside));
    expect((await book.read(1)).rows[0]).toEqual(notes.rows[0]);
  });

  it("hands out an example project that isn't one of the demo's", () => {
    const p = parseBudgetark(syntheticSheet(EXAMPLE_PROJECT));
    expect(SYNTHETIC_PROJECTS.map((x) => x.number)).not.toContain(p.number);
    expect(p.exceptions.filter((e) => e.severity === "error")).toEqual([]);
    expect(p.hasSales).toBe(true);
  });
});

describe("a group total nothing adds up to", () => {
  it("says so, instead of comparing it with zero lines", () => {
    const sheet = syntheticSheet(SYNTHETIC_PROJECTS[0] as (typeof SYNTHETIC_PROJECTS)[number]);
    const rows = sheet.rows.map((r) => Array.from(r));
    const steel = rows.findIndex((r) => r[1]?.kind === "string" && r[1].text === "2 -Stål");
    const v = rows[steel]?.[5];
    (rows[steel] as (CellValue | undefined)[])[5] = { kind: "number", text: String(Number(v?.kind === "number" ? v.text : 0) + 100) };
    const p = parseBudgetark({ ...sheet, rows });
    expect(p.exceptions.find((e) => e.code === "group-unmatched")).toMatchObject({ severity: "warning", params: { what: "Altaner" } });
    expect(p.checks.totals.find((t) => t.what === "Altaner")).toMatchObject({ parts: 0, ok: false });
    expect(p.exceptions.filter((e) => e.code === "total-mismatch").map((e) => e.params.what)).not.toContain("Altaner");
  });
});

describe("workbooks the reader can't fully read", () => {
  const rels = (n: number) =>
    `<Relationships>${Array.from({ length: n }, (_, i) => `<Relationship Id="rId${i + 1}" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}</Relationships>`;
  const book = (n: number) =>
    `<workbook><sheets>${Array.from({ length: n }, (_, i) => `<sheet name="S${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`;
  const sheetXml = (sheet: Sheet) =>
    `<worksheet><sheetData>${sheet.rows
      .map(
        (row, r) =>
          `<row r="${r + 1}">${Array.from(row)
            .map((v, c) =>
              v?.kind === "string"
                ? `<c r="${cellRef(r, c)}" t="inlineStr"><is><t>${v.text.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</t></is></c>`
                : v?.kind === "number"
                  ? `<c r="${cellRef(r, c)}"><v>${v.text}</v></c>`
                  : "",
            )
            .join("")}</row>`,
      )
      .join("")}</sheetData></worksheet>`;

  it("marks a sheet it can't decode as unreadable and still finds the Budgetark in the others", async () => {
    const broken = new Uint8Array([
      ...enc.encode('<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>'),
      0xff,
      0xfe,
      ...enc.encode("</t></is></c></row></sheetData></worksheet>"),
    ]);
    const file = await zip({
      "xl/workbook.xml": book(2),
      "xl/_rels/workbook.xml.rels": rels(2),
      "xl/worksheets/sheet1.xml": broken,
      "xl/worksheets/sheet2.xml": sheetXml(syntheticSheet(SYNTHETIC_PROJECTS[0] as (typeof SYNTHETIC_PROJECTS)[number])),
    });
    const found = await findBudgetark(await openWorkbook(file));
    expect(found.found).toBe(true);
    expect(found.sheets.map((s) => s.unreadable)).toEqual([true, false]);
    await expect((await openWorkbook(file)).read(0)).rejects.toThrow(XlsxError);
  });

  it("stops reading a workbook once it is past the reader's limits, instead of inflating the rest", async () => {
    const big = `<worksheet><sheetData>${" ".repeat(24 * 1024 * 1024)}</sheetData></worksheet>`;
    const n = 6;
    const sheets = Object.fromEntries(Array.from({ length: n }, (_, i) => [`xl/worksheets/sheet${i + 1}.xml`, big]));
    const file = await zip({ "xl/workbook.xml": book(n), "xl/_rels/workbook.xml.rels": rels(n), ...sheets }, { deflate: true });
    const started = Date.now();
    const found = await findBudgetark(await openWorkbook(file));
    const took = Date.now() - started;
    expect(found.found).toBe(false);
    expect(!found.found && found.limited).toBe(true);
    // Two fit in the 64 MB budget, the third is refused before it is inflated, and the rest aren't tried.
    expect(found.sheets.map((s) => (s.unreadable ? "unreadable" : s.problem ? "read" : "untried"))).toEqual([
      "read",
      "read",
      "unreadable",
      "untried",
      "untried",
      "untried",
    ]);
    expect(took).toBeLessThan(5000);
  }, 30000);
});
