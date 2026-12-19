import type { Offer, OfferLine, SheetValue } from "./ipc.ts";
import { decimal } from "./portfolio-months.ts";
import { scaled } from "./sort.ts";

// Tilbud on a project's page: what the workbook's offer sheet says (omnie_files::template::offer). Exact decimals
// throughout, never a float.

/** A figure that is exactly 0. */
function isZero(value: SheetValue): boolean {
  return value.state === "amount" && scaled(value.amount) === 0n;
}

/** The lines the offer includes: the shared costs, and the items at a quantity other than 0. An item whose quantity is
 * blank or can't be read is shown, never hidden. */
export function includedLines(offer: Offer): readonly OfferLine[] {
  return offer.lines.filter((l) => l.kind === "shared" || !isZero(l.quantity));
}

/** The items the offer prices at quantity 0: types it could have included, and didn't. */
export function unincludedLines(offer: Offer): readonly OfferLine[] {
  return offer.lines.filter((l) => l.kind === "item" && isZero(l.quantity));
}

/** Where the lines don't add up to the offer's total incl. VAT, both figures; null where they do, or either isn't known. */
export function linesDiffer(offer: Offer): { readonly lines: string; readonly offer: string } | null {
  if (offer.linesTotal.state !== "amount" || offer.inclVat.state !== "amount") return null;
  const lines = scaled(offer.linesTotal.amount);
  const total = scaled(offer.inclVat.amount);
  if (lines === null || total === null || lines === total) return null;
  return { lines: offer.linesTotal.amount, offer: offer.inclVat.amount };
}

/** A fraction as a percentage, exactly: "0.375" is "37.5". Null where it isn't a figure. */
export function percentOf(fraction: SheetValue): string | null {
  if (fraction.state !== "amount") return null;
  const units = scaled(fraction.amount);
  return units === null ? null : decimal(units * 100n);
}

/** The last day the offer holds, "YYYY-MM-DD": its date and the days it is valid for. Null where either is missing. */
export function validUntil(offer: Offer): string | null {
  if (offer.date === null || offer.validDays === null || !/^\d{4}-\d{2}-\d{2}$/.test(offer.date)) return null;
  const day = Date.parse(`${offer.date}T00:00:00Z`);
  if (Number.isNaN(day)) return null;
  return new Date(day + offer.validDays * 86_400_000).toISOString().slice(0, 10);
}
