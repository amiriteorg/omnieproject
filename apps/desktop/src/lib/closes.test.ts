import { createHmac } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  closablePeriods,
  comparable,
  compare,
  defaultPeriod,
  ECONOMIC_AWAY,
  fingerprint,
  fingerprintValues,
  knowsCalculation,
  lastDay,
  lineHash,
  makeClose,
  resultFor,
  sameFingerprint,
  snapshot,
} from "./close-make.ts";
import { fingerprintText, newFingerprintKey, webSigner } from "./close-sign.ts";
import {
  addMonths,
  CALCULATION,
  canClose,
  lastClose,
  laterUnreadable,
  MONTHS_READ,
  monthsRead,
  newestOf,
  readMonths,
  worsened,
} from "./closes.ts";
import type {
  Close,
  ClosedProject,
  Commitment,
  CostLine,
  EconomicProject,
  Figure,
  Plan,
  Portfolio,
  ProjectRow,
  SheetValue,
} from "./ipc.ts";

// Invented projects and figures only.

const a = (amount: string): SheetValue => ({ state: "amount", amount });
const cents = (v: SheetValue) => (v.state === "amount" ? Math.round(Number(v.amount) * 100) : 0);

function line(number: string, name: string, budget: string, toDate: string, sheetBudget?: string): CostLine {
  const left = a(String((cents(a(budget)) - cents(a(toDate))) / 100));
  return {
    number,
    name,
    labour: false,
    figures: { budget: a(budget), toDate: a(toDate), left, ...(sheetBudget === undefined ? {} : { sheetBudget: a(sheetBudget) }) },
  };
}

/** A plan whose total row is its lines' sum. */
function plan(revenue: string | null, ...lines: CostLine[]): Plan {
  const sum = (pick: (l: CostLine) => SheetValue) => a(String(lines.reduce((n, l) => n + cents(pick(l)), 0) / 100));
  return {
    number: "036",
    name: "Eksempelvej 1",
    file: "036.xlsx",
    revenue,
    costBudgetProject: null,
    unsigned: { count: 0, revenue: null },
    costToDate: null,
    needsAttention: false,
    problems: [],
    moreProblems: 0,
    finances: {
      groups: [{ kind: "sheet", label: null, lines, total: { budget: sum((l) => l.figures.budget), toDate: blank, left: blank } }],
      total: { budget: sum((l) => l.figures.budget), toDate: sum((l) => l.figures.toDate), left: blank },
      moreLines: 0,
      beforeStart: { cost: blank, revenue: blank },
      months: [],
      moreMonths: 0,
      leftOut: false,
      monthProblem: false,
      unlabelledFigures: false,
    },
  };
}
const blank: SheetValue = { state: "blank" };

const economic = {
  connectionId: "e-1",
  connectionName: "Eksempel A/S",
  sourceProjectId: "36",
  number: "36",
  name: "x",
  closed: false,
  byNumber: true,
};

function row(p: Plan | null, more: Partial<Record<keyof ProjectRow, unknown>> = {}): ProjectRow {
  return {
    key: "plan:036",
    number: "036",
    name: "Eksempelvej 1",
    plan: p,
    economic: null,
    status: "on-track",
    costToDate: { state: "known", amount: "300", source: "budgetark" } satisfies Figure,
    commitments: [],
    ...more,
  } as unknown as ProjectRow;
}

const ordered = (id: string, amount: string, onLine: CostLine | null = null): Commitment => ({
  id,
  description: "Glas, Eksempel Glas ApS",
  amount,
  line: onLine === null ? null : { number: onLine.number, name: onLine.name },
  month: null,
});

// Line A has spent 50 of 100; line B 250 of 200. Hvor ender vi?: 100 + 250 = 350, against a revenue of 500: 150, 30,0 %.
const A = line("1", "Glas", "100", "50");
const B = line("2", "Stål", "200", "250");

describe("the months a close is made for", () => {
  // The review of #50: a close keeps the figures as they stand now, so a month long past can't be closed (its figures would be
  // today's, under its name): only the month just ended, the default, and this one.
  it("is the month just ended unless this one is chosen, and no other", () => {
    const now = new Date("2026-12-15T12:00:00+01:00");
    expect(defaultPeriod(now)).toBe("2026-11");
    expect(closablePeriods(now)).toEqual(["2026-12", "2026-11"]);
    expect(closablePeriods(new Date("2027-01-20T12:00:00+01:00"))).toEqual(["2027-01", "2026-12"]);
    // In January the month just ended is last year's December; on the 1st at 00:30 in Copenhagen it is already the new month.
    expect(defaultPeriod(new Date("2027-01-01T00:30:00+01:00"))).toBe("2026-12");
    expect(addMonths("2026-11", 2)).toBe("2027-01");
  });

  it("is read from e-conomic up to its last day", () => {
    expect(lastDay("2026-11")).toBe("2026-11-30");
    expect(lastDay("2028-02")).toBe("2028-02-29");
    expect(lastDay("2026-12")).toBe("2026-12-31");
  });
});

