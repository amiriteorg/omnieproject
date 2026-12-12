import {
  parseBudgetark,
  type Sheet,
  SYNTHETIC_PROJECTS,
  sumAmounts,
  syntheticSheet,
  syntheticSheets,
  type Workbook,
} from "@omnie/budgetark";
import { contract, type FetchLike } from "@omnie/connect-client";
import { describe, expect, it } from "vitest";
import { createDemoConnect } from "./connect.ts";
import { buildProject, DEMO_ORGANIZATION_ID, ImportBusyError, syntheticDemo } from "./index.ts";
import { loadSheets, loadWorkbooks } from "./source.ts";

const ORG = DEMO_ORGANIZATION_ID;
// A workbook of the given sheets, as openWorkbook gives one.
const book = (...sheets: Sheet[]): Workbook => ({
  sheets: sheets.map((s) => ({ name: s.name, hidden: s.hidden === true })),
  date1904: false,
  read: async (i) => {
    const s = sheets[i];
    if (!s) throw new Error("no such sheet");
    return s;
  },
});
const headers = (token = "t", org = ORG) => ({ Authorization: `Bearer ${token}`, "Omnie-Organization": org, Accept: "application/json" });
const call = async (fetch: FetchLike, path: string, h = headers()) => {
  const res = await fetch(`https://connect.demo.invalid/v1/${path}`, { method: "GET", headers: h, redirect: "error", signal: null });
  return { status: res.status, body: await res.json() };
};

function connect() {
  const loaded = loadSheets(syntheticSheets().map((sheet, i) => ({ file: `s${i}.xlsx`, sheet })));
  let now = new Date("2026-11-26T10:00:00.000Z");
  const c = createDemoConnect(loaded.projects, {
    organizationId: ORG,
    token: "t",
    displayName: "Demo",
    now: () => now,
    connectedAt: now.toISOString(),
  });
  return { c, loaded, tick: (ms: number) => (now = new Date(now.getTime() + ms)) };
}

describe("stand-in Connect", () => {
  it("answers Connect API v1 exactly as the contract says", async () => {
    const { c } = connect();
    const period = "from=1970-01-01&to=2026-11-30";
    contract.ConnectionList.parse((await call(c.fetch, "connections")).body);
    contract.SourceProjectList.parse((await call(c.fetch, "connections/c_demo/projects")).body);
    const totals = contract.ProjectCostTotals.parse((await call(c.fetch, `connections/c_demo/projects/801/cost-totals?${period}`)).body);
    contract.ProjectInvoiced.parse((await call(c.fetch, `connections/c_demo/projects/801/invoiced?${period}`)).body);
    const entries = contract.ProjectEntries.parse((await call(c.fetch, `connections/c_demo/projects/801/entries?${period}`)).body);
    // The total is the sum of its lines, and of the entries behind them.
    expect(sumAmounts(totals.lines.map((l) => l.amount))).toBe(totals.total);
    expect(sumAmounts(entries.items.map((e) => e.amount))).toBe(totals.total);
  });

  it("serves only its own organization, and says 404 for anything else", async () => {
    const { c } = connect();
    expect((await call(c.fetch, "connections", headers("wrong"))).status).toBe(401);
    expect((await call(c.fetch, "connections", headers("t", "11111111-2222-4333-8444-555555555555"))).status).toBe(404);
    expect((await call(c.fetch, "connections/other/projects")).status).toBe(404);
    expect((await call(c.fetch, "connections/c_demo/projects/9999/invoiced?from=2026-01-01&to=2026-01-31")).status).toBe(404);
    expect((await call(c.fetch, "connections/c_demo/projects/801/invoiced?from=2026-02-01&to=2026-01-31")).status).toBe(400);
  });

  it("reports an outage as an error, never as zero figures", async () => {
    const { c } = connect();
    c.online = false;
    const r = await call(c.fetch, "connections/c_demo/projects/801/cost-totals?from=1970-01-01&to=2026-11-30");
    expect(r.status).toBe(503);
    expect(contract.ErrorBody.parse(r.body).error.code).toBe("source_unavailable");
    expect((await call(c.fetch, "connections")).status).toBe(200);
  });

  it("keeps a read for 15 minutes, as Connect's cache does, then reads again", async () => {
    const { c, tick } = connect();
    const path = "connections/c_demo/projects/801/invoiced?from=1970-01-01&to=2026-11-30";
    const first = contract.ProjectInvoiced.parse((await call(c.fetch, path)).body).retrievedAt;
    tick(10 * 60 * 1000);
    expect(contract.ProjectInvoiced.parse((await call(c.fetch, path)).body).retrievedAt).toBe(first);
    tick(6 * 60 * 1000);
    expect(contract.ProjectInvoiced.parse((await call(c.fetch, path)).body).retrievedAt).not.toBe(first);
  });
});

