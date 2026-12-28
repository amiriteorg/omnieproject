import type { Calculation, CalculationFigures, Company, OfferText } from "@omnie/finance";
import { offerTotals } from "@omnie/finance";
import { type DesktopUi, fill, formatAmount, formatDate, formatMoney, formatPercent, type Lang, TIME_ZONE } from "@omnie/localization";
import { type DocumentBlock, exportName, type PdfDocument } from "./export.ts";
import { senderLines } from "./org-settings.ts";

// The offer a calculation makes (module 2): what the customer is sent, as a PDF Rust lays out (omnie_files::pdf_write).
// It says what each type is, how many, and what it costs the customer: the calculation's prices, never its costs, its
// margin (DB) or its DG, which stay in the company. The words are the calculation's own (`offer`), or the defaults
// below until someone writes them.
//
// A draft says so across every page: a calculation with changes not saved, or never saved, has no version to name, so
// its offer has no number and can't be mistaken for one that does. The file's name is the offer's number and the date,
// never the title, which may hold a customer's name or address (compliance plan, module 2).

type OfferUi = DesktopUi["calculation"]["offer"];

/** The words an offer starts with: the opening, 30 days, Danish VAT; payment and terms are the company's to write. */
export function defaultOffer(c: OfferUi): OfferText {
  return { title: "", intro: c.intro, validDays: 30, vatPercent: "25", payment: "", terms: "" };
}

/** The calculation's offer words, or the defaults where it has none yet. */
export const offerOf = (c: OfferUi, calculation: Calculation): OfferText => calculation.offer ?? defaultOffer(c);

/** The words a new calculation's offer starts with, from the organization's newest one: its opening, validity, VAT,
 * payment and terms, which a firm writes once, but never its title, which is that job's. */
export const carriedOffer = (from: OfferText | undefined): OfferText | undefined => (from ? { ...from, title: "" } : undefined);

/** Who an offer is to: a line each, as many and as long as the PDF takes (omnie_files::pdf_write MAX_LINES and
 * MAX_LINE_CHARS). */
export const RECIPIENT_LIMITS = { lines: 6, chars: 120 } as const;

/** What a person typed as the recipient, as the field keeps it: at most RECIPIENT_LIMITS' lines, each at most its
 * characters, no control character but the line breaks. */
export const recipientText = (typed: string): string =>
  typed
    .replace(/\r\n?/g, "\n")
    .replace(/[^\P{Cc}\n]/gu, " ")
    .split("\n")
    .slice(0, RECIPIENT_LIMITS.lines)
    .map((line) => line.slice(0, RECIPIENT_LIMITS.chars))
    .join("\n");

/** The recipient's lines as the offer has them: trimmed, the empty ones left out. */
export const recipientLines = (text: string): string[] =>
  recipientText(text)
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");

/** Today in Denmark, YYYY-MM-DD: the offer's date wherever the page is opened. */
export const today = (now: Date = new Date()): string =>
  new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);

/** A name for a type that no other type of the calculation has: `name (2)`, `name (3)`, … */
export function freeName(calculation: Calculation, name: string, max: number): string {
  const taken = new Set(calculation.groups.map((g) => g.name.trim().toLowerCase()));
  for (let n = 2; ; n++) {
    const suffix = ` (${n})`;
    const next = `${name.trim().slice(0, max - suffix.length)}${suffix}`;
    if (!taken.has(next.toLowerCase())) return next;
  }
}

export interface OfferSource {
  /** The calculation's own title, the offer's where the offer has none. */
  readonly title: string;
  readonly calculation: Calculation;
  readonly figures: CalculationFigures;
  /** Who it is from: the organization's name. */
  readonly sender: string;
  /** Its CVR, address and how to reach it, under its name; null where none is given, left out while that isn't known. */
  readonly company?: Company | null | undefined;
  /** Who it is to, a line each (RECIPIENT_LIMITS): kept on this device, never in the calculation. */
  readonly to: readonly string[];
  /** The saved version it shows, or null for a draft: changes not saved, or never saved. */
  readonly saved: { readonly id: string; readonly version: number } | null;
  /** The number it has in the organization's series, "2026-014" (ADR-0010 amendment 5); null for one made by someone who
   * may not give it one, which is named by its calculation instead (`calculationCode`). */
  readonly number: string | null;
  /** Its date, YYYY-MM-DD. */
  readonly today: string;
}