describe("lineHash", () => {
  // The second review of #50: fixed answers (FNV-1a 64 of the forecast's line key, worked out apart from this code), so a change to
  // forecast.ts lineKey, which would leave every close's lines unmatched, is caught here.
  it("gives the known answers", () => {
    expect(lineHash({ number: "14", name: "Glas" })).toBe("9ab166dd3dbb29ef");
    expect(lineHash({ number: null, name: "Montage altaner (Timeløn)" })).toBe("0ee00ae82c395100");
  });

  it("is 16 hex characters, the same for the same number and name, and another for another", () => {
    const glas = lineHash({ number: "14", name: "Glas" });
    expect(glas).toMatch(/^[0-9a-f]{16}$/);
    expect(lineHash({ number: "14", name: "Glas" })).toBe(glas);
    expect(lineHash({ number: "14", name: "Glas " })).not.toBe(glas);
    expect(lineHash({ number: null, name: "Glas" })).not.toBe(glas);
    // FNV-1a of nothing is its offset basis.
    expect(lineHash({ number: null, name: "" })).not.toBe("cbf29ce484222325");
  });
});

describe("the months read", () => {
  it("are this month and the 23 before it", () => {
    const months = monthsRead(new Date("2026-12-15T12:00:00+01:00"));
    expect(MONTHS_READ).toBe(24);
    expect(months).toHaveLength(24);
    expect(months[0]).toBe("2026-12");
    expect(months[1]).toBe("2026-11");
    expect(months.at(-1)).toBe("2025-01");
  });

  // The third review of #50: one month's file that can't be read hid every close. The others are kept, and that one is named.
  it("keep every month that can be read, and name each file that can't", () => {
    const close = (id: string, period: string) => ({
      id,
      period,
      madeAt: "2026-12-01T08:00:00Z",
      calculation: 1,
      restates: null,
      projects: [],
    });
    const got = readMonths(
      ["2026-12", "2026-11", "2026-10"],
      [
        { status: "fulfilled", value: { revision: 0, closes: [] } },
        { status: "fulfilled", value: { revision: 1, closes: [close("k1", "2026-11")] } },
        { status: "rejected", reason: "closes-unreadable" },
      ],
    );
    expect(got.closes.map((c) => c.id)).toEqual(["k1"]);
    expect(got.unreadable).toEqual(["closes-2026-10.json"]);
    expect([...got.revisions]).toEqual([
      ["2026-12", 0],
      ["2026-11", 1],
    ]);
  });
});

describe("a later month that can't be read", () => {
  // The fourth review of #50: with November's file unreadable, October's close was compared against as if it were the last.
  it("is the newest unreadable month later than the close compared against, or none", () => {
    const october = { id: "k1", period: "2026-10", madeAt: "2026-11-02T08:00:00Z", calculation: 1, restates: null, projects: [] };
    expect(laterUnreadable(october, ["closes-2026-11.json", "closes-2026-09.json"])).toBe("2026-11");
    expect(laterUnreadable(october, ["closes-2026-11.json", "closes-2026-12.json"])).toBe("2026-12");
    expect(laterUnreadable(october, ["closes-2026-09.json"])).toBeNull();
    expect(laterUnreadable(october, [])).toBeNull();
    expect(laterUnreadable(null, ["closes-2026-11.json"])).toBeNull();
  });
});

