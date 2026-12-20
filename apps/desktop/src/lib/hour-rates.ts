import { HOURS_FORMAT, type HourRates, type PersonRate } from "@omnie/finance";
import type { Lang } from "@omnie/localization";
import { type AmountProblem, parseTypedNumber } from "./adjust.ts";
import type { Fitter } from "./records.ts";

// Timesatser (module 7): what an hour of each person's costs, from a day, as the organization's one `rates` record keeps
// it (@omnie/finance's readRates). A new rate is an entry from its day, so the hours before it keep the rate they had,
// and a rate set ahead waits for its day. Only management and finance keep or read them; a project's cost is worked out
// from them on the portal, so who runs a project sees the cost and never a rate. People are listed by name, never by rate.

export const newRates = (): HourRates => ({ format: HOURS_FORMAT, currency: "DKK", people: [] });

/** A person's line in Timesatser: their rate on the day, from when, and the next one set ahead, if any. */
export interface RateRow {
  readonly user: string;
  readonly name: string;
  /** The rate on `today`, and the day it is from; null where they have none. */
  readonly now: PersonRate | null;
  /** The nearest rate set from a day still to come. */
  readonly next: PersonRate | null;
}

/** Everyone who registers hours (the organization's fitters) and anyone with a rate kept, by name, each with their rate on
 * `today` and the next one set ahead. A fitter's name is the portal's; one no longer a fitter keeps their rate's. */
export function rateRows(rates: HourRates | null, fitters: readonly Fitter[], today: string): RateRow[] {
  const names = new Map<string, string>();
  for (const p of rates?.people ?? []) names.set(p.user, p.name);
  for (const f of fitters) names.set(f.user, f.name);
  const rows = [...names].map(([user, name]): RateRow => {
    const mine = (rates?.people ?? []).filter((p) => p.user === user).sort((a, b) => a.from.localeCompare(b.from));
    const now = mine.filter((p) => p.from <= today).at(-1) ?? null;
    const next = mine.find((p) => p.from > today) ?? null;
    return { user, name, now, next };
  });
  return rows.sort((a, b) => a.name.localeCompare(b.name, "da") || a.user.localeCompare(b.user));
}

/** The rates with `person`'s rate `rate` from `from`: a new entry, or the one already from that day changed. */
export function withRate(rates: HourRates, person: Fitter, rate: string, from: string): HourRates {
  const entry: PersonRate = { user: person.user, name: person.name, rate, from };
  const there = rates.people.some((p) => p.user === person.user && p.from === from);
  return {
    ...rates,
    people: there ? rates.people.map((p) => (p.user === person.user && p.from === from ? entry : p)) : [...rates.people, entry],
  };
}

/** The rates without `user`'s entry from `from`: a rate set ahead by mistake. */
export const withoutRate = (rates: HourRates, user: string, from: string): HourRates => ({
  ...rates,
  people: rates.people.filter((p) => !(p.user === user && p.from === from)),
});

export type RateProblem = AmountProblem | "zero";
export type ParsedRate = { readonly ok: true; readonly rate: string } | { readonly ok: false; readonly problem: RateProblem };

/** A rate as a person types it ("425,50" in Danish): above 0, at most 7 whole digits and to the øre, as the record keeps it. */
export function parseRate(text: string, lang: Lang): ParsedRate {
  const read = parseTypedNumber(text, lang, { whole: 7, decimals: 2, negative: false });
  if (!read.ok) return read;
  if (/^0(\.0*)?$/.test(read.amount)) return { ok: false, problem: "zero" };
  return { ok: true, rate: read.amount };
}

/** Who has hours to cost and no rate on `today`: their hours are left out of every project's cost. */
export const withoutRates = (rows: readonly RateRow[], fitters: readonly Fitter[]): RateRow[] =>
  rows.filter((r) => r.now === null && fitters.some((f) => f.user === r.user));
