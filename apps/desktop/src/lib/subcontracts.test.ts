import type { ProjectStade } from "@omnie/finance";
import { desktopUi } from "@omnie/localization";
import { describe, expect, it } from "vitest";
import { demoRecords } from "./demo/records.ts";
import type { Records } from "./records.ts";
import {
  addDays,
  decisions,
  dueOf,
  newInvoice,
  newSubcontract,
  readSubcontracts,
  ready,
  type SubcontractsRead,
  subcontractsReport,
  totals,
} from "./subcontracts.ts";

// Underentreprenører's reading, decisions and figures, on the demo's invented firms on the checks' fixed day (Tuesday 15
// December 2026).

const AT = new Date("2026-12-15T09:00:00Z");
const TODAY = "2026-12-15";

async function readyRead(records: Records) {
  const read: SubcontractsRead = await readSubcontracts(records, TODAY);
  if (read.state !== "ready") throw new Error(`expected ready, got ${read.failure.code}`);
  return read;
}

describe("reading the subcontractors", () => {
  it("lists each firm by project, then name, with its invoices, its stade part and what Omnie finds", async () => {
    const read = await readyRead(demoRecords(() => AT));
    expect(read.firms.map((r) => `${r.firm.head.project} ${r.firm.body.name}`)).toEqual([
      "036 Højt & Sikkert Stillads ApS",
      "036 Nordlys Altanmontage ApS",
      "038 Fugemester Nord ApS",
      "039 Glasværket Amager ApS",
      "041 Tagværket Øst ApS",
      "046 Lysbuen El ApS",
    ]);
    expect(read.unreadable).toBe(0);
    const nordlys = read.firms[1];
    expect([nordlys?.partName, nordlys?.bills.length, nordlys?.figures.contract.toFixed()]).toEqual(["Opgang A", 3, "438000"]);
    const na2077 = nordlys?.bills.find((b) => b.body.number === "NA-2077");
    expect(nordlys?.flaws.get(na2077?.head.id ?? "")?.map((f) => f.kind)).toEqual(["beyond-work", "claimed-ahead", "due"]);
    // Measured by nothing: no part, and its progress is the office's judgement where there is one.
    expect(read.firms[0]?.partName).toBeNull();
    expect(read.firms[0]?.figures.progress?.from).toBe("assessed");
  });

  it("counts a record this version can't read, and reads the rest", async () => {
    const records = demoRecords(() => AT);
    const firm = (await readyRead(records)).firms[0];
    if (!firm) throw new Error("firm");
    const made = await records.create("subcontract-invoice", {
      title: "Fra en nyere version",
      project: firm.firm.head.project,
      body: { ...newInvoice(firm.firm.head.id, TODAY), number: "X-1", amount: "1000" },
      note: null,
    });
    if (!made.ok) throw new Error(made.failure.code);
    // Written by a newer version of Omnie: a format this one doesn't know, served as the portal would serve it.
    const newer: Records = new Proxy(records, {
      get(target, key, receiver) {
        if (key !== "get") return Reflect.get(target, key, receiver);
        return async (kind: Parameters<Records["get"]>[0], id: string) => {
          const got = await target.get(kind, id);
          return got.ok && id === made.value.record.id
            ? { ...got, value: { ...got.value, body: { ...(got.value.body as object), format: 99 } } }
            : got;
        };
      },
    });
    const read = await readyRead(newer);
    expect([read.unreadable, read.firms.length, read.firms[0]?.bills.length]).toEqual([1, 6, firm.bills.length]);
  });
});

