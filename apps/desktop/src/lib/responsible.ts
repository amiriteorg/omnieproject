import { NO_RESPONSIBLE, type Responsible, type ResponsibleChange, readResponsible, saidOf, withResponsible } from "@omnie/finance";
import type { DesktopUi } from "@omnie/localization";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  mayWrite,
  type OfficePerson,
  type RecordHead,
  type RecordKind,
  type Records,
  type RecordsFailure,
  type Result,
  recordsHere,
} from "./records.ts";

// Who runs each project, who sold it and who has each quote (ADR-0010 amendment 6): the organization's one `responsible`
// record, read once for a whole list, with the names of the office beside it. A change goes into the newest there is, so two
// people choosing at once both keep theirs.

const RESPONSIBLE_KIND = "responsible" satisfies RecordKind;

export interface ResponsibleRead {
  /** Null where the organization has none kept yet. */
  readonly head: RecordHead | null;
  readonly said: Responsible;
}

export async function readAll(records: Records): Promise<Result<ResponsibleRead>> {
  const list = await records.list(RESPONSIBLE_KIND);
  if (!list.ok) return list;
  const head = list.value.records[0];
  if (!head) return { ok: true, value: { head: null, said: NO_RESPONSIBLE } };
  const got = await records.get(RESPONSIBLE_KIND, head.id);
  if (!got.ok) return got;
  const read = readResponsible(got.value.body);
  if (!read.ok) return { ok: false, failure: { code: "bad-record", problems: read.problems } };
  return { ok: true, value: { head: got.value.head, said: read.responsible } };
}

/** Times a change is put into the newest before giving up. */
const TRIES = 4;

/** Keeps one change, in what `was` is or, where a colleague saved since, in the newest. */
export async function keepChange(
  records: Records,
  was: ResponsibleRead,
  change: ResponsibleChange,
  title: string,
): Promise<Result<ResponsibleRead>> {
  let at = was;
  let failure: RecordsFailure = { code: "unexpected" };
  for (let i = 0; i < TRIES; i++) {
    const said = withResponsible(at.said, change);
    const draft = { title, project: null, body: said, note: null };
    const kept = at.head
      ? await records.save(RESPONSIBLE_KIND, at.head.id, at.head.version, draft)
      : await records.create(RESPONSIBLE_KIND, draft);
    if (kept.ok) return { ok: true, value: { head: kept.value.record, said } };
    failure = kept.failure;
    // Saved over, or made, by a colleague since: theirs is read, and this one put into it.
    if (failure.code !== "conflict" && !(failure.code === "bad-basis" && failure.problem === "responsible-exists")) break;
    const newest = await readAll(records);
    if (!newest.ok) return newest;
    at = newest.value;
  }
  return { ok: false, failure };
}

export interface Responsibles {
  /** Who can be chosen, by name. */
  readonly people: readonly OfficePerson[];
  readonly manager: (project: string) => string | null;
  /** Said of the project itself, or else its sold quote's. */
  readonly seller: (project: string) => { readonly person: string; readonly fromQuote: boolean } | null;
  readonly quoteSeller: (calculation: string) => string | null;
  /** The role may change them. */
  readonly may: boolean;
  /** Keeps a change; what went wrong, or null. */
  readonly set: (change: ResponsibleChange) => Promise<RecordsFailure | null>;
  /** Who a change is of now. */
  readonly said: (change: ResponsibleChange) => string | null;
}

/** Who is responsible, read once: undefined until it is, null where it can't be. */
export function useResponsible(
  /** Whose records: null in the demo. `off`: not asked for yet, or a place without them. */
  { orgId, role, off = false }: { readonly orgId: string | null; readonly role: string | null; readonly off?: boolean },
  title: string,
): Responsibles | null | undefined {
  const [records, setRecords] = useState<Records | null>(null);
  const [read, setRead] = useState<ResponsibleRead | null | undefined>(undefined);
  const [people, setPeople] = useState<readonly OfficePerson[]>([]);
  /** The calculation each project was sold by. */
  const [sold, setSold] = useState<ReadonlyMap<string, string>>(new Map());
  useEffect(() => {
    if (off) return;
    let live = true;
    void (async () => {
      const here = await recordsHere(orgId);
      if (!here) {
        if (live) setRead(null);
        return;
      }
      const [all, office, calculations] = await Promise.all([readAll(here), here.office(), here.list("calculation")]);
      if (!live) return;
      if (!all.ok || !office.ok) return setRead(null);
      setRecords(here);
      setPeople(office.value);
      if (calculations.ok) setSold(soldBy(calculations.value.records));
      setRead(all.value);
    })();
    return () => {
      live = false;
    };
  }, [orgId, off]);

  const now = useRef(read);
  now.current = read;
  // One at a time: each starts from what the one before it kept.
  const line = useRef<Promise<unknown>>(Promise.resolve());
  const set = useCallback(
    (change: ResponsibleChange) => {
      const next = line.current.then(async (): Promise<RecordsFailure | null> => {
        if (!records || !now.current) return { code: "unavailable" };
        const kept = await keepChange(records, now.current, change, title);
        if (!kept.ok) return kept.failure;
        now.current = kept.value;
        setRead(kept.value);
        return null;
      });
      line.current = next;
      return next;
    },
    [records, title],
  );

  return useMemo(() => {
    if (off) return null;
    if (!read) return read;
    const projects = new Map(read.said.projects.map((p) => [p.project, p]));
    const quotes = new Map(read.said.quotes.map((q) => [q.calculation, q.seller]));
    return {
      people,
      manager: (project) => projects.get(project)?.manager ?? null,
      seller: (project) => {
        const own = projects.get(project)?.seller;
        if (own) return { person: own, fromQuote: false };
        const quote = quotes.get(sold.get(project) ?? "");
        return quote ? { person: quote, fromQuote: true } : null;
      },
      quoteSeller: (calculation) => quotes.get(calculation) ?? null,
      may: mayWrite(role, RESPONSIBLE_KIND),
      set,
      said: (change) => saidOf(read.said, change),
    };
  }, [read, people, sold, role, set, off]);
}

/** The calculation each project was sold by: its approved one, the last approved where there are more. */
export function soldBy(calculations: readonly RecordHead[]): ReadonlyMap<string, string> {
  const by = new Map<string, string>();
  const approved = calculations.filter((c) => c.state === "approved" && c.project !== null);
  for (const c of approved.sort((a, b) => (a.approvedAt ?? "").localeCompare(b.approvedAt ?? ""))) by.set(c.project as string, c.id);
  return by;
}

/** Why a change wasn't kept, in words. */
export const notKept = (t: DesktopUi, failure: RecordsFailure): string =>
  failure.code === "signed-out" || failure.code === "forbidden" || failure.code === "organization-changed"
    ? t.calculation.failure[failure.code]
    : t.responsible.notKept;

/** A person's name; one no longer in the office is said to be gone, not left out. */
export const personName = (people: readonly OfficePerson[], id: string, gone: string): string =>
  people.find((p) => p.user === id)?.name ?? gone;

/** Whom a list offers: who is there now, and anyone it already has who no longer is. */
export function choices(
  people: readonly OfficePerson[],
  used: readonly (string | null | undefined)[],
  gone: string,
): { readonly key: string; readonly name: string }[] {
  const now = people.filter((p) => p.active || used.includes(p.user)).map((p) => ({ key: p.user, name: p.name }));
  const unknown = [...new Set(used)].filter((id): id is string => !!id && !people.some((p) => p.user === id));
  return [...now, ...unknown.map((key) => ({ key, name: gone }))];
}
