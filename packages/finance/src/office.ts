import { type CalculationProblem, isObject, Reader } from "./calculation.ts";
import { isDate } from "./hours.ts";
import { isMonth } from "./stade.ts";

// What the whole office shares, and each computer kept for itself before (ADR-0010 amendment 7): what is ordered on a project
// (Disponeret), its phases, the monthly closes and the key of their fingerprints, which of the budget's lines a cost type is
// counted on, which projects are done with their Budgetark, and the budgets of its lines revised in Omnie (amendment 8). Each is
// read in full here before the store keeps it.

export const OFFICE_FORMAT = 1;
export const OFFICE_LIMITS = {
  /** A project's open orders, its phase changes, the cost types put on lines, and the projects done with their Budgetark. */
  orders: 1000,
  phases: 200,
  types: 1000,
  projects: 5000,
  /** A project's revised lines: more than a Budgetark has. */
  edits: 1000,
  /** A close's projects, and one project's lines and orders: as each computer's own file has it (closes.rs). */
  closedProjects: 2000,
  closedLines: 1000,
} as const;

/** What is ordered for a project and not yet invoiced. `project` is the row's key as the list makes it. */
export interface OfficeOrder {
  readonly project: string;
  readonly id: string;
  readonly description: string;
  readonly amount: string;
  readonly line: { readonly number: string | null; readonly name: string } | null;
  readonly month: string | null;
}
export interface OfficeOrders {
  readonly format: typeof OFFICE_FORMAT;
  readonly orders: readonly OfficeOrder[];
}

export interface OfficePhase {
  readonly id: number;
  readonly projectName: string;
  readonly phase: string;
  readonly from: string;
  readonly at: string;
}
export interface OfficePhases {
  readonly format: typeof OFFICE_FORMAT;
  /** The number the next change gets, never one given before. */
  readonly nextId: number;
  readonly changes: readonly OfficePhase[];
}

export type ClosedFigureKept = { readonly known: string } | { readonly missing: string };
export interface ClosedProjectKept {
  readonly key: string;
  readonly number: string;
  readonly expectedCost: ClosedFigureKept;
  readonly expectedResult: ClosedFigureKept;
  readonly ratio: ClosedFigureKept;
  readonly budget: ClosedFigureKept;
  readonly edited: ClosedFigureKept;
  readonly revenue: ClosedFigureKept;
  readonly ordered: ClosedFigureKept;
  readonly lines: readonly (readonly [string, string])[];
  readonly onOrder: readonly { readonly line: string | null; readonly amount: string }[];
  /** Of e-conomic's figures a keyed fingerprint alone, or why there is none; never an amount (ADR-0002 decision 6). */
  readonly economic:
    | { readonly fingerprint: { readonly scheme: string; readonly keyId: string; readonly mac: string; readonly count: number } }
    | { readonly notRead: string }
    | null;
}
export interface OfficeClose {
  readonly format: typeof OFFICE_FORMAT;
  readonly id: string;
  readonly period: string;
  readonly calculation: number;
  readonly restates: string | null;
  readonly projects: readonly ClosedProjectKept[];
}

export interface OfficeCloseKey {
  readonly format: typeof OFFICE_FORMAT;
  readonly id: string;
  readonly key: string;
}

/** An e-conomic cost type and the line it is counted on, by its number, or "labour". */
export interface OfficeCostTypes {
  readonly format: typeof OFFICE_FORMAT;
  readonly types: readonly { readonly type: string; readonly line: string }[];
}

/** The projects whose budget is the one approved in Omnie, though they have a Budgetark. */
export interface OfficeBudgetSource {
  readonly format: typeof OFFICE_FORMAT;
  readonly omnie: readonly string[];
}

/** A line of a project's Budgetark given another budget in Omnie. The file itself is never written to. */
export interface OfficeEdit {
  /** The project and its file as the Budgetark named them then: a number may go to another project later. */
  readonly projectName: string;
  readonly file: string;
  readonly line: { readonly number: string | null; readonly name: string };
  readonly amount: string;
  readonly note: string;
  /** The Budgetark's own figure when it was made, or null for a blank cell. */
  readonly sheet: string | null;
  readonly at: string;
}
export interface OfficeEdits {
  readonly format: typeof OFFICE_FORMAT;
  readonly edits: readonly OfficeEdit[];
}

