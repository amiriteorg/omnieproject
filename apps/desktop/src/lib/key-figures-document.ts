import { type Dec, type InOutMonth, parseDecimal } from "@omnie/finance";
import {
  type DesktopUi,
  fill,
  formatAmount,
  formatDate,
  formatMonth,
  formatPercent,
  formatSignedAmount,
  type Lang,
} from "@omnie/localization";
import { position, type Scale, scaleFor } from "./chart.ts";
import { type DocumentBlock, exportName, type PdfDocument } from "./export.ts";
import { axisAmount } from "./finances.ts";
import { inOutSays, sumInOut } from "./in-out-span.ts";
import { dgAxis, FELL_POINTS, type Margins } from "./key-figures.ts";
import type { MoneyMonth } from "./stade-record.ts";

// Nøgletal as a PDF, for the board, the bank or the wall: what the page says, in its own order and words, with its three
// charts drawn on paper (omnie_files::pdf_write). First the one sentence and the figures, then what to look at, each
// project's DG, and the money month by month; last the months as figures, which the charts stand for. Whole kroner, as the
// page; the workbook has them exact. A figure that isn't known is "–", never 0 (FIN-011).

export interface KeyFiguresPaper {
  /** Who it is from: the organization's name. */
  readonly sender: string;
  /** YYYY-MM-DD. */
  readonly today: string;
  /** The page's one sentence, or null where no DG is known. */
  readonly says: string | null;
  readonly figures: readonly { readonly label: string; readonly text: string | null; readonly note: string; readonly bad: boolean }[];
  readonly lookAt: readonly { readonly number: string; readonly name: string; readonly what: string }[] | null;
  readonly margins: Margins;
  /** Who isn't among the margins, and why, in the page's words; null where all are. */
  readonly leftOut: string | null;
  readonly inOut: readonly InOutMonth[] | null;
  /** How many of the projects have a payment plan, where not all: its Faktureret is only theirs. Null where all have. */
  readonly inOutOf: string | null;
  readonly money: readonly MoneyMonth[] | null;
}

type Chart = Extract<DocumentBlock, { kind: "chart" }>;
type Bar = Chart["columns"][number]["bars"][number];
type Tone = Bar["tone"];

/** From −1000 to 1000, as the PDF takes a place on a chart. */
const place = (share: number): number => Math.round(Math.min(1, Math.max(0, share)) * 2000) - 1000;
const drawn = (d: Dec): number => Math.max(0, Number(d.toFixed(2)));

/** Bars up from zero, and down from it, one on the other in the order given. */
function stacks(scale: Scale, up: readonly (readonly [number, Tone])[], down: readonly (readonly [number, Tone])[]): Bar[] {
  const at = (v: number) => place(position(scale, v));
  const bars: Bar[] = [];
  for (const [parts, sign] of [
    [up, 1],
    [down, -1],
  ] as const) {
    let sum = 0;
    for (const [size, tone] of parts) {
      if (size > 0) bars.push({ from: at(sign * sum), to: at(sign * (sum + size)), tone });
      sum += size;
    }
  }
  return bars;
}

function monthChart(
  lang: Lang,
  months: readonly {
    readonly month: string;
    readonly up: readonly (readonly [number, Tone])[];
    readonly down: readonly (readonly [number, Tone])[];
  }[],
  key: Chart["key"],
): Chart | null {
  const total = (parts: readonly (readonly [number, Tone])[]) => parts.reduce((a, [v]) => a + v, 0);
  const scale = scaleFor(
    months.flatMap((m) => [total(m.up), -total(m.down)]),
    { below: true },
  );
  if (!scale) return null;
  const largest = Math.max(...scale.ticks.map(Math.abs));
  return {
    kind: "chart",
    ticks: scale.ticks.map((v) => ({ at: place(position(scale, v)), label: axisAmount(lang, v, largest) })),
    columns: months.map((m) => ({ label: formatMonth(lang, m.month, "short"), bars: stacks(scale, m.up, m.down) })),
    key,
  };
}

