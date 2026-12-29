// An organization's records (ADR-0010): what its people make in Omnie (a calculation, an offer, a change order, …), each a
// JSON body kept version by version. A save adds a version and never changes one; a save names the version it was made
// from, so a save made from an older one is refused, not lost under the other; an approved record is frozen, with who
// approved it, in which role and why (FIN-002). The schema enforces the same (store/schema.ts), so a mistake here is refused
// there too, and its triggers write the audit trail from each change.
//
// This class holds no organization ID: the Durable Object it runs in is the organization's own (store/object.ts), reached
// only from the signed-in session's organization (records.ts).

import { sha256Hex } from "../util.ts";
import { DocumentStore, type OrgDocuments } from "./documents.ts";
import { MIGRATIONS } from "./schema.ts";
import type { Sql, SqlValue } from "./sql.ts";
import type { OrgWorkbooks } from "./workbooks.ts";

export interface Actor {
  readonly id: string;
  readonly name: string;
}

export type RecordState = "draft" | "approved";

export interface RecordHead {
  readonly kind: string;
  readonly id: string;
  readonly project: string | null;
  /** The person the record is about (a portal user ID), or null: a person's timesheet is theirs (module 7). */
  readonly subject: string | null;
  readonly title: string;
  readonly version: number;
  readonly state: RecordState;
  readonly createdAt: string;
  readonly createdBy: string;
  readonly updatedAt: string;
  readonly updatedBy: string;
  readonly approvedAt: string | null;
  readonly approvedBy: string | null;
  readonly approvedRole: string | null;
  readonly approvedNote: string | null;
}

export interface VersionInfo {
  readonly version: number;
  readonly at: string;
  readonly by: string;
  readonly byName: string;
  readonly note: string | null;
  readonly sha256: string;
}

/** A record as it was at one version (its head unless another was asked for), with the body of that version. */
export interface StoredRecord {
  readonly head: RecordHead;
  readonly shown: VersionInfo;
  readonly body: Record<string, unknown>;
}

export type Written =
  | { readonly ok: true; readonly head: RecordHead }
  | { readonly ok: false; readonly error: "not-found" }
  /** Saved from a version that is no longer the head: someone saved in between. The head is said, so the client can show it. */
  | { readonly ok: false; readonly error: "conflict"; readonly head: RecordHead }
  | { readonly ok: false; readonly error: "approved"; readonly head: RecordHead };

export interface AuditEvent {
  readonly seq: number;
  readonly at: string;
  readonly actor: string;
  readonly actorName: string;
  readonly action: "create" | "save" | "approve";
  readonly kind: string;
  readonly id: string;
  /** What the record is called now, and its project. */
  readonly title: string;
  readonly project: string | null;
  readonly version: number;
  /** For an approval: the role it was made in. */
  readonly role: string | null;
  /** A save's note, or an approval's rationale. */
  readonly note: string | null;
}

/** A customer's name and address beside a record (OMN09): `text` null where there is none, or where it was blanked, and
 * `revision` 0 where there never was any. */
export interface Customer {
  readonly text: string | null;
  readonly revision: number;
  readonly at: string | null;
  readonly by: string | null;
  readonly byName: string | null;
}
export type CustomerWritten =
  | { readonly ok: true; readonly customer: Customer }
  | { readonly ok: false; readonly error: "not-found" }
  /** Written from a revision that is no longer the newest: someone wrote in between, and theirs is said. */
  | { readonly ok: false; readonly error: "conflict"; readonly customer: Customer };
export interface CustomerInput {
  readonly kind: string;
  readonly id: string;
  /** The revision it was made from, or it is refused as a conflict. */
  readonly expected: number;
  /** Null blanks it, for good. */
  readonly text: string | null;
  readonly actor: Actor;
  readonly at: string;
}

/** The organization's crew plan as it stands (OMN10): `body` null and `revision` 0 where none was ever kept. */
export interface KeptCrewPlan {
  readonly body: Record<string, unknown> | null;
  readonly revision: number;
  readonly at: string | null;
  readonly byName: string | null;
}
export type CrewPlanWritten =
  | { readonly ok: true; readonly plan: KeptCrewPlan }
  /** Saved from a revision that is no longer the newest: a colleague's is said, to put the change into. */
  | { readonly ok: false; readonly error: "conflict"; readonly plan: KeptCrewPlan }
  | { readonly ok: false; readonly error: "too-large" };
