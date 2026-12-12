import { type BudgetarkProject, openWorkbook } from "@omnie/budgetark";
import { type Actor, NotFoundError, TransitionError, VersionConflictError } from "@omnie/domain";
import type { DemoConnect } from "./connect.ts";
import { inferStartYear, isEmpty, type Loaded, type LoadedProject, parseSource, type ReportedFile, sourceOf } from "./source.ts";
import { type DemoWorkspace, IMPORT_ACTOR, type ReplaceBlocker } from "./store.ts";

// Importing a Budgetark into the running demo, in two steps as the plan's import pipeline has them (§4.4): a
// preview that says what was read, what doesn't add up and what importing would change, and then an
// explicit commit. Files are read in memory and dropped: only the parsed sheet is kept, until it is
// committed, discarded or expires. Nothing is written to disk.

declare const crypto: { randomUUID(): string; subtle: { digest(algorithm: "SHA-256", data: Uint8Array): Promise<ArrayBuffer> } };

// Too much at once: too many files waiting to be read, or this preview's project already being imported.
export class ImportBusyError extends Error {
  readonly kind: "reading" | "committing";
  constructor(kind: "reading" | "committing") {
    super(`import busy: ${kind}`);
    this.name = "ImportBusyError";
    this.kind = kind;
  }
}

export type ImportStatus =
  | { readonly kind: "new" }
  | { readonly kind: "replace"; readonly projectId: string; readonly decisions: number }
  | { readonly kind: "unchanged"; readonly projectId: string }
  | { readonly kind: "blocked"; readonly projectId: string; readonly reason: ReplaceBlocker }
  | { readonly kind: "rejected"; readonly reason: "not-budgetark" | "unreadable" | "import-errors" | "empty" }
  | { readonly kind: "imported"; readonly projectId: string; readonly replaced: boolean };

export interface ImportCandidate {
  readonly id: string;
  readonly file: string;
  readonly bytes: number;
  readonly sha256: string;
  readonly receivedAt: string;
  readonly expiresAt: string;
  readonly report: ReportedFile;
  readonly project: BudgetarkProject | null;
}

export interface ImportView {
  readonly candidate: ImportCandidate;
  readonly status: ImportStatus;
  // The project as it is now, to compare with; null for a new one.
  readonly current: BudgetarkProject | null;
}

export interface SessionImport {
  readonly file: string;
  readonly projectId: string;
  readonly at: string;
  readonly by: string;
  readonly replaced: boolean;
  readonly report: ReportedFile;
}

const TTL_MS = 30 * 60 * 1000;
const MAX_PENDING = 20;
// Uploads waiting to be read; each holds its file in memory until its turn.
const MAX_WAITING = 4;

const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

// Two reads of a sheet give the same figures: same lines, amounts and months, wherever their cells are.
export function sameFigures(a: BudgetarkProject, b: BudgetarkProject): boolean {
  const figures = (p: BudgetarkProject) =>
    JSON.stringify(
      {
        number: p.number,
        name: p.name,
        description: p.description,
        months: p.months.map((m) => m.month),
        lines: [p.contract, ...p.changes, p.revenueTotal, ...p.categories, p.costTotal, p.hours],
      },
      (key, value) => (key === "cell" ? undefined : value),
    );
  return figures(a) === figures(b);
}

export class DemoImports {
  readonly #store: DemoWorkspace;
  readonly #connect: DemoConnect;
  readonly #startup: Loaded;
  readonly #now: () => Date;
  #pending = new Map<string, ImportCandidate>();
  // Previews already committed, which say so until they expire.
  #committed = new Map<string, { projectId: string; replaced: boolean }>();
  #session: SessionImport[] = [];
  #current = new Map<string, LoadedProject>();
  #committing = new Set<string>();
  // Previews are read one at a time: each holds a workbook in memory while it is read.
  #reading: Promise<unknown> = Promise.resolve();
  #waiting = 0;

  constructor(store: DemoWorkspace, connect: DemoConnect, startup: Loaded, now: () => Date) {
    this.#store = store;
    this.#connect = connect;
    this.#startup = startup;
    this.#now = now;
    this.reset();
  }

  // Back to the start-up data; pending previews are dropped.
  reset(): void {
    this.#pending = new Map();
    this.#committed = new Map();
    this.#session = [];
    this.#current = new Map(this.#startup.projects.map((p) => [p.project.number, p]));
  }

