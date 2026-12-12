import {
  type BudgetarkProject,
  categoryKey,
  EXAMPLE_PROJECT,
  type ImportException,
  type Line,
  type SheetAttempt,
  syntheticSheet,
  writeXlsx,
} from "@omnie/budgetark";
import { ImportCommitRequest, type ImportPreviewJson, type ImportsJson, type IssueJson } from "@omnie/contracts";
import { ImportBusyError, type ImportView, type ReportedFile, type SessionImport } from "@omnie/demo";
import { type Actor, NotFoundError, TransitionError, VersionConflictError, type WorkspaceStore } from "@omnie/domain";
import { contributionMargin, contributionRatio, money, subtract } from "@omnie/finance";
import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { type Env, problem, unexpectedQuery } from "../http.ts";
import { fp, mj } from "./compute.ts";

// Importing a Budgetark (IMP-002) through the workspace API: upload a workbook for a preview, then commit it
// or let it go. The file itself is read in memory and never stored. This is the demo's importer; with
// Connect's import pipeline (IMP-001) the upload is handed to Connect and the preview reads its result.

export const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export interface WorkspaceImporter {
  readonly maxBytes: number;
  preview(file: string, bytes: Uint8Array): Promise<ImportView>;
  view(id: string): Promise<ImportView | null>;
  commit(id: string, expected: "new" | "replace", actor: Actor): Promise<{ projectId: string; replaced: boolean }>;
  discard(id: string): void;
  list(): { readonly startup: readonly ReportedFile[]; readonly session: readonly SessionImport[] };
  // The file a project's figures now come from.
  sourceOf(projectNumber: string): string | null;
}

const DKK = { currency: "DKK", vat: "excl" } as const;
const MAX_DIFF_LINES = 12;

// A display name only: the last path segment, without control characters, bounded.
export function fileName(raw: string | undefined): string {
  const name = (raw ?? "")
    .replace(/^.*[\\/]/, "")
    .replace(/[\p{Cc}\p{Cf}]/gu, "")
    .trim();
  // By code point, so a character outside the BMP isn't cut in half.
  return Array.from(name).slice(0, 160).join("") || "upload.xlsx";
}

const amount = (a: string | null) => (a === null ? null : mj(money(a, DKK)));
const difference = (before: string | null, after: string | null) => mj(subtract(money(after ?? "0", DKK), money(before ?? "0", DKK)));

function totals(p: BudgetarkProject, column: "sold" | "project" | "revised" | "toDate") {
  const r = p.revenueTotal[column];
  const k = p.costTotal[column];
  const revenue = r === null ? null : money(r, DKK);
  const cost = k === null ? null : money(k, DKK);
  const db = revenue && cost ? contributionMargin(revenue, cost) : null;
  return {
    revenue: revenue && mj(revenue),
    cost: cost && mj(cost),
    db: db && mj(db),
    dg: revenue && db ? fp(contributionRatio(db, revenue)) : ({ known: false, reason: "not-provided" } as const),
  };
}

const span = (p: BudgetarkProject) => ({ first: p.months[0]?.month ?? null, last: p.months.at(-1)?.month ?? null, count: p.months.length });

export function issuesJson(file: string, exceptions: readonly ImportException[]): IssueJson[] {
  return exceptions.map((x) => ({ code: x.code, severity: x.severity, params: { ...x.params }, cell: x.cell ?? null, file }));
}

const sheetsJson = (sheets: readonly SheetAttempt[]) =>
  sheets.map((s) => ({
    name: s.name,
    hidden: s.hidden,
    used: s.used,
    unreadable: s.unreadable,
    problem: s.problem ? { code: s.problem.code, params: { ...s.problem.params } } : null,
  }));

