import { changeOrderFigures, type ProjectChangeOrder, parseDecimal } from "@omnie/finance";
import { desktopUi } from "@omnie/localization";
import { describe, expect, it } from "vitest";
import {
  addLine,
  type ChangeOrderStatus,
  changeOrderFlaws,
  changeOrderListSays,
  compareChangeOrders,
  inChangeOrderFilter,
  type KeptChangeOrder,
  newChangeOrder,
  nextNumber,
  readChangeOrders,
  removeLine,
  sameChangeOrder,
  setDescription,
  setLine,
  setNumber,
  setRevenue,
  setState,
  statusOf,
  tidyChangeOrder,
} from "./change-order.ts";
import { demoRecords } from "./demo/records.ts";
import type { RecordHead } from "./records.ts";

// Invented records only.

const id = (n: number) => `0c1e41aa-0000-4000-8000-${String(n).padStart(12, "0")}`;

function order(number: string, changes: Partial<ProjectChangeOrder> = {}): ProjectChangeOrder {
  return {
    ...newChangeOrder(number),
    state: "submitted",
    description: "Ekstra rækværk på altan 3",
    revenue: "12000",
    lines: [{ number: "1", name: "Montage", cost: "8000" }],
    ...changes,
  };
}

function head(n: number, project: string | null, state: "draft" | "approved" = "draft"): RecordHead {
  const at = "2026-12-01T10:00:00.000Z";
  return {
    kind: "change-order",
    id: id(n),
    project,
    title: `Aftaleseddel ${n}`,
    version: 1,
    state,
    createdAt: at,
    createdBy: "u1",
    updatedAt: at,
    updatedBy: "u1",
    approvedAt: state === "approved" ? at : null,
    approvedBy: state === "approved" ? "u1" : null,
    approvedRole: state === "approved" ? "project-manager" : null,
    approvedNote: state === "approved" ? "Underskrevet på mail" : null,
  };
}

const kept = (h: RecordHead, o: ProjectChangeOrder): KeptChangeOrder => ({ head: h, order: o, figures: changeOrderFigures(o) });

describe("a change order being worked on (module 4)", () => {
  it("each change is the change order changed, or the same one where nothing changes", () => {
    const o = order("1");
    expect(setRevenue(o, "12000")).toBe(o);
    expect(setState(o, "submitted")).toBe(o);
    expect(setNumber(o, "1")).toBe(o);
    expect(setLine(o, "1", { cost: "8000" })).toBe(o);
    expect(setLine(o, "9", { cost: "1" })).toBe(o);
    expect(setRevenue(o, "-5000").revenue).toBe("-5000");
    expect(setState(o, "disputed").state).toBe("disputed");
    expect(setLine(o, "1", { cost: "7500.5" }).lines[0]?.cost).toBe("7500.5");
  });

  it("keeps a description's paragraphs and a number's text plain, within their limits", () => {
    const o = order("1");
    expect(setDescription(o, "Første afsnit\n\nAndet\u0007afsnit").description).toBe("Første afsnit\n\nAndet afsnit");
    expect(setNumber(o, "AS-\u00073").number).toBe("AS- 3");
    expect(setNumber(o, "x".repeat(40)).number).toHaveLength(20);
  });

  it("adds a line once per number, and takes it away again", () => {
    const o = order("1");
    const added = addLine(o, "2", "  Stål ");
    expect(added.lines.map((l) => [l.number, l.name, l.cost])).toEqual([
      ["1", "Montage", "8000"],
      ["2", "Stål", "0"],
    ]);
    expect(addLine(added, "2", "Igen")).toBe(added);
    expect(removeLine(added, "2").lines).toHaveLength(1);
    expect(removeLine(added, "7")).toBe(added);
  });

  it("is the same as saved when only its spaces or the way an amount is written differ", () => {
    const o = order("AS-1");
    expect(sameChangeOrder(o, { ...o, number: " AS-1 ", revenue: "12000.00" })).toBe(true);
    expect(sameChangeOrder(o, { ...o, revenue: "12000.01" })).toBe(false);
    expect(tidyChangeOrder({ ...o, number: " AS-1 ", description: " Tekst\n" }).number).toBe("AS-1");
  });
});