export type OfficeRead<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly problems: readonly CalculationProblem[] };

type Json = Record<string, unknown>;
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const HASH = /^[0-9a-f]{16}$/;
const CODE = /^[a-z0-9-]{1,48}$/;
const AMOUNT = /^-?\d{1,25}(\.\d{1,12})?$/;
/** Above zero, whole kroner of at most 12 digits, and øre: as commitments.rs takes one. */
const ORDERED = /^(?=.*[1-9])\d{1,12}(\.\d{1,2})?$/;
/** Zero or more, whole kroner of at most 12 digits, and øre: as budget_edits.rs takes one. */
const REVISED = /^\d{1,12}(\.\d{1,2})?$/;
const STAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const COST_NUMBER = /^[0-9A-Za-z.-]{1,20}$/;
/** The earliest a phase may take effect (phases.rs); `isDate` knows this century alone. */
const EARLIEST = "1990-01-01";
/** The most values a fingerprint may say it was made of (closes.rs). */
const MOST_VALUES = 1_000_000;

function read<T>(body: unknown, keys: readonly string[], make: (r: Reader, b: Json) => T): OfficeRead<T> {
  const r = new Reader();
  if (!isObject(body)) return { ok: false, problems: [{ path: "", problem: "unknown" }] };
  r.only(body, ["format", ...keys], "");
  if (body.format !== OFFICE_FORMAT) r.fail("format", body.format === undefined ? "missing" : "unknown");
  const value = make(r, body);
  return r.problems.length > 0 ? { ok: false, problems: r.problems } : { ok: true, value };
}

/** Text of a shape, or "" with what is wrong said. */
function shaped(r: Reader, o: Json, key: string, path: string, shape: (v: string) => boolean): string {
  const v = o[key];
  if (typeof v === "string" && shape(v)) return v;
  r.fail(`${path}${key}`, v === undefined ? "missing" : "not-text");
  return "";
}
const orNull = <T>(r: Reader, o: Json, key: string, path: string, one: () => T): T | null => {
  if (o[key] === undefined) r.fail(`${path}${key}`, "missing");
  return o[key] === null || o[key] === undefined ? null : one();
};
function whole(r: Reader, o: Json, key: string, path: string, max = Number.MAX_SAFE_INTEGER): number {
  const v = o[key];
  if (Number.isInteger(v) && (v as number) >= 1 && (v as number) <= max) return v as number;
  r.fail(`${path}${key}`, v === undefined ? "missing" : "out-of-range");
  return 1;
}
/** Each entry of a list that is an object of these keys. */
function each<T>(
  r: Reader,
  o: Json,
  key: string,
  path: string,
  max: number,
  keys: readonly string[],
  one: (o: Json, path: string) => T,
): T[] {
  return r.list(o, key, path, max).flatMap((raw, i) => {
    const at = `${path}${key}[${i}]`;
    if (!isObject(raw)) {
      r.fail(at, "unknown");
      return [];
    }
    r.only(raw, keys, `${at}.`);
    return [one(raw, `${at}.`)];
  });
}
function filled(r: Reader, o: Json, key: string, path: string, max: number): string {
  const text = r.text(o, key, path, max);
  if (text === "" && typeof o[key] === "string") r.fail(`${path}${key}`, "missing");
  return text;
}
/** Text kept to the letter, its spaces at the ends with it: what it is set against is the Budgetark's own. */
function exactly(r: Reader, o: Json, key: string, path: string, max: number): string {
  r.text(o, key, path, max);
  return typeof o[key] === "string" ? o[key] : "";
}
/** A budget line as the Budgetark names it, to the letter: it is found again by its name, so a space at its end is kept. */
function lineOf(r: Reader, line: Json, path: string): { readonly number: string | null; readonly name: string } {
  r.only(line, ["number", "name"], path);
  const number = orNull(r, line, "number", path, () => (filled(r, line, "number", path, 64), line.number));
  return { number: typeof number === "string" ? number : null, name: exactly(r, line, "name", path, 300) };
}
function once(r: Reader, seen: Set<string | number>, value: string | number, path: string): void {
  if (seen.has(value)) r.fail(path, "duplicate");
  seen.add(value);
}

