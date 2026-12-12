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

/** How well a project fits the words: 0 when its number starts with the query, 1 when its name does, 2 when every
 * word is somewhere in its number and name, null when one isn't. */
// "036" for a project numbered "36" (e-conomic's) or the reverse: leading zeros don't count.
const bare = (s: string) => s.replace(/^0+(?=\d)/, "");

function rank(row: ProjectRow, words: readonly string[], whole: string): number | null {
  const number = fold(row.number);
  const name = fold(row.name);
  const both = `${number} ${bare(number)} ${name}`;
  if (!words.every((w) => both.includes(w) || both.includes(bare(w)))) return null;
  if (number.startsWith(whole) || bare(number).startsWith(bare(whole))) return 0;
  if (name.startsWith(whole)) return 1;
  return 2;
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