export type OfferDocument =
  | { readonly ok: true; readonly document: PdfDocument; readonly name: string }
  /** Nothing to offer: every type is counted 0. */
  | { readonly ok: false; readonly reason: "no-lines" }
  /** A type has no price (a fixed price over a cost of 0 or less). */
  | { readonly ok: false; readonly reason: "no-price" };

/** What an offer without a number is called: the calculation's first eight characters and its version, "7F3A2C1D-3". */
export const calculationCode = (saved: { readonly id: string; readonly version: number }): string =>
  `${saved.id
    .replace(/[^A-Za-z0-9]/g, "")
    .slice(0, 8)
    .toUpperCase()}-${saved.version}`;

/** The day `days` after a YYYY-MM-DD date. */
export function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

const fractionDigits = (decimal: string): number => decimal.split(".")[1]?.length ?? 0;

export function offerDocument(c: OfferUi, lang: Lang, source: OfferSource): OfferDocument {
  const { calculation, figures } = source;
  const offer = offerOf(c, calculation);
  const currency = calculation.currency;
  const money = (d: { toFixed(): string }) => formatMoney(lang, d.toFixed(), currency);

  // The types counted more than 0, each with its price; a type with no price stops the offer. The rows add up to the
  // calculation's price: a type counted 0 adds nothing.
  if (!figures.price.known) return { ok: false, reason: "no-price" };
  const rows: { cells: string[]; note?: string }[] = [];
  for (const [i, group] of calculation.groups.entries()) {
    if (group.count === "0") continue;
    const f = figures.groups[i];
    if (!f?.unitPrice.known || !f.price.known) return { ok: false, reason: "no-price" };
    rows.push({
      cells: [
        group.name,
        group.unit ? `${formatAmount(lang, group.count)} ${group.unit}` : formatAmount(lang, group.count),
        formatAmount(lang, f.unitPrice.value.toFixed(), 2),
        formatAmount(lang, f.price.value.toFixed(), 2),
      ],
      ...(group.description ? { note: group.description } : {}),
    });
  }
  if (rows.length === 0) return { ok: false, reason: "no-lines" };
  const totals = offerTotals(figures.price.value, offer.vatPercent);

  const title = fill(c.title, { title: offer.title || source.title });
  // Sent again after a change, an offer keeps its number; the foot of the page says which version of the calculation it is.
  const number = source.saved ? (source.number ?? calculationCode(source.saved)) : null;
  const reference = source.saved && source.number ? `${source.number} · v${source.saved.version}` : number;
  const facts = [
    { label: c.date, value: formatDate(lang, source.today) },
    { label: c.validUntil, value: formatDate(lang, addDays(source.today, offer.validDays)) },
    ...(number ? [{ label: c.reference, value: number }] : []),
  ];
  const blocks: DocumentBlock[] = [
    { kind: "addressed", to: source.to, facts },
    { kind: "title", text: title },
  ];
  if (offer.intro) blocks.push({ kind: "text", text: offer.intro });
  blocks.push(
    {
      kind: "table",
      columns: [
        { label: c.what, width: 6 },
        { label: c.count, width: 1, right: true },
        { label: c.unitPrice, width: 2, right: true },
        { label: c.price, width: 2, right: true },
      ],
      rows,
    },
    {
      kind: "totals",
      rows: [
        { label: c.excl, amount: money(totals.price) },
        {
          label: fill(c.vat, { percent: formatPercent(lang, offer.vatPercent, fractionDigits(offer.vatPercent)) }),
          amount: money(totals.vat),
        },
        { label: c.incl, amount: money(totals.total), strong: true },
      ],
    },
  );
  if (offer.payment) blocks.push({ kind: "heading", text: c.payment }, { kind: "text", text: offer.payment });
  if (offer.terms) blocks.push({ kind: "heading", text: c.terms }, { kind: "text", text: offer.terms });
  blocks.push({ kind: "sign", lines: [c.signCustomer, fill(c.signSender, { sender: source.sender })] });

  const letterhead = senderLines(source.company);
  const document: PdfDocument = {
    title,
    lang,
    sender: { name: source.sender, ...(letterhead.length > 0 ? { lines: letterhead } : {}) },
    ...(number ? {} : { mark: c.draft }),
    blocks,
    footer: { text: reference ? fill(c.footer, { reference }) : c.footerDraft, page: c.page },
  };
  const name = exportName(number ? [c.fileWord, number] : [c.fileWord], new Date(`${source.today}T12:00:00Z`), "pdf");
  return { ok: true, document, name };
}