// What changes if the sheet replaces the project as it is now.
function diffOf(before: BudgetarkProject, after: BudgetarkProject): NonNullable<ImportPreviewJson["diff"]> {
  const columns = ["sold", "project", "revised", "toDate"] as const;
  const totalsDiff = (["revenue", "cost"] as const).flatMap((field) =>
    columns.flatMap((column) => {
      const pick = (p: BudgetarkProject) => (field === "revenue" ? p.revenueTotal : p.costTotal)[column];
      return pick(before) === pick(after)
        ? []
        : [{ field, column, before: amount(pick(before)), after: amount(pick(after)), difference: difference(pick(before), pick(after)) }];
    }),
  );
  const a = span(before);
  const b = span(after);
  const keyed = (p: BudgetarkProject) =>
    new Map<string, Line>([
      ...p.changes.map((l): [string, Line] => [`r:${l.label}`, l]),
      ...p.categories.map((c): [string, Line] => [`c:${categoryKey(c)}`, c]),
    ]);
  const was = keyed(before);
  const now = keyed(after);
  const lines: { label: string; column: "project" | "revised" | "toDate"; before: string | null; after: string | null; size: number }[] =
    [];
  for (const key of new Set([...was.keys(), ...now.keys()])) {
    for (const column of ["project", "revised", "toDate"] as const) {
      const x = was.get(key)?.[column] ?? null;
      const y = now.get(key)?.[column] ?? null;
      if (x === y) continue;
      // Numbers only order the list; the amounts shown are the exact strings.
      lines.push({
        label: (now.get(key) ?? was.get(key))?.label ?? key,
        column,
        before: x,
        after: y,
        size: Math.abs(Number(y ?? 0) - Number(x ?? 0)),
      });
    }
  }
  lines.sort((p, q) => q.size - p.size);
  return {
    totals: totalsDiff,
    months: a.first === b.first && a.last === b.last && a.count === b.count ? null : { before: a, after: b },
    lines: lines.slice(0, MAX_DIFF_LINES).map((l) => ({
      label: l.label,
      column: l.column,
      before: amount(l.before),
      after: amount(l.after),
      difference: difference(l.before, l.after),
    })),
    moreLines: Math.max(0, lines.length - MAX_DIFF_LINES),
  };
}

export async function previewJson(view: ImportView, store: WorkspaceStore): Promise<ImportPreviewJson> {
  const { candidate: c, status, current } = view;
  const p = c.project;
  const link = async (id: string) => {
    const x = await store.get(id);
    return { id, number: x?.ref.number ?? "", name: x?.ref.name ?? "" };
  };
  const statusJson: ImportPreviewJson["status"] =
    status.kind === "new" || status.kind === "rejected"
      ? status
      : status.kind === "replace"
        ? { kind: "replace", project: await link(status.projectId), decisions: status.decisions }
        : status.kind === "unchanged"
          ? { kind: "unchanged", project: await link(status.projectId) }
          : status.kind === "imported"
            ? { kind: "imported", project: await link(status.projectId), replaced: status.replaced }
            : { kind: "blocked", project: await link(status.projectId), reason: status.reason };
  return {
    id: c.id,
    file: c.file,
    bytes: c.bytes,
    sha256: c.sha256,
    expiresAt: c.expiresAt,
    status: statusJson,
    sheets: sheetsJson(c.report.sheets),
    problem: c.report.problem ? { code: c.report.problem.code, params: { ...c.report.problem.params } } : null,
    project: p
      ? {
          number: p.number,
          name: p.name,
          description: p.description,
          months: span(p),
          columns: { sold: totals(p, "sold"), project: totals(p, "project"), revised: totals(p, "revised"), toDate: totals(p, "toDate") },
          categories: p.categories.length,
          changes: p.changes.length,
          unsignedChanges: p.changes.filter((x) => !x.signed).length,
          hasSales: p.hasSales,
        }
      : null,
    layout: p
      ? {
          sheet: p.sheet,
          headerRow: p.layout.headerRow,
          labelColumn: p.layout.labelColumn,
          columns: [...p.layout.columns],
          missing: [...p.layout.missing],
          months: [...p.layout.months],
          ignored: [...p.layout.ignored],
        }
      : null,
    checks: p
      ? {
          totals: p.checks.totals.map((t) => ({ ...t, sum: mj(money(t.sum, DKK)), total: mj(money(t.total, DKK)) })),
          months: { ...p.checks.months },
        }
      : null,
    issues: issuesJson(c.file, c.report.exceptions),
    diff:
      p && current && (status.kind === "replace" || status.kind === "unchanged" || status.kind === "blocked") ? diffOf(current, p) : null,
  };
}