describe("snapshot", () => {
  // The review of #50: the status is worked out from e-conomic's cost to date (overview.rs), and with the budget kept it would
  // bound e-conomic's amount: a close doesn't keep it.
  it("keeps no status", () => {
    for (const status of ["over-budget", "on-track", "needs-attention"]) {
      const s = snapshot(row(plan("500", A, B), { status }));
      expect(Object.keys(s)).not.toContain("status");
      expect(JSON.stringify(s)).not.toContain(status);
    }
  });

  it("keeps Omnie's own figures: the forecast, the budget line by line and the edits, the revenue and what is on order", () => {
    const edited = line("1", "Glas", "100", "50", "80");
    const s = snapshot(
      row(plan("500", edited, B), { commitments: [ordered("c1", "10", edited), ordered("c2", "5"), ordered("c3", "2.5", edited)] }),
    );
    expect(s).toMatchObject({
      key: "plan:036",
      number: "036",
      // Line A ends at its budget, 100 (50 spent and 12,5 on order); B at 250; the floor 300 + 17,5 is below.
      expectedCost: { known: "350" },
      expectedResult: { known: "150" },
      ratio: { known: "30.0" },
      budget: { known: "300" },
      edited: { known: "20" },
      revenue: { known: "500" },
      ordered: { known: "17.5" },
      // Each line by its hash, and its budget exactly: all a later split needs, and small.
      lines: [
        [lineHash({ number: "1", name: "Glas" }), "100"],
        [lineHash({ number: "2", name: "Stål" }), "200"],
      ],
    });
    // What is on order, by line: each line once.
    expect(s.onOrder).toEqual([
      { line: lineHash({ number: "1", name: "Glas" }), amount: "12.5" },
      { line: null, amount: "5" },
    ]);
    // Nothing is kept of the row but these: no name, no e-conomic figure.
    expect(Object.keys(s).sort()).toEqual(
      ["budget", "edited", "expectedCost", "expectedResult", "key", "lines", "number", "onOrder", "ordered", "ratio", "revenue"].sort(),
    );
  });

  it("keeps a figure that can't be known as missing with why, never as 0 (FIN-011)", () => {
    for (const unknown of ["commitments-unreadable", "commitments-not-read"] as const) {
      const s = snapshot(row(plan("500", A, B), { commitments: { unknown } }));
      expect(s.ordered).toEqual({ missing: unknown });
      expect(s.expectedCost).toEqual({ missing: unknown });
      expect(s.expectedResult).toEqual({ missing: unknown });
      expect(s.ratio).toEqual({ missing: unknown });
    }
    const noRevenue = snapshot(row({ ...plan(null, A, B), revenueUnknown: "blank" }));
    expect(noRevenue.revenue).toEqual({ missing: "blank" });
    expect(noRevenue.expectedResult).toEqual({ missing: "incomplete" });
    const none = snapshot(row(null));
    for (const f of [none.expectedCost, none.expectedResult, none.ratio, none.budget, none.edited, none.revenue]) {
      expect(f).toEqual({ missing: "no-budgetark" });
    }
    const unread = snapshot(row(plan("500", { ...A, figures: { ...A.figures, budget: { state: "error" } } }, B)));
    expect(unread.budget).toEqual({ missing: "incomplete" });
    expect(unread.lines).toEqual([]);
  });

  it("keeps a project counted by its budget in Omnie, and sets it against what its Budgetark said before", () => {
    const own = (cost: string): Partial<ProjectRow> => ({
      budget: {
        revenue: { state: "known", amount: "500", source: "budget" },
        cost: { state: "known", amount: cost, source: "budget" },
      },
    });
    const booked = (amount: string) => ({ state: "known", amount, source: "economic" }) as Figure;
    const kept = snapshot(row(null, { ...own("350"), costToDate: booked("100"), economic }));
    expect(kept).toMatchObject({
      expectedCost: { known: "350" },
      expectedResult: { known: "150" },
      budget: { known: "350" },
      edited: { known: "0" },
      revenue: { known: "500" },
      lines: [],
    });
    // Over its budget, what is expected is e-conomic's figure: not kept, here either.
    const over = snapshot(row(null, { ...own("350"), costToDate: booked("400"), economic }));
    expect([over.expectedCost, over.budget]).toEqual([{ missing: "economic-figure" }, { known: "350" }]);
    const before = snapshot(row(plan("500", A, B)));
    const then = "known" in before.expectedCost ? Number(before.expectedCost.known) : 0;
    const c = compare({ ...before, economic: null }, row(null, own("350")));
    expect(then).toBeGreaterThan(0);
    expect(Number(c.costChange)).toBe(350 - then);
    expect(c.now.cost).toMatchObject({ amount: "350" });
    expect([c.budget, c.ordered, c.rest]).toEqual([null, null, null]);
  });

  it("doesn't keep the forecast where e-conomic's booked cost set it: that would keep e-conomic's amount (ADR-0002)", () => {
    const booked = (amount: string) => ({ state: "known", amount, source: "economic" }) as Figure;
    // Booked 400: the job ends at 400, e-conomic's figure.
    const raised = snapshot(row(plan("500", A, B), { costToDate: booked("400"), economic }));
    expect([raised.expectedCost, raised.expectedResult, raised.ratio]).toEqual([
      { missing: "economic-figure" },
      { missing: "economic-figure" },
      { missing: "economic-figure" },
    ]);
    // Nor as the floor of booked plus what is on order.
    const floor = snapshot(row(plan("500", A, B), { costToDate: booked("340"), economic, commitments: [ordered("c1", "20")] }));
    expect(floor.expectedCost).toEqual({ missing: "economic-figure" });
    // Booked 320, below the lines: the forecast is Omnie's own, and kept; e-conomic's figure isn't in it.
    const below = snapshot(row(plan("500", A, B), { costToDate: booked("320"), economic }));
    expect(below.expectedCost).toEqual({ known: "350" });
    expect(JSON.stringify(below)).not.toContain("320");
  });
});

const read = (more: Partial<EconomicProject> = {}): EconomicProject => ({
  from: "2000-01-01",
  to: "2026-11-30",
  currency: "DKK",
  lines: [
    { number: "10", name: "Materialer", amount: "412500.5" },
    { number: "20", name: "Underentreprise", amount: "98000" },
    { number: null, name: null, amount: "1250" },
  ],
  total: "511750.5",
  netInvoiced: "650000",
  invoiceCount: 3,
  retrievedAt: "2026-12-15T10:59:00Z",
  ...more,
});

// Keyed (ADR-0002 decision 6): a plain hash over a few amounts could be worked back to them, so the fingerprint is an HMAC with
// this installation's own key, kept apart from the closes.
const KEY_A = { id: "a1b2c3d4e5f60718", key: "11".repeat(32) };
const KEY_B = { id: "0f1e2d3c4b5a6978", key: "22".repeat(32) };
/** The keys as the web build signs with them (Web Crypto); the desktop's Rust gives the same MACs (the known answer below). */
const SIGNS_A = webSigner(KEY_A);
const SIGNS_B = webSigner(KEY_B);