// ── Before it is sent: what to look at ──────────────────────────────────────────────────────────────────────────────

/** Western European letters and signs the PDF's fonts have (WinAnsi, omnie_files::pdf_write `win_ansi`): every other
 * letter is written without its accent, or as "?". */
const WIN_ANSI_EXTRA = new Set("€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ");

/** What shows as nothing, which the PDF leaves out (pdf_write `invisible`), and the line and paragraph separators, which
 * it writes as spaces: neither changes what is seen. */
const UNSEEN = /[\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff\u2028\u2029]/u;

/** The letters of a text the PDF can't show as they are, each once: written without their accent, or as "?". An accent
 * typed apart from its letter is put with it first, as the PDF does. */
export function unprintable(text: string): string[] {
  const found = new Set<string>();
  for (const ch of text.normalize("NFC")) {
    const code = ch.codePointAt(0) ?? 0;
    const shown =
      ch === "\n" || UNSEEN.test(ch) || (code >= 0x20 && code < 0x7f) || (code >= 0xa0 && code <= 0xff) || WIN_ANSI_EXTRA.has(ch);
    if (!shown) found.add(ch);
  }
  return [...found];
}

/** Something about an offer to look at before it is sent. `stop`s mean there is no offer to send; the rest are for a
 * person to check, each where it is. */
export type OfferFlaw =
  /** Every type is counted 0. */
  | { readonly code: "no-lines"; readonly level: "stop" }
  /** A type has no price: a fixed price over a cost of 0 or less. */
  | { readonly code: "no-price"; readonly level: "stop" }
  /** A type is offered for 0 or less. */
  | { readonly code: "zero-price"; readonly level: "check"; readonly group: string }
  /** A type has no name: the customer would see an empty line. */
  | { readonly code: "unnamed"; readonly level: "check"; readonly group: string }
  /** A type still has the name it was given ("Type A") and no description: all the customer would read of it. */
  | { readonly code: "default-name"; readonly level: "check"; readonly group: string; readonly name: string; readonly only: boolean }
  /** Two types have the same name: the customer can't tell them apart. */
  | { readonly code: "same-name"; readonly level: "check"; readonly group: string; readonly name: string }
  /** A price agreed (the fixed rule), and the unit prices, rounded, come to another: the offer says what they come to
   * (the audit of 2026-12-21: 400.000 agreed, 399.800 offered, said nowhere). */
  | { readonly code: "off-agreed"; readonly level: "check"; readonly agreed: string; readonly price: string }
  /** The price is under the cost: it is offered at a loss of `amount`. */
  | { readonly code: "loss"; readonly level: "check"; readonly amount: string }
  /** A DG of HIGH_MARGIN or more, rarely meant: a price typed wrong, or a cost left out. */
  | { readonly code: "high-margin"; readonly level: "check"; readonly ratio: string }
  /** Nobody to send it to. */
  | { readonly code: "no-recipient"; readonly level: "check" }
  /** Nothing of who it is from but the name: no CVR number, no address. */
  | { readonly code: "no-company"; readonly level: "check" }
  /** Letters the PDF writes without their accent, or as "?". */
  | { readonly code: "unprintable"; readonly level: "check"; readonly letters: string }
  /** Types counted 0, which the offer leaves out. */
  | { readonly code: "left-out"; readonly level: "note"; readonly names: readonly string[] }
  /** Not saved: the offer is a draft, without a number. */
  | { readonly code: "draft"; readonly level: "note" };