describe("a change order's number", () => {
  it("is the next after the project's others, in their way", () => {
    expect(nextNumber([])).toBe("1");
    expect(nextNumber(["1", "2", "7"])).toBe("8");
    expect(nextNumber(["AS-1", "AS-2"])).toBe("AS-3");
    expect(nextNumber(["T-09"])).toBe("T-10");
    expect(nextNumber(["AS-2", "Ekstra"])).toBe("AS-3");
    // Only words: counted from 1.
    expect(nextNumber(["Ekstra"])).toBe("1");
    // The highest is counted on, in its way, spaces aside.
    expect(nextNumber(["9", " AS-10 "])).toBe("AS-11");
    // None where it would be longer than a number may be (20).
    expect(nextNumber(["Aftaleseddel nr. 99"])).toBe("Aftaleseddel nr. 100");
    expect(nextNumber(["Aftaleseddel nr. 999"])).toBe("");
  });
});

describe("where a change order stands", () => {
  it("is signed once approved, whatever its body says; else its state", () => {
    expect(statusOf(kept(head(1, "048", "approved"), order("1", { state: "submitted" })))).toBe("signed");
    expect(statusOf(kept(head(2, "048"), order("2", { state: "disputed" })))).toBe("disputed");
  });

  it("is in the filters by what it needs", () => {
    const all: ChangeOrderStatus[] = ["signed", "draft", "submitted", "disputed", "rejected", "withdrawn"];
    const inIt = (f: Parameters<typeof inChangeOrderFilter>[0]) => all.filter((s) => inChangeOrderFilter(f, s));
    expect(inIt("all")).toEqual(all);
    expect(inIt("pending")).toEqual(["submitted", "disputed"]);
    expect(inIt("signed")).toEqual(["signed"]);
    expect(inIt("draft")).toEqual(["draft"]);
    expect(inIt("closed")).toEqual(["rejected", "withdrawn"]);
  });

  it("is listed with what needs attention first, then by project and number as people read them", () => {
    const rows = [
      { status: "signed", project: "048", number: "AS-1" },
      { status: "submitted", project: "051", number: "AS-10" },
      { status: "withdrawn", project: "048", number: "AS-4" },
      { status: "submitted", project: "051", number: "AS-2" },
      { status: "disputed", project: "060", number: "1" },
      { status: "draft", project: null, number: "" },
      { status: "submitted", project: "048", number: "AS-3" },
    ] as const;
    expect([...rows].sort(compareChangeOrders).map((r) => `${r.status} ${r.project} ${r.number}`)).toEqual([
      "disputed 060 1",
      "submitted 048 AS-3",
      "submitted 051 AS-2",
      "submitted 051 AS-10",
      "draft null ",
      "signed 048 AS-1",
      "withdrawn 048 AS-4",
    ]);
  });
});

