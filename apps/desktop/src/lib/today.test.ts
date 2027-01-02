import { parseDecimal } from "@omnie/finance";
import { desktopDa, desktopEn } from "@omnie/localization";
import { describe, expect, it } from "vitest";
import type { ProjectRow } from "./ipc.ts";
import { type KeptPlan, newMilestone } from "./payment-plan-record.ts";
import { ordersDue, todaySays, toInvoiceNow } from "./today.ts";

// Invented plans only.

const TODAY = "2026-12-21";
const plan = (id: string, milestones: ReturnType<typeof newMilestone>[]) => ({ head: { id }, plan: { milestones } }) as unknown as KeptPlan;

describe("what to invoice today", () => {
  const plans = [
    plan("a", [
      newMilestone({ id: "sent", due: "2026-12-01", amount: "900", invoice: "1041" }),
      newMilestone({ id: "small", due: "2026-12-02", amount: "100" }),
      newMilestone({ id: "none", due: null, amount: "500" }),
      newMilestone({ id: "far", due: "2027-01-05", amount: "500" }),
    ]),
    plan("b", [
      newMilestone({ id: "soon", due: "2026-12-28", amount: "700" }),
      newMilestone({ id: "large", due: "2026-12-21", amount: "400" }),
      newMilestone({ id: "zero", due: "2026-12-20", amount: "0" }),
    ]),
  ];

  it("takes those whose day has come, the largest first, then the week's by date", () => {
    expect(toInvoiceNow(plans, TODAY).map((x) => [x.key, x.days])).toEqual([
      ["b/large", 0],
      ["a/small", -19],
      ["b/soon", 7],
    ]);
  });

  it("tells those e-conomic has invoiced already from those to send, in the order they fell due", () => {
    const one = { ...plans[0], head: { id: "a", project: "500" }, plan: { ...plans[0]?.plan, currency: "DKK" } } as unknown as KeptPlan;
    const booked = (amount: string | null) =>
      toInvoiceNow([one], "2026-12-31", new Set(), () => amount)
        .filter((x) => x.booked)
        .map((x) => x.key);
    // 900 is the row with its invoice on the plan: what is beyond it covers the next, in full or to the krone.
    expect(booked(null)).toEqual([]);
    expect(booked("900")).toEqual([]);
    expect(booked("950")).toEqual([]);
    expect(booked("999.50")).toEqual(["a/small"]);
    expect(booked("1500")).toEqual(["a/small", "a/far"]);
  });

  it("keeps one just marked invoiced in its place while it can be taken back", () => {
    expect(toInvoiceNow(plans, TODAY, new Set(["a/sent"])).map((x) => x.key)).toEqual(["a/sent", "b/large", "a/small", "b/soon"]);
  });
});

describe("the orders whose invoice should be booked by now", () => {
  const order = (id: string, month: string | null) => ({ id, description: id, amount: "100", line: null, month });
  const row = (key: string, commitments?: ProjectRow["commitments"]) => ({ key, number: key, name: key, commitments }) as ProjectRow;
  const now = new Date(2026, 11, 15);

  it("are those expected before this month, the longest overdue first; never one without a month", () => {
    const due = ordersDue(
      [
        row("a", [order("november", "2026-11"), order("december", "2026-12"), order("never", null)]),
        row("b", [order("august", "2026-08")]),
      ],
      now,
    );
    expect(due.map((o) => [o.project.key, o.order.id])).toEqual([
      ["b", "august"],
      ["a", "november"],
    ]);
  });

  it("are none where a project's orders aren't read", () => {
    expect(ordersDue([row("a"), row("b", { unknown: "commitments-not-read" })], now)).toEqual([]);
  });
});

describe("what I dag says", () => {
  const plain = (s: string) => s.replaceAll("\u00a0", " ");
  const sums = { due: parseDecimal("0"), dueCount: 0, next: null, decide: 0, follow: 0 };
  it.each([
    [{ due: parseDecimal("591500"), dueCount: 1, decide: 5 }, "592 t kr. kan faktureres, og 5 fakturaer venter på dig"],
    [{ due: parseDecimal("1250000"), dueCount: 2 }, "1,3 mio. kr. kan faktureres"],
    [{ dueCount: 2, decide: 1 }, "2 rater kan faktureres, og 1 faktura venter på dig"],
    [{ decide: 1 }, "1 faktura venter på dig"],
    // A quote or a budget among them: not invoices alone.
    [{ approve: 1 }, "1 godkendelse venter på dig"],
    [{ decide: 2, approve: 1 }, "3 godkendelser venter på dig"],
    [{ due: parseDecimal("591500"), dueCount: 1, approve: 2 }, "592 t kr. kan faktureres, og 2 godkendelser venter på dig"],
    [{ follow: 1 }, "1 ting at følge op på"],
    [{ next: "2026-12-28" }, "Intet haster. Næste rate er den 28. december 2026"],
    [{}, "Intet venter på dig"],
  ])("%o reads %s", (some, expected) => {
    expect(plain(todaySays(desktopDa, "da", { ...sums, ...some }))).toBe(expected);
  });
  it("says it in English", () => {
    expect(plain(todaySays(desktopEn, "en", { ...sums, due: parseDecimal("591500"), dueCount: 1, decide: 5 }))).toBe(
      "DKK 592k can be invoiced, and 5 invoices wait for you",
    );
  });
});