describe("loading Budgetark workbooks", () => {
  const yearless = (sheet: Sheet): Sheet => ({
    ...sheet,
    rows: sheet.rows.map((row, r) =>
      r === 1 ? row.map((v) => (v?.kind === "string" ? { kind: "string", text: v.text.replace(/ \d{4}$/, "") } : v)) : row,
    ),
  });

  it("dates a sheet without years from its neighbours, and says so", () => {
    const specs = SYNTHETIC_PROJECTS.slice(0, 3);
    const sheets = specs.map((s, i) => ({ file: `f${i}.xlsx`, sheet: i === 1 ? yearless(syntheticSheet(s)) : syntheticSheet(s) }));
    const loaded = loadSheets(sheets);
    const p = loaded.projects.find((x) => x.project.number === specs[1]?.number)?.project;
    expect(p?.months[0]?.month).toBe(specs[1]?.start);
    expect(p?.exceptions.map((e) => e.code)).toContain("year-inferred");
  });

  it("reports files it can't use instead of failing: unreadable, not a Budgetark, or a repeated project", async () => {
    const good = syntheticSheet(SYNTHETIC_PROJECTS[0] as (typeof SYNTHETIC_PROJECTS)[number]);
    const other: Sheet = { name: "Ark1", rows: [[{ kind: "string", text: "Faktureringsskema" }]] };
    const open = async (bytes: Uint8Array): Promise<Workbook> => {
      if (bytes[0] === 0) throw new Error("not a zip");
      return book(bytes[0] === 1 ? good : other);
    };
    const loaded = await loadWorkbooks(
      [
        { file: "a.xlsx", bytes: new Uint8Array([1]) },
        { file: "b.xlsx", bytes: new Uint8Array([1]) },
        { file: "c.xlsx", bytes: new Uint8Array([2]) },
        { file: "d.xlsx", bytes: new Uint8Array([0]) },
      ],
      open,
    );
    expect(loaded.projects).toHaveLength(1);
    expect(loaded.report.map((r) => [r.file, r.skipped])).toEqual([
      ["a.xlsx", null],
      ["b.xlsx", "duplicate"],
      ["c.xlsx", "not-budgetark"],
      ["d.xlsx", "unreadable"],
    ]);
    expect(loaded.report.find((r) => r.file === "c.xlsx")?.problem).toEqual({ code: "no-header", params: {} });
  });

  it("finds the Budgetark when it isn't the workbook's first sheet, and says which sheet it used", async () => {
    const good = syntheticSheet(SYNTHETIC_PROJECTS[0] as (typeof SYNTHETIC_PROJECTS)[number]);
    const other: Sheet = { name: "Faktura", rows: [[{ kind: "string", text: "Faktureringsskema" }]] };
    const loaded = await loadWorkbooks([{ file: "a.xlsx", bytes: new Uint8Array([1]) }], async () =>
      book(other, { ...good, name: "Forside" }),
    );
    expect(loaded.projects).toHaveLength(1);
    const r = loaded.report[0];
    expect(r?.sheet).toBe("Forside");
    expect(r?.sheets.map((s) => [s.name, s.used, s.problem?.code ?? null])).toEqual([
      ["Faktura", false, "no-header"],
      ["Forside", true, null],
    ]);
    expect(r?.exceptions[0]).toMatchObject({ code: "sheet-chosen", params: { sheet: "Forside", count: "2" } });
  });

  it("prefers a visible sheet, and warns when a second sheet also reads as a Budgetark", async () => {
    const a = syntheticSheet(SYNTHETIC_PROJECTS[0] as (typeof SYNTHETIC_PROJECTS)[number]);
    const b = syntheticSheet(SYNTHETIC_PROJECTS[1] as (typeof SYNTHETIC_PROJECTS)[number]);
    const loaded = await loadWorkbooks([{ file: "a.xlsx", bytes: new Uint8Array([1]) }], async () =>
      book({ ...a, name: "Gammel", hidden: true }, { ...b, name: "Forside" }),
    );
    expect(loaded.projects[0]?.project.number).toBe(SYNTHETIC_PROJECTS[1]?.number);
    expect(loaded.report[0]?.exceptions.map((e) => e.code)).toEqual(expect.arrayContaining(["sheet-chosen", "several-budgetark"]));
  });

  it("builds the demo organization through the real Connect client", async () => {
    const demo = syntheticDemo(() => new Date("2026-11-26T10:00:00.000Z"));
    expect((await demo.store.list()).map((p) => p.ref.number)).toEqual(SYNTHETIC_PROJECTS.map((p) => p.number));
    const r = await demo.client.projectInvoiced("c_demo", "801", { from: "1970-01-01", to: "2026-11-30" });
    expect(r.ok && r.value.netInvoiced).toBe("1890900");
  });
});

