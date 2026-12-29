import {
  BASIS_PROBLEMS,
  CHANGE_ORDER_PROBLEMS,
  HOURS_PROBLEMS,
  PAYMENT_PLAN_PROBLEMS,
  QUOTE_PROBLEMS,
  RESPONSIBLE_PROBLEMS,
  readCrewPlan,
  SETTINGS_PROBLEMS,
  STADE_PROBLEMS,
  SUBCONTRACT_PROBLEMS,
} from "@omnie/finance";
import type {
  AuditEvent,
  AwayDays,
  Customer,
  Draft,
  Fitter,
  HoursCost,
  KeptCrew,
  Names,
  OfficePerson,
  QuoteRow,
  RecordHead,
  RecordRule,
  Records,
  RecordsFailure,
  Result,
  StoredRecord,
  VersionInfo,
  Work,
  Written,
} from "../records.ts";
import { AUDIT_AT_ONCE } from "../records.ts";

// The organization's records on the portal (ADR-0010), from the web build's page: /api/records, same origin, with the
// session's cookie. The browser adds the portal's Origin to every write, which the portal requires. Every request names the
// organization the page shows; if another tab has switched the session since, the portal refuses it before anything is read
// or written ("organization-changed"), and an answer for another organization is not taken. Nothing is kept here.

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

/** The portal's records, and what lib/web/kept-records.ts asks of it for the pages' sake. */
export interface PortalRecords extends Records {
  /** These records whole, by ID; one that isn't there, or isn't the person's to see, is left out. `cut`: ask again for the
   * rest. At most `AT_ONCE`. */
  many(kind: string, ids: readonly string[]): Promise<Result<{ readonly records: readonly StoredRecord[]; readonly cut: boolean }>>;
  /** Asks whether anything has been written: the answer is its mark (`omnie-mark`), and nothing else. */
  mark(): Promise<Result<true>>;
}
/** As many records as the portal gives by ID at once. */
export const AT_ONCE = 100;

const base: RequestInit = { credentials: "same-origin", cache: "no-store", redirect: "error" };
const KIND = /^[a-z-]{1,40}$/;
const ID = /^[0-9a-f-]{36}$/;
/** A portal user ID, as the portal takes one for `?subject=`. */
const PERSON = /^[A-Za-z0-9_-]{1,64}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** Every rule the page can say in words; one it doesn't know is unexpected. */
const RULES: readonly RecordRule[] = [
  ...BASIS_PROBLEMS,
  ...CHANGE_ORDER_PROBLEMS,
  ...HOURS_PROBLEMS,
  ...PAYMENT_PLAN_PROBLEMS,
  ...QUOTE_PROBLEMS,
  ...RESPONSIBLE_PROBLEMS,
  ...SETTINGS_PROBLEMS,
  ...STADE_PROBLEMS,
  ...SUBCONTRACT_PROBLEMS,
];

/** What the portal's answer means for the page. */
function failure(status: number, body: Record<string, unknown>): RecordsFailure {
  const error = body.error;
  if (status === 409 && error === "organization_changed") return { code: "organization-changed" };
  if (status === 409 && (error === "version_conflict" || error === "record_approved") && typeof body.record === "object" && body.record) {
    const names = (typeof body.names === "object" && body.names ? body.names : {}) as Names;
    return { code: error === "version_conflict" ? "conflict" : "approved", head: body.record as RecordHead, names };
  }
  if (status === 409 && error === "bad_basis" && typeof body.problem === "string" && RULES.includes(body.problem as RecordRule)) {
    return { code: "bad-basis", problem: body.problem as RecordRule };
  }
  if (status === 400 && error === "bad_record" && Array.isArray(body.problems)) {
    return { code: "bad-record", problems: body.problems as { path: string; problem: string }[] };
  }
  if (status === 409 && error === "crew_plan_unreadable") return { code: "unreadable" };
  if (status === 401) return { code: "signed-out" };
  if (status === 403) return { code: "forbidden" };
  if (status === 404) return { code: "not-found" };
  if (status === 400) return { code: "bad-input" };
  if (status === 503) return { code: "unavailable" };
  return { code: "unexpected" };
}