/** A known answer, shared with closes.rs (`the_fingerprint_is_the_webviews_byte_for_byte`): the same key, month, currency, values
 * and version give the same MAC in Rust (the desktop, which keeps the key) and in Web Crypto (the web build), so closes made before
 * the key moved into Rust still compare. Invented key and figures. */
const KNOWN = {
  values: ["cost-type:10=412500.5", "cost-type:20=98000", "cost-type:=1250", "total=511750.5", "invoiced=650000", "invoices=3"],
  mac: "d23848c56db418bdf3c03e0164b5740c264fedb484111d3ec6d7e014095c5474",
};

describe("the fingerprint", () => {
  it("is the known answer closes.rs gives, byte for byte", async () => {
    expect(fingerprintValues(read(), "2026-11")).toEqual({ values: KNOWN.values });
    expect(await fingerprint(read(), "2026-11", SIGNS_A, 1)).toEqual({
      fingerprint: { scheme: "hmac-sha256/1", keyId: KEY_A.id, mac: KNOWN.mac, count: 6 },
    });
  });
  it("is different for the same values under two keys, and the same under one", async () => {
    const a = await fingerprint(read(), "2026-11", SIGNS_A);
    const b = await fingerprint(read(), "2026-11", SIGNS_B);
    expect(a).not.toEqual(b);
    expect(await fingerprint(read(), "2026-11", SIGNS_A)).toEqual(a);
  });
  it("is an HMAC over e-conomic's figures up to the month's end, in a stable order, with how many values went in", async () => {
    const got = await fingerprint(read(), "2026-11", SIGNS_A);
    if (!got || !("fingerprint" in got)) throw new Error("no fingerprint");
    const values = fingerprintValues(read(), "2026-11");
    expect(values).toEqual({
      values: ["cost-type:10=412500.5", "cost-type:20=98000", "cost-type:=1250", "total=511750.5", "invoiced=650000", "invoices=3"],
    });
    expect(got.fingerprint.count).toBe(6);
    const text = fingerprintText("2026-11", "DKK", "values" in values ? values.values : []);
    // An HMAC-SHA256 under the key, as Node's own makes it, with its scheme and the key's id, never the key.
    expect(got.fingerprint).toEqual({
      scheme: "hmac-sha256/1",
      keyId: KEY_A.id,
      mac: createHmac("sha256", Buffer.from(KEY_A.key, "hex")).update(text).digest("hex"),
      count: 6,
    });
    expect(JSON.stringify(got)).not.toContain(KEY_A.key);
    // Nothing but the hash and the count: no amount.
    expect(JSON.stringify(got)).not.toMatch(/412500|650000|511750/);
  });

  it("is the same for the same figures, whatever their order, the way an amount is written, a cost type's name or when read", async () => {
    const one = await fingerprint(read(), "2026-11", SIGNS_A);
    const same = await fingerprint(
      read({
        lines: [
          { number: null, name: "Uden type", amount: "1250.00" },
          { number: "20", name: "Underentrepriser", amount: "98000.0" },
          { number: "10", name: "Materialer", amount: "412500.50" },
        ],
        total: "511750.50",
        retrievedAt: "2027-02-01T08:00:00Z",
      }),
      "2026-11",
      SIGNS_A,
    );
    expect(same).toEqual(one);
  });

  // Whether Connect lists a cost type at 0 (a posting and its reversal) isn't known here: a line at 0 adds nothing to any figure, so
  // it is left out, and its coming or going never reads as a change.
  it("is the same with or without a cost type at 0", async () => {
    const zero = read({ lines: [...(read().lines ?? []), { number: "30", name: "Kran", amount: "0.00" }] });
    expect(await fingerprint(zero, "2026-11", SIGNS_A)).toEqual(await fingerprint(read(), "2026-11", SIGNS_A));
  });

  it("changes when a figure of the closed months changes, one more value, or a late invoice", async () => {
    const one = await fingerprint(read(), "2026-11", SIGNS_A);
    for (const changed of [
      read({ lines: [{ number: "10", name: "Materialer", amount: "412500.51" }, ...(read().lines ?? []).slice(1)], total: "511750.51" }),
      read({ netInvoiced: "640000", invoiceCount: 4 }),
      read({ lines: [...(read().lines ?? []), { number: "30", name: "Kran", amount: "1" }], total: "511751.5" }),
    ]) {
      expect(await fingerprint(changed, "2026-11", SIGNS_A)).not.toEqual(one);
    }
    // Another month's: never the same as this one's.
    expect(await fingerprint(read({ to: "2026-10-31" }), "2026-10", SIGNS_A)).not.toEqual(one);
  });

  it("is not made of a read short of costs or invoicing, or for another span: then why", async () => {
    expect(await fingerprint(read({ lines: null, total: null }), "2026-11", SIGNS_A)).toEqual({ notRead: "economic-partial" });
    expect(await fingerprint(read({ netInvoiced: null, invoiceCount: null }), "2026-11", SIGNS_A)).toEqual({ notRead: "economic-partial" });
    expect(await fingerprint(read({ to: "2026-12-15" }), "2026-11", SIGNS_A)).toEqual({ notRead: "economic-period" });
    expect(await fingerprint(read({ total: "1.234,50" }), "2026-11", SIGNS_A)).toEqual({ notRead: "economic-unreadable" });
  });
});

