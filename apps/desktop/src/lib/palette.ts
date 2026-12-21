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

/** How well a project fits the words: 0 when its number starts with the query, 1 when its name does, 2 when every
 * word starts a word of its number and name, 3 when every word is somewhere in them (inside a word: "dg" in
 * "Hovedgade"), null when one isn't. */
// "036" for a project numbered "36" (e-conomic's) or the reverse: leading zeros don't count.
const bare = (s: string) => s.replace(/^0+(?=\d)/, "");

function rank(row: ProjectRow, words: readonly string[], whole: string): number | null {
  const number = fold(row.number);
  const name = fold(row.name);
  const both = `${number} ${bare(number)} ${name}`;
  if (!words.every((w) => both.includes(w) || both.includes(bare(w)))) return null;
  if (number.startsWith(whole) || bare(number).startsWith(bare(whole))) return 0;
  if (name.startsWith(whole)) return 1;
  const plain = plainWords(both);
  return words.every((w) => startsAWord(plain, plainWords(w)) || startsAWord(plain, bare(plainWords(w)))) ? 2 : 3;
}

/** The projects that fit what was typed, the best first, otherwise in the order given; every project for nothing
 * typed. */
export function findProjects(rows: readonly ProjectRow[], query: string): ProjectRow[] {
  const whole = fold(query).trim().replace(/\s+/g, " ");
  if (whole === "") return [...rows];
  const words = whole.split(" ");
  return rows
    .map((row, i) => ({ row, i, r: rank(row, words, whole) }))
    .filter((x): x is { row: ProjectRow; i: number; r: number } => x.r !== null)
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .map((x) => x.row);
}