async function call<T>(
  fetcher: Fetch,
  orgId: string,
  url: string,
  init: RequestInit,
  read: (body: Record<string, unknown>) => T,
): Promise<Result<T>> {
  let response: Response;
  try {
    response = await fetcher(url, {
      ...base,
      ...init,
      headers: { ...(init.headers as Record<string, string>), "omnie-organization": orgId },
    });
  } catch {
    return { ok: false, failure: { code: "network" } };
  }
  const answered = response.headers.get("omnie-organization");
  if (answered !== null && answered !== orgId) return { ok: false, failure: { code: "organization-changed" } };
  let body: Record<string, unknown> = {};
  try {
    const parsed: unknown = await response.json();
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) body = parsed as Record<string, unknown>;
  } catch {}
  if (!response.ok) return { ok: false, failure: failure(response.status, body) };
  return { ok: true, value: read(body) };
}

/** What a browser sends on after its page is gone: 64 kB of it in all. */
const KEPT_ALIVE = 60_000;
const json = (method: string, payload: unknown): RequestInit => {
  const body = JSON.stringify(payload);
  // Saved as the page is put away (Mine timer on a phone locked): sent whole, though the page sleeps meanwhile.
  const away = typeof document !== "undefined" && document.visibilityState === "hidden" && body.length < KEPT_ALIVE;
  return { method, headers: { "content-type": "application/json" }, body, ...(away ? { keepalive: true } : {}) };
};

/** A project the person is on, as the portal answers it; anything else is left out. */
function work(item: unknown): Work[] {
  const w = (typeof item === "object" && item !== null ? item : {}) as Record<string, unknown>;
  const day = (v: unknown) => typeof v === "string" && DAY.test(v);
  return typeof w.project === "string" && typeof w.projectName === "string" && day(w.from) && (w.to === null || day(w.to))
    ? [{ project: w.project, projectName: w.projectName, from: w.from as string, to: w.to as string | null }]
    : [];
}

/** Days the person is away, as the portal answers them; anything else is left out. */
function awayDays(item: unknown): AwayDays[] {
  const a = (typeof item === "object" && item !== null ? item : {}) as Record<string, unknown>;
  const day = (v: unknown): v is string => typeof v === "string" && DAY.test(v);
  return (a.kind === "holiday" || a.kind === "absent") && day(a.from) && day(a.to) ? [{ kind: a.kind, from: a.from, to: a.to }] : [];
}

/** The crew plan as the portal answers it, or null where the answer isn't one: read as strictly as the portal reads it,
 * since the next save is made from it. */
function keptCrew(b: Record<string, unknown>): KeptCrew | null {
  const read = readCrewPlan(b.plan);
  const text = (v: unknown) => (typeof v === "string" ? v : null);
  return read.ok && Number.isInteger(b.revision)
    ? { plan: read.plan, revision: b.revision as number, at: text(b.at), byName: text(b.byName) }
    : null;
}

/** A fitter as the portal answers one; anything else is left out. */
function fitter(item: unknown): Fitter[] {
  const f = (typeof item === "object" && item !== null ? item : {}) as Record<string, unknown>;
  return typeof f.user === "string" && PERSON.test(f.user) && typeof f.name === "string" ? [{ user: f.user, name: f.name }] : [];
}

/** Someone in the office as the portal answers them; anything else is left out. */
function officePerson(item: unknown): OfficePerson[] {
  const [who] = fitter(item);
  return who ? [{ ...who, active: (item as { active?: unknown }).active !== false }] : [];
}