const connections = [
  { id: "e-1", name: "Eksempel A/S", needsReconnect: false, problem: null, canReadCosts: true, canReadInvoiced: true },
] as unknown as Portfolio["connections"];

describe("makeClose", () => {
  it("reads e-conomic for each paired project, three at a time, up to the month's last day, and keeps its fingerprint", async () => {
    const asked: string[] = [];
    let running = 0;
    const rows = [
      row(plan("500", A, B), { economic }),
      row(plan("500", A, B), { key: "plan:044", number: "044" }),
      row(plan("500", A, B), { key: "plan:041", number: "041", economic: { ...economic, sourceProjectId: "41" } }),
    ];
    const close = await makeClose({
      rows,
      period: "2026-11",
      closes: [],
      connections,
      code: String,
      key: SIGNS_A,
      read: async (key, to) => {
        running++;
        expect(running).toBeLessThanOrEqual(3);
        asked.push(`${key} ${to}`);
        await Promise.resolve();
        running--;
        if (key === "plan:041") throw "economic-rate-limited";
        return read();
      },
    });
    expect(asked).toEqual(["plan:036 2026-11-30", "plan:041 2026-11-30"]);
    expect(close).toMatchObject({ period: "2026-11", calculation: CALCULATION, restates: null });
    expect(close.id).toMatch(/^[A-Za-z0-9-]{1,64}$/);
    expect(close.projects.map((p) => p.economic)).toEqual([
      { fingerprint: { scheme: "hmac-sha256/1", keyId: KEY_A.id, mac: expect.stringMatching(/^[0-9a-f]{64}$/), count: 6 } },
      null,
      { notRead: "economic-rate-limited" },
    ]);
  });

  it("keeps the projects in the list's order, whichever e-conomic answers first, and says how far it is", async () => {
    const numbers = Array.from({ length: 8 }, (_, i) => `10${i}`);
    const said: string[] = [];
    let running = 0;
    let most = 0;
    const close = await makeClose({
      rows: numbers.map((number, i) =>
        row(plan("500", A, B), { key: `plan:${number}`, number, economic: { ...economic, sourceProjectId: String(i) } }),
      ),
      period: "2026-11",
      closes: [],
      connections,
      code: String,
      key: SIGNS_A,
      progress: (done, of) => said.push(`${done}/${of}`),
      read: async (key) => {
        most = Math.max(most, ++running);
        // The earlier ones answer last.
        for (let i = key.endsWith("0") ? 40 : 1; i > 0; i--) await Promise.resolve();
        running--;
        if (key === "plan:103") throw "economic-rate-limited";
        return read();
      },
    });
    expect(most).toBe(3);
    expect(close.projects.map((p) => p.number)).toEqual(numbers);
    expect(close.projects.map((p) => p.economic && "notRead" in p.economic)).toEqual(numbers.map((n) => n === "103"));
    expect(said).toEqual(["0/8", "1/8", "2/8", "3/8", "4/8", "5/8", "6/8", "7/8", "8/8"]);
  });

  it("isn't made where e-conomic answers for none of the projects, which is said after the first few", async () => {
    const numbers = Array.from({ length: 20 }, (_, i) => String(101 + i));
    const made = (answer: (key: string) => EconomicProject | string) => {
      const asked: string[] = [];
      const close = makeClose({
        rows: numbers.map((number) => row(plan("500", A, B), { key: `plan:${number}`, number, economic })),
        period: "2026-11",
        closes: [],
        connections,
        code: String,
        key: SIGNS_A,
        read: async (key) => {
          asked.push(key);
          const got = answer(key);
          if (typeof got === "string") throw got;
          return got;
        },
      });
      return { close, asked };
    };
    const down = made(() => "economic-unavailable");
    await expect(down.close).rejects.toBe(ECONOMIC_AWAY);
    expect(down.asked.length).toBeLessThan(10);
    const often = made(() => "economic-rate-limited");
    await expect(often.close).rejects.toBe(ECONOMIC_AWAY);
    // One that answers, or a refusal that waiting won't change, and it is made: the rest are kept as not read.
    const one = made((key) => (key === "plan:103" ? read() : "economic-unavailable"));
    expect((await one.close).projects.filter((p) => p.economic && !("notRead" in p.economic))).toHaveLength(1);
    expect(one.asked).toHaveLength(20);
    const refused = made(() => "economic-unauthorized");
    expect((await refused.close).projects.every((p) => p.economic && "notRead" in p.economic)).toBe(true);
  });

  it("restates the month's newest close where it has one, and reads nothing a connection can't give in full", async () => {
    const kept = (id: string, period: string): Close =>
      ({ id, period, madeAt: "2026-12-01T08:00:00Z", calculation: 1, restates: null, projects: [] }) as Close;
    const closes = [kept("k1", "2026-11"), kept("k2", "2026-10"), kept("k3", "2026-11")];
    let asked = 0;
    const close = await makeClose({
      rows: [row(plan("500", A, B), { economic })],
      period: "2026-11",
      closes,
      connections: [{ ...connections[0], canReadInvoiced: false }] as unknown as Portfolio["connections"],
      code: String,
      key: SIGNS_A,
      read: async () => {
        asked++;
        return read();
      },
    });
    expect(close.restates).toBe("k3");
    expect(asked).toBe(0);
    expect(close.projects[0]?.economic).toEqual({ notRead: "economic-partial" });
    expect(newestOf(closes, "2026-10")?.id).toBe("k2");
    expect(lastClose(closes)?.id).toBe("k3");
    expect(lastClose([])).toBeNull();
  });
});

