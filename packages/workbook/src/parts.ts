import { columnIndex, MAX_COLUMNS, MAX_ROWS } from "./formula.ts";
import { attribute, elements } from "./xml.ts";

// How a workbook's parts name one another, and how they name cells.

/** Where parts are read from: the file, or the file with some of them written anew. */
export interface Texts {
  names(): string[];
  /** "" where there is none. */
  text(name: string): Promise<string>;
}

export interface Block {
  readonly fromRow: number;
  readonly fromColumn: number;
  readonly toRow: number;
  readonly toColumn: number;
}

export interface Relation {
  readonly part: string;
  readonly type: string;
}
export const relationsPart = (part: string): string => {
  const cut = part.lastIndexOf("/") + 1;
  return `${part.slice(0, cut)}_rels/${part.slice(cut)}.rels`;
};
/** What a part points at, by ID. What lies outside the file is left out: nothing there is ever read. */
export async function relations(pack: Texts, part: string): Promise<Map<string, Relation>> {
  const found = new Map<string, Relation>();
  for (const r of elements(await pack.text(relationsPart(part)), "Relationship")) {
    const type = (attribute(r.attributes, "Type") ?? "").split("/").at(-1) ?? "";
    const outside = attribute(r.attributes, "TargetMode") === "External";
    if (!outside || type === "externalLink")
      found.set(attribute(r.attributes, "Id") ?? "", { part: within(part, attribute(r.attributes, "Target") ?? ""), type });
  }
  return found;
}
export function within(from: string, target: string): string {
  if (target.startsWith("/")) return target.slice(1);
  const path = from.split("/").slice(0, -1);
  for (const step of target.split("/")) {
    if (step === "..") path.pop();
    else if (step !== ".") path.push(step);
  }
  return path.join("/");
}

/** "B12" as its place; null where it isn't one. */
export function placeOf(name: string): { row: number; column: number } | null {
  const m = /^\$?([A-Z]{1,3})\$?(\d{1,7})$/.exec(name);
  if (!m) return null;
  const [row, column] = [Number(m[2]) - 1, columnIndex(m[1] ?? "")];
  return row >= 0 && row < MAX_ROWS && column < MAX_COLUMNS ? { row, column } : null;
}
export function blockOf(range: string): Block | null {
  const [a, b] = range.split(":");
  const from = placeOf(a ?? "");
  const to = b === undefined ? from : placeOf(b);
  return from && to ? { fromRow: from.row, fromColumn: from.column, toRow: to.row, toColumn: to.column } : null;
}
