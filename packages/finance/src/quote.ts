import { type CalculationProblem, isObject, Reader } from "./calculation.ts";
import { Dec, parseDecimal } from "./decimal.ts";
import { isDate } from "./hours.ts";
import { addDays } from "./settings.ts";

// Where a quote stands (the sales pipeline, ADR-0010 amendment 3): a record beside a calculation, one for each, that says
// when it was sent and at which version, when to follow it up, what the customer decided, and where the job came from. The
// calculation itself holds none of it: approving one freezes it, and a quote is still followed after that.
//
// Never who the customer is: that is beside the calculation, where it can be blanked for good (amendment 2), and a record's
// versions can't be. So nothing here is free text: why a quote was lost, and where it came from, are chosen from a list.
//
// A quote is won when the customer said yes, or the calculation is approved, which means it is sold. One replaced by a new
// quote for the same job is neither won nor lost: it counts in no rate.

export const QUOTE_FORMAT = 1;

export type QuoteSource = "known" | "recommended" | "tender" | "adviser" | "web" | "other";
export const QUOTE_SOURCES: readonly QuoteSource[] = ["known", "recommended", "tender", "adviser", "web", "other"];

export type LostReason = "price" | "time" | "other-firm" | "dropped" | "replaced" | "other";
export const LOST_REASONS: readonly LostReason[] = ["price", "time", "other-firm", "dropped", "replaced", "other"];

export type QuoteDecision =
  | { readonly outcome: "won"; readonly on: string }
  /** `reason` null: not said yet. */
  | { readonly outcome: "lost"; readonly on: string; readonly reason: LostReason | null };

export interface Quote {
  readonly format: typeof QUOTE_FORMAT;
  /** The calculation it is the quote of, by its ID. */
  readonly calculation: string;
  /** The day it went to the customer, and the version of the calculation they got. */
  readonly sent: { readonly on: string; readonly version: number } | null;
  /** The day to ask the customer again. */
  readonly followUp: string | null;
  readonly decided: QuoteDecision | null;
  readonly source: QuoteSource | null;
}

/** A quote nothing has happened to yet. */
export const newQuote = (calculation: string): Quote => ({
  format: QUOTE_FORMAT,
  calculation,
  sent: null,
  followUp: null,
  decided: null,
  source: null,
});

type Refused = { readonly ok: false; readonly problems: readonly CalculationProblem[] };
export type ReadQuote = { readonly ok: true; readonly quote: Quote } | Refused;

const RECORD_ID = /^[0-9a-f-]{36}$/;

/** Reads a quote from a record's body (parsed JSON). */
export function readQuote(body: unknown): ReadQuote {
  const r = new Reader();
  if (!isObject(body)) return { ok: false, problems: [{ path: "", problem: "unknown" }] };
  r.only(body, ["format", "calculation", "sent", "followUp", "decided", "source"], "");
  if (body.format !== QUOTE_FORMAT) r.fail("format", body.format === undefined ? "missing" : "unknown");
  const calculation = body.calculation;
  if (typeof calculation !== "string" || !RECORD_ID.test(calculation)) {
    r.fail("calculation", calculation === undefined ? "missing" : "not-text");
  }
  const day = (value: unknown, path: string): string => {
    if (typeof value === "string" && isDate(value)) return value;
    r.fail(path, value === undefined ? "missing" : "out-of-range");
    return "";
  };
  const oneOf = <T extends string>(value: unknown, allowed: readonly T[], path: string): T | null => {
    if (value === null) return null;
    if (allowed.includes(value as T)) return value as T;
    r.fail(path, value === undefined ? "missing" : "unknown");
    return null;
  };

  let sent: Quote["sent"] = null;
  if (isObject(body.sent)) {
    r.only(body.sent, ["on", "version"], "sent.");
    const version = body.sent.version;
    if (!Number.isInteger(version) || (version as number) < 1) {
      r.fail("sent.version", version === undefined ? "missing" : "out-of-range");
    }
    sent = { on: day(body.sent.on, "sent.on"), version: version as number };
  } else if (body.sent !== null) r.fail("sent", body.sent === undefined ? "missing" : "unknown");

  const followUp = body.followUp === null ? null : day(body.followUp, "followUp");

  let decided: QuoteDecision | null = null;
  if (isObject(body.decided)) {
    const { outcome } = body.decided;
    const on = day(body.decided.on, "decided.on");
    if (outcome === "won") {
      r.only(body.decided, ["outcome", "on"], "decided.");
      decided = { outcome, on };
    } else if (outcome === "lost") {
      r.only(body.decided, ["outcome", "on", "reason"], "decided.");
      decided = { outcome, on, reason: oneOf(body.decided.reason, LOST_REASONS, "decided.reason") };
    } else r.fail("decided.outcome", outcome === undefined ? "missing" : "unknown");
    // Decided before it was sent: one of the two days is wrong.
    if (sent && on !== "" && sent.on !== "" && on < sent.on) r.fail("decided.on", "out-of-range");
  } else if (body.decided !== null) r.fail("decided", body.decided === undefined ? "missing" : "unknown");

  const source = oneOf(body.source, QUOTE_SOURCES, "source");
  if (r.problems.length > 0) return { ok: false, problems: r.problems };
  return { ok: true, quote: { format: QUOTE_FORMAT, calculation: calculation as string, sent, followUp, decided, source } };
}

