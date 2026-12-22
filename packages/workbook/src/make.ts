import { Book } from "./book.ts";
import { cellName, readReference } from "./formula.ts";
import { type Compression, Package } from "./package.ts";
import { CellError, type Value } from "./value.ts";
import { escaped } from "./xml.ts";

// A new workbook, written as an Excel file from the start: so what a person makes in Omnie is a file they can take with them,
// opened, worked in and saved the same way as one that came from Excel.

/** How a new cell looks. The heads, inputs and totals are those of Omnie's own Excel files. */
export type MadeLook = keyof typeof LOOKS;
export type MadeCell = Value | { readonly formula: string };
export interface MadeSheet {
  readonly name: string;
  /** Each cell by its place ("B4"): what it holds, and how it looks. */
  readonly cells: Readonly<Record<string, readonly [MadeCell, MadeLook?]>>;
  /** Widths in characters, from column A. */
  readonly widths?: readonly number[];
  readonly frozen?: { readonly rows: number; readonly columns: number };
}

const AMOUNT = "#,##0;[Red]-#,##0";
const EXACT = "#,##0.00;[Red]-#,##0.00";
const SHARE = "0.0%";
const DATE = "dd-mm-yyyy";
const FILLS = { none: 0, input: 2, total: 3 } as const;
const LINES = { none: 0, head: 1, total: 2 } as const;
const FONTS = { plain: 0, bold: 1, title: 2, head: 3 } as const;
const look = (
  format: string | null,
  font: keyof typeof FONTS = "plain",
  fill: keyof typeof FILLS = "none",
  across: "left" | "right" | null = null,
) => ({
  format,
  font,
  fill,
  across,
  // Heads stand on a strong line, and a total under one.
  line: font === "head" ? LINES.head : fill === "total" ? LINES.total : LINES.none,
});
/** Every new workbook has them all, so a share or a date typed in one has a look to take. */
const LOOKS = {
  plain: look(null),
  title: look(null, "title"),
  bold: look(null, "bold"),
  right: look(null, "plain", "none", "right"),
  left: look(null, "plain", "none", "left"),
  head: look(null, "head", "none", "left"),
  headRight: look(null, "head", "none", "right"),
  amount: look(AMOUNT),
  exact: look(EXACT),
  share: look(SHARE),
  date: look(DATE),
  dateLeft: look(DATE, "plain", "none", "left"),
  boldAmount: look(AMOUNT, "bold"),
  input: look(null, "plain", "input", "left"),
  inputAmount: look(AMOUNT, "plain", "input"),
  inputExact: look(EXACT, "plain", "input"),
  inputShare: look(SHARE, "plain", "input"),
  inputDate: look(DATE, "plain", "input", "left"),
  total: look(null, "bold", "total"),
  totalAmount: look(AMOUNT, "bold", "total"),
  totalShare: look(SHARE, "bold", "total"),
} as const;
const NAMES = Object.keys(LOOKS) as MadeLook[];
const FORMATS = [AMOUNT, EXACT, SHARE, DATE];

const MAIN = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const LINKS = 'xmlns="http://schemas.openxmlformats.org/package/2006/relationships"';
const KIND = "application/vnd.openxmlformats-officedocument.spreadsheetml";
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