export const readOfficeOrders = (body: unknown): OfficeRead<OfficeOrders> =>
  read(body, ["orders"], (r, b) => {
    const ids = new Set<string | number>();
    const orders = each(
      r,
      b,
      "orders",
      "",
      OFFICE_LIMITS.orders,
      ["project", "id", "description", "amount", "line", "month"],
      (o, path) => {
        const id = shaped(r, o, "id", path, (v) => ID.test(v));
        once(r, ids, id, `${path}id`);
        return {
          project: filled(r, o, "project", path, 300),
          id,
          description: filled(r, o, "description", path, 200),
          amount: r.decimal(o, "amount", path, ORDERED),
          line: orNull(r, o, "line", path, () => {
            if (!isObject(o.line)) {
              r.fail(`${path}line`, "unknown");
              return null;
            }
            return lineOf(r, o.line, `${path}line.`);
          }),
          month: orNull(r, o, "month", path, () => shaped(r, o, "month", path, isMonth)),
        };
      },
    );
    return { format: OFFICE_FORMAT, orders };
  });

export const readOfficePhases = (body: unknown): OfficeRead<OfficePhases> =>
  read(body, ["nextId", "changes"], (r, b) => {
    const nextId = whole(r, b, "nextId", "");
    const ids = new Set<string | number>();
    const changes = each(r, b, "changes", "", OFFICE_LIMITS.phases, ["id", "projectName", "phase", "from", "at"], (o, path) => {
      const id = whole(r, o, "id", path, nextId - 1);
      once(r, ids, id, `${path}id`);
      return {
        id,
        projectName: r.text(o, "projectName", path, 300),
        phase: shaped(r, o, "phase", path, (v) => CODE.test(v)),
        from: shaped(r, o, "from", path, (v) => v >= EARLIEST && isDate(v.replace(/^19/, "20"))),
        at: shaped(r, o, "at", path, (v) => STAMP.test(v)),
      };
    });
    return { format: OFFICE_FORMAT, nextId, changes };
  });

const FIGURES = ["expectedCost", "expectedResult", "ratio", "budget", "edited", "revenue", "ordered"] as const;

function closedFigure(r: Reader, o: Json, key: string, path: string): ClosedFigureKept {
  const v = o[key];
  if (isObject(v) && Object.keys(v).length === 1) {
    if (typeof v.known === "string" && AMOUNT.test(v.known)) return { known: v.known };
    if (typeof v.missing === "string" && CODE.test(v.missing)) return { missing: v.missing };
  }
  r.fail(`${path}${key}`, v === undefined ? "missing" : "not-a-number");
  return { missing: "unreadable" };
}

function closedEconomic(r: Reader, o: Json, path: string): ClosedProjectKept["economic"] {
  const v = o.economic;
  if (v === null) return null;
  const at = `${path}economic`;
  if (isObject(v) && Object.keys(v).length === 1) {
    if (typeof v.notRead === "string" && CODE.test(v.notRead)) return { notRead: v.notRead };
    const f = v.fingerprint;
    if (isObject(f)) {
      r.only(f, ["scheme", "keyId", "mac", "count"], `${at}.fingerprint.`);
      const { scheme, keyId, mac, count } = f;
      if (
        scheme === "hmac-sha256/1" &&
        typeof keyId === "string" &&
        HASH.test(keyId) &&
        typeof mac === "string" &&
        /^[0-9a-f]{64}$/.test(mac) &&
        Number.isInteger(count) &&
        (count as number) >= 0 &&
        (count as number) <= MOST_VALUES
      ) {
        return { fingerprint: { scheme, keyId, mac, count: count as number } };
      }
    }
  }
  r.fail(at, v === undefined ? "missing" : "unknown");
  return null;
}