  list(): { readonly startup: readonly ReportedFile[]; readonly session: readonly SessionImport[] } {
    return { startup: this.#startup.report, session: this.#session };
  }

  // The file a project's figures now come from.
  sourceOf(projectNumber: string): string | null {
    return this.#current.get(projectNumber)?.file ?? null;
  }

  preview(file: string, bytes: Uint8Array): Promise<ImportView> {
    if (this.#waiting >= MAX_WAITING) return Promise.reject(new ImportBusyError("reading"));
    this.#waiting++;
    const next = this.#reading.then(() => this.#preview(file, bytes)).finally(() => this.#waiting--);
    this.#reading = next.catch(() => undefined);
    return next;
  }

  async #preview(file: string, bytes: Uint8Array): Promise<ImportView> {
    this.#expire();
    const sha256 = hex(await crypto.subtle.digest("SHA-256", bytes));
    const read = await sourceOf(file, bytes, openWorkbook);
    let report: ReportedFile;
    let project: BudgetarkProject | null = null;
    if ("source" in read) {
      let p = parseSource(read.source);
      // Month headers without a year get the year that fits the projects already here, as at start-up.
      if (p.exceptions.some((e) => e.code === "missing-year")) {
        const known = [...this.#current.values()].map((l) => l.project).filter((x) => x.months.every((m) => m.month !== null));
        const year = inferStartYear(p, known);
        if (year !== undefined) p = parseSource(read.source, year);
      }
      const broken = p.exceptions.some((e) => e.severity === "error");
      const empty = !broken && isEmpty(p);
      report = {
        file,
        projectNumber: p.number,
        skipped: broken ? "import-errors" : empty ? "empty" : null,
        exceptions: p.exceptions,
        sheet: p.sheet,
        problem: null,
        sheets: read.source.sheets ?? [],
      };
      project = p;
    } else report = read.report;
    const now = this.#now();
    const candidate: ImportCandidate = {
      id: crypto.randomUUID(),
      file,
      bytes: bytes.length,
      sha256,
      receivedAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + TTL_MS).toISOString(),
      report,
      project,
    };
    this.#pending.set(candidate.id, candidate);
    // Bounded: the oldest previews go first.
    for (const id of this.#pending.keys()) {
      if (this.#pending.size <= MAX_PENDING) break;
      this.#pending.delete(id);
      this.#committed.delete(id);
    }
    return { candidate, status: await this.#status(candidate), current: this.#currentOf(candidate) };
  }

  // A preview's status now: another import since may have changed it.
  async view(id: string): Promise<ImportView | null> {
    this.#expire();
    const candidate = this.#pending.get(id);
    return candidate ? { candidate, status: await this.#status(candidate), current: this.#currentOf(candidate) } : null;
  }

  // Imports a previewed sheet. `expected` is the status the person saw: if it has changed since (the
  // project was imported from another file meanwhile), nothing happens and the preview must be looked at again.
  // One commit per project at a time, taken before the first await: two commits arriving together (a double
  // click, two previews of the same new project) can't both pass the status check.
  async commit(id: string, expected: "new" | "replace", actor: Actor): Promise<{ projectId: string; replaced: boolean }> {
    this.#expire();
    const candidate = this.#pending.get(id);
    if (!candidate) throw new NotFoundError("import", id);
    const key = candidate.project?.number ?? id;
    if (this.#committing.has(key)) throw new ImportBusyError("committing");
    this.#committing.add(key);
    try {
      return await this.#commit(candidate, expected, actor);
    } finally {
      this.#committing.delete(key);
    }
  }

  async #commit(candidate: ImportCandidate, expected: "new" | "replace", actor: Actor): Promise<{ projectId: string; replaced: boolean }> {
    const id = candidate.id;
    const status = await this.#status(candidate);
    if (status.kind !== "new" && status.kind !== "replace") throw new TransitionError("import", status.kind, "imported");
    if (status.kind !== expected) throw new VersionConflictError("import", id);
    const project = candidate.project;
    if (!project) throw new TransitionError("import", "rejected", "imported");
    const loaded: LoadedProject = { file: candidate.file, project };
    const stored = await this.#store.upsert(loaded, actor);
    this.#connect.upsert(project);
    this.#current.set(project.number, loaded);
    const replaced = status.kind === "replace";
    this.#session.push({
      file: candidate.file,
      projectId: stored.ref.id,
      at: this.#now().toISOString(),
      by: actor.id,
      replaced,
      report: candidate.report,
    });
    this.#committed.set(id, { projectId: stored.ref.id, replaced });
    return { projectId: stored.ref.id, replaced };
  }

  discard(id: string): void {
    if (this.#committed.has(id)) return;
    this.#pending.delete(id);
  }

  #currentOf(c: ImportCandidate): BudgetarkProject | null {
    return c.project ? (this.#current.get(c.project.number)?.project ?? null) : null;
  }

  async #status(c: ImportCandidate): Promise<ImportStatus> {
    const committed = this.#committed.get(c.id);
    if (committed) return { kind: "imported", ...committed };
    const skipped = c.report.skipped;
    if (skipped === "duplicate") throw new Error("a single file is never a duplicate");
    if (skipped || !c.project) return { kind: "rejected", reason: skipped ?? "not-budgetark" };
    const existing = await this.#store.get(`p${c.project.number}`);
    if (!existing) return { kind: "new" };
    const projectId = existing.ref.id;
    const current = this.#current.get(c.project.number);
    if (current && sameFigures(current.project, c.project)) return { kind: "unchanged", projectId };
    const blocker = this.#store.blocker(projectId);
    if (blocker) return { kind: "blocked", projectId, reason: blocker };
    // What a person did with the project in the demo, which replacing it starts over.
    // Only what was done since the project was last imported: an earlier replace already undid the rest.
    const since = existing.history.findLastIndex((h) => h.action === "imported" || h.action === "reimported");
    const decisions = existing.history.slice(since + 1).filter((h) => h.actor !== IMPORT_ACTOR).length;
    return { kind: "replace", projectId, decisions };
  }

  #expire() {
    const now = this.#now().getTime();
    for (const [id, c] of this.#pending) {
      if (Date.parse(c.expiresAt) > now) continue;
      this.#pending.delete(id);
      this.#committed.delete(id);
    }
  }
}