describe("a recheck's result", () => {
  // The review of #50: the page kept its "same" or "changed" after another tab added a restatement, which it then set the new
  // close beside. A result belongs to the close it was made against.
  it("is shown only for the close it was made against", () => {
    const said = { close: "k1", state: "same" as const };
    expect(resultFor(said, "k1")).toBe(said);
    expect(resultFor(said, "k2")).toBeNull();
    expect(resultFor(null, "k1")).toBeNull();
  });
});

describe("what a close reads besides the list", () => {
  // The review of #50: with the budget edits unreadable, or not read yet, a close kept the edits as 0, a missing figure as 0
  // (FIN-011).
  it("keeps the figures the budget edits go into as missing, with why, where they can't be read", () => {
    const s = snapshot(row(plan("500", A, B)), { edits: "budget-edits-unreadable" });
    for (const f of [s.edited, s.budget, s.expectedCost, s.expectedResult, s.ratio]) {
      expect(f).toEqual({ missing: "budget-edits-unreadable" });
    }
    expect(s.lines).toEqual([]);
    // The revenue isn't theirs: it is kept.
    expect(s.revenue).toEqual({ known: "500" });
  });

  it("isn't offered until the budget edits and the commitments are read, or known not to be readable", () => {
    expect(canClose({ ready: false, problem: null }, null)).toBe(false);
    expect(canClose({ ready: true, problem: null }, "commitments-not-read")).toBe(false);
    expect(canClose({ ready: true, problem: null }, null)).toBe(true);
    // Unreadable is known: the close keeps those figures as missing.
    expect(canClose({ ready: false, problem: "budget-edits-unreadable" }, "commitments-unreadable")).toBe(true);
  });
});

describe("a close's own calculation version", () => {
  // The review of #50: a fingerprint is rechecked by the version the close was made with, so a later version doesn't make every
  // earlier close look changed.
  it("is what a fingerprint is made and rechecked by", async () => {
    expect(fingerprintText("2026-11", "DKK", [], 7)).toContain("omnie-close-fingerprint/7");
    const v1 = await fingerprint(read(), "2026-11", SIGNS_A, 1);
    const v2 = await fingerprint(read(), "2026-11", SIGNS_A, 2);
    expect(v1).not.toEqual(v2);
    expect(await fingerprint(read(), "2026-11", SIGNS_A, 1)).toEqual(v1);
  });

  // The second review of #50: the version chose only the label, never the rule. Version 1 is the rule as it is now (nothing was
  // released before it: zeros left out); a close is rechecked by its own version's rule, and one from a newer version than this
  // app knows is not rechecked at all.
  it("chooses the values rule, and a version this app doesn't know isn't rechecked", async () => {
    expect(knowsCalculation(1)).toBe(true);
    expect(knowsCalculation(CALCULATION)).toBe(true);
    const zero = read({ lines: [...(read().lines ?? []), { number: "30", name: "Kran", amount: "0" }] });
    expect(await fingerprint(zero, "2026-11", SIGNS_A, 1)).toEqual(await fingerprint(read(), "2026-11", SIGNS_A, 1));
    expect(knowsCalculation(CALCULATION + 1)).toBe(false);
    expect(await fingerprint(read(), "2026-11", SIGNS_A, CALCULATION + 1)).toEqual({ notRead: "calculation-newer" });
  });

  // Version 2 (2026-12-27) changed only what a project closed in e-conomic ends at: of any other, an older close still says the same.
  it("is said where it is older than the app's, of a project it has changed", () => {
    const kept: ClosedProject = { ...snapshot(row(plan("500", A, B))), economic: null };
    const ended = row(plan("500", A, B), { economic: { ...economic, closed: true } });
    expect(compare(kept, ended, CALCULATION).olderCalculation).toBe(false);
    expect(compare(kept, ended, CALCULATION - 1).olderCalculation).toBe(true);
    expect(compare(kept, row(plan("500", A, B)), CALCULATION - 1).olderCalculation).toBe(false);
    // The third review of #50: and where it is newer, the comparison of Omnie's own figures says so too.
    expect(compare(kept, row(plan("500", A, B)), CALCULATION).newerCalculation).toBe(false);
    expect(compare(kept, row(plan("500", A, B)), CALCULATION + 1).newerCalculation).toBe(true);
  });
});

