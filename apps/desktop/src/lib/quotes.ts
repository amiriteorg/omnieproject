import {
  type Dec,
  followUpAfter,
  LOST_REASONS,
  type LostReason,
  newQuote,
  parseDecimal,
  QUOTE_SOURCES,
  type Quote,
  type QuoteFacts,
  type QuoteSource,
  type QuoteStage,
  quoteStage,
  readQuote,
  type SalesFigures,
  salesFigures,
} from "@omnie/finance";
import type { DesktopUi } from "@omnie/localization";
import type { ExportCell, Report } from "./export.ts";
import type { Names, QuoteRow, RecordHead, Records, RecordsFailure, Result, Written } from "./records.ts";

// Tilbud: every calculation as a quote on its way, from draft to won or lost (ADR-0010 amendment 3). The calculation says
// what it costs and whether it is approved; the quote beside it says the rest. The rules are @omnie/finance's.

export const QUOTE_KIND = "quote";

export interface Sale {
  /** The calculation's record: opening the quote opens it. */
  readonly head: RecordHead;
  readonly stage: QuoteStage;
  /** Its price in kroner as text; null while it has none, or where it is in another currency. */
  readonly value: string | null;
  /** The price as it is, and its currency, for one that isn't in kroner. */
  readonly price: { readonly amount: string; readonly currency: string } | null;
  readonly customer: string | null;
  /** Its offers' number, "2026-014"; null until one is made. */
  readonly number: string | null;
  readonly quote: Quote;
  /** The quote's own record; null where it has none yet. */
  readonly kept: { readonly id: string; readonly version: number } | null;
  /** The quote's record is one this page can't read: shown, and never written over. */
  readonly unread: boolean;
  /** The calculation was saved after it was sent: the customer has another price than the page shows. */
  readonly changed: boolean;
  /** The customer said yes, and the calculation isn't approved yet. */
  readonly toApprove: boolean;
  readonly decidedOn: string | null;
  /** The day to ask again has come. */
  readonly due: boolean;
}