const DECIMAL = /^-?\d+(\.\d+)?$/;
const MONTH = /^\d{4}-\d{2}$/;
/** A project's hours and cost as the portal answers them; null where the answer isn't one. */
function hoursCost(b: Record<string, unknown>): HoursCost | null {
  const dec = (v: unknown): v is string => typeof v === "string" && DECIMAL.test(v);
  const rows = (v: unknown) =>
    Array.isArray(v) ? (v as Record<string, unknown>[]).filter((x) => typeof x === "object" && x !== null) : null;
  const months = rows(b.months);
  const people = rows(b.people);
  if (typeof b.project !== "string" || !(b.currency === null || typeof b.currency === "string")) return null;
  if (!dec(b.hours) || !dec(b.cost) || !dec(b.unpriced) || !months || !people) return null;
  return {
    project: b.project,
    currency: b.currency as string | null,
    hours: b.hours,
    cost: b.cost,
    unpriced: b.unpriced,
    months: months.flatMap((m) =>
      typeof m.month === "string" && MONTH.test(m.month) && dec(m.hours) && dec(m.cost) && dec(m.unpriced)
        ? [{ month: m.month, hours: m.hours, cost: m.cost, unpriced: m.unpriced }]
        : [],
    ),
    people: people.flatMap((p) =>
      typeof p.user === "string" && typeof p.name === "string" && dec(p.hours) ? [{ user: p.user, name: p.name, hours: p.hours }] : [],
    ),
  };
}

/** A customer as the portal answers one; null where the answer isn't one. */
function customer(value: unknown): Customer | null {
  const c = (typeof value === "object" && value !== null ? value : {}) as Record<string, unknown>;
  const words = (v: unknown): v is string | null => v === null || typeof v === "string";
  return words(c.text) && Number.isInteger(c.revision) && words(c.at) && words(c.byName)
    ? { text: c.text, revision: c.revision as number, at: c.at, byName: c.byName }
    : null;
}

/** An offer's number, as the organization's series writes it. */
const OFFER_NUMBER = /^\d{4}-\d{3,}$/;
const offerNumber = (v: unknown): string | null => (typeof v === "string" && OFFER_NUMBER.test(v) ? v : null);

/** A calculation with its quote as the portal answers one; anything else is left out. */
function quoteRow(item: unknown): QuoteRow[] {
  const q = (typeof item === "object" && item !== null ? item : {}) as Record<string, unknown>;
  const words = (v: unknown): v is string | null => v === null || typeof v === "string";
  const kept = q.quote as Record<string, unknown> | null;
  if (typeof q.head !== "object" || q.head === null || !words(q.price) || !words(q.currency) || !words(q.customer)) return [];
  if (kept !== null && (typeof kept !== "object" || typeof kept.id !== "string" || !Number.isInteger(kept.version))) return [];
  return [
    {
      head: q.head as RecordHead,
      price: q.price !== null && DECIMAL.test(q.price) ? q.price : null,
      currency: q.currency,
      quote: kept && { id: kept.id as string, version: kept.version as number, body: kept.body },
      customer: q.customer,
      number: offerNumber(q.number),
    },
  ];
}

const ACTIONS: ReadonlySet<unknown> = new Set(["create", "save", "approve"]);
/** Something done to a record as the portal answers it; anything else is left out. */
function auditEvent(item: unknown): AuditEvent[] {
  const e = (typeof item === "object" && item !== null ? item : {}) as Record<string, unknown>;
  const text = (v: unknown) => (typeof v === "string" ? v : null);
  return Number.isSafeInteger(e.seq) &&
    Number.isInteger(e.version) &&
    ACTIONS.has(e.action) &&
    [e.at, e.actor, e.actorName, e.kind, e.id].every((v) => typeof v === "string")
    ? [
        {
          seq: e.seq as number,
          at: e.at as string,
          actor: e.actor as string,
          actorName: e.actorName as string,
          action: e.action as AuditEvent["action"],
          kind: e.kind as string,
          id: e.id as string,
          title: text(e.title),
          project: text(e.project),
          version: e.version as number,
          role: text(e.role),
          note: text(e.note),
        },
      ]
    : [];
}

const names = (body: Record<string, unknown>): Names => (typeof body.names === "object" && body.names ? (body.names as Names) : {});
const written = (body: Record<string, unknown>): Written => ({ record: body.record as RecordHead, names: names(body) });

/** The portal's records for the page showing organization `orgId`. A kind or ID the portal wouldn't take is refused here,
 * before any request. */
