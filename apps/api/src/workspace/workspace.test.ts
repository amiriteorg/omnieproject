import {
  type CellValue,
  EXAMPLE_PROJECT,
  findBudgetark,
  openWorkbook,
  type Sheet,
  SYNTHETIC_PROJECTS,
  syntheticSheet,
  writeXlsx,
} from "@omnie/budgetark";
import {
  AnalysisJson,
  ChangeOrderListJson,
  CloseJson,
  EntriesJson,
  ImportCommitJson,
  ImportPreviewJson,
  ImportsJson,
  IntegrationsJson,
  PortfolioJson,
  ProjectWorkspaceJson,
  WorkspaceInfoJson,
} from "@omnie/contracts";
import { createDemo, loadSheets, syntheticDemo } from "@omnie/demo";
import { add, amountString, money, subtract, sum } from "@omnie/finance";
import { describe, expect, it } from "vitest";
import type { z } from "zod";
import { createApp } from "../app.ts";
import { demoWorkspace } from "../demo.ts";
import { InMemoryProjects } from "../repository.ts";

// The workspace API on the synthetic demo organization, through the real Connect client and the stand-in
// Connect. Every response is checked against the contract.

async function setup() {
  const demo = syntheticDemo(() => new Date("2026-11-26T10:00:00.000Z"));
  const workspace = await demoWorkspace(demo);
  const app = createApp({ projects: new InMemoryProjects([]), workspace });
  const get = async <S extends z.ZodType>(path: string, schema: S): Promise<z.infer<S>> => {
    const res = await app.request(path);
    expect(res.status, path).toBe(200);
    const parsed = schema.safeParse(await res.json());
    if (!parsed.success) throw new Error(`${path}: ${JSON.stringify(parsed.error.issues.slice(0, 3))}`);
    return parsed.data;
  };
  const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    app.request(path, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
  const info = await get("/v1/workspace", WorkspaceInfoJson);
  return { demo, app, get, post, info };
}

const known = <T>(f: { known: true; value: T } | { known: false }): T => {
  if (!f.known) throw new Error("expected a known figure");
  return f.value;
};

describe("workspace API", () => {
  // Every endpoint in every period: on a busy machine that takes longer than the runners' 5 s default.
  it("answers every endpoint in every period within the contract", async () => {
    const { get, info } = await setup();
    expect(info.source).toEqual({ kind: "synthetic", files: 10, projects: 10 });
    expect(info.periods).toContain(info.defaultPeriod);
    for (const period of info.periods) {
      await get(`/v1/portfolio?period=${period}`, PortfolioJson);
      await get(`/v1/close?period=${period}`, CloseJson);
    }
    const portfolio = await get("/v1/portfolio", PortfolioJson);
    for (const p of portfolio.projects) {
      for (const period of [info.periods[0], info.defaultPeriod, info.periods.at(-1)]) {
        await get(`/v1/projects/${p.id}/workspace?period=${period}`, ProjectWorkspaceJson);
        await get(`/v1/projects/${p.id}/entries?period=${period}`, EntriesJson);
      }
    }
    await get("/v1/analysis", AnalysisJson);
    await get("/v1/integrations", IntegrationsJson);
    await get("/v1/change-orders", ChangeOrderListJson);
  }, 30_000);

  it("adds the portfolio up from its projects, and bridges each project from sold DB to forecast DB", async () => {
    const { get, info } = await setup();
    const p = await get(`/v1/portfolio?period=${info.defaultPeriod}`, PortfolioJson);
    const dbs = p.projects.map((r) => money(known(r.figures.forecast).db.amount));
    expect(known(p.totals.forecastDb).amount).toBe(amountString(sum(dbs, dbs[0] ?? money("0"))));
    for (const r of p.projects) {
      const w = await get(`/v1/projects/${r.id}/workspace?period=${info.defaultPeriod}`, ProjectWorkspaceJson);
      const b = known(w.bridge);
      const end = b.steps.reduce((acc, s) => add(acc, money(s.amount.amount)), money(b.start.amount));
      expect(amountString(end), r.id).toBe(b.end.amount);
      expect(b.end.amount).toBe(known(w.figures.forecast).db.amount);
      // EAC is the categories' EACs plus any unmapped booked cost.
      const eacs = w.categories.map((c) => money(known(c.eac).amount));
      const unmapped = w.unmapped.map((u) => money(u.booked.amount));
      expect(amountString(sum([...eacs, ...unmapped], money("0")))).toBe(known(w.figures.eac).amount);
    }
  });

  it("compares each project with what it was sold for, and says when the approved budget stands in", async () => {
    const { get, info } = await setup();
    const p = await get(`/v1/portfolio?period=${info.defaultPeriod}`, PortfolioJson);
    // Synthetic 804, 809 and 810 have a sales calculation (Budget SALG); the others don't.
    expect(p.counts.withSales).toBe(3);
    for (const r of p.projects) {
      const v = known(r.figures.salesVariance);
      const f = known(r.figures.forecast);
      expect(v.db.amount, r.number).toBe(amountString(subtract(money(f.db.amount), money(r.figures.sold.db.amount))));
      // Without one, the signed contract and the approved budget's cost stand in.
      if (r.figures.sold.fromBudget) expect(r.figures.sold.cost.amount, r.number).toBe(r.figures.budget.cost.amount);
    }
    expect(p.projects.find((r) => r.number === "809")?.figures.sold.fromBudget).toBe(false);
    // The total covers only projects with a sales calculation.
    const sum = p.projects
      .filter((r) => !r.figures.sold.fromBudget)
      .reduce((s, r) => add(s, money(known(r.figures.salesVariance).db.amount)), money("0"));
    expect(known(p.totals.salesDbVariance).amount).toBe(amountString(sum));
  });

  it("shows source figures as unknown, never zero, while e-conomic can't be reached", async () => {
    const { get, post, info } = await setup();
    expect((await post("/v1/demo/source", { online: false })).status).toBe(200);
    const p = await get(`/v1/portfolio?period=${info.defaultPeriod}`, PortfolioJson);
    expect(p.source.status).toBe("unavailable");
    for (const r of p.projects) {
      expect(r.figures.booked).toEqual({ known: false, reason: "source-unavailable" });
      expect(r.figures.eac).toEqual({ known: false, reason: "source-unavailable" });
      expect(r.issues.map((i) => i.code)).toContain("source-unavailable");
    }
    expect(p.totals.forecastDb).toEqual({ known: false, reason: "incomplete" });
    expect(p.totals.missing).toHaveLength(p.projects.length);
    const entries = await get(`/v1/projects/p807/entries?period=${info.defaultPeriod}`, EntriesJson);
    expect(entries.source.status).toBe("unavailable");
    expect(entries.items).toEqual([]);
    expect((await get("/v1/integrations", IntegrationsJson)).sourceProjects.known).toBe(false);
    // Contract figures don't come from the source and stay known.
    expect(p.projects[0]?.figures.approvedRevenue.amount).not.toBe("0");
  });

  it("decides a change order only with a rationale and the current version, and records it", async () => {
    const { get, post, info } = await setup();
    const before = await get(`/v1/projects/p805/workspace?period=${info.defaultPeriod}`, ProjectWorkspaceJson);
    const pending = before.changeOrders.find((c) => c.status === "submitted");
    if (!pending) throw new Error("synthetic project 805 has an unsigned change");
    expect(before.issues.map((i) => i.code)).toContain("pending-changes");
    // The imported budget leaves the unsigned change out, as the contract does (FIN-007).
    expect(before.issues.map((i) => i.code)).not.toContain("budget-revenue-not-approved");
    expect(before.figures.budget.revenue.amount).toBe(before.figures.approvedRevenue.amount);
    const path = `/v1/projects/p805/change-orders/${pending.id}/transition`;

    expect((await post(path, { to: "approved", expectedVersion: 1, rationale: null, period: info.defaultPeriod })).status).toBe(422);
    expect((await post(path, { to: "approved", expectedVersion: 7, rationale: "Signed", period: info.defaultPeriod })).status).toBe(409);
    const ok = await post(path, {
      to: "approved",
      expectedVersion: 1,
      rationale: "Signed by the client 2026-09-12",
      period: info.defaultPeriod,
    });
    expect(ok.status).toBe(200);
    expect((await post(path, { to: "rejected", expectedVersion: 2, rationale: "No", period: info.defaultPeriod })).status).toBe(409);

    const after = await get(`/v1/projects/p805/workspace?period=${info.defaultPeriod}`, ProjectWorkspaceJson);
    expect(after.figures.approvedRevenue.amount).toBe(
      amountString(add(money(before.figures.approvedRevenue.amount), money(pending.revenue.amount))),
    );
    expect(after.issues.map((i) => i.code)).not.toContain("pending-changes");
    expect(after.history[0]).toMatchObject({ actor: "demo-user", action: "change-order-moved", details: { to: "approved" } });
  });

  it("saves a forecast as a draft, approves it with a rationale, and then keeps it", async () => {
    const { get, post, info } = await setup();
    const period = info.defaultPeriod;
    const w = await get(`/v1/projects/p807/workspace?period=${period}`, ProjectWorkspaceJson);
    expect(w.forecast.status).toBe("auto");
    expect(w.forecast.seq).toBeNull();
    const lines = w.forecast.lines.map((l) => ({
      categoryId: l.categoryId,
      incurredUnbooked: l.categoryId === "c2" ? "12500" : "0",
      openCommitments: l.categoryId === "c3" ? "40000" : "0",
      uncommittedRemaining: l.uncommittedRemaining.amount,
    }));
    const path = "/v1/projects/p807/forecasts";
    const save = (extra: Record<string, unknown>) =>
      Promise.resolve(post(path, { period, lines, note: "", approve: false, rationale: null, basedOn: null, ...extra })).then(
        (r) => r.status,
      );

    expect(await save({})).toBe(201);
    const draft = await get(`/v1/projects/p807/workspace?period=${period}`, ProjectWorkspaceJson);
    expect(draft.forecast.status).toBe("draft");
    expect(known(draft.figures.eac).amount).toBe(amountString(add(money(known(w.figures.eac).amount), money("52500"))));
    const basedOn = draft.forecast.seq;
    // A page that still shows the proposal can't overwrite the draft someone saved meanwhile (FIN-013).
    expect(await save({ basedOn: null })).toBe(409);

    expect(await save({ basedOn, approve: true, rationale: "" })).toBe(422);
    expect(await save({ basedOn, lines: lines.slice(1) })).toBe(400);
    expect(await save({ basedOn, lines: lines.map((l, i) => (i === 0 ? { ...l, openCommitments: "-1" } : l)) })).toBe(400);
    expect(await save({ basedOn, note: "Reviewed on site", approve: true, rationale: "Agreed with the PM" })).toBe(201);

    const approved = await get(`/v1/projects/p807/workspace?period=${period}`, ProjectWorkspaceJson);
    expect(approved.forecast.status).toBe("approved");
    expect(approved.forecast.approval?.rationale).toBe("Agreed with the PM");
    expect(approved.issues.map((i) => i.code)).not.toContain("forecast-missing");
    expect(await save({ basedOn: approved.forecast.seq })).toBe(409);
    // Version numbers only grow: replacing a draft never reuses one.
    const ids = approved.forecast.versions.map((v) => v.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("approves a close only when every project has an approved forecast, both sign-offs after it and no errors", async () => {
    const { get, post, info } = await setup();
    const period = info.defaultPeriod;
    const close = await get(`/v1/close?period=${period}`, CloseJson);
    expect(close.ready).toBe(false);
    expect((await post(`/v1/close/${period}/approve`, { rationale: "Month done" })).status).toBe(409);
    const first = close.projects[0];
    if (!first) throw new Error("expected projects in the close");
    // A sign-off confirms an approved forecast, so it can't come first.
    expect((await post(`/v1/close/${period}/sign-off`, { projectId: first.id, role: "pm" })).status).toBe(409);
    for (const p of close.projects) {
      const w = await get(`/v1/projects/${p.id}/workspace?period=${period}`, ProjectWorkspaceJson);
      const lines = w.forecast.lines.map((l) => ({
        categoryId: l.categoryId,
        incurredUnbooked: l.incurredUnbooked.amount,
        openCommitments: l.openCommitments.amount,
        uncommittedRemaining: l.uncommittedRemaining.amount,
      }));
      const body = { period, lines, note: "", approve: true, rationale: "OK", basedOn: w.forecast.seq };
      expect((await post(`/v1/projects/${p.id}/forecasts`, body)).status).toBe(201);
      for (const role of ["pm", "finance"])
        expect((await post(`/v1/close/${period}/sign-off`, { projectId: p.id, role })).status).toBe(200);
    }
    expect((await get(`/v1/close?period=${period}`, CloseJson)).ready).toBe(true);

    // With the source down every project has an error, so the close can't be approved.
    await post("/v1/demo/source", { online: false });
    expect((await get(`/v1/close?period=${period}`, CloseJson)).ready).toBe(false);
    expect((await post(`/v1/close/${period}/approve`, { rationale: "Month done" })).status).toBe(409);
    await post("/v1/demo/source", { online: true });

    expect((await post(`/v1/close/${period}/approve`, { rationale: "Month done" })).status).toBe(200);
    const approved = await get(`/v1/close?period=${period}`, CloseJson);
    expect(approved.approval?.rationale).toBe("Month done");
    expect((await post(`/v1/close/${period}/approve`, { rationale: "Again" })).status).toBe(409);
    // The approved close keeps the projects it covered, whatever the source says later.
    await post("/v1/demo/source", { online: false });
    const later = await get(`/v1/close?period=${period}`, CloseJson);
    expect(later.projects.map((p) => p.id)).toEqual(approved.projects.map((p) => p.id));
  });

  it("keeps phases, the close and the analysis honest while the source is down", async () => {
    const { get, post, info } = await setup();
    const before = await get(`/v1/close?period=${info.defaultPeriod}`, CloseJson);
    await post("/v1/demo/source", { online: false });
    const p = await get(`/v1/portfolio?period=${info.defaultPeriod}`, PortfolioJson);
    expect(p.projects.filter((r) => r.phase !== "solgt").every((r) => r.phase === null)).toBe(true);
    // Nothing drops out of the close for being unreadable, and the close can't be approved meanwhile.
    const during = await get(`/v1/close?period=${info.defaultPeriod}`, CloseJson);
    expect(during.projects.map((x) => x.id)).toEqual(expect.arrayContaining(before.projects.map((x) => x.id)));
    expect(during.ready).toBe(false);
    expect((await get("/v1/analysis", AnalysisJson)).source.status).toBe("unavailable");
    const entries = await get(`/v1/projects/p807/entries?period=${info.defaultPeriod}`, EntriesJson);
    expect(entries.total).toEqual({ known: false, reason: "source-unavailable" });
  });

  it("refuses writes that a cross-site page could send, and parameters it doesn't support", async () => {
    const { app, post } = await setup();
    const form = await app.request("/v1/demo/reset", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: "",
    });
    expect(form.status).toBe(415);
    const foreign = await post("/v1/demo/reset", {}, { Origin: "https://evil.example", Host: "localhost:8080" });
    expect(foreign.status).toBe(403);
    expect((await app.request("/v1/portfolio?period=2026-13")).status).toBe(400);
    expect((await app.request("/v1/portfolio?sort=db")).status).toBe(400);
    expect((await app.request("/v1/projects/nope/workspace")).status).toBe(404);
  });

  it("resets the demo to the imported data", async () => {
    const { get, post, info } = await setup();
    const period = info.defaultPeriod;
    const w = await get(`/v1/projects/p807/workspace?period=${period}`, ProjectWorkspaceJson);
    const lines = w.forecast.lines.map((l) => ({
      categoryId: l.categoryId,
      incurredUnbooked: "0",
      openCommitments: "0",
      uncommittedRemaining: "0",
    }));
    await post("/v1/projects/p807/forecasts", { period, lines, note: "", approve: false, rationale: null, basedOn: null });
    await post("/v1/demo/source", { online: false });
    expect((await post("/v1/demo/reset", {})).status).toBe(200);
    expect((await get(`/v1/projects/p807/workspace?period=${period}`, ProjectWorkspaceJson)).forecast.status).toBe("auto");
    expect((await get("/v1/workspace", WorkspaceInfoJson)).demo.sourceOnline).toBe(true);
  });
});

describe("workspace API on edited sheets", () => {
  async function appFor(edit: (sheet: Sheet) => Sheet, index = 4) {
    const spec = SYNTHETIC_PROJECTS[index] as (typeof SYNTHETIC_PROJECTS)[number];
    const loaded = loadSheets([{ file: "x.xlsx", sheet: edit(syntheticSheet(spec)) }]);
    const demo = createDemo({ kind: "synthetic", loaded, name: "Test", now: () => new Date("2026-11-26T10:00:00.000Z") });
    const app = createApp({ projects: new InMemoryProjects([]), workspace: await demoWorkspace(demo) });
    return { app, id: `p${spec.number}`, period: "2026-11" };
  }
  const json = async <S extends z.ZodType>(r: Response | Promise<Response>, schema: S) => schema.parse(await (await r).json());

  it("counts the actuals of a line without a number once, in its own category", async () => {
    const { app, id, period } = await appFor((sheet) => ({
      ...sheet,
      rows: sheet.rows.map((r) =>
        r[1]?.kind === "string" && r[1].text === "7 - Affald"
          ? r.map((v, i) => (i === 1 ? { kind: "string" as const, text: "Affald" } : v))
          : r,
      ),
    }));
    const w = await json(app.request(`/v1/projects/${id}/workspace?period=${period}`), ProjectWorkspaceJson);
    expect(w.unmapped).toEqual([]);
    const affald = w.categories.find((c) => c.name === "Affald");
    expect(affald?.booked.known && affald.booked.value.amount).not.toBe("0");
    const eacs = w.categories.map((c) => money(known(c.eac).amount));
    expect(amountString(sum(eacs, money("0")))).toBe(known(w.figures.eac).amount);
  });

  it("holds unsigned regulation as undecided until someone approves it into the forecast", async () => {
    const { app, id, period } = await appFor(
      (sheet) => ({
        ...sheet,
        rows: sheet.rows.map((r) =>
          r[1]?.kind === "string" && r[1].text.startsWith("Aftaleseddel Nr. 01")
            ? r.map((v, i) => (i === 1 ? { kind: "string" as const, text: "Aftaleseddel Nr. 01 Radiator (ikke underskrevet)" } : v))
            : r,
        ),
      }),
      6,
    );
    const before = await json(app.request(`/v1/projects/${id}/workspace?period=${period}`), ProjectWorkspaceJson);
    const proposed = before.assumptions.find((a) => a.status === "proposed");
    if (!proposed) throw new Error("expected a proposed assumption");
    expect(before.figures.pendingRevenue.amount).toBe(proposed.revenue.amount);
    expect(before.issues.map((i) => i.code)).toContain("pending-changes");

    const decide = (body: unknown) =>
      app.request(`/v1/projects/${id}/assumptions/${proposed.id}/decide`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...(body as object), period }),
      });
    expect((await decide({ to: "approved", expectedVersion: 1, rationale: "" })).status).toBe(400);
    expect((await decide({ to: "approved", expectedVersion: 9, rationale: "Signed" })).status).toBe(409);
    expect((await decide({ to: "approved", expectedVersion: 1, rationale: "Signed by the client" })).status).toBe(200);
    expect((await decide({ to: "rejected", expectedVersion: 2, rationale: "No" })).status).toBe(409);

    const after = await json(app.request(`/v1/projects/${id}/workspace?period=${period}`), ProjectWorkspaceJson);
    expect(after.figures.pendingRevenue.amount).toBe("0");
    const revenue = (x: typeof before) => money(known(x.figures.forecast).revenue.amount);
    expect(amountString(subtract(revenue(after), revenue(before)))).toBe(proposed.revenue.amount);
  });

  it("doesn't call a project overbilled that has invoiced exactly its contract plus regulation", async () => {
    const { get, info } = await setup();
    const p = await get(`/v1/portfolio?period=${info.defaultPeriod}`, PortfolioJson);
    for (const r of p.projects.filter((x) => x.phase === "afsluttet")) {
      expect(known(r.figures.uninvoiced).overbilled, r.number).toBe(false);
      expect(
        r.issues.map((i) => i.code),
        r.number,
      ).not.toContain("overbilled");
    }
  });
});