export interface CrewPlanInput {
  readonly expected: number;
  readonly body: Record<string, unknown>;
  readonly actor: Actor;
  readonly at: string;
}
/** The crew plan's most bytes, as its table has it: a row may be 2 MB. */
export const CREW_PLAN_BYTES = 1_500_000;

/** What the Worker may ask of an organization's store: the Durable Object's RPC methods (store/object.ts), and in the tests the
 * store itself. */
export interface OrgRecords extends OrgWorkbooks, OrgDocuments {
  /** A kind's records, newest first: a project's where `project` is given, a person's where `subject` is. */
  list(kind: string, project?: string | null, subject?: string): Promise<RecordHead[]>;
  get(kind: string, id: string, version?: number): Promise<StoredRecord | null>;
  /** A kind's records at their head, with their bodies, in one call: what reading many at once needs (module 10b). Newest
   * first, some projects', one person's or one month's where asked, and never more than READ_LIMIT: `cut` says there were
   * more, so what is read is never taken for the whole. */
  newest(kind: string, of?: NewestOf): Promise<Newest>;
  /** What has been written here, as one word that is another after every write (records, customers, the crew plan, offer
   * numbers): a reader that has it as it was has everything as it is. */
  mark(): Promise<string>;
  /** The project numbers these kinds' records have, in no order, READ_LIMIT.projects at most: no body is read. */
  projects(kinds: readonly string[]): Promise<{ readonly numbers: string[]; readonly cut: boolean }>;
  history(kind: string, id: string): Promise<VersionInfo[] | null>;
  create(input: CreateInput): Promise<Written>;
  save(input: SaveInput): Promise<Written>;
  approve(input: ApproveInput): Promise<Written>;
  /** What has been done, newest first; `before` a `seq`, what was done before it. */
  audit(limit: number, before?: number): Promise<AuditEvent[]>;
  /** The customer beside a record; null where there is no such record. */
  customer(kind: string, id: string): Promise<Customer | null>;
  keepCustomer(input: CustomerInput): Promise<CustomerWritten>;
  crewPlan(): Promise<KeptCrewPlan>;
  keepCrewPlan(input: CrewPlanInput): Promise<CrewPlanWritten>;
  /** Every calculation as the sales list shows it, newest first, in one call: its price, its quote and who it is to, and
   * none of its lines (ADR-0010 amendment 3). `cut`: there were more than READ_LIMIT.quotes. */
  quotes(): Promise<{ readonly quotes: QuoteRow[]; readonly cut: boolean }>;
  /** The IDs of the quotes that name this calculation: one, or none. */
  quotesOf(calculation: string): Promise<string[]>;
  /** A calculation's offer number, "2026-014" (OMN12); null where no offer of it was made. */
  offerNumber(calculation: string): Promise<string | null>;
  /** The number its offers have, given now if it has none: the next of `year`. Null where there is no such calculation. */
  giveOfferNumber(input: OfferNumberInput): Promise<string | null>;
}

export interface OfferNumberInput {
  readonly calculation: string;
  readonly year: number;
  readonly actor: Actor;
  readonly at: string;
}

/** An offer's number as it is written: its year, and its place in it, three digits or more. */
const offerNumber = (year: SqlValue | undefined, n: SqlValue | undefined): string =>
  `${Number(year)}-${String(Number(n)).padStart(3, "0")}`;

/** A calculation with its quote, as `quotes` gives them. */
export interface QuoteRow {
  readonly head: RecordHead;
  /** As the store worked it out; null where it has none yet. */
  readonly price: string | null;
  readonly currency: string | null;
  readonly quote: { readonly id: string; readonly version: number; readonly body: Record<string, unknown> } | null;
  /** The first line of who it is to. */
  readonly customer: string | null;
  /** Its offers' number, "2026-014"; null until one is made. */
  readonly number: string | null;
}

/** What `newest` may be asked for: the records of some projects, of one person (the subject), or of one month (a kind
 * whose body names its month, as a timesheet does). */
export interface NewestOf {
  /** These records alone, by ID. */
  readonly ids?: readonly string[];
  readonly projects?: readonly string[];
  readonly subject?: string;
  readonly month?: string;
  /** Those after this record ID, in the order of their IDs ("" from the first): a kind read whole, a part at a time, and
   * none is missed because it was saved between two parts. */
  readonly after?: string;
}