describe("the decisions", () => {
  it("puts the waiting first, the overdue at the top, then by due date; the held last", async () => {
    const read = await readyRead(demoRecords(() => AT));
    expect(decisions(read.firms).map((d) => `${d.bill.body.number} ${d.figures.state}`)).toEqual([
      "KF-131 waiting",
      "S-5602 waiting",
      "NA-2077 waiting",
      "EP-9080 waiting",
      "GA-77 waiting",
      "KF-118 held",
    ]);
  });

  it("is ready in one press only with a progress to judge by and nothing but a due date to look at", async () => {
    const read = await readyRead(demoRecords(() => AT));
    const byNumber = new Map(decisions(read.firms).map((d) => [d.bill.body.number, d]));
    const one = (n: string) => {
      const d = byNumber.get(n);
      if (!d) throw new Error(n);
      return ready(d);
    };
    expect([one("S-5602"), one("EP-9080"), one("KF-131")]).toEqual([true, true, true]);
    // Beyond the work, nothing to judge by, held.
    expect([one("NA-2077"), one("GA-77"), one("KF-118")]).toEqual([false, false, false]);
  });

  it("sums what waits, what goes beyond the work, what is held and what is held back", async () => {
    const read = await readyRead(demoRecords(() => AT));
    const t = totals(read.firms, TODAY);
    expect({
      waiting: t.waiting.toFixed(),
      waitingCount: t.waitingCount,
      beyond: t.beyond.toFixed(),
      beyondCount: t.beyondCount,
      held: t.held.toFixed(),
      heldCount: t.heldCount,
      overdue: t.overdue,
    }).toEqual({
      // 60,000 + 24,000 + 195,000 + 25,000 + 32,000
      waiting: "336000",
      waitingCount: 5,
      // NA-2077: 195,000 asked, 169,490 justified.
      beyond: "25510",
      beyondCount: 1,
      held: "90000",
      heldCount: 1,
      overdue: 1,
    });
    // Each firm's approved × r / (1 − r): 22,777.78 + 21,000 + 7,777.78.
    expect(t.retained.toFixed(2)).toBe("51555.56");
  });
});

describe("new records", () => {
  it("dates an invoice today and makes it due 30 days on, across a month and a year", () => {
    expect([addDays("2026-12-15", 30), dueOf("2026-01-31"), addDays("2028-02-28", 1)]).toEqual(["2027-01-14", "2026-03-02", "2028-02-29"]);
    expect(newInvoice("f", TODAY)).toMatchObject({ subcontract: "f", date: TODAY, due: "2027-01-14", approved: null, hold: "" });
  });

  it("measures a new subcontract by the stade's part where it has only one, and holds back 10 %", () => {
    const stade = (parts: string[]): ProjectStade => ({
      format: 1,
      currency: "DKK",
      parts: parts.map((id) => ({ id, name: id, value: "1000" })),
      months: [],
      note: "",
    });
    expect([newSubcontract(stade(["a"])).part, newSubcontract(stade(["a", "b"])).part, newSubcontract(null).part]).toEqual([
      "a",
      null,
      null,
    ]);
    expect(newSubcontract(null).retention).toBe("10");
  });
});

describe("the export", () => {
  it("lays every firm and every invoice out as two sheets, the figures as amounts", async () => {
    const read = await readyRead(demoRecords(() => AT));
    const u = desktopUi("da").subcontracts;
    const names = new Map([["036", "Strandvejen 12"]]);
    const report = subcontractsReport(u, read.firms, names);
    expect(report.tables.map((t) => [t.sheet, t.header.length, t.rows.length])).toEqual([
      [u.export.sheetFirms, 12, 6],
      [u.export.sheetInvoices, 15, 13],
    ]);
    const first = report.tables[0]?.rows[0]?.cells;
    expect(first?.slice(0, 5)).toEqual([
      { kind: "text", text: "036" },
      { kind: "text", text: "Strandvejen 12" },
      { kind: "text", text: "Højt & Sikkert Stillads ApS" },
      { kind: "text", text: "Stillads" },
      { kind: "amount", amount: "96000" },
    ]);
    // What is held back is a percent, and percents are never added up.
    const retention = 9;
    expect(report.tables[0]?.rows.map((r) => r.cells[retention])).toEqual(
      read.firms.map((r) => ({ kind: "percent", percent: r.firm.body.retention })),
    );
    expect(read.firms.some((r) => r.firm.body.retention === "10")).toBe(true);
    expect(report.tables[0]?.reads?.total?.columns).not.toContain(retention);
    // Each header's columns match each row's cells.
    for (const t of report.tables) for (const r of t.rows) expect(r.cells).toHaveLength(t.header.length);
  });
});
