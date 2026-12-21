// A chart headline's amount in Danish, worked out here apart from the app (lib/finances.ts, headlineAmount), so a check
// can add a sentence's amounts up itself, to the øre, and compare the app's short words with them: in the unit of the
// sentence's largest amount ("7,5 mio." beside "0,6 mio.", "870 t kr.", "9.000 kr." under 10.000 kroner), half away from
// zero, never zero for an amount that isn't ("<0,1 mio."). The owner's decision 17 of 2026-12-21. Spaces plain, as the
// checks compare text.

const group = (digits) => digits.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
/** `n / d`, half away from zero; both BigInt, `d` above zero. */
const divide = (n, d) => {
  const a = n < 0n ? -n : n;
  const q = (a * 2n + d) / (2n * d);
  return n < 0n ? -q : q;
};
const abs = (n) => (n < 0n ? -n : n);

/** `ore` (a BigInt in øre) as a headline says it, beside `largest` (also øre). */
export function headlineDa(ore, largest = ore) {
  const big = abs(largest);
  const sign = ore < 0n ? "−" : "";
  const a = abs(ore);
  if (big < 1_000_000n) return `${sign}${group(divide(a, 100n).toString())} kr.`;
  const [unit, tenths, name] =
    big >= 100_000_000_000n
      ? [100_000_000_000n, true, "mia."]
      : big >= 100_000_000n
        ? [100_000_000n, true, "mio."]
        : [100_000n, false, "t kr."];
  let q = divide(a, tenths ? unit / 10n : unit);
  const tiny = q === 0n && a !== 0n;
  if (tiny) q = 1n;
  const shown = tenths ? `${group((q / 10n).toString())},${q % 10n}` : group(q.toString());
  return `${sign}${tiny ? "<" : ""}${shown} ${name}`;
}

/** An amount as the readouts and key figures write it ("1.580.450,50 kr."), in øre; null where it isn't one. */
export function oreOf(text) {
  const m = text.replace("−", "-").match(/(-?)([\d.]+),(\d\d)\s?kr\./);
  return m ? BigInt(`${m[1]}${m[2].replaceAll(".", "")}${m[3]}`) : null;
}

/** The largest of some amounts in øre, by size. */
export const largestOf = (...amounts) => amounts.reduce((a, b) => (abs(b) > abs(a) ? b : a), 0n);