describe("which sheets the demo uses", () => {
  const spec = (n: number) => SYNTHETIC_PROJECTS[n] as (typeof SYNTHETIC_PROJECTS)[number];
  const withRow = (sheet: Sheet, label: string, col: number, value: Sheet["rows"][number][number]): Sheet => ({
    ...sheet,
    rows: sheet.rows.map((r) => (r[1]?.kind === "string" && r[1].text === label ? r.map((v, i) => (i === col ? value : v)) : r)),
  });

  it("leaves out a sheet with a broken figure cell, a lone sheet without years, and the empty template", () => {
    const broken = withRow(syntheticSheet(spec(0)), "2 -Stål", 5, { kind: "error", text: "#REF!" });
    const lone = syntheticSheet(spec(1));
    const yearless: Sheet = {
      ...lone,
      rows: lone.rows.map((r, i) =>
        i === 1 ? r.map((v) => (v?.kind === "string" ? { kind: "string" as const, text: v.text.replace(/ \d{4}$/, "") } : v)) : r,
      ),
    };
    const template: Sheet = {
      ...syntheticSheet(spec(2)),
      rows: syntheticSheet(spec(2)).rows.map((r, i) => (i < 2 ? r : r.map((v, j) => (j >= 2 && v?.kind === "number" ? undefined : v)))),
    };
    const loaded = loadSheets([
      { file: "broken.xlsx", sheet: broken },
      { file: "00 - Skabelon.xlsx", sheet: template },
    ]);
    expect(loaded.projects).toHaveLength(0);
    expect(loaded.report.map((r) => [r.file, r.skipped])).toEqual([
      ["00 - Skabelon.xlsx", "empty"],
      ["broken.xlsx", "import-errors"],
    ]);
    // Without neighbours to date it by, a sheet whose months have no year can't be used.
    expect(loadSheets([{ file: "lone.xlsx", sheet: yearless }]).report.map((r) => r.skipped)).toEqual(["import-errors"]);
  });

  it("dates a new case's amounts before start in the current month, so they count from now", async () => {
    const sheet = syntheticSheet(spec(9));
    const header = (sheet.rows[1] ?? []).map((v, i) => (i >= 10 ? { kind: "string" as const, text: i === 10 ? "januar" : "mdr" } : v));
    const loaded = loadSheets([{ file: "new.xlsx", sheet: { ...sheet, rows: [sheet.rows[0] ?? [], header, ...sheet.rows.slice(2)] } }]);
    const c = createDemoConnect(loaded.projects, {
      organizationId: ORG,
      token: "t",
      displayName: "Demo",
      now: () => new Date("2026-11-26T10:00:00.000Z"),
      connectedAt: "2026-11-26T10:00:00.000Z",
    });
    const number = spec(9).number;
    const now = contract.ProjectInvoiced.parse(
      (await call(c.fetch, `connections/c_demo/projects/${number}/invoiced?from=2026-11-01&to=2026-11-30`)).body,
    );
    const before = contract.ProjectInvoiced.parse(
      (await call(c.fetch, `connections/c_demo/projects/${number}/invoiced?from=1970-01-01&to=2026-10-31`)).body,
    );
    expect(now.netInvoiced).not.toBe("0");
    expect(before.netInvoiced).toBe("0");
  });
});

