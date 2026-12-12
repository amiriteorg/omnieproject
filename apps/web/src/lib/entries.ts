import type { EntriesJson } from "@omnie/contracts";
import { amountString, money, sum } from "@omnie/finance";

// Narrowing a project's entries by text and month, on what was read; the category narrows on the server.

type Entry = EntriesJson["items"][number];

export function filterEntries(
  items: readonly Entry[],
  f: { readonly text: string; readonly month: string; readonly names: ReadonlyMap<string, string> },
): Entry[] {
  const needle = f.text.trim().toLowerCase();
  return items
    .filter((e) => !f.month || e.date.startsWith(f.month))
    .filter(
      (e) =>
        !needle ||
        `${e.text} ${e.entryNumber} ${e.costTypeNumber ?? ""} ${e.categoryId ? (f.names.get(e.categoryId) ?? "") : ""}`
          .toLowerCase()
          .includes(needle),
    );
}

// Largest amounts first, by size either way; numbers only order, the amounts shown stay exact.
export const largestFirst = (items: readonly Entry[]) =>
  [...items].sort((a, b) => Math.abs(Number(b.amount.amount)) - Math.abs(Number(a.amount.amount)));

export function totalOf(items: readonly Entry[]): string {
  const unit = { currency: items[0]?.amount.currency ?? "DKK", vat: "excl" } as const;
  return amountString(
    sum(
      items.map((e) => money(e.amount.amount, unit)),
      unit,
    ),
  );
}

export const monthsOf = (items: readonly Entry[]) => [...new Set(items.map((e) => e.date.slice(0, 7)))].sort().reverse();