describe("without the fingerprints' key", () => {
  it("makes no fingerprint and reads nothing from e-conomic, saying why", async () => {
    let asked = 0;
    const close = await makeClose({
      rows: [row(plan("500", A, B), { economic })],
      period: "2026-11",
      closes: [],
      connections,
      code: String,
      key: "closes-key-unavailable",
      read: async () => {
        asked++;
        return read();
      },
    });
    expect(asked).toBe(0);
    expect(close.projects[0]?.economic).toEqual({ notRead: "closes-key-unavailable" });
  });

  it("can't compare a fingerprint whose key isn't here, or of another scheme: never 'changed'", async () => {
    const made = await fingerprint(read(), "2026-11", SIGNS_A);
    if (!("fingerprint" in made)) throw new Error("no fingerprint");
    const kept = made.fingerprint;
    expect(comparable(kept, KEY_A)).toBe(true);
    // No key on this computer (a new one, a cleared keychain), or another one.
    expect(comparable(kept, null)).toBe(false);
    expect(comparable(kept, KEY_B)).toBe(false);
    // Another scheme.
    expect(comparable({ ...kept, scheme: "hmac-sha256/2" }, KEY_A)).toBe(false);
    // Under the same key: the same figures are the same, others aren't.
    const again = await fingerprint(read(), "2026-11", SIGNS_A);
    const late = await fingerprint(read({ netInvoiced: "640000" }), "2026-11", SIGNS_A);
    if (!("fingerprint" in again) || !("fingerprint" in late)) throw new Error("no fingerprint");
    expect(sameFingerprint(kept, again.fingerprint)).toBe(true);
    expect(sameFingerprint(kept, late.fingerprint)).toBe(false);
  });

  it("is a new random key each time, an id and 32 bytes in lowercase hex", () => {
    const a = newFingerprintKey();
    expect(a.id).toMatch(/^[0-9a-f]{16}$/);
    expect(a.key).toMatch(/^[0-9a-f]{64}$/);
    expect(newFingerprintKey()).not.toEqual(a);
  });
});

describe("compare", () => {
  const closedOf = (r: ProjectRow): ClosedProject => ({ ...snapshot(r), economic: null });
  const then = closedOf(row(plan("500", A, B)));

  it("says nothing changed where nothing did", () => {
    const c = compare(then, row(plan("500", A, B)));
    expect(c).toMatchObject({ costChange: "0", resultChange: "0", ratioChange: "0", budget: "0", ordered: "0", rest: "0", revenue: null });
  });

  it("puts a budget revised since (the sheet's or an edit in Omnie) under the budget", () => {
    const c = compare(then, row(plan("500", line("1", "Glas", "150", "50", "100"), B)));
    expect(c).toMatchObject({ costChange: "50", resultChange: "-50", budget: "50", ordered: "0", rest: "0" });
    expect(c.ratioChange).toBe("-10");
  });

  it("puts what is ordered since under the commitments", () => {
    const c = compare(then, row(plan("500", A, B), { commitments: [ordered("c1", "120", A)] }));
    // Line A now ends at 50 + 120 = 170.
    expect(c).toMatchObject({ costChange: "70", budget: "0", ordered: "70", rest: "0" });
  });

  it("puts cost booked since, and what else moved, under the rest", () => {
    const c = compare(then, row(plan("500", A, line("2", "Stål", "200", "300"))));
    expect(c).toMatchObject({ costChange: "50", budget: "0", ordered: "0", rest: "50" });
  });

  it("adds the three up to the change, with all of them moving at once, a line added and the revenue changed", () => {
    const now = row(plan("600", line("1", "Glas", "130", "60"), line("2", "Stål", "220", "280"), line("3", "Ny", "40", "0")), {
      commitments: [ordered("c1", "100", A), ordered("c2", "30")],
    });
    const c = compare(then, now);
    // Worked by hand: now Glas 160 (60 + 100 ordered), Stål 280, Ny 40: 480. With the close's budgets (Ny none): 160 + 280 + 0 =
    // 440, raised to the floor 340 + 130 = 470. With what was on order then too (nothing): 100 + 280 + 0 = 380. At the close, 350.
    // So the budget 10, the commitments 90, the rest 30, and 130 in all. Each known, and exact (the review of #50: a check with
    // every part null passed).
    const parts = [c.budget, c.ordered, c.rest, c.costChange];
    expect(parts).toEqual(["10", "90", "30", "130"]);
    const [budget, orders, rest, change] = parts.map((p) => {
      if (p === null) throw new Error("a part isn't known");
      return BigInt(p);
    });
    expect((budget ?? 0n) + (orders ?? 0n) + (rest ?? 0n)).toBe(change);
    expect(c.revenue).toBe("100");
  });

  it("can't say the rest where the close didn't keep the forecast, but still the budget and the commitments", () => {
    const economicThen = closedOf(
      row(plan("500", A, B), { costToDate: { state: "known", amount: "400", source: "economic" } as Figure, economic }),
    );
    expect(economicThen.expectedCost).toEqual({ missing: "economic-figure" });
    const c = compare(economicThen, row(plan("500", line("1", "Glas", "150", "50"), B)));
    expect(c).toMatchObject({ costChange: null, resultChange: null, rest: null, budget: "50", ordered: "0" });
  });
});