describe("the demo workspace from a sheet", () => {
  const spec = (n: number) => SYNTHETIC_PROJECTS[n] as (typeof SYNTHETIC_PROJECTS)[number];
  const edit = (sheet: Sheet, label: string, col: number, value: Sheet["rows"][number][number]): Sheet => ({
    ...sheet,
    rows: sheet.rows.map((r) => (r[1]?.kind === "string" && r[1].text === label ? r.map((v, i) => (i === col ? value : v)) : r)),
  });
  const workspace = (sheet: Sheet) =>
    buildProject(
      { file: "f.xlsx", project: loadSheets([{ file: "f.xlsx", sheet }]).projects[0]?.project ?? parseBudgetark(sheet) },
      "2026-11-26T10:00:00.000Z",
    );

  it("reads a blank Revideret projekt as no regulation, not as the line regulated to zero", () => {
    const blank = edit(edit(syntheticSheet(spec(3)), "Entreprisesum (Underskrevet)", 5, undefined), "2 -Stål", 5, undefined);
    const w = workspace(blank);
    expect(w.assumptions.filter((a) => a.label.startsWith("Entreprisesum"))).toEqual([]);
    const revision = w.budgets.find((b) => b.kind === "revision");
    const original = w.budgets.find((b) => b.kind === "original");
    const steel = (b: typeof revision) => b?.lines.find((l) => l.categoryId === "c2")?.cost.amount.toString();
    expect(revision).toBeDefined();
    expect(steel(revision)).not.toBe("0");
    expect(steel(original)).not.toBe("0");
  });

  it("gives lines without a number ids of their own, mapped to the stand-in's cost type for them", () => {
    const base = syntheticSheet(spec(0));
    const at = base.rows.findIndex((r) => r[1]?.kind === "string" && r[1].text === "23 - Bonus");
    const extra = (label: string): Sheet["rows"][number] => [
      undefined,
      { kind: "string", text: label },
      undefined,
      { kind: "number", text: "1000" },
    ];
    const rows = [...base.rows.slice(0, at + 1), extra("Buffer"), extra("Buffer."), ...base.rows.slice(at + 1)];
    const w = workspace({ ...base, rows });
    const ids = w.categories.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    const buffers = w.categories.filter((c) => c.name.startsWith("Buffer"));
    expect(buffers).toHaveLength(2);
    const types = buffers.map((c) => w.mappings.find((m) => m.categoryId === c.id)?.costTypeNumber);
    expect(types.every((t) => typeof t === "string" && t.startsWith("X"))).toBe(true);
  });
});

describe("ids for lines without a number", () => {
  it("keeps names that differ only in æ, ø or å apart", () => {
    const base = syntheticSheet(SYNTHETIC_PROJECTS[0] as (typeof SYNTHETIC_PROJECTS)[number]);
    const at = base.rows.findIndex((r) => r[1]?.kind === "string" && r[1].text === "23 - Bonus");
    const extra = (label: string): Sheet["rows"][number] => [
      undefined,
      { kind: "string", text: label },
      undefined,
      { kind: "number", text: "1000" },
    ];
    const rows = [...base.rows.slice(0, at + 1), extra("Øl"), extra("Æl"), ...base.rows.slice(at + 1)];
    const w = buildProject({ file: "f.xlsx", project: parseBudgetark({ ...base, rows }) }, "2026-11-26T10:00:00.000Z");
    const ids = w.categories.filter((c) => c.name === "Øl" || c.name === "Æl").map((c) => c.id);
    expect(ids).toEqual(["x-oel", "x-ael"]);
  });
});

describe("importing while the demo runs", () => {
  it("reads one upload at a time and turns away more than a few waiting", async () => {
    const demo = syntheticDemo(() => new Date("2026-11-26T10:00:00.000Z"));
    const calls = Array.from({ length: 6 }, () => demo.imports.preview("x.xlsx", new Uint8Array([1, 2, 3])));
    const settled = await Promise.allSettled(calls);
    expect(settled.map((r) => r.status)).toEqual(["fulfilled", "fulfilled", "fulfilled", "fulfilled", "rejected", "rejected"]);
    expect((settled[4] as PromiseRejectedResult).reason).toBeInstanceOf(ImportBusyError);
    // Once they're read, there's room again.
    await expect(demo.imports.preview("y.xlsx", new Uint8Array([1]))).resolves.toMatchObject({
      status: { kind: "rejected", reason: "unreadable" },
    });
  });
});