export function keyFiguresDocument(
  t: DesktopUi,
  lang: Lang,
  r: KeyFiguresPaper,
): { readonly document: PdfDocument; readonly name: string } {
  const k = t.keyFigures;
  const p = k.paper;
  const date = formatDate(lang, r.today);
  const pct = (d: Dec) => formatPercent(lang, d.toFixed(1));
  /** Whole kroner; nothing where there is none, so the months with something are what is seen. */
  const whole = (d: Dec) => (d.isZero() ? "" : formatAmount(lang, d.toDecimalPlaces(2).toFixed()));
  const blocks: DocumentBlock[] = [{ kind: "title", text: fill(p.title, { date }) }];
  if (r.says) blocks.push({ kind: "text", text: `${r.says}.` });
  blocks.push({
    kind: "figures",
    items: r.figures.map((f) => ({ label: f.label, value: f.text ?? "–", note: f.note, ...(f.bad ? { bad: true } : {}) })),
  });

  if (r.lookAt && r.lookAt.length > 0)
    blocks.push(
      { kind: "heading", text: k.lookAt.title },
      {
        kind: "table",
        columns: [
          { label: k.export.project, width: 4 },
          { label: k.export.what, width: 8 },
        ],
        // The project once, over all there is to look at on it.
        rows: r.lookAt.map((l, i) => ({
          cells: [
            i > 0 && r.lookAt?.[i - 1]?.number === l.number && r.lookAt[i - 1]?.name === l.name ? "" : `${l.number} ${l.name}`.trim(),
            l.what,
          ],
        })),
      },
    );

  if (r.margins.rows.length > 0) {
    const axis = dgAxis(r.margins.rows);
    const at = (v: number) => place((v - axis.from) / (axis.to - axis.from));
    blocks.push(
      { kind: "heading", text: k.margins.title },
      {
        kind: "spans",
        ticks: axis.ticks.map((v) => ({ at: at(v), label: `${v} %` })),
        rows: r.margins.rows.map((m) => ({
          label: `${m.number} ${m.name}`.trim(),
          from: at(Number(m.soldRatio.toFixed(1))),
          to: at(Number(m.expectedRatio.toFixed(1))),
          value: `${pct(m.expectedRatio)} (${m.moved.isZero() ? k.margins.same : formatSignedAmount(lang, m.moved.toFixed(1), 1)})`,
          ...(m.moved.lt(-FELL_POINTS) ? { bad: true } : {}),
        })),
        key: [
          { label: k.margins.sold, tone: "ink", ring: true },
          { label: k.margins.expected, tone: "ink" },
          { label: fill(k.margins.fell, { points: FELL_POINTS }), tone: "red" },
        ],
      },
    );
    if (r.leftOut) blocks.push({ kind: "text", text: r.leftOut });
  }

  const inOut =
    r.inOut &&
    monthChart(
      lang,
      r.inOut.map((m) => ({
        month: m.month,
        up: [
          [drawn(m.invoiced), "blue"],
          [drawn(m.planned), "blueSoft"],
        ],
        down: [
          [drawn(m.approved), "gray"],
          [drawn(m.waiting.plus(m.held)), "graySoft"],
        ],
      })),
      [
        { label: k.inOut.invoiced, tone: "blue" },
        { label: k.inOut.planned, tone: "blueSoft" },
        { label: k.inOut.approved, tone: "gray" },
        { label: p.undecided, tone: "graySoft" },
      ],
    );
  if (r.inOut && inOut) {
    const sum = sumInOut(r.inOut, 0, r.inOut.length - 1);
    blocks.push({ kind: "heading", text: k.inOut.title });
    if (sum) blocks.push({ kind: "text", text: `${inOutSays(t, lang, sum)}.` });
    blocks.push(inOut);
    if (r.inOutOf) blocks.push({ kind: "text", text: r.inOutOf });
  }

  const money =
    r.money &&
    monthChart(
      lang,
      r.money.map((m) => ({ month: m.month, up: [[drawn(m.over), "blue"]], down: [[drawn(m.under), "ink"]] })),
      [
        { label: k.over, tone: "blue" },
        { label: k.under, tone: "ink" },
      ],
    );
  if (money) blocks.push({ kind: "heading", text: t.stade.money.title }, money);

  if (r.inOut && inOut) {
    const zero = parseDecimal("0");
    /** A month nothing is invoiced in, or planned, is left out: the chart shows it as empty. */
    const any = (m: InOutMonth) => [m.invoiced, m.planned, m.approved, m.waiting, m.held].some((d) => !d.isZero());
    const add = (pick: (m: InOutMonth) => Dec) => (r.inOut ?? []).reduce((a, m) => a.plus(pick(m)), zero);
    const cells = (name: string, of: (pick: (m: InOutMonth) => Dec) => Dec) => [
      name,
      whole(of((m) => m.invoiced)),
      whole(of((m) => m.planned)),
      whole(of((m) => m.approved)),
      whole(of((m) => m.waiting.plus(m.held))),
    ];
    blocks.push(
      { kind: "heading", text: p.months },
      {
        kind: "table",
        columns: [
          { label: k.export.month, width: 3 },
          { label: k.inOut.invoiced, width: 3, right: true },
          { label: k.inOut.planned, width: 3, right: true },
          { label: k.inOut.approved, width: 3, right: true },
          { label: p.undecided, width: 3, right: true },
        ],
        rows: [
          ...r.inOut.filter(any).map((m) => ({ cells: cells(formatMonth(lang, m.month), (pick) => pick(m)) })),
          { cells: cells(k.export.total, add) },
        ],
      },
    );
  }

  return {
    document: {
      title: fill(p.title, { date }),
      lang,
      sender: { name: r.sender },
      blocks,
      footer: { text: k.export.exclVat, page: t.calculation.offer.page },
    },
    name: exportName([k.title], new Date(`${r.today}T12:00:00Z`), "pdf"),
  };
}