const styles = (): string => {
  const font = (inside: string, size = 10) => `<font>${inside}<sz val="${size}"/><name val="Arial"/><family val="2"/></font>`;
  const fonts = [
    font(""),
    font("<b/>"),
    font("<b/>", 16),
    `<font><b/><sz val="9"/><color rgb="FF55554F"/><name val="Arial"/><family val="2"/></font>`,
  ];
  const solid = (rgb: string) =>
    `<fill><patternFill patternType="solid"><fgColor rgb="${rgb}"/><bgColor indexed="64"/></patternFill></fill>`;
  // The first two are the file format's own.
  const fills = [
    '<fill><patternFill patternType="none"/></fill>',
    '<fill><patternFill patternType="gray125"/></fill>',
    solid("FFFFF8DC"),
    solid("FFF4F4F1"),
  ];
  const cells = NAMES.map((n) => {
    const l = LOOKS[n];
    const format = l.format === null ? 0 : 170 + FORMATS.indexOf(l.format);
    const align = l.across ? `<alignment horizontal="${l.across}"/>` : "";
    return `<xf numFmtId="${format}" fontId="${FONTS[l.font]}" fillId="${FILLS[l.fill]}" borderId="${l.line}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"${align ? ' applyAlignment="1"' : ""}>${align}</xf>`;
  });
  return `${HEAD}<styleSheet ${MAIN}><numFmts count="${FORMATS.length}">${FORMATS.map((f, i) => `<numFmt numFmtId="${170 + i}" formatCode="${escaped(f)}"/>`).join("")}</numFmts><fonts count="${fonts.length}">${fonts.join("")}</fonts><fills count="${fills.length}">${fills.join("")}</fills><borders count="3"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top/><bottom style="medium"><color rgb="FF1C1C1A"/></bottom><diagonal/></border><border><left/><right/><top style="thin"><color rgb="FF1C1C1A"/></top><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${cells.length}">${cells.join("")}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
};

const written = (at: string, formula: string | null, value: Value, style: number): string => {
  const f = formula === null ? "" : `<f>${escaped(formula)}</f>`;
  const cell = (type: string, v: string) => `<c r="${at}" s="${style}"${type}>${f}${v}</c>`;
  if (value === null) return cell("", "");
  if (typeof value === "number") return cell("", `<v>${value}</v>`);
  if (typeof value === "boolean") return cell(' t="b"', `<v>${value ? 1 : 0}</v>`);
  if (value instanceof CellError) return cell(' t="e"', `<v>${value.code}</v>`);
  return formula === null
    ? cell(' t="inlineStr"', `<is><t xml:space="preserve">${escaped(value)}</t></is>`)
    : cell(' t="str"', `<v>${escaped(value)}</v>`);
};

/** An empty zip is its end record alone. */
const EMPTY = Uint8Array.from([0x50, 0x4b, 5, 6, ...new Array<number>(18).fill(0)]);

/** The workbook as an .xlsx file, every formula worked out. */
export function makeWorkbook(sheets: readonly MadeSheet[], compression: Compression): Promise<Uint8Array> {
  const book = new Book();
  for (const s of sheets) {
    const index = book.addSheet(s.name);
    for (const [place, [holds, looks = "plain"]] of Object.entries(s.cells)) {
      const { row, column } = readReference(place).from;
      const formula = typeof holds === "object" && holds !== null && "formula" in holds ? holds.formula : null;
      const style = NAMES.indexOf(looks);
      book.load(index, row, column, formula === null ? { value: holds as Value, style } : { formula, value: null, style });
    }
  }
  book.link();
  book.recalculate();
  const parts = new Map<string, string>();
  sheets.forEach((s, i) => {
    const rows = new Map<number, string[]>();
    for (const c of [...book.cells(i)].sort((a, b) => a.row - b.row || a.column - b.column)) {
      const row = rows.get(c.row) ?? [];
      row.push(written(cellName(c.row, c.column), c.formula, c.value, c.style));
      rows.set(c.row, row);
    }
    const { rows: down = 0, columns: right = 0 } = s.frozen ?? {};
    const corner = down > 0 && right > 0 ? "bottomRight" : down > 0 ? "bottomLeft" : "topRight";
    const pane =
      down + right === 0
        ? ""
        : `<pane${right ? ` xSplit="${right}"` : ""}${down ? ` ySplit="${down}"` : ""} topLeftCell="${cellName(down, right)}" activePane="${corner}" state="frozen"/>`;
    const widths = (s.widths ?? []).map((w, c) => `<col min="${c + 1}" max="${c + 1}" width="${w}" customWidth="1"/>`).join("");
    parts.set(
      `xl/worksheets/sheet${i + 1}.xml`,
      `${HEAD}<worksheet ${MAIN}><sheetViews><sheetView${i === 0 ? ' tabSelected="1"' : ""} workbookViewId="0">${pane}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/>${widths ? `<cols>${widths}</cols>` : ""}<sheetData>${[...rows].map(([r, cells]) => `<row r="${r + 1}">${cells.join("")}</row>`).join("")}</sheetData><pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/></worksheet>`,
    );
  });
  const part = (name: string, kind: string) => `<Override PartName="/${name}" ContentType="${KIND}.${kind}+xml"/>`;
  parts.set(
    "[Content_Types].xml",
    `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${part("xl/workbook.xml", "sheet.main")}${sheets.map((_, i) => part(`xl/worksheets/sheet${i + 1}.xml`, "worksheet")).join("")}${part("xl/styles.xml", "styles")}</Types>`,
  );
  parts.set(
    "_rels/.rels",
    `${HEAD}<Relationships ${LINKS}><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
  );
  parts.set(
    "xl/workbook.xml",
    `${HEAD}<workbook ${MAIN} xmlns:r="${REL}"><bookViews><workbookView activeTab="0"/></bookViews><sheets>${sheets.map((s, i) => `<sheet name="${escaped(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`,
  );
  parts.set(
    "xl/_rels/workbook.xml.rels",
    `${HEAD}<Relationships ${LINKS}>${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${sheets.length + 1}" Type="${REL}/styles" Target="styles.xml"/></Relationships>`,
  );
  parts.set("xl/styles.xml", styles());
  return Package.open(EMPTY, compression).with(parts);
}