/** A rule a quote keeps against the organization's other records. */
export type QuoteProblem = "quote-exists" | "quote-no-calculation" | "quote-no-version" | "quote-ahead";
export const QUOTE_PROBLEMS: readonly QuoteProblem[] = ["quote-exists", "quote-no-calculation", "quote-no-version", "quote-ahead"];

/** Why a quote can't be kept: `head` its calculation's version (null where the store has none such), `others` the other
 * quotes' calculations, `today` the organization's date. */
export function quoteProblem(quote: Quote, head: number | null, others: readonly string[], today: string): QuoteProblem | null {
  if (head === null) return "quote-no-calculation";
  if (others.includes(quote.calculation)) return "quote-exists";
  if (quote.sent && quote.sent.version > head) return "quote-no-version";
  // What has happened has a day that has come.
  if ((quote.sent && quote.sent.on > today) || (quote.decided && quote.decided.on > today)) return "quote-ahead";
  return null;
}

export type QuoteStage = "draft" | "sent" | "won" | "lost";
export const QUOTE_STAGES: readonly QuoteStage[] = ["draft", "sent", "won", "lost"];

/** Where a quote stands. An approved calculation is sold, whatever the quote says. */
export function quoteStage(quote: Quote | null, approved: boolean): QuoteStage {
  if (approved) return "won";
  if (quote?.decided) return quote.decided.outcome;
  return quote?.sent ? "sent" : "draft";
}

/** A quote as the figures read it. `value` null: no price yet, or one in another currency. */
export interface QuoteFacts {
  readonly stage: QuoteStage;
  readonly value: string | null;
  /** The day it was won or lost; null while it is open. */
  readonly decidedOn: string | null;
  readonly reason: LostReason | null;
  readonly followUp: string | null;
}

export interface SalesFigures {
  /** With the customer: how many, and what they come to. */
  readonly out: { readonly count: number; readonly value: Dec };
  /** Sent, and the day to ask again has come. */
  readonly due: number;
  readonly won: { readonly count: number; readonly value: Dec };
  readonly lost: { readonly count: number; readonly value: Dec };
  /** Won of those decided, in percent; null where none is. By number, and by value. */
  readonly rate: Dec | null;
  readonly rateByValue: Dec | null;
}

const share = (part: Dec, rest: Dec): Dec | null => {
  const whole = part.plus(rest);
  return whole.gt(0) ? part.div(whole).times(100) : null;
};

/** The sales figures: what is out now, and what was decided from `from` to `today`, both days in it. */
export function salesFigures(quotes: readonly QuoteFacts[], from: string, today: string): SalesFigures {
  const sum = (of: readonly QuoteFacts[]) => ({
    count: of.length,
    value: of.reduce((a, q) => (q.value === null ? a : a.plus(parseDecimal(q.value))), new Dec(0)),
  });
  const decided = quotes.filter((q) => q.decidedOn !== null && from <= q.decidedOn && q.decidedOn <= today);
  const won = sum(decided.filter((q) => q.stage === "won"));
  const lost = sum(decided.filter((q) => q.stage === "lost" && q.reason !== "replaced"));
  const out = quotes.filter((q) => q.stage === "sent");
  return {
    out: sum(out),
    due: out.filter((q) => q.followUp !== null && q.followUp <= today).length,
    won,
    lost,
    rate: share(new Dec(won.count), new Dec(lost.count)),
    rateByValue: share(won.value, lost.value),
  };
}

/** The first day to ask the customer again, where nothing else is said: two weeks after it was sent. */
export const followUpAfter = (sentOn: string): string => addDays(sentOn, 14);