/** The DG, in per cent, from which an offer's price is asked to be looked at: above what work usually earns (the audit of
 * 2026-12-21 found a DG of 95 % said nowhere). Only a check: a price can be meant. */
export const HIGH_MARGIN = 60;

/** What to look at in an offer before it is sent, the stops first. */
export function offerFlaws(c: OfferUi, source: OfferSource): OfferFlaw[] {
  const { calculation, figures } = source;
  const offer = offerOf(c, calculation);
  const flaws: OfferFlaw[] = [];
  const counted = calculation.groups.flatMap((g, i) => (g.count === "0" ? [] : [{ group: g, f: figures.groups[i] }]));
  if (counted.length === 0) flaws.push({ code: "no-lines", level: "stop" });
  if (!figures.price.known || counted.some(({ f }) => !f?.unitPrice.known)) flaws.push({ code: "no-price", level: "stop" });
  const seen = new Map<string, string>();
  for (const { group, f } of counted) {
    const name = group.name.trim();
    if (f?.unitPrice.known && !f.unitPrice.value.gt(0)) flaws.push({ code: "zero-price", level: "check", group: group.id });
    if (name === "") flaws.push({ code: "unnamed", level: "check", group: group.id });
    else if (seen.has(name.toLowerCase())) flaws.push({ code: "same-name", level: "check", group: group.id, name });
    else {
      seen.set(name.toLowerCase(), group.id);
      if (/^Type [A-Z]{1,2}$/.test(name) && !group.description?.trim())
        flaws.push({ code: "default-name", level: "check", group: group.id, name, only: counted.length === 1 });
    }
  }
  if (calculation.pricing.rule === "fixed" && figures.price.known && figures.rounding.known && !figures.rounding.value.isZero())
    flaws.push({
      code: "off-agreed",
      level: "check",
      agreed: calculation.pricing.amount,
      price: figures.price.value.toDecimalPlaces(2).toFixed(),
    });
  if (figures.margin.known && figures.margin.value.isNegative())
    flaws.push({ code: "loss", level: "check", amount: figures.margin.value.negated().toDecimalPlaces(2).toFixed() });
  else if (figures.ratio.known && figures.ratio.value.gte(HIGH_MARGIN))
    flaws.push({ code: "high-margin", level: "check", ratio: figures.ratio.value.toDecimalPlaces(1).toFixed() });
  if (!source.to.some((line) => line.trim() !== "")) flaws.push({ code: "no-recipient", level: "check" });
  if (source.company === null) flaws.push({ code: "no-company", level: "check" });
  const texts = [
    offer.title || source.title,
    offer.intro,
    offer.payment,
    offer.terms,
    source.sender,
    ...senderLines(source.company),
    ...source.to,
    ...counted.flatMap(({ group }) => [group.name, group.description ?? ""]),
  ];
  const letters = [...new Set(texts.flatMap(unprintable))];
  if (letters.length > 0) flaws.push({ code: "unprintable", level: "check", letters: letters.join(" ") });
  const leftOut = calculation.groups.filter((g) => g.count === "0").map((g) => g.name.trim() || "–");
  if (leftOut.length > 0) flaws.push({ code: "left-out", level: "note", names: leftOut });
  if (source.saved === null) flaws.push({ code: "draft", level: "note" });
  return flaws;
}