/** A moment's day where the person is. */
const dayOf = (at: string) => {
  const d = new Date(at);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

export function saleOf(row: QuoteRow, today: string): Sale {
  const read = row.quote ? readQuote(row.quote.body) : null;
  const quote = read?.ok ? read.quote : newQuote(row.head.id);
  const approved = row.head.state === "approved";
  const stage = quoteStage(quote, approved);
  return {
    head: row.head,
    stage,
    value: row.currency === "DKK" ? row.price : null,
    price: row.price !== null && row.currency !== null ? { amount: row.price, currency: row.currency } : null,
    customer: row.customer,
    number: row.number,
    quote,
    kept: row.quote ? { id: row.quote.id, version: row.quote.version } : null,
    unread: read !== null && !read.ok,
    changed: stage === "sent" && quote.sent !== null && row.head.version > quote.sent.version,
    toApprove: stage === "won" && !approved,
    // Won on the day the customer said so; else on the day it was approved.
    decidedOn:
      quote.decided && quote.decided.outcome === stage
        ? quote.decided.on
        : stage === "won" && row.head.approvedAt
          ? dayOf(row.head.approvedAt)
          : null,
    due: stage === "sent" && quote.followUp !== null && quote.followUp <= today,
  };
}

export type ReadSales =
  | { readonly state: "failed"; readonly failure: RecordsFailure }
  | { readonly state: "ready"; readonly sales: readonly Sale[]; readonly cut: boolean; readonly names: Names };

export async function readSales(records: Records, today: string): Promise<ReadSales> {
  const got = await records.quotes();
  if (!got.ok) return { state: "failed", failure: got.failure };
  return { state: "ready", sales: got.value.quotes.map((q) => saleOf(q, today)), cut: got.value.cut, names: got.value.names };
}

/** The quote moved to a stage today. What was known of it before stays: when it was sent, and where it came from. */
export function movedTo(sale: Sale, stage: QuoteStage, today: string): Quote {
  const q = sale.quote;
  if (stage === "draft") return { ...q, sent: null, followUp: null, decided: null };
  if (stage === "sent") {
    // Sent before and only decided since: back with the customer, as it was.
    const sent = q.sent && q.decided ? q.sent : { on: today, version: sale.head.version };
    return { ...q, sent, followUp: followUpAfter(today), decided: null };
  }
  return {
    ...q,
    followUp: null,
    decided: stage === "won" ? { outcome: "won", on: today } : { outcome: "lost", on: today, reason: null },
  };
}

/** Keeps a quote: made where the calculation has none yet, else a new version of its record. */
export const keepQuote = (records: Records, sale: Sale, quote: Quote): Promise<Result<Written>> => {
  const draft = { title: sale.head.title.slice(0, 200), project: null, body: quote, note: null };
  return sale.kept ? records.save(QUOTE_KIND, sale.kept.id, sale.kept.version, draft) : records.create(QUOTE_KIND, draft);
};

const factsOf = (s: Sale): QuoteFacts => ({
  stage: s.stage,
  value: s.value,
  decidedOn: s.decidedOn,
  reason: s.quote.decided?.outcome === "lost" ? s.quote.decided.reason : null,
  followUp: s.quote.followUp,
});

/** The first day of the twelve months that end with `today`'s: the first of the month eleven before it. */
export function yearFrom(today: string): string {
  const at = Number(today.slice(0, 4)) * 12 + Number(today.slice(5, 7)) - 12;
  return `${Math.floor(at / 12)}-${String((at % 12) + 1).padStart(2, "0")}-01`;
}

export const figuresOf = (sales: readonly Sale[], today: string): SalesFigures => salesFigures(sales.map(factsOf), yearFrom(today), today);

/** What is worked on and not sent yet: how many, and what they come to in kroner. */
export function underWay(sales: readonly Sale[]): { readonly count: number; readonly value: Dec } {
  const drafts = sales.filter((s) => s.stage === "draft");
  return {
    count: drafts.length,
    value: drafts.reduce((a, s) => (s.value === null ? a : a.plus(parseDecimal(s.value))), parseDecimal("0")),
  };
}

export interface SalesMonth {
  readonly month: string;
  readonly won: Dec;
  readonly lost: Dec;
  readonly wonCount: number;
  readonly lostCount: number;
}

/** What was won and lost in each of the twelve months that end with today's. */
export function monthsOf(sales: readonly Sale[], today: string): SalesMonth[] {
  const from = yearFrom(today);
  const facts = sales.map(factsOf);
  return Array.from({ length: 12 }, (_, i) => {
    const at = Number(from.slice(0, 4)) * 12 + Number(from.slice(5, 7)) - 1 + i;
    const month = `${Math.floor(at / 12)}-${String((at % 12) + 1).padStart(2, "0")}`;
    // Days compare as text, so a 31st no month has is still its end.
    const f = salesFigures(facts, `${month}-01`, `${month}-31` < today ? `${month}-31` : today);
    return { month, won: f.won.value, lost: f.lost.value, wonCount: f.won.count, lostCount: f.lost.count };
  });
}

const inYear = (s: Sale, today: string) => s.decidedOn !== null && s.decidedOn >= yearFrom(today) && s.decidedOn <= today;
const sum = (of: readonly Sale[]) => of.reduce((a, s) => (s.value === null ? a : a.plus(parseDecimal(s.value))), parseDecimal("0"));

/** What nobody has said stands under what they have. */
const unsaidLast = (a: string | null, b: string | null) => Number(a === null) - Number(b === null);

/** Why quotes were lost in the year, the dearest reason first; `null` those with none said. One replaced isn't lost. */
export function reasonsOf(
  sales: readonly Sale[],
  today: string,
): { readonly reason: LostReason | null; readonly count: number; readonly value: Dec }[] {
  const lost = sales.filter((s) => s.stage === "lost" && inYear(s, today));
  return [...LOST_REASONS.filter((r) => r !== "replaced"), null]
    .map((reason) => {
      const of = lost.filter((s) => s.quote.decided?.outcome === "lost" && s.quote.decided.reason === reason);
      return { reason, count: of.length, value: sum(of) };
    })
    .filter((r) => r.count > 0)
    .sort((a, b) => unsaidLast(a.reason, b.reason) || b.value.cmp(a.value) || b.count - a.count);
}

/** Where the year's decided quotes came from, and how many of them were won; the most won first. */
export function sourcesOf(
  sales: readonly Sale[],
  today: string,
): { readonly source: QuoteSource | null; readonly won: number; readonly lost: number; readonly value: Dec }[] {
  const decided = sales.filter(
    (s) => inYear(s, today) && !(s.quote.decided?.outcome === "lost" && s.stage === "lost" && s.quote.decided.reason === "replaced"),
  );
  return [...QUOTE_SOURCES, null]
    .map((source) => {
      const of = decided.filter((s) => s.quote.source === source);
      const won = of.filter((s) => s.stage === "won");
      return { source, won: won.length, lost: of.length - won.length, value: sum(won) };
    })
    .filter((r) => r.won + r.lost > 0)
    .sort((a, b) => unsaidLast(a.source, b.source) || b.value.cmp(a.value) || b.won - a.won || b.lost - a.lost);
}

/** A stage's quotes in the order they are read: with the customer, those to follow up first; decided, the newest first. */
export function inStage(sales: readonly Sale[], stage: QuoteStage): Sale[] {
  const of = sales.filter((s) => s.stage === stage);
  const worth = (s: Sale) => (s.value === null ? parseDecimal("0") : parseDecimal(s.value));
  if (stage === "sent") {
    const at = (s: Sale) => s.quote.followUp ?? "9999";
    return of.sort((a, b) => at(a).localeCompare(at(b)) || worth(b).cmp(worth(a)));
  }
  if (stage === "draft") return of.sort((a, b) => b.head.updatedAt.localeCompare(a.head.updatedAt));
  return of.sort((a, b) => Number(b.toApprove) - Number(a.toApprove) || (b.decidedOn ?? "").localeCompare(a.decidedOn ?? ""));
}

export const totalOf = sum;

// ── The export ───────────────────────────────────────────────────────────────────────────────────────────────────────

const text = (s: string | null): ExportCell => (s === null || s === "" ? null : { kind: "text", text: s });
const day = (d: string | null | undefined): ExportCell => (d ? { kind: "date", date: d } : null);

/** Every quote as one table, in the board's order. */
export function quotesReport(q: DesktopUi["quotes"], sales: readonly Sale[]): Report {
  const x = q.export;
  const rows = (["sent", "draft", "won", "lost"] as const)
    .flatMap((stage) => inStage(sales, stage))
    .map((s) => ({
      look: "plain" as const,
      cells: [
        text(s.head.title),
        text(s.number),
        text(s.customer),
        text(q.stages[s.stage]),
        s.price ? ({ kind: "amount", amount: s.price.amount } as const) : null,
        text(s.price && s.price.currency !== "DKK" ? s.price.currency : null),
        day(s.quote.sent?.on),
        day(s.quote.followUp),
        day(s.decidedOn),
        text(s.quote.decided?.outcome === "lost" && s.quote.decided.reason ? q.reasons[s.quote.decided.reason] : null),
        text(s.quote.source ? q.sources[s.quote.source] : null),
        text(s.head.project),
      ],
    }));
  const other = sales.some((s) => s.price && s.price.currency !== "DKK");
  return {
    heading: [q.title],
    tables: [
      {
        sheet: x.sheet,
        title: null,
        header: [x.quote, x.number, x.customer, x.stage, x.value, x.currency, x.sent, x.followUp, x.decided, x.reason, x.source, x.project],
        rows,
        notes: [],
        freezeColumns: 1,
        // One currency alone adds up.
        reads: { lead: [0], quiet: [1, 3, 5, 10, 11], ...(other ? {} : { total: { label: x.total, columns: [4] } }) },
      },
    ],
  };
}
