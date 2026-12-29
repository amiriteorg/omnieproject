import {
  OFFICE_FORMAT,
  type OfficeClose,
  type OfficeEdit,
  type OfficeEdits,
  type OfficeOrder,
  type OfficePhase,
  type OfficePhases,
  type OfficeRead,
  readOfficeBudgetSource,
  readOfficeClose,
  readOfficeCloseKey,
  readOfficeCostTypes,
  readOfficeEdits,
  readOfficeOrders,
  readOfficePhases,
} from "@omnie/finance";
import { numberKey } from "./commitments.ts";
import type { BudgetEdit, BudgetEdits, Close, Commitment, LineRef, NewClose } from "./ipc.ts";
import type { Placing } from "./kalkyle.ts";
import type { By, Kept, WithBy } from "./kept.ts";
import { isPhase, type PhaseChange, type Phases } from "./phases.ts";
import { mayWrite, type RecordHead, type RecordKind, type Records, type RecordsFailure, type Result } from "./records.ts";

// Disponeret, the phases, the budgets revised in Omnie and the monthly closes as the organization keeps them (ADR-0010 amendments
// 7 and 8): one record a project for the first three, one a close for the last. A change is put into the newest there is, so two who change different things
// at once both keep theirs; where both changed the same one, nothing is kept, and the person is told. A failure is thrown as
// its code, as every other command's is.

/** The code a failure is said by (`app.errors`). */
export function sharedCode(failure: RecordsFailure, saving: boolean): string {
  switch (failure.code) {
    case "signed-out":
    case "organization-changed":
      return failure.code;
    case "forbidden":
      return "shared-forbidden";
    default:
      return saving ? "shared-not-saved" : "shared-not-read";
  }
}

function got<T>(result: Result<T>, saving = false): T {
  if (!result.ok) throw sharedCode(result.failure, saving);
  return result.value;
}
/** A body this version can't read was saved by a later one: never shown as empty, nor saved over. */
function readable<T>(read: OfficeRead<T>): T {
  if (!read.ok) throw "shared-unreadable";
  return read.value;
}

/** As many saves by others in between as one change is put into before it is given up. */
const TRIES = 4;

interface One<T> {
  readonly head: RecordHead;
  readonly by: By;
  readonly value: T;
}

/** The records of a kind an organization has one of for each project (or one of, the project null), as they were last read. */
export class OnePerProject<T extends object> {
  readonly #records: Records;
  readonly #kind: RecordKind;
  readonly #read: (body: unknown) => OfficeRead<T>;
  #kept = new Map<string | null, One<T>>();

  constructor(records: Records, kind: RecordKind, read: (body: unknown) => OfficeRead<T>) {
    this.#records = records;
    this.#kind = kind;
    this.#read = read;
  }

  /** As last read or saved. */
  get all(): ReadonlyMap<string | null, One<T>> {
    return this.#kept;
  }

