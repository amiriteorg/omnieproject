import type { BookCell } from "./export.ts";

// The cells of a workbook that is worked in and read back (budgets, payment plans, stader, hours): column A says what a row is
// and is kept out of sight; what a person may change is an input, filled yellow.

export const text = (t: string): BookCell => ({ kind: "text", text: t });
export const input = (t: string): BookCell => ({ kind: "text", text: t, input: true });
export const amount = (a: string, changes = true): BookCell => ({ kind: "amount", amount: a, ...(changes ? { input: true } : {}) });
export const number = (n: string, changes = true): BookCell => ({ kind: "number", number: n, ...(changes ? { input: true } : {}) });
/** A day to be changed; an empty field where there is none. */
export const day = (date: string | null): BookCell => (date === null ? input("") : { kind: "date", date, input: true });
/** A formula, with the figure Omnie worked out beside it; none where there is none. */
export const formula = (f: string, figure: string | null | undefined): BookCell =>
  figure === null || figure === undefined ? { kind: "formula", formula: f } : { kind: "formula", formula: f, amount: figure };
/** A row's cells from A, its key first. */
export const cells = (key: string | null, values: Readonly<Record<number, BookCell>>): BookCell[] => {
  const last = Math.max(0, ...Object.keys(values).map(Number));
  return Array.from({ length: last + 1 }, (_, i) => (i === 0 ? (key === null ? null : text(key)) : (values[i] ?? null)));
};
