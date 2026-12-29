// The organization's store as a Durable Object (ADR-0010): one per organization, named by its ID, in the EU jurisdiction,
// with its own SQLite database. The Worker reaches it only through records.ts, which names it from the signed-in session's
// organization and never from the request. Imported by the Worker's entry (index.ts) alone: the tests run the same
// RecordStore on Node's SQLite (test/store-sqlite.ts), as `cloudflare:workers` exists only in the Workers runtime.

import { DurableObject } from "cloudflare:workers";
import type { Env } from "../env.ts";
import type { CreateDocumentInput, DocumentHead, DocumentWritten, ErasedDocument } from "./documents.ts";
import {
  type Actor,
  type ApproveInput,
  type AuditEvent,
  type CreateInput,
  type CrewPlanInput,
  type CrewPlanWritten,
  type Customer,
  type CustomerInput,
  type CustomerWritten,
  type KeptCrewPlan,
  type Newest,
  type NewestOf,
  type OfferNumberInput,
  type OrgRecords,
  type QuoteRow,
  type RecordHead,
  RecordStore,
  type SaveInput,
  type StoredRecord,
  type VersionInfo,
  type Written,
} from "./records.ts";
import type { Sql, SqlValue } from "./sql.ts";
import type {
  CreateWorkbookInput,
  ErasedWorkbook,
  EraseWorkbookInput,
  SaveWorkbookInput,
  StoredWorkbook,
  WorkbookHead,
  WorkbookWritten,
} from "./workbooks.ts";

export class OrgStore extends DurableObject<Env> implements OrgRecords {
  readonly #store: RecordStore;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const storage = ctx.storage;
    const sql: Sql = {
      all: <T extends Record<string, SqlValue>>(query: string, ...bindings: SqlValue[]) =>
        storage.sql.exec<T>(query, ...bindings).toArray(),
      transaction: (body) => storage.transactionSync(body),
    };
    this.#store = new RecordStore(sql);
    // Nothing is read or written until the schema is the code's: a request waits for this.
    void ctx.blockConcurrencyWhile(() => this.#store.migrate(new Date().toISOString()));
  }

  list(kind: string, project?: string | null, subject?: string): Promise<RecordHead[]> {
    return this.#store.list(kind, project, subject);
  }
  get(kind: string, id: string, version?: number): Promise<StoredRecord | null> {
    return this.#store.get(kind, id, version);
  }
  newest(kind: string, of?: NewestOf): Promise<Newest> {
    return this.#store.newest(kind, of);
  }
  mark(): Promise<string> {
    return this.#store.mark();
  }
  projects(kinds: readonly string[]): Promise<{ readonly numbers: string[]; readonly cut: boolean }> {
    return this.#store.projects(kinds);
  }
  history(kind: string, id: string): Promise<VersionInfo[] | null> {
    return this.#store.history(kind, id);
  }
  create(input: CreateInput): Promise<Written> {
    return this.#store.create(input);
  }
  save(input: SaveInput): Promise<Written> {
    return this.#store.save(input);
  }
  approve(input: ApproveInput): Promise<Written> {
    return this.#store.approve(input);
  }
  audit(limit: number, before?: number): Promise<AuditEvent[]> {
    return this.#store.audit(limit, before);
  }
  customer(kind: string, id: string): Promise<Customer | null> {
    return this.#store.customer(kind, id);
  }
  keepCustomer(input: CustomerInput): Promise<CustomerWritten> {
    return this.#store.keepCustomer(input);
  }
  crewPlan(): Promise<KeptCrewPlan> {
    return this.#store.crewPlan();
  }
  keepCrewPlan(input: CrewPlanInput): Promise<CrewPlanWritten> {
    return this.#store.keepCrewPlan(input);
  }
  quotes(): Promise<{ readonly quotes: QuoteRow[]; readonly cut: boolean }> {
    return this.#store.quotes();
  }
  quotesOf(calculation: string): Promise<string[]> {
    return this.#store.quotesOf(calculation);
  }
  offerNumber(calculation: string): Promise<string | null> {
    return this.#store.offerNumber(calculation);
  }
  giveOfferNumber(input: OfferNumberInput): Promise<string | null> {
    return this.#store.giveOfferNumber(input);
  }
  workbooks(): Promise<{ readonly workbooks: WorkbookHead[]; readonly erased: ErasedWorkbook[] }> {
    return this.#store.workbooks();
  }
  workbook(id: string, version?: number): Promise<StoredWorkbook | null> {
    return this.#store.workbook(id, version);
  }
  workbookHistory(id: string): Promise<VersionInfo[] | null> {
    return this.#store.workbookHistory(id);
  }
  createWorkbook(input: CreateWorkbookInput): Promise<WorkbookWritten> {
    return this.#store.createWorkbook(input);
  }
  saveWorkbook(input: SaveWorkbookInput): Promise<WorkbookWritten> {
    return this.#store.saveWorkbook(input);
  }
  eraseWorkbook(input: EraseWorkbookInput): Promise<boolean> {
    return this.#store.eraseWorkbook(input);
  }
  documents(project?: string): Promise<{ readonly documents: DocumentHead[]; readonly erased: ErasedDocument[] }> {
    return this.#store.documents(project);
  }
  documentHead(id: string): Promise<DocumentHead | null> {
    return this.#store.documentHead(id);
  }
  documentFile(id: string): Promise<Uint8Array | null> {
    return this.#store.documentFile(id);
  }
  createDocument(input: CreateDocumentInput): Promise<DocumentWritten> {
    return this.#store.createDocument(input);
  }
  shareDocument(input: { id: string; crew: boolean; actor: Actor; at: string }): Promise<DocumentHead | null> {
    return this.#store.shareDocument(input);
  }
  eraseDocument(input: { id: string; note: string; actor: Actor; at: string }): Promise<boolean> {
    return this.#store.eraseDocument(input);
  }
}
