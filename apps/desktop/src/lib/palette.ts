import type { ProjectRow } from "./ipc.ts";

// "Gå til": a project found by typing part of its number or name, the way a person remembers it ("strand", "36",
// "amager 140"). Letters match without their accents and case ("cafe" finds "Café"), but Æ, Ø and Å are letters of
// their own in Danish, not A, O and A with a mark: "oster" doesn't find "Østerbro", nor "arhus" "Århus".

/** Text as compared: lower case, accents dropped, but "æ", "ø" and "å" kept (Æ and Ø have no accent to drop; Å
 * would decompose into A and a ring, so it is kept apart). */
export function fold(text: string): string {
  // Printable ASCII has nothing to decompose and is passed over; lower case again at the end, as a compatibility
  // letter ("ℍ") decomposes into a capital.
  return text
    .normalize("NFC")
    .toLowerCase()
    .replace(/[^ -~å]/gu, (c) => c.normalize("NFKD").replace(/\p{M}/gu, ""))
    .toLowerCase();
}

/** Text as words are told apart: a hyphen dropped ("e-conomic" is "economic"), any other mark a space. */
const plainWords = (text: string) =>
  text
    .replace(/[-\u2010\u2011]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
/** Whether a word of `text` starts with `typed` (both folded and plain), however many words `typed` has. */
const startsAWord = (text: string, typed: string) => ` ${text}`.includes(` ${typed}`);

/** How well a place fits what was typed: 0 when its name starts with it, 1 when a word of its name or one of the words
 * it is also known by does ("tilbud" for Kalkulationer, "dg" for Nøgletal: `also`, comma-separated), 2 when its name
 * holds it, null when none of them. So "budget" puts Budgetter before Fejl i Budgetark (the audit of 2026-12-21, shell
 * 2). Everything fits nothing typed. */
export function rankPlace(label: string, also: string, query: string): number | null {
  const typed = plainWords(fold(query));
  if (typed === "") return 0;
  const name = plainWords(fold(label));
  if (name.startsWith(typed)) return 0;
  const known = also.split(",").map((w) => plainWords(fold(w)));
  if (startsAWord(name, typed) || known.some((w) => w !== "" && startsAWord(w, typed))) return 1;
  if (name.includes(typed)) return 2;
  return null;
}

/** The places that fit what was typed, the best first, otherwise in the order given; every place for nothing typed. */
export function findPlaces<T extends { readonly label: string; readonly also: string }>(places: readonly T[], query: string): T[] {
  return places
    .map((place, i) => ({ place, i, r: rankPlace(place.label, place.also, query) }))
    .filter((x): x is { place: T; i: number; r: number } => x.r !== null)
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .map((x) => x.place);
}

/** How well a project fits the words: 0 when its number starts with the query, 1 when its name does, 2 when every
 * word starts a word of its number and name, 3 when every word is somewhere in them (inside a word: "dg" in
 * "Hovedgade"), null when one isn't. */
// "036" for a project numbered "36" (e-conomic's) or the reverse: leading zeros don't count.
const bare = (s: string) => s.replace(/^0+(?=\d)/, "");

function rank(row: Pick<ProjectRow, "number" | "name">, words: readonly string[], whole: string): number | null {
  const number = fold(row.number);
  const name = fold(row.name);
  const both = `${number} ${bare(number)} ${name}`;
  if (!words.every((w) => both.includes(w) || both.includes(bare(w)))) return null;
  if (number.startsWith(whole) || bare(number).startsWith(bare(whole))) return 0;
  if (name.startsWith(whole)) return 1;
  const plain = plainWords(both);
  return words.every((w) => startsAWord(plain, plainWords(w)) || startsAWord(plain, bare(plainWords(w)))) ? 2 : 3;
}

/** What the organization has written that Gå til finds by name: a calculation by its title, a subcontractor, an invoice of
 * theirs by its number or its firm, a person in Bemanding, a customer by a quote to them. `number` is its project's, or empty. */
export interface PaletteRecord {
  readonly kind: "calculation" | "customer" | "firm" | "person" | "invoice";
  readonly id: string;
  readonly number: string;
  readonly name: string;
  /** A calculation's offer number ("2026-014"), once an offer of it is made. */
  readonly offer?: string | null;
  /** What a customer's quote is called. */
  readonly of?: string;
}

/** Those that fit what was typed, one kind after another, the best of each first. A number is found with its hyphen or
 * without ("KF-131", "kf131"). */
export function findRecords(records: readonly PaletteRecord[], query: string): PaletteRecord[] {
  return (["calculation", "customer", "firm", "person", "invoice"] as const).flatMap((kind) =>
    findProjects(
      records
        .filter((r) => r.kind === kind)
        .map((of) => {
          const name = of.offer && of.kind !== "customer" ? `${of.name} ${of.offer}` : of.name;
          return { of, number: of.number, name: name.includes("-") ? `${name} ${name.replaceAll("-", "")}` : name };
        }),
      query,
    ).map((x) => x.of),
  );
}

/** The projects that fit what was typed, the best first, otherwise in the order given; every project for nothing
 * typed. */
export function findProjects<T extends Pick<ProjectRow, "number" | "name">>(rows: readonly T[], query: string): T[] {
  const whole = fold(query).trim().replace(/\s+/g, " ");
  if (whole === "") return [...rows];
  const words = whole.split(" ");
  return rows
    .map((row, i) => ({ row, i, r: rank(row, words, whole) }))
    .filter((x): x is { row: T; i: number; r: number } => x.r !== null)
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .map((x) => x.row);
}