  async read(): Promise<ReadonlyMap<string | null, One<T>>> {
    const { records, names } = got(await this.#records.whole(this.#kind));
    this.#kept = new Map(
      records.map(({ head, body }) => [
        head.project,
        { head, by: { name: names[head.updatedBy] ?? null, at: head.updatedAt }, value: readable(this.#read(body)) },
      ]),
    );
    return this.#kept;
  }

  /** Puts a change into the project's record, and into a colleague's newer one where they saved since. `change` answers what
   * is to be kept, or null where they changed the same thing. */
  async change(project: string | null, title: string, change: (was: T | null) => T | null): Promise<void> {
    for (let i = 0; i < TRIES; i += 1) {
      const at = this.#kept.get(project);
      const body = change(at?.value ?? null);
      if (body === null) throw "shared-changed";
      const draft = { title, project, body, note: null };
      const kept = at
        ? await this.#records.save(this.#kind, at.head.id, at.head.version, draft)
        : await this.#records.create(this.#kind, draft);
      if (kept.ok) {
        const { record, names } = kept.value;
        this.#kept.set(project, { head: record, by: { name: names[record.updatedBy] ?? null, at: record.updatedAt }, value: body });
        return;
      }
      if (kept.failure.code !== "conflict") throw sharedCode(kept.failure, true);
      const now = got(await this.#records.get(this.#kind, kept.failure.head.id), true);
      this.#kept.set(project, {
        head: now.head,
        by: { name: now.names[now.head.updatedBy] ?? now.shown.byName, at: now.head.updatedAt },
        value: readable(this.#read(now.body)),
      });
    }
    throw "shared-changed";
  }
}

/** The project number a row's key is of: "036" of "plan:036", and of "economic:<connection>/036". */
export const numberOf = (key: string): string =>
  key.startsWith("plan:") ? key.slice(5) : key.slice(Math.max(key.lastIndexOf("/"), key.indexOf(":")) + 1);

const sameOrder = (a: Commitment, b: Commitment) =>
  a.description === b.description &&
  a.amount === b.amount &&
  a.month === b.month &&
  a.line?.number === b.line?.number &&
  a.line?.name === b.line?.name;

/** What was changed from `base` to `mine`, put into `theirs`, each order by its ID; null where they changed or removed one
 * that was changed or removed here. */
export function mergedOrders(
  base: readonly Commitment[],
  mine: readonly Commitment[],
  theirs: readonly Commitment[],
): readonly Commitment[] | null {
  const was = new Map(base.map((c) => [c.id, c]));
  const now = new Map(mine.map((c) => [c.id, c]));
  const other = new Map(theirs.map((c) => [c.id, c]));
  const untouched = (id: string) => {
    const [a, b] = [was.get(id), other.get(id)];
    return a !== undefined && b !== undefined && sameOrder(a, b);
  };
  const changed = mine.filter((c) => {
    const before = was.get(c.id);
    return before !== undefined && !sameOrder(before, c);
  });
  const gone = base.filter((c) => !now.has(c.id));
  if (![...changed, ...gone.filter((c) => other.has(c.id))].every((c) => untouched(c.id))) return null;
  const next = theirs.filter((c) => !gone.some((g) => g.id === c.id)).map((c) => (untouched(c.id) ? (now.get(c.id) ?? c) : c));
  // Where nothing else was changed, in the order they were put in here.
  if (theirs.length === base.length && theirs.every((c, i) => c.id === base[i]?.id && untouched(c.id))) return mine;
  return [...next, ...mine.filter((c) => !was.has(c.id) && !other.has(c.id))];
}

const onLine = (line: LineRef) => (e: OfficeEdit) => e.line.number === line.number && e.line.name === line.name;
const sameEdit = (a: OfficeEdit | undefined, b: OfficeEdit | undefined) =>
  a === b ||
  (a !== undefined && b !== undefined && (["projectName", "file", "amount", "note", "sheet", "at"] as const).every((k) => a[k] === b[k]));

const commitment = ({ project: _, ...order }: OfficeOrder): Commitment => order;

const stamp = (now: Date) => now.toISOString().replace(/\.\d{3}Z$/, "Z");
const madeOf = (close: OfficeClose, head: RecordHead, name: string | null): Close => {
  const { format: _, ...kept } = close;
  return { ...kept, madeAt: stamp(new Date(head.createdAt)), madeBy: name };
};

/** The organization's, for the role the person has in it. */
export function sharedKept(records: Records, role: string | null, now: () => Date = () => new Date()): Kept {
  const orders = new OnePerProject(records, "orders", readOfficeOrders);
  const phases = new OnePerProject(records, "phases", readOfficePhases);
  const types = new OnePerProject(records, "cost-types", readOfficeCostTypes);
  const placed = (): Placing => new Map((types.all.get(null)?.value.types ?? []).map((p) => [p.type, p.line]));
  const revised = new OnePerProject(records, "budget-edits", readOfficeEdits);
  const sources = new OnePerProject(records, "budget-source", readOfficeBudgetSource);
  const left = () => sources.all.get(null)?.value.omnie ?? [];
  // One at a time, so a list read before a save is never put over it.
  let last: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
    const next = last.then(work, work);
    last = next.catch(() => undefined);
    return next;
  };

  const ordered = (): WithBy<{ revision: number; projects: Record<string, readonly Commitment[]> }> => {
    const projects: Record<string, Commitment[]> = {};
    const by: Record<string, By> = {};
    for (const one of orders.all.values()) {
      for (const order of one.value.orders) {
        const list = projects[order.project] ?? [];
        list.push(commitment(order));
        projects[order.project] = list;
        by[order.project] = one.by;
      }
    }
    return { revision: 0, projects, by };
  };

  const phased = (): WithBy<Phases> => {
    const changes: PhaseChange[] = [];
    const by: Record<string, By> = {};
    for (const [project, one] of phases.all) {
      if (project === null) continue;
      by[project] = one.by;
      for (const c of one.value.changes) if (isPhase(c.phase)) changes.push({ ...c, phase: c.phase, project });
    }
    return { changes, by };
  };

  const edited = (): WithBy<BudgetEdits> => {
    const edits: BudgetEdit[] = [];
    const by: Record<string, By> = {};
    for (const [project, one] of revised.all) {
      if (project === null || one.value.edits.length === 0) continue;
      by[project] = one.by;
      for (const e of one.value.edits) edits.push({ project, ...e });
    }
    return { edits, by };
  };
  /** Another edit on a project's line, or none: nothing is kept where a colleague has changed that line since it was read. */
  const revise = (project: string, line: LineRef, next: OfficeEdit | null) =>
    inTurn(async () => {
      const on = onLine(line);
      const base = revised.all.get(project)?.value.edits.find(on);
      if (next === null && base === undefined) return edited();
      await revised.change(project, `${project} Justeringer`, (was): OfficeEdits | null => {
        const theirs = was?.edits ?? [];
        if (!sameEdit(theirs.find(on), base)) return null;
        return { format: OFFICE_FORMAT, edits: [...theirs.filter((e) => !on(e)), ...(next ? [next] : [])] };
      });
      return edited();
    });

  const fullClose = async (id: string): Promise<Close> => {
    const kept = got(await records.get("month-close", id));
    return madeOf(readable(readOfficeClose(kept.body)), kept.head, kept.names[kept.head.createdBy] ?? kept.shown.byName);
  };
  const closesKey = async () => {
    const found = got(await records.whole("close-key")).records[0];
    if (!found) throw "closes-key-missing";
    const { id, key } = readable(readOfficeCloseKey(found.body));
    return { id, key };
  };

  return {
    shared: true,
    may: (kind) => mayWrite(role, kind),
    commitments: () => inTurn(async () => (await orders.read(), ordered())),
    commitmentsSave: (key, list) =>
      inTurn(async () => {
        const number = numberOf(key);
        const of = (value: { readonly orders: readonly OfficeOrder[] } | null) => (value?.orders ?? []).filter((o) => o.project === key);
        const base = of(orders.all.get(number)?.value ?? null).map(commitment);
        await orders.change(number, `${number} Disponeret`, (was) => {
          const merged = mergedOrders(base, list, of(was).map(commitment));
          if (merged === null) return null;
          const others = (was?.orders ?? []).filter((o) => o.project !== key);
          return { format: OFFICE_FORMAT, orders: [...others, ...merged.map((c) => ({ ...c, project: key }))] };
        });
        return ordered();
      }),
    phases: () => inTurn(async () => (await phases.read(), phased())),
    phaseSet: (project, projectName, phase, from) =>
      inTurn(async () => {
        await phases.change(project, `${project} Fase`, (was): OfficePhases => {
          const id = was?.nextId ?? 1;
          const made: OfficePhase = { id, projectName, phase, from, at: stamp(now()) };
          return { format: OFFICE_FORMAT, nextId: id + 1, changes: [...(was?.changes ?? []), made] };
        });
        return phased();
      }),
    phaseRemove: (project, id) =>
      inTurn(async () => {
        await phases.change(project, `${project} Fase`, (was) => ({
          format: OFFICE_FORMAT,
          nextId: was?.nextId ?? 1,
          changes: (was?.changes ?? []).filter((c) => c.id !== id),
        }));
        return phased();
      }),
    edits: () => inTurn(async () => (await revised.read(), edited())),
    editSet: ({ project, projectName, file }, line, amount, note, sheet, at) =>
      revise(project, line, {
        projectName,
        file,
        line: { number: line.number, name: line.name },
        amount,
        note,
        sheet,
        at: at ?? stamp(now()),
      }),
    editRemove: (project, line) => revise(project, line, null),
    // The newest close of the last months closed: what the list and a project are set against, and what a month closed again
    // restates. The rest stay kept, and are not fetched.
    closes: async () => {
      const heads = got(await records.list("month-close")).records;
      const months = [...new Set(heads.map((h) => h.title))].sort();
      const closes = await Promise.all(
        months.slice(-MONTHS_SHOWN).map(async (month) => {
          const of = heads.filter((h) => h.title === month);
          const last = of.reduce((at, h) => (h.createdAt > at ? h.createdAt : at), "");
          // Two made at the same moment: the one the other restates isn't the last.
          const newest = await Promise.all(of.filter((h) => h.createdAt === last).map((h) => fullClose(h.id)));
          return newest.find((c) => !newest.some((o) => o.restates === c.id));
        }),
      );
      return { closes: closes.filter((c) => c !== undefined), revisions: new Map(), unreadable: [], months };
    },
    closesSave: async (close: NewClose) => {
      const body: OfficeClose = { format: OFFICE_FORMAT, ...close };
      const kept = await records.create("month-close", { title: close.period, project: null, body, note: null });
      if (kept.ok) {
        const { record, names } = kept.value;
        return { revision: 0, closes: [madeOf(body, record, names[record.createdBy] ?? null)] };
      }
      if (kept.failure.code !== "conflict") throw sharedCode(kept.failure, true);
      // Kept, and its answer lost on the way: this one asked again.
      const there = await fullClose(kept.failure.head.id);
      if (there.id === close.id) return { revision: 0, closes: [there] };
      throw "close-not-newest";
    },
    placing: {
      read: () => inTurn(async () => (await types.read(), placed())),
      place: (type, line) =>
        inTurn(async () => {
          await types.change(null, "Omkostningstyper", (was) => ({
            format: OFFICE_FORMAT,
            types: [...(was?.types ?? []).filter((p) => p.type !== type), ...(line === null ? [] : [{ type, line }])],
          }));
          return placed();
        }),
    },
    doneWith: {
      read: () => inTurn(async () => (await sources.read(), left())),
      set: (project, done) =>
        inTurn(async () => {
          const same = numberKey(project);
          await sources.change(null, "Budgettet i Omnie", (was) => ({
            format: OFFICE_FORMAT,
            omnie: [...(was?.omnie ?? []).filter((p) => numberKey(p) !== same), ...(done ? [project] : [])],
          }));
          return left();
        }),
    },
    closesKey,
    closesKeyCreate: async ({ id, key }) => {
      const made = await records.create("close-key", {
        title: "Nøgle til månedsafslutninger",
        project: null,
        body: { format: OFFICE_FORMAT, id, key },
        note: null,
      });
      if (made.ok) return { id, key };
      // A colleague's, made since: the one there is.
      if (made.failure.code === "conflict") return closesKey();
      throw sharedCode(made.failure, true);
    },
  };
}

/** The months closed whose last close is read: this month or the last may be closed again, and one is set against. */
const MONTHS_SHOWN = 3;