describe("decisions and the sale over time", () => {
  it("applies a decision from its period on, and refuses one that would change an approved period", async () => {
    const { get, post, info } = await setup();
    const periods = info.periods;
    const later = info.defaultPeriod;
    const earlier = periods[periods.indexOf(later) - 1] as string;
    const ws = (period: string) => get(`/v1/projects/p805/workspace?period=${period}`, ProjectWorkspaceJson);
    const pending = (await ws(later)).changeOrders.find((c) => c.status === "submitted");
    if (!pending) throw new Error("expected an undecided change");
    const before = (await ws(earlier)).figures.approvedRevenue.amount;
    const path = `/v1/projects/p805/change-orders/${pending.id}/transition`;
    expect((await post(path, { to: "approved", expectedVersion: 1, rationale: "Signed", period: later })).status).toBe(200);
    // The month before still shows it undecided; from the decision's month on it is contract value.
    expect((await ws(earlier)).figures.approvedRevenue.amount).toBe(before);
    expect((await ws(earlier)).changeOrders.find((c) => c.id === pending.id)?.status).toBe("submitted");
    expect((await ws(later)).changeOrders.find((c) => c.id === pending.id)?.status).toBe("approved");
  });

  it("refuses a decision that would change a period whose forecast is approved", async () => {
    const { get, post, info } = await setup();
    const at = info.defaultPeriod;
    const w = await get(`/v1/projects/p805/workspace?period=${at}`, ProjectWorkspaceJson);
    const pending = w.changeOrders.find((c) => c.status === "submitted");
    if (!pending) throw new Error("expected an undecided change");
    const lines = w.forecast.lines.map((l) => ({
      categoryId: l.categoryId,
      incurredUnbooked: l.incurredUnbooked.amount,
      openCommitments: l.openCommitments.amount,
      uncommittedRemaining: l.uncommittedRemaining.amount,
    }));
    const approve = { period: at, lines, note: "", approve: true, rationale: "OK", basedOn: w.forecast.seq };
    expect((await post("/v1/projects/p805/forecasts", approve)).status).toBe(201);
    const decide = { to: "approved", expectedVersion: pending.version, rationale: "Signed", period: at };
    expect((await post(`/v1/projects/p805/change-orders/${pending.id}/transition`, decide)).status).toBe(409);
  });

  it("starts the bridge at the sale and keeps the gap to the signed contract apart from approved changes", async () => {
    const { get, info } = await setup();
    const w = await get(`/v1/projects/p804/workspace?period=${info.defaultPeriod}`, ProjectWorkspaceJson);
    expect(w.figures.sold.fromBudget).toBe(false);
    expect(w.figures.sold.revenue.amount).toBe("232000");
    const steps = known(w.bridge).steps;
    expect(steps.find((s) => s.step === "contract")?.amount.amount).toBe("6000");
    // Without a sales calculation the bridge starts at the signed contract, and approved tillæg show as changes.
    const plain = await get(`/v1/projects/p801/workspace?period=${info.defaultPeriod}`, ProjectWorkspaceJson);
    expect(known(plain.bridge).steps.find((s) => s.step === "scope-revenue")?.amount.amount).toBe("38500");
    // A finished project with a sales calculation is compared with its sale in the analysis.
    const a = await get("/v1/analysis", AnalysisJson);
    const sold = a.projects.find((p) => p.number === "804")?.sales;
    if (!sold) throw new Error("expected 804 compared with its sale");
    expect(sold.cost.amount).not.toBe(a.projects.find((p) => p.number === "804")?.originalCost.amount);
    expect(a.totals.sales?.projects).toBe(1);
    const steel = a.categories.find((c) => c.number === "2")?.sales;
    expect(steel?.projects).toBe(1);
  });
});