export async function importsJson(importer: WorkspaceImporter | undefined, store: WorkspaceStore): Promise<ImportsJson> {
  if (!importer) return { enabled: false, maxBytes: 0, files: [] };
  const { startup, session } = importer.list();
  const link = async (number: string | null, file: string) => {
    if (number === null || importer.sourceOf(number) !== file) return null;
    const p = await store.get(`p${number}`);
    return p ? { id: p.ref.id, number: p.ref.number, name: p.ref.name } : null;
  };
  // An upload of the same file name again supersedes the earlier one; only the latest links to the project.
  const latest = new Map(session.map((s, i) => [s.projectId, i]));
  const files: ImportsJson["files"] = [
    ...(await Promise.all(
      session.map(async (s, i) => ({
        file: s.file,
        origin: "upload" as const,
        at: s.at,
        by: s.by,
        projectNumber: s.report.projectNumber,
        project: latest.get(s.projectId) === i ? await link(s.report.projectNumber, s.file) : null,
        skipped: null,
        replaced: s.replaced,
        sheet: s.report.sheet,
        problem: null,
        issues: issuesJson(s.file, s.report.exceptions),
      })),
    )),
  ].reverse();
  // A start-up file is what a project uses only until a file for that project is imported.
  const uploaded = new Set(session.map((s) => s.report.projectNumber));
  for (const r of startup) {
    files.push({
      file: r.file,
      origin: "startup",
      at: null,
      by: null,
      projectNumber: r.projectNumber,
      project: r.skipped || uploaded.has(r.projectNumber) ? null : await link(r.projectNumber, r.file),
      skipped: r.skipped,
      replaced: false,
      sheet: r.sheet,
      problem: r.problem ? { code: r.problem.code, params: { ...r.problem.params } } : null,
      issues: issuesJson(r.file, r.exceptions),
    });
  }
  return { enabled: true, maxBytes: importer.maxBytes, files };
}

export function importRoutes(
  deps: { readonly importer?: WorkspaceImporter; readonly store: WorkspaceStore; readonly onImported?: () => Promise<void> },
  actor: (c: Context<Env>) => Actor,
): Hono<Env> {
  const app = new Hono<Env>();
  const importer = deps.importer;

  app.get("/imports", async (c) => {
    if (unexpectedQuery(c, ["lang"])) return problem(c, 400, "unsupportedParameter");
    return c.json(await importsJson(importer, deps.store));
  });

  if (!importer) return app;

  // An invented project in the Budgetark layout, to try the import with when no sheet of one's own is at hand.
  app.get("/import-example", (c) => {
    if (unexpectedQuery(c, ["lang"])) return problem(c, 400, "unsupportedParameter");
    const name = `${EXAMPLE_PROJECT.number} - ${EXAMPLE_PROJECT.name}.xlsx`;
    return c.body(writeXlsx([syntheticSheet(EXAMPLE_PROJECT)]), 200, {
      "Content-Type": XLSX_TYPE,
      "Content-Disposition": `attachment; filename="${name}"; filename*=UTF-8''${encodeURIComponent(name)}`,
    });
  });

  app.post(
    "/imports",
    bodyLimit({ maxSize: importer.maxBytes, onError: (c) => problem(c as Context<Env>, 413, "fileTooLarge") }),
    async (c) => {
      if (unexpectedQuery(c, ["lang", "name"])) return problem(c, 400, "unsupportedParameter");
      const bytes = new Uint8Array(await c.req.arrayBuffer());
      if (bytes.length === 0) return problem(c, 400, "badRequest");
      try {
        const view = await importer.preview(fileName(c.req.query("name")), bytes);
        return c.json(await previewJson(view, deps.store), 201);
      } catch (err) {
        if (err instanceof ImportBusyError) return problem(c, 429, "importBusy");
        throw err;
      }
    },
  );

  app.get("/imports/:id", async (c) => {
    if (unexpectedQuery(c, ["lang"])) return problem(c, 400, "unsupportedParameter");
    const view = await importer.view(c.req.param("id"));
    return view ? c.json(await previewJson(view, deps.store)) : problem(c, 404, "importExpired");
  });

  app.post("/imports/:id/commit", async (c) => {
    if (unexpectedQuery(c, ["lang"])) return problem(c, 400, "unsupportedParameter");
    let req: { expected: "new" | "replace" } | null = null;
    try {
      const parsed = ImportCommitRequest.safeParse(await c.req.json());
      req = parsed.success ? parsed.data : null;
    } catch {
      req = null;
    }
    if (!req) return problem(c, 400, "badRequest");
    try {
      const r = await importer.commit(c.req.param("id"), req.expected, actor(c));
      await deps.onImported?.();
      return c.json(r);
    } catch (err) {
      if (err instanceof NotFoundError) return problem(c, 404, "importExpired");
      if (err instanceof ImportBusyError) return problem(c, 409, "importInProgress");
      if (err instanceof VersionConflictError) return problem(c, 409, "importOutdated");
      if (err instanceof TransitionError) return problem(c, 409, "importNotAllowed");
      throw err;
    }
  });

  app.post("/imports/:id/discard", async (c) => {
    importer.discard(c.req.param("id"));
    return c.json({ ok: true });
  });

  return app;
}