export interface Newest {
  readonly records: StoredRecord[];
  /** There were more than READ_LIMIT allows: what is read is the newest, not all. */
  readonly cut: boolean;
}

/** The most one read gives (ADR-0011 §5): 500 records with bodies of 3 MiB together, so a reader never has an
 * organization's every record in memory at once; 5000 project numbers; and 2000 calculations in the sales list, which has
 * no body of theirs. */
export const READ_LIMIT = { records: 500, bytes: 3 * 1024 * 1024, projects: 5000, quotes: 2000 } as const;

/** The most a list gives: heads alone, a few hundred bytes each. 500 left out the oldest without a word, which a firm's
 * subcontractors' invoices pass in a year or two. */
export const LIST_LIMIT = 10_000;

export interface CreateInput {
  readonly kind: string;
  readonly project: string | null;
  /** The person the record is about, kept as it is made and never changed (OMN08); a save names none. */
  readonly subject?: string | null;
  readonly title: string;
  readonly body: Record<string, unknown>;
  readonly note: string | null;
  readonly actor: Actor;
  readonly at: string;
  /** The project's only record of the kind, or the organization's where it has no project: one there already is a conflict. */
  readonly once?: boolean;
  /** What a monthly close restates (ADR-0010 amendment 7): the ID in the body of its title's last one, null for the title's
   * first. Any other is a conflict, so two people who close a month at once can't both be its first. */
  readonly follows?: { readonly id: string | null };
}

export interface SaveInput extends Omit<CreateInput, "kind" | "subject" | "once" | "follows"> {
  readonly kind: string;
  readonly id: string;
  /** The version the change was made from: the head, or the save is refused as a conflict. */
  readonly expected: number;
}

export interface ApproveInput {
  readonly kind: string;
  readonly id: string;
  readonly expected: number;
  readonly actor: Actor;
  /** The role the approver holds, which is what authorized it. */
  readonly role: string;
  /** Why it is approved. */
  readonly note: string;
  readonly at: string;
}

type Row = Record<string, SqlValue>;

const HEAD = `SELECT kind, id, project, subject, title, version, state, created_at, created_by, updated_at, updated_by, approved_at, approved_by,
  approved_role, approved_note FROM record`;

function head(row: Row): RecordHead {
  return {
    kind: String(row.kind),
    id: String(row.id),
    project: row.project === null ? null : String(row.project),
    subject: row.subject === null || row.subject === undefined ? null : String(row.subject),
    title: String(row.title),
    version: Number(row.version),
    state: row.state === "approved" ? "approved" : "draft",
    createdAt: String(row.created_at),
    createdBy: String(row.created_by),
    updatedAt: String(row.updated_at),
    updatedBy: String(row.updated_by),
    approvedAt: row.approved_at === null ? null : String(row.approved_at),
    approvedBy: row.approved_by === null ? null : String(row.approved_by),
    approvedRole: row.approved_role === null ? null : String(row.approved_role),
    approvedNote: row.approved_note === null ? null : String(row.approved_note),
  };
}

function version(row: Row): VersionInfo {
  return {
    version: Number(row.version),
    at: String(row.at),
    by: String(row.by),
    byName: String(row.by_name),
    note: row.note === null ? null : String(row.note),
    sha256: String(row.sha256),
  };
}

/** The organization's one store: its records, its workbooks (store/workbooks.ts) and its documents (store/documents.ts) in the
 * same database. */
export class RecordStore extends DocumentStore implements OrgRecords {
  readonly #sql: Sql;
  constructor(sql: Sql) {
    super(sql);
    this.#sql = sql;
  }