describe("worsened", () => {
  const then: ClosedProject = { ...snapshot(row(plan("500", A, B))), economic: null };
  it("is how much worse the expected result is than at the close, by an øre or more", () => {
    expect(worsened(then, row(plan("500", A, line("2", "Stål", "200", "260"))))).toBe("10");
    expect(worsened(then, row(plan("500", A, B)))).toBeNull();
    // Better is not worse.
    expect(worsened(then, row(plan("600", A, B)))).toBeNull();
    // Under half an øre reads 0,00: not worse.
    expect(worsened(then, row(plan("499.996", A, B)))).toBeNull();
    // Unknown now, or then: nothing said.
    expect(worsened(then, row(plan("500", A, B), { commitments: { unknown: "commitments-not-read" } }))).toBeNull();
    expect(worsened({ ...then, expectedResult: { missing: "economic-figure" } }, row(plan("1", A, B)))).toBeNull();
  });
});

// The closes stay on this computer (closes.rs holds the Rust side). In the webview, only lib/ipc.ts names their commands, only
// views/closes.tsx calls them, and nothing that makes a question to an AI names them. Found at test time, so a new file is held too.
const SRC = fileURLToPath(new URL("..", import.meta.url));
function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}
// By name: Linux lists a folder in an order of its own.
const files = sources(SRC)
  .sort()
  .map((path) => ({ file: relative(SRC, path).replaceAll("\\", "/"), text: readFileSync(path, "utf8") }));

describe("the closes in the webview", () => {
  it("were looked for in the webview's sources", () => {
    expect(files.length).toBeGreaterThan(20);
    expect(files.map((f) => f.file)).toContain("views/ask.tsx");
  });

  it("have their commands named in the IPC layer alone", () => {
    const naming = files.filter((f) => /\binvoke\b[^(]*\(\s*["'`]closes(_save)?["'`]/.test(f.text)).map((f) => f.file);
    expect(naming).toEqual(["lib/ipc.ts"]);
  });

  it("are read and saved through the place they are kept alone, by their own hook and the offer of this computer's", () => {
    const callers = files.filter((f) => /\bapi\s*\.\s*closes(Save)?\b/.test(f.text)).map((f) => f.file);
    expect(callers).toEqual(["lib/kept.ts"]);
    const hooks = files
      .filter((f) => /\.\s*closes(Save)?\s*\(/.test(f.text) && !/^lib\/(kept\.ts|web\/|transport\/|demo\/)/.test(f.file))
      .map((f) => f.file);
    expect(hooks).toEqual(["views/closes.tsx", "views/own-kept.tsx"]);
  });

  it("have their key, or its id and its fingerprints, asked for by their own hook and the place they are kept alone, and never named where a question to an AI is made", () => {
    const callers = files.filter((f) => /\bapi\s*\.\s*closes(Key|KeyCreate|KeyId|Fingerprint)\b/.test(f.text)).map((f) => f.file);
    expect(callers).toEqual(["lib/kept.ts", "views/closes.tsx"]);
    const naming = files
      .filter((f) => /\binvoke\b[^(]*\(\s*["'`]closes_(key|key_create|key_id|fingerprint)["'`]/.test(f.text))
      .map((f) => f.file);
    expect(naming).toEqual(["lib/ipc.ts"]);
    for (const file of ["views/ask.tsx", "views/ai-settings.tsx", "views/economic.tsx", "lib/export.ts"]) {
      const text = files.find((f) => f.file === file)?.text ?? "";
      expect(text).not.toMatch(/closesKey|closes_key|closes\.key|closesFingerprint|closes_fingerprint|FingerprintKey|newFingerprintKey/);
    }
  });

  it("are never named where a question to an AI is made", () => {
    for (const file of ["views/ask.tsx", "views/ai-settings.tsx"]) {
      const text = files.find((f) => f.file === file)?.text ?? "";
      // Their names, not the word: "Escape closes it" is about a dialog.
      expect(text).not.toMatch(/closes\.(ts|tsx|json)|useCloses|closesSave|closedProject|lastClose|månedsafslut|monthly close/i);
    }
  });
});

describe("a project closed in e-conomic", () => {
  const ended = (booked: string, sheets: string | null = "300") =>
    row(
      { ...plan("500", A, B), costToDate: sheets },
      {
        economic: { ...economic, closed: true },
        costToDate: { state: "known", amount: booked, source: "economic" } satisfies Figure,
      },
    );

  it("is kept at what the sheet says it cost, where e-conomic says the same", () => {
    expect(snapshot(ended("300"))).toMatchObject({ expectedCost: { known: "300" }, expectedResult: { known: "200" } });
  });

  it("isn't kept where the figure is e-conomic's alone (ADR-0002 decision 6)", () => {
    const why = { missing: "economic-figure" };
    expect(snapshot(ended("310"))).toMatchObject({ expectedCost: why, expectedResult: why, ratio: why });
    expect(snapshot(ended("310", null))).toMatchObject({ expectedCost: why });
  });

  it("is set against a close made while it was open: what wasn't spent is the rest, no budget and no order", () => {
    // 350 expected while it was open (Glas at its budget of 100); it cost 300.
    const kept: ClosedProject = { ...snapshot(row(plan("500", A, B), { commitments: [ordered("c", "10")] })), economic: null };
    const c = compare(kept, ended("300"));
    expect([c.costChange, c.budget, c.ordered, c.rest]).toEqual(["-50", "0", "0", "-50"]);
    expect(worsened(kept, ended("300"))).toBeNull();
  });
});