describe("what to look at in a change order (module 4)", () => {
  const others = [kept(head(1, "048"), order("AS-1")), kept(head(2, "048"), order("AS-2")), kept(head(3, "051"), order("AS-7"))];
  const kinds = (flaws: ReturnType<typeof changeOrderFlaws>) => flaws.map((f) => f.kind);

  it("finds nothing in one in order", () => {
    expect(changeOrderFlaws({ order: order("AS-3"), project: "048" }, null, others, ["1", "2"])).toEqual([]);
  });

  it("says a project or a number is missing", () => {
    expect(kinds(changeOrderFlaws({ order: order(""), project: null }, null, others, null))).toEqual(["no-project", "no-number"]);
    expect(kinds(changeOrderFlaws({ order: order("  "), project: "048" }, null, others, null))).toEqual(["no-number"]);
  });

  it("says a number the project has, with the next free one; another project's is no matter", () => {
    expect(changeOrderFlaws({ order: order(" as-2"), project: "048" }, null, others, null)).toEqual([
      { kind: "number-taken", next: "AS-3" },
    ]);
    expect(changeOrderFlaws({ order: order("AS-7"), project: "048" }, null, others, null)).toEqual([]);
    // Its own number, saved again, is its own.
    expect(changeOrderFlaws({ order: order("AS-2"), project: "048" }, id(2), others, null)).toEqual([]);
  });

  it("says a number the project's Budgetark has, however it is written there", () => {
    const inSheet = ["Aftaleseddel nr. 02", "1"];
    for (const n of ["02", "2", "AS-2"])
      expect(changeOrderFlaws({ order: order(n), project: "050" }, null, others, null, inSheet)).toMatchObject([
        { kind: "number-in-sheet" },
      ]);
    expect(changeOrderFlaws({ order: order("3"), project: "050" }, null, others, null, inSheet)).toEqual([]);
  });

  it("says a rejected or withdrawn one can't be signed", () => {
    expect(kinds(changeOrderFlaws({ order: order("AS-3", { state: "rejected" }), project: "048" }, null, others, null))).toEqual([
      "closed",
    ]);
    expect(kinds(changeOrderFlaws({ order: order("AS-3", { state: "withdrawn" }), project: "048" }, null, others, null))).toEqual([
      "closed",
    ]);
  });

  it("says an unnamed line, and a line the budget in force doesn't have", () => {
    const o = order("AS-3", {
      lines: [
        { number: "1", name: "Montage", cost: "4000" },
        { number: "9", name: " ", cost: "4000" },
      ],
    });
    expect(changeOrderFlaws({ order: o, project: "048" }, null, others, ["1", "2"])).toEqual([
      { kind: "unnamed", number: "9" },
      { kind: "not-in-budget", number: "9" },
    ]);
    // Without a budget in force nothing is said about the lines' numbers.
    expect(kinds(changeOrderFlaws({ order: o, project: "048" }, null, others, null))).toEqual(["unnamed"]);
  });

  it("says a line that costs nothing where the customer pays, by its number", () => {
    const o = (revenue: string) =>
      order("AS-3", {
        revenue,
        lines: [
          { number: "1", name: "Montage", cost: "4000" },
          { number: "2", name: "Stål", cost: "0" },
        ],
      });
    expect(changeOrderFlaws({ order: o("18500"), project: "048" }, null, others, null)).toEqual([{ kind: "zero-cost", number: "2" }]);
    expect(changeOrderFlaws({ order: o("0"), project: "048" }, null, others, null)).not.toContainEqual({ kind: "zero-cost", number: "2" });
  });

  it("says a price with no cost, and a price that doesn't pay its cost; a deduction lowers DB by its nature", () => {
    expect(kinds(changeOrderFlaws({ order: order("AS-3", { lines: [] }), project: "048" }, null, others, null))).toEqual(["no-cost"]);
    expect(kinds(changeOrderFlaws({ order: order("AS-3", { revenue: "0", lines: [] }), project: "048" }, null, others, null))).toEqual([]);
    expect(kinds(changeOrderFlaws({ order: order("AS-3", { revenue: "7000" }), project: "048" }, null, others, null))).toEqual(["loss"]);
    const deduction = order("AS-3", { revenue: "-10000", lines: [{ number: "1", name: "Montage", cost: "-8000" }] });
    expect(changeOrderFlaws({ order: deduction, project: "048" }, null, others, null)).toEqual([]);
  });
});

describe("the change orders read from the store", () => {
  it("reads every one whole, a project's alone where asked", async () => {
    const records = demoRecords();
    for (const [project, number] of [
      ["048", "AS-1"],
      ["048", "AS-2"],
      ["051", "1"],
    ] as const) {
      const made = await records.create("change-order", { title: number, project, body: order(number), note: null });
      expect(made.ok).toBe(true);
    }
    const all = await readChangeOrders(records);
    const one = await readChangeOrders(records, "048");
    expect(all.state === "ready" ? all.kept.map((k) => k.order.number).sort() : all).toEqual(["1", "AS-1", "AS-2"]);
    expect(one.state === "ready" ? one.kept.map((k) => k.order.number).sort() : one).toEqual(["AS-1", "AS-2"]);
    expect(all.state === "ready" ? all.kept[0]?.figures.margin.toFixed() : null).toBe("4000");
  });
});

describe("the list's one sentence", () => {
  const none = { count: 0, revenue: parseDecimal("0") };
  const da = (of: Parameters<typeof changeOrderListSays>[2]) => changeOrderListSays(desktopUi("da"), "da", of).replace(/\u00a0/g, " ");
  it("says what waits for the customer first, then what the budget lacks, then what isn't sent", () => {
    expect(da({ pending: { count: 2, revenue: parseDecimal("34000") }, notInBudget: 1, drafts: 3 })).toBe(
      "2 aftalesedler for 34 t kr. venter på kunden",
    );
    expect(da({ pending: none, notInBudget: 1, drafts: 3 })).toBe("1 underskreven aftaleseddel er ikke i budgettet endnu");
    expect(da({ pending: none, notInBudget: 0, drafts: 3 })).toBe("3 aftalesedler er ikke sendt endnu");
    expect(da({ pending: none, notInBudget: 0, drafts: 0 })).toBe("Ingen aftalesedler venter på kunden");
  });
});