  /** Applies the migrations not yet applied, each recorded with its SHA-256. Refuses, changing nothing, where an applied one
   * has changed or the store has one this code doesn't know: code and data must agree before anything is read. */
  async migrate(at: string): Promise<void> {
    const sums = await Promise.all(MIGRATIONS.map((statements) => sha256Hex(statements.join("\n;\n"))));
    this.#sql.transaction(() => {
      this.#sql.all("CREATE TABLE IF NOT EXISTS schema_migration (n INTEGER PRIMARY KEY, sha256 TEXT NOT NULL, at TEXT NOT NULL)");
      const applied = this.#sql.all<{ n: number; sha256: string }>("SELECT n, sha256 FROM schema_migration ORDER BY n");
      if (applied.length > MIGRATIONS.length) throw new Error("the store has a migration this code doesn't know");
      applied.forEach((row, i) => {
        if (row.n !== i + 1 || row.sha256 !== sums[i]) throw new Error(`migration ${i + 1} was applied in another form`);
      });
      for (let i = applied.length; i < MIGRATIONS.length; i++) {
        for (const statement of MIGRATIONS[i] ?? []) this.#sql.all(statement);
        this.#sql.all("INSERT INTO schema_migration (n, sha256, at) VALUES (?, ?, ?)", i + 1, sums[i] ?? "", at);
      }
    });
  }

  async list(kind: string, project?: string | null, subject?: string): Promise<RecordHead[]> {
    const where = ["kind = ?"];
    const bindings: SqlValue[] = [kind];
    if (project !== undefined) {
      where.push("project IS ?");
      bindings.push(project);
    }
    if (subject !== undefined) {
      where.push("subject = ?");
      bindings.push(subject);
    }
    return this.#sql.all(`${HEAD} WHERE ${where.join(" AND ")} ORDER BY updated_at DESC, id LIMIT ${LIST_LIMIT}`, ...bindings).map(head);
  }

  #head(kind: string, id: string): RecordHead | null {
    const row = this.#sql.all(`${HEAD} WHERE kind = ? AND id = ?`, kind, id)[0];
    return row ? head(row) : null;
  }

  async get(kind: string, id: string, at?: number): Promise<StoredRecord | null> {
    const found = this.#head(kind, id);
    if (!found) return null;
    const row = this.#sql.all(
      "SELECT version, at, by, by_name, note, sha256, body FROM record_version WHERE kind = ? AND id = ? AND version = ?",
      kind,
      id,
      at ?? found.version,
    )[0];
    if (!row) return null;
    return { head: found, shown: version(row), body: JSON.parse(String(row.body)) as Record<string, unknown> };
  }

  async mark(): Promise<string> {
    // Each trail only grows, and an offer number is given once: together they stand for every write there has been.
    const row = this.#sql.all(
      `SELECT (SELECT ifnull(max(seq), 0) FROM audit_event) AS records, (SELECT ifnull(max(seq), 0) FROM customer_event) AS customers,
              (SELECT ifnull(max(seq), 0) FROM crew_plan_event) AS plan, (SELECT count(*) FROM offer_number) AS numbers`,
    )[0];
    return [row?.records, row?.customers, row?.plan, row?.numbers].map((n) => Number(n)).join(".");
  }

  async newest(kind: string, of: NewestOf = {}): Promise<Newest> {
    const where = ["r.kind = ?"];
    const bindings: SqlValue[] = [kind];
    if (of.ids !== undefined) {
      where.push("r.id IN (SELECT value FROM json_each(?))");
      bindings.push(JSON.stringify(of.ids));
    }
    if (of.projects !== undefined) {
      // One value bound, however many projects: a statement's bound values are few in a Durable Object.
      where.push("r.project IN (SELECT value FROM json_each(?))");
      bindings.push(JSON.stringify(of.projects));
    }
    if (of.subject !== undefined) {
      where.push("r.subject = ?");
      bindings.push(of.subject);
    }
    if (of.month !== undefined) {
      where.push("json_extract(v.body, '$.month') = ?");
      bindings.push(of.month);
    }
    if (of.after !== undefined) {
      where.push("r.id > ?");
      bindings.push(of.after);
    }
    const from = `FROM record r JOIN record_version v ON v.kind = r.kind AND v.id = r.id AND v.version = r.version
                 WHERE ${where.join(" AND ")} ORDER BY ${of.after === undefined ? "r.updated_at DESC, r.id" : "r.id"}`;
    // The sizes first, then as many bodies as the limit takes, in the same order: nothing runs between the two (no await),
    // so both see the same records.
    const sizes = this.#sql.all<{ size: number }>(
      `SELECT length(CAST(v.body AS BLOB)) AS size ${from} LIMIT ?`,
      ...bindings,
      READ_LIMIT.records + 1,
    );
    let take = 0;
    let bytes = 0;
    for (const { size } of sizes) {
      if (take === READ_LIMIT.records || bytes + Number(size) > READ_LIMIT.bytes) break;
      bytes += Number(size);
      take++;
    }
    const records =
      take === 0
        ? []
        : this.#sql
            .all(
              `SELECT r.kind, r.id, r.project, r.subject, r.title, r.version, r.state, r.created_at, r.created_by, r.updated_at,
                      r.updated_by, r.approved_at, r.approved_by, r.approved_role, r.approved_note,
                      v.at, v.by, v.by_name, v.note, v.sha256, v.body
                 ${from} LIMIT ?`,
              ...bindings,
              take,
            )
            .map((row) => ({ head: head(row), shown: version(row), body: JSON.parse(String(row.body)) as Record<string, unknown> }));
    return { records, cut: take < sizes.length };
  }

  async projects(kinds: readonly string[]): Promise<{ readonly numbers: string[]; readonly cut: boolean }> {
    const numbers = this.#sql
      .all<{ project: string }>(
        "SELECT DISTINCT project FROM record WHERE kind IN (SELECT value FROM json_each(?)) AND project IS NOT NULL LIMIT ?",
        JSON.stringify(kinds),
        READ_LIMIT.projects + 1,
      )
      .map((row) => String(row.project));
    return { numbers: numbers.slice(0, READ_LIMIT.projects), cut: numbers.length > READ_LIMIT.projects };
  }

  async history(kind: string, id: string): Promise<VersionInfo[] | null> {
    if (!this.#head(kind, id)) return null;
    return this.#sql
      .all("SELECT version, at, by, by_name, note, sha256 FROM record_version WHERE kind = ? AND id = ? ORDER BY version DESC", kind, id)
      .map(version);
  }

  async create(input: CreateInput): Promise<Written> {
    const text = JSON.stringify(input.body);
    const sum = await sha256Hex(text);
    const id = crypto.randomUUID();
    return this.#sql.transaction((): Written => {
      const { kind, project, title, actor, at, note } = input;
      const stands = input.once ? this.#sql.all(`${HEAD} WHERE kind = ? AND project IS ? LIMIT 1`, kind, project)[0] : undefined;
      if (stands) return { ok: false, error: "conflict", head: head(stands) };
      if (input.follows) {
        // The title's chain: the record none restates is its end.
        const chain = this.#sql.all(
          `SELECT r.id, json_extract(v.body, '$.id') AS said, json_extract(v.body, '$.restates') AS restates
             FROM record r JOIN record_version v ON v.kind = r.kind AND v.id = r.id AND v.version = r.version
            WHERE r.kind = ? AND r.title = ?`,
          kind,
          title,
        );
        const restated = new Set(chain.map((r) => r.restates));
        const end = chain.find((r) => !restated.has(r.said ?? ""));
        if ((end?.said ?? null) !== input.follows.id) {
          const now = end ? this.#head(kind, String(end.id)) : null;
          return now ? { ok: false, error: "conflict", head: now } : { ok: false, error: "not-found" };
        }
      }
      this.#sql.all(
        `INSERT INTO record (kind, id, project, subject, title, version, state, created_at, created_by, updated_at, updated_by)
         VALUES (?, ?, ?, ?, ?, 1, 'draft', ?, ?, ?, ?)`,
        kind,
        id,
        project,
        input.subject ?? null,
        title,
        at,
        actor.id,
        at,
        actor.id,
      );
      this.#version(kind, id, 1, text, sum, actor, at, note);
      return { ok: true, head: this.#head(kind, id) as RecordHead };
    });
  }

  async save(input: SaveInput): Promise<Written> {
    const text = JSON.stringify(input.body);
    const sum = await sha256Hex(text);
    return this.#sql.transaction((): Written => {
      const { kind, id, project, title, actor, at, note, expected } = input;
      const now = this.#head(kind, id);
      if (!now) return { ok: false, error: "not-found" };
      if (now.state === "approved") return { ok: false, error: "approved", head: now };
      if (now.version !== expected) return { ok: false, error: "conflict", head: now };
      const next = expected + 1;
      this.#sql.all(
        "UPDATE record SET version = ?, project = ?, title = ?, updated_at = ?, updated_by = ? WHERE kind = ? AND id = ?",
        next,
        project,
        title,
        at,
        actor.id,
        kind,
        id,
      );
      this.#version(kind, id, next, text, sum, actor, at, note);
      return { ok: true, head: this.#head(kind, id) as RecordHead };
    });
  }

  async approve(input: ApproveInput): Promise<Written> {
    return this.#sql.transaction((): Written => {
      const { kind, id, expected, actor, role, note, at } = input;
      const now = this.#head(kind, id);
      if (!now) return { ok: false, error: "not-found" };
      if (now.state === "approved") return { ok: false, error: "approved", head: now };
      // What is approved is what the person saw: the head they name, or nothing.
      if (now.version !== expected) return { ok: false, error: "conflict", head: now };
      this.#sql.all(
        `UPDATE record SET state = 'approved', approved_at = ?, approved_by = ?, approved_by_name = ?, approved_role = ?,
           approved_note = ? WHERE kind = ? AND id = ?`,
        at,
        actor.id,
        actor.name,
        role,
        note,
        kind,
        id,
      );
      return { ok: true, head: this.#head(kind, id) as RecordHead };
    });
  }

  async audit(limit: number, before = Number.MAX_SAFE_INTEGER): Promise<AuditEvent[]> {
    return this.#sql
      .all(
        `SELECT e.seq, e.at, e.actor, e.actor_name, e.action, e.kind, e.id, e.version, e.role, e.note, r.title, r.project
           FROM audit_event e JOIN record r ON r.kind = e.kind AND r.id = e.id WHERE e.seq < ? ORDER BY e.seq DESC LIMIT ?`,
        Math.trunc(before),
        Math.max(1, Math.min(500, Math.trunc(limit))),
      )
      .map((r) => ({
        seq: Number(r.seq),
        at: String(r.at),
        actor: String(r.actor),
        actorName: String(r.actor_name),
        action: r.action as AuditEvent["action"],
        kind: String(r.kind),
        id: String(r.id),
        title: String(r.title),
        project: r.project === null ? null : String(r.project),
        version: Number(r.version),
        role: r.role === null ? null : String(r.role),
        note: r.note === null ? null : String(r.note),
      }));
  }

  #customer(kind: string, id: string): Customer {
    const [r] = this.#sql.all("SELECT text, revision, at, by, by_name FROM customer WHERE kind = ? AND id = ?", kind, id);
    if (!r) return { text: null, revision: 0, at: null, by: null, byName: null };
    return {
      text: r.text === null || r.text === undefined ? null : String(r.text),
      revision: Number(r.revision),
      at: String(r.at),
      by: String(r.by),
      byName: String(r.by_name),
    };
  }

  async customer(kind: string, id: string): Promise<Customer | null> {
    return this.#head(kind, id) ? this.#customer(kind, id) : null;
  }

  async keepCustomer(input: CustomerInput): Promise<CustomerWritten> {
    return this.#sql.transaction((): CustomerWritten => {
      const { kind, id, expected, text, actor, at } = input;
      if (!this.#head(kind, id)) return { ok: false, error: "not-found" };
      const now = this.#customer(kind, id);
      if (now.revision !== expected) return { ok: false, error: "conflict", customer: now };
      const kept = [text, expected + 1, at, actor.id, actor.name, kind, id] as const;
      this.#sql.all(
        now.revision === 0
          ? "INSERT INTO customer (text, revision, at, by, by_name, kind, id) VALUES (?, ?, ?, ?, ?, ?, ?)"
          : "UPDATE customer SET text = ?, revision = ?, at = ?, by = ?, by_name = ? WHERE kind = ? AND id = ?",
        ...kept,
      );
      return { ok: true, customer: this.#customer(kind, id) };
    });
  }

  #crewPlan(): KeptCrewPlan {
    const [r] = this.#sql.all("SELECT body, revision, at, by_name FROM crew_plan WHERE only_one = 1");
    if (!r) return { body: null, revision: 0, at: null, byName: null };
    return {
      body: JSON.parse(String(r.body)) as Record<string, unknown>,
      revision: Number(r.revision),
      at: String(r.at),
      byName: String(r.by_name),
    };
  }

  async crewPlan(): Promise<KeptCrewPlan> {
    return this.#crewPlan();
  }

  async keepCrewPlan({ expected, body, actor, at }: CrewPlanInput): Promise<CrewPlanWritten> {
    const text = JSON.stringify(body);
    if (new TextEncoder().encode(text).length > CREW_PLAN_BYTES) return { ok: false, error: "too-large" };
    return this.#sql.transaction((): CrewPlanWritten => {
      const now = this.#crewPlan();
      if (now.revision !== expected) return { ok: false, error: "conflict", plan: now };
      this.#sql.all(
        now.revision === 0
          ? "INSERT INTO crew_plan (body, revision, at, by, by_name, only_one) VALUES (?, ?, ?, ?, ?, 1)"
          : "UPDATE crew_plan SET body = ?, revision = ?, at = ?, by = ?, by_name = ? WHERE only_one = 1",
        text,
        expected + 1,
        at,
        actor.id,
        actor.name,
      );
      return { ok: true, plan: this.#crewPlan() };
    });
  }

  async quotes(): Promise<{ readonly quotes: QuoteRow[]; readonly cut: boolean }> {
    const rows = this.#sql.all(
      `SELECT r.kind, r.id, r.project, r.subject, r.title, r.version, r.state, r.created_at, r.created_by, r.updated_at,
              r.updated_by, r.approved_at, r.approved_by, r.approved_role, r.approved_note, c.text AS customer,
              json_extract(v.body, '$.figures.price') AS price, json_extract(v.body, '$.currency') AS currency,
              o.year AS offer_year, o.n AS offer_n
         FROM record r
         JOIN record_version v ON v.kind = r.kind AND v.id = r.id AND v.version = r.version
         LEFT JOIN customer c ON c.kind = r.kind AND c.id = r.id
         LEFT JOIN offer_number o ON o.calculation = r.id
        WHERE r.kind = 'calculation'
        ORDER BY r.updated_at DESC, r.id LIMIT ?`,
      READ_LIMIT.quotes + 1,
    );
    const quotes = new Map<string, NonNullable<QuoteRow["quote"]>>();
    // Newest last, so where two name one calculation (made in the same moment) the first made is the one that counts.
    for (const q of this.#sql.all(
      `SELECT r.id, r.version, v.body FROM record r
         JOIN record_version v ON v.kind = r.kind AND v.id = r.id AND v.version = r.version
        WHERE r.kind = 'quote' ORDER BY r.created_at DESC, r.id DESC`,
    )) {
      const body = JSON.parse(String(q.body)) as Record<string, unknown>;
      quotes.set(String(body.calculation), { id: String(q.id), version: Number(q.version), body });
    }
    const text = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);
    return {
      quotes: rows.slice(0, READ_LIMIT.quotes).map((row) => ({
        head: head(row),
        price: text(row.price),
        currency: text(row.currency),
        quote: quotes.get(String(row.id)) ?? null,
        customer: text(row.customer)?.split("\n")[0]?.trim() || null,
        number: row.offer_n === null ? null : offerNumber(row.offer_year, row.offer_n),
      })),
      cut: rows.length > READ_LIMIT.quotes,
    };
  }

  async quotesOf(calculation: string): Promise<string[]> {
    return this.#sql
      .all(
        `SELECT r.id FROM record r
           JOIN record_version v ON v.kind = r.kind AND v.id = r.id AND v.version = r.version
          WHERE r.kind = 'quote' AND json_extract(v.body, '$.calculation') = ?`,
        calculation,
      )
      .map((row) => String(row.id));
  }

  async offerNumber(calculation: string): Promise<string | null> {
    return this.#offerNumber(calculation);
  }

  #offerNumber(calculation: string): string | null {
    const [r] = this.#sql.all("SELECT year, n FROM offer_number WHERE calculation = ?", calculation);
    return r ? offerNumber(r.year, r.n) : null;
  }

  async giveOfferNumber({ calculation, year, actor, at }: OfferNumberInput): Promise<string | null> {
    return this.#sql.transaction((): string | null => {
      if (!this.#head("calculation", calculation)) return null;
      const has = this.#offerNumber(calculation);
      if (has !== null) return has;
      this.#sql.all(
        `INSERT INTO offer_number (calculation, year, n, at, by, by_name)
         SELECT ?, ?, ifnull(max(n), 0) + 1, ?, ?, ? FROM offer_number WHERE year = ?`,
        calculation,
        year,
        at,
        actor.id,
        actor.name,
        year,
      );
      return this.#offerNumber(calculation);
    });
  }

  #version(kind: string, id: string, n: number, body: string, sum: string, actor: Actor, at: string, note: string | null): void {
    this.#sql.all(
      "INSERT INTO record_version (kind, id, version, body, sha256, at, by, by_name, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      kind,
      id,
      n,
      body,
      sum,
      at,
      actor.id,
      actor.name,
      note,
    );
  }
}