export function webRecords(orgId: string, fetcher: Fetch = (url, init) => fetch(url, init)): PortalRecords {
  const path = (kind: string, id?: string, action?: string) => {
    if (!KIND.test(kind) || (id !== undefined && !ID.test(id))) return null;
    return `/api/records/${kind}${id ? `/${id}` : ""}${action ? `/${action}` : ""}`;
  };
  const refused = <T>(): Result<T> => ({ ok: false, failure: { code: "bad-input" } });
  return {
    list(kind, project, subject) {
      const at = path(kind);
      if (!at || (subject !== undefined && !PERSON.test(subject))) return Promise.resolve(refused());
      const query = new URLSearchParams();
      if (project !== undefined) query.set("project", project);
      if (subject !== undefined) query.set("subject", subject);
      const asked = query.toString();
      return call(fetcher, orgId, asked ? `${at}?${asked}` : at, {}, (b) => ({
        records: (b.records ?? []) as RecordHead[],
        names: names(b),
      }));
    },
    async whole(kind) {
      const at = path(kind);
      if (!at) return refused();
      const records: { head: RecordHead; body: unknown }[] = [];
      const known: Record<string, string> = {};
      // A part at a time, each after the last ID of the one before.
      for (let after = ""; ; after = records.at(-1)?.head.id ?? "") {
        const part = await call(fetcher, orgId, `${at}?after=${after}`, {}, (b) => ({
          records: (b.records ?? []) as { head: RecordHead; body: unknown }[],
          names: names(b),
          cut: b.cut === true,
        }));
        if (!part.ok) return part;
        records.push(...part.value.records);
        Object.assign(known, part.value.names);
        if (!part.value.cut) return { ok: true, value: { records, names: known } };
        // Said to be more, and none given: not taken for the whole.
        if (part.value.records.length === 0) return { ok: false, failure: { code: "unexpected" } };
      }
    },
    get(kind, id, version) {
      const at = path(kind, id);
      if (!at) return Promise.resolve(refused());
      const query = version === undefined ? "" : `?version=${version}`;
      return call(fetcher, orgId, `${at}${query}`, {}, (b) => ({
        head: b.head as RecordHead,
        shown: b.shown as VersionInfo,
        body: b.body,
        names: names(b),
      })) as Promise<Result<StoredRecord>>;
    },
    many(kind, ids) {
      const at = path(kind);
      if (!at || ids.length === 0 || ids.length > AT_ONCE || !ids.every((id) => ID.test(id))) return Promise.resolve(refused());
      return call(fetcher, orgId, `${at}?ids=${ids.join(",")}`, {}, (b) => ({
        records: (Array.isArray(b.records) ? b.records : []).map((r) => ({ ...(r as StoredRecord), names: names(b) })),
        cut: b.cut === true,
      }));
    },
    mark() {
      return call(fetcher, orgId, "/api/records-mark", {}, () => true as const);
    },
    history(kind, id) {
      const at = path(kind, id, "history");
      if (!at) return Promise.resolve(refused());
      return call(fetcher, orgId, at, {}, (b) => (b.versions ?? []) as VersionInfo[]);
    },
    create(kind, draft: Draft) {
      const at = path(kind);
      if (!at) return Promise.resolve(refused());
      return call(fetcher, orgId, at, json("POST", draft), written);
    },
    save(kind, id, version, draft) {
      const at = path(kind, id);
      if (!at) return Promise.resolve(refused());
      return call(fetcher, orgId, at, json("PUT", { ...draft, version }), written);
    },
    approve(kind, id, version, note) {
      const at = path(kind, id, "approve");
      if (!at) return Promise.resolve(refused());
      return call(fetcher, orgId, at, json("POST", { version, note }), written);
    },
    myWork() {
      return call(fetcher, orgId, "/api/my-work", {}, (b) => ({
        work: Array.isArray(b.work) ? b.work.flatMap(work) : [],
        // Absent from a portal before the shared plan.
        away: Array.isArray(b.away) ? b.away.flatMap(awayDays) : [],
      }));
    },
    async crewPlan() {
      const got = await call(fetcher, orgId, "/api/crew-plan", {}, keptCrew);
      if (!got.ok) return got;
      return got.value ? { ok: true, value: got.value } : { ok: false, failure: { code: "unexpected" } };
    },
    async keepCrewPlan(revision, plan) {
      let theirs: KeptCrew | null = null;
      // A colleague's save in between is an answer, not a failure: theirs, for the page to put its change into.
      const listening: Fetch = async (url, init) => {
        const response = await fetcher(url, init);
        if (response.status === 409) {
          const body: unknown = await response
            .clone()
            .json()
            .catch(() => null);
          const b = (typeof body === "object" && body !== null ? body : {}) as Record<string, unknown>;
          if (b.error === "crew_plan_conflict") theirs = keptCrew(b);
        }
        return response;
      };
      const got = await call(listening, orgId, "/api/crew-plan", json("PUT", { revision, plan }), keptCrew);
      if (got.ok) return got.value ? { ok: true, value: { kept: true, crew: got.value } } : { ok: false, failure: { code: "unexpected" } };
      return theirs && got.failure.code !== "organization-changed" ? { ok: true, value: { kept: false, crew: theirs } } : got;
    },
    fitters() {
      return call(fetcher, orgId, "/api/fitters", {}, (b) => (Array.isArray(b.fitters) ? b.fitters.flatMap(fitter) : []));
    },
    office() {
      return call(fetcher, orgId, "/api/office", {}, (b) => (Array.isArray(b.people) ? b.people.flatMap(officePerson) : []));
    },
    async hoursCost(project) {
      if (project.trim() === "" || project.length > 40) return refused();
      const got = await call(fetcher, orgId, `/api/hours-cost?${new URLSearchParams({ project })}`, {}, hoursCost);
      if (!got.ok) return got;
      return got.value ? { ok: true, value: got.value } : { ok: false, failure: { code: "unexpected" } };
    },
    quotes() {
      return call(fetcher, orgId, "/api/quotes", {}, (b) => ({
        quotes: Array.isArray(b.quotes) ? b.quotes.flatMap(quoteRow) : [],
        cut: b.cut === true,
        names: names(b),
      }));
    },
    audit(before) {
      const query = `limit=${AUDIT_AT_ONCE}${before === undefined ? "" : `&before=${before}`}`;
      return call(fetcher, orgId, `/api/records-audit?${query}`, {}, (b) => (Array.isArray(b.events) ? b.events.flatMap(auditEvent) : []));
    },
    async offerNumber(calculation) {
      if (!ID.test(calculation)) return refused();
      return call(fetcher, orgId, `/api/offer-number/${calculation}`, {}, (b) => offerNumber(b.number));
    },
    async giveOfferNumber(calculation) {
      if (!ID.test(calculation)) return refused();
      const got = await call(fetcher, orgId, `/api/offer-number/${calculation}`, json("POST", {}), (b) => offerNumber(b.number));
      if (!got.ok) return got;
      return got.value ? { ok: true, value: got.value } : { ok: false, failure: { code: "unexpected" } };
    },
    async customer(calculation) {
      if (!ID.test(calculation)) return refused();
      const got = await call(fetcher, orgId, `/api/customers/${calculation}`, {}, (b) => customer(b.customer));
      if (!got.ok) return got;
      return got.value ? { ok: true, value: got.value } : { ok: false, failure: { code: "unexpected" } };
    },
    async keepCustomer(calculation, revision, text) {
      if (!ID.test(calculation)) return refused();
      let theirs: Customer | null = null;
      // A colleague's in between is an answer, not a failure: said with what they wrote.
      const listening: Fetch = async (url, init) => {
        const response = await fetcher(url, init);
        if (response.status === 409) theirs = customer(((await response.clone().json()) as Record<string, unknown>).customer);
        return response;
      };
      const got = await call(listening, orgId, `/api/customers/${calculation}`, json("PUT", { revision, text }), (b) =>
        customer(b.customer),
      );
      if (got.ok)
        return got.value ? { ok: true, value: { kept: true, customer: got.value } } : { ok: false, failure: { code: "unexpected" } };
      return theirs && got.failure.code !== "organization-changed" ? { ok: true, value: { kept: false, customer: theirs } } : got;
    },
  };
}