export const readOfficeClose = (body: unknown): OfficeRead<OfficeClose> =>
  read(body, ["id", "period", "calculation", "restates", "projects"], (r, b) => {
    const keys = new Set<string | number>();
    return {
      format: OFFICE_FORMAT,
      id: shaped(r, b, "id", "", (v) => ID.test(v)),
      period: shaped(r, b, "period", "", isMonth),
      calculation: whole(r, b, "calculation", "", 1000),
      restates: orNull(r, b, "restates", "", () => shaped(r, b, "restates", "", (v) => ID.test(v))),
      projects: each(
        r,
        b,
        "projects",
        "",
        OFFICE_LIMITS.closedProjects,
        ["key", "number", ...FIGURES, "lines", "onOrder", "economic"],
        (o, path) => {
          const key = filled(r, o, "key", path, 300);
          once(r, keys, key, `${path}key`);
          const figure = (name: (typeof FIGURES)[number]) => closedFigure(r, o, name, path);
          return {
            key,
            number: filled(r, o, "number", path, 64),
            expectedCost: figure("expectedCost"),
            expectedResult: figure("expectedResult"),
            ratio: figure("ratio"),
            budget: figure("budget"),
            edited: figure("edited"),
            revenue: figure("revenue"),
            ordered: figure("ordered"),
            lines: r.list(o, "lines", path, OFFICE_LIMITS.closedLines).flatMap((l, i): (readonly [string, string])[] => {
              const [hash, amount] = Array.isArray(l) && l.length === 2 ? l : [];
              if (typeof hash === "string" && HASH.test(hash) && typeof amount === "string" && AMOUNT.test(amount)) return [[hash, amount]];
              r.fail(`${path}lines[${i}]`, "unknown");
              return [];
            }),
            onOrder: each(r, o, "onOrder", path, OFFICE_LIMITS.closedLines, ["line", "amount"], (x, at) => ({
              line: orNull(r, x, "line", at, () => shaped(r, x, "line", at, (v) => HASH.test(v))),
              amount: r.decimal(x, "amount", at, AMOUNT, (d) => d.greaterThan(0)),
            })),
            economic: closedEconomic(r, o, path),
          };
        },
      ),
    };
  });

export const readOfficeCloseKey = (body: unknown): OfficeRead<OfficeCloseKey> =>
  read(body, ["id", "key"], (r, b) => ({
    format: OFFICE_FORMAT,
    id: shaped(r, b, "id", "", (v) => HASH.test(v)),
    key: shaped(r, b, "key", "", (v) => /^[0-9a-f]{64}$/.test(v)),
  }));

export const readOfficeCostTypes = (body: unknown): OfficeRead<OfficeCostTypes> =>
  read(body, ["types"], (r, b) => {
    const seen = new Set<string | number>();
    const types = each(r, b, "types", "", OFFICE_LIMITS.types, ["type", "line"], (o, path) => {
      const type = shaped(r, o, "type", path, (v) => COST_NUMBER.test(v));
      once(r, seen, type, `${path}type`);
      return { type, line: shaped(r, o, "line", path, (v) => COST_NUMBER.test(v)) };
    });
    return { format: OFFICE_FORMAT, types };
  });

export const readOfficeBudgetSource = (body: unknown): OfficeRead<OfficeBudgetSource> =>
  read(body, ["omnie"], (r, b) => {
    const seen = new Set<string | number>();
    const omnie = r.list(b, "omnie", "", OFFICE_LIMITS.projects).flatMap((raw, i) => {
      const at = `omnie[${i}]`;
      const number = filled(r, { [at]: raw }, at, "", 40);
      once(r, seen, number, at);
      return [number];
    });
    return { format: OFFICE_FORMAT, omnie };
  });

export const readOfficeEdits = (body: unknown): OfficeRead<OfficeEdits> =>
  read(body, ["edits"], (r, b) => {
    const lines = new Set<string | number>();
    const keys = ["projectName", "file", "line", "amount", "note", "sheet", "at"];
    const edits = each(r, b, "edits", "", OFFICE_LIMITS.edits, keys, (o, path): OfficeEdit => {
      if (!isObject(o.line)) r.fail(`${path}line`, o.line === undefined ? "missing" : "unknown");
      const line = isObject(o.line) ? lineOf(r, o.line, `${path}line.`) : { number: null, name: `${path}` };
      once(r, lines, JSON.stringify([line.number, line.name]), `${path}line`);
      return {
        projectName: exactly(r, o, "projectName", path, 300),
        file: exactly(r, o, "file", path, 300),
        line,
        amount: r.decimal(o, "amount", path, REVISED),
        note: r.text(o, "note", path, 200),
        sheet: orNull(r, o, "sheet", path, () => r.decimal(o, "sheet", path, AMOUNT)),
        at: shaped(r, o, "at", path, (v) => STAMP.test(v)),
      };
    });
    return { format: OFFICE_FORMAT, edits };
  });