describe("importing sheets", () => {
  const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  const upload = (
    app: Awaited<ReturnType<typeof setup>>["app"],
    bytes: Uint8Array,
    name = "upload.xlsx",
    headers: Record<string, string> = {},
  ) =>
    app.request(`/v1/imports?name=${encodeURIComponent(name)}`, {
      method: "POST",
      headers: { "Content-Type": XLSX, ...headers },
      body: bytes,
    });
  const preview = async (res: Response | Promise<Response>) => {
    const r = await res;
    expect(r.status).toBe(201);
    return ImportPreviewJson.parse(await r.json());
  };
  const edited = (n: number, edit: (rows: (CellValue | undefined)[][]) => void) => {
    const sheet = syntheticSheet(SYNTHETIC_PROJECTS[n] as (typeof SYNTHETIC_PROJECTS)[number]);
    const rows = sheet.rows.map((r) => Array.from(r));
    edit(rows);
    return writeXlsx([{ ...sheet, rows }]);
  };
  const rowOf = (rows: (CellValue | undefined)[][], label: string) => rows.findIndex((r) => r[1]?.kind === "string" && r[1].text === label);

  it("lists the files the demo started with, and hands out an example sheet to try", async () => {
    const { app, get } = await setup();
    const list = await get("/v1/imports", ImportsJson);
    expect(list.enabled).toBe(true);
    expect(list.files).toHaveLength(SYNTHETIC_PROJECTS.length);
    expect(list.files.every((f) => f.origin === "startup" && f.project !== null)).toBe(true);
    const res = await app.request("/v1/import-example");
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe(XLSX);
    expect(res.headers.get("Content-Disposition")).toMatch(/^attachment; filename="811/);
    const found = await findBudgetark(await openWorkbook(new Uint8Array(await res.arrayBuffer())));
    expect(found.found && found.project.number).toBe(EXAMPLE_PROJECT.number);
  });

  it("previews a new project without changing anything, and adds it only when committed", async () => {
    const { app, get, post, info } = await setup();
    const p = await preview(upload(app, writeXlsx([syntheticSheet(EXAMPLE_PROJECT)]), "811 - AB Eksempelhaven.xlsx"));
    expect(p.status).toEqual({ kind: "new" });
    expect(p.file).toBe("811 - AB Eksempelhaven.xlsx");
    expect(p.project?.number).toBe("811");
    expect(p.layout?.columns.map((c) => c.role)).toEqual(["sold", "project", "adjustment", "revised", "toDate", "beforeStart"]);
    expect(p.checks?.totals.every((t) => t.ok)).toBe(true);
    expect(p.sheets).toEqual([{ name: "Forside", hidden: false, used: true, unreadable: false, problem: null }]);
    expect(p.diff).toBeNull();
    const before = await get(`/v1/portfolio?period=${info.defaultPeriod}`, PortfolioJson);
    expect(before.projects.map((x) => x.id)).not.toContain("p811");

    const done = await post(`/v1/imports/${p.id}/commit`, { expected: "new" });
    expect(done.status).toBe(200);
    expect(ImportCommitJson.parse(await done.json())).toEqual({ projectId: "p811", replaced: false });
    const after = await get(`/v1/portfolio?period=${info.defaultPeriod}`, PortfolioJson);
    expect(after.projects.map((x) => x.id)).toContain("p811");
    const ws = await get(`/v1/projects/p811/workspace?period=${info.defaultPeriod}`, ProjectWorkspaceJson);
    expect(ws.history[0]).toMatchObject({ action: "imported", actor: "demo-user" });
    const list = await get("/v1/imports", ImportsJson);
    expect(list.files[0]).toMatchObject({ origin: "upload", project: { id: "p811" }, replaced: false });
    // A preview is used once, and says it was.
    expect((await post(`/v1/imports/${p.id}/commit`, { expected: "new" })).status).toBe(409);
    expect((await get(`/v1/imports/${p.id}`, ImportPreviewJson)).status).toEqual({
      kind: "imported",
      project: { id: "p811", number: "811", name: "AB Eksempelhaven" },
      replaced: false,
    });
  });

  it("sees an unchanged sheet as such, and replaces a changed one only when told it replaces", async () => {
    const { app, get, post, info } = await setup();
    const same = await preview(upload(app, writeXlsx([syntheticSheet(SYNTHETIC_PROJECTS[0] as (typeof SYNTHETIC_PROJECTS)[number])])));
    expect(same.status).toMatchObject({ kind: "unchanged", project: { id: "p801" } });
    expect((await post(`/v1/imports/${same.id}/commit`, { expected: "replace" })).status).toBe(409);

    const bytes = edited(0, (rows) => {
      const r = rows[rowOf(rows, "2 -Stål")] as (CellValue | undefined)[];
      const v = r[3];
      r[3] = { kind: "number", text: String(Number(v?.kind === "number" ? v.text : 0) + 5000) };
    });
    const changed = await preview(upload(app, bytes));
    expect(changed.status).toEqual({ kind: "replace", project: { id: "p801", number: "801", name: "AB Solsikkehaven" }, decisions: 0 });
    expect(changed.diff?.lines[0]).toMatchObject({ label: "2 -Stål", column: "project" });
    expect(changed.diff?.totals).toEqual([]);
    const outdated = await post(`/v1/imports/${changed.id}/commit`, { expected: "new" });
    expect(outdated.status).toBe(409);
    expect(((await outdated.json()) as { error: { code: string } }).error.code).toBe("importOutdated");
    expect((await post(`/v1/imports/${changed.id}/commit`, { expected: "replace" })).status).toBe(200);
    const ws = await get(`/v1/projects/p801/workspace?period=${info.defaultPeriod}`, ProjectWorkspaceJson);
    // Newest first.
    expect(ws.history[0]).toMatchObject({ action: "reimported", actor: "demo-user" });
  });

  it("won't replace a project whose figures an approved close holds", async () => {
    const { app, demo, info } = await setup();
    await demo.store.approveClose(info.defaultPeriod, "Godkendt", ["p801"], { id: "finance", requestId: "t" });
    const bytes = edited(0, (rows) => {
      const r = rows[rowOf(rows, "2 -Stål")] as (CellValue | undefined)[];
      r[3] = { kind: "number", text: "1" };
    });
    const p = await preview(upload(app, bytes));
    expect(p.status).toMatchObject({ kind: "blocked", reason: "closed", project: { id: "p801" } });
  });

  it("says why a file can't be used, and refuses what isn't an upload", async () => {
    const { app, post } = await setup();
    const garbage = await preview(upload(app, new Uint8Array([1, 2, 3, 4])));
    expect(garbage.status).toEqual({ kind: "rejected", reason: "unreadable" });
    const other = await preview(upload(app, writeXlsx([{ name: "Faktura", rows: [[{ kind: "string", text: "Faktureringsskema" }]] }])));
    expect(other.status).toEqual({ kind: "rejected", reason: "not-budgetark" });
    expect(other.problem).toEqual({ code: "no-header", params: {} });
    const swapped = edited(2, (rows) => {
      const h = rows[1] as (CellValue | undefined)[];
      [h[12], h[13]] = [h[13], h[12]];
    });
    const broken = await preview(upload(app, swapped));
    expect(broken.status).toEqual({ kind: "rejected", reason: "import-errors" });
    expect(broken.issues.map((i) => i.code)).toContain("month-order");
    expect((await post(`/v1/imports/${broken.id}/commit`, { expected: "new" })).status).toBe(409);

    expect((await app.request("/v1/imports", { method: "POST", headers: { "Content-Type": "text/plain" }, body: "x" })).status).toBe(415);
    expect((await post("/v1/imports", {})).status).toBe(415);
    expect((await upload(app, new Uint8Array([1]), "x.xlsx", { Origin: "https://evil.example" })).status).toBe(403);
    expect((await upload(app, new Uint8Array(20 * 1024 * 1024 + 1))).status).toBe(413);
    expect((await post("/v1/imports/nope/commit", { expected: "new" })).status).toBe(404);
    expect((await app.request("/v1/imports/nope")).status).toBe(404);
  });

  it("lets only one of two commits at once through", async () => {
    const { app, post } = await setup();
    const bytes = writeXlsx([syntheticSheet(EXAMPLE_PROJECT)]);
    const one = await preview(upload(app, bytes));
    const both = await Promise.all([
      post(`/v1/imports/${one.id}/commit`, { expected: "new" }),
      post(`/v1/imports/${one.id}/commit`, { expected: "new" }),
    ]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    const refused = both.find((r) => r.status === 409);
    if (!refused) throw new Error("expected a refused commit");
    expect(((await refused.json()) as { error: { code: string } }).error.code).toBe("importInProgress");
    // Two previews of the same new project: the second must not silently replace the first.
    const { app: app2, post: post2 } = await setup();
    const a = await preview(upload(app2, bytes));
    const b = await preview(upload(app2, bytes));
    const two = await Promise.all([
      post2(`/v1/imports/${a.id}/commit`, { expected: "new" }),
      post2(`/v1/imports/${b.id}/commit`, { expected: "new" }),
    ]);
    expect(two.map((r) => r.status).sort()).toEqual([200, 409]);
  });

  it("counts only the decisions a replace would undo, and links a start-up file only while it's in use", async () => {
    const { app, get, post, info } = await setup();
    const ws = await get(`/v1/projects/p801/workspace?period=${info.defaultPeriod}`, ProjectWorkspaceJson);
    const lines = ws.forecast.lines.map((l) => ({
      categoryId: l.categoryId,
      incurredUnbooked: l.incurredUnbooked.amount,
      openCommitments: l.openCommitments.amount,
      uncommittedRemaining: l.uncommittedRemaining.amount,
    }));
    const draft = (basedOn: number | null) =>
      post("/v1/projects/p801/forecasts", { period: info.defaultPeriod, lines, note: "", approve: false, rationale: null, basedOn });
    expect((await draft(null)).status).toBe(201);
    const edit = (add: number) =>
      edited(0, (rows) => {
        const r = rows[rowOf(rows, "2 -Stål")] as (CellValue | undefined)[];
        const v = r[3];
        r[3] = { kind: "number", text: String(Number(v?.kind === "number" ? v.text : 0) + add) };
      });
    const first = await preview(upload(app, edit(1000), "syntetisk-01.xlsx"));
    expect(first.status).toMatchObject({ kind: "replace", decisions: 1 });
    expect((await post(`/v1/imports/${first.id}/commit`, { expected: "replace" })).status).toBe(200);
    const second = await preview(upload(app, edit(2000), "syntetisk-01.xlsx"));
    expect(second.status).toMatchObject({ kind: "replace", decisions: 0 });
    const files = (await get("/v1/imports", ImportsJson)).files.filter((f) => f.file === "syntetisk-01.xlsx");
    expect(files.map((f) => [f.origin, f.project?.id ?? null])).toEqual([
      ["upload", "p801"],
      ["startup", null],
    ]);
  });

  it("keeps only a display name for the file", async () => {
    const { app } = await setup();
    const p = await preview(upload(app, new Uint8Array([1]), "../../etc/\u0000passwd.xlsx"));
    expect(p.file).toBe("passwd.xlsx");
  });

  it("forgets imports when the demo is reset", async () => {
    const { app, get, post, info } = await setup();
    const p = await preview(upload(app, writeXlsx([syntheticSheet(EXAMPLE_PROJECT)])));
    await post(`/v1/imports/${p.id}/commit`, { expected: "new" });
    expect((await post("/v1/demo/reset", {})).status).toBe(200);
    const portfolio = await get(`/v1/portfolio?period=${info.defaultPeriod}`, PortfolioJson);
    expect(portfolio.projects.map((x) => x.id)).not.toContain("p811");
    expect((await get("/v1/imports", ImportsJson)).files.every((f) => f.origin === "startup")).toBe(true);
  });
});
