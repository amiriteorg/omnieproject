import { describe, expect, it } from "vitest";
import type { ProjectStade } from "./stade.ts";
import {
  contractOf,
  type InvoiceFigures,
  invoiceFlaws,
  type KeptInvoice,
  progressOf,
  readSubcontract,
  readSubcontractInvoice,
  type Subcontract,
  type SubcontractInvoice,
  stadeProgress,
  subcontractFigures,
  subcontractInvoiceProblem,
} from "./subcontract.ts";

// Invented figures only. A firm's contract of 400,000 with an addition of 50,000 and a deduction of 10,000 (440,000 in
// all), 10 % held back, measured by part "a" of the project's stade: 25 % at October's end, 50 % at November's.

const SC_ID = "11111111-2222-4333-8444-555555555555";

function subcontract(over: Partial<Subcontract> = {}): Subcontract {
  return {
    format: 1,
    currency: "DKK",
    name: "Testmontage ApS",
    trade: "Montage",
    value: "400000",
    extras: [
      { id: "e1", name: "Ekstra værn", value: "50000" },
      { id: "e2", name: "Fradrag for maling", value: "-10000" },
    ],
    retention: "10",
    part: "a",
    note: "",
    ...over,
  };
}

const STADE: ProjectStade = {
  format: 1,
  currency: "DKK",
  parts: [
    { id: "a", name: "Opgang A", value: "2000000" },
    { id: "b", name: "Opgang B", value: "1000000" },
  ],
  months: [
    { month: "2026-10", percents: { a: "25" }, note: "" },
    { month: "2026-11", percents: { a: "50", b: "10" }, note: "" },
  ],
  note: "",
};

function invoice(over: Partial<SubcontractInvoice> = {}): SubcontractInvoice {
  return {
    format: 1,
    subcontract: SC_ID,
    number: "F-1",
    date: "2026-10-28",
    due: null,
    amount: "100000",
    claimed: null,
    assessed: null,
    approved: null,
    hold: "",
    note: "",
    ...over,
  };
}

const KEPT: readonly KeptInvoice[] = [
  // Listed out of order: the figures go by date.
  {
    id: "i3",
    invoice: invoice({ number: "F-3", date: "2026-12-05", amount: "250000", hold: "Mangler dokumentation for værn" }),
    approved: false,
  },
  { id: "i1", invoice: invoice({ approved: "99000" }), approved: true },
  {
    id: "i2",
    invoice: invoice({ number: "F-2", date: "2026-11-25", due: "2026-12-20", amount: "120000", claimed: "60" }),
    approved: false,
  },
];

const json = (v: unknown) => JSON.parse(JSON.stringify(v));
const problemsOf = (read: { ok: boolean; problems?: readonly { path: string; problem: string }[] }) =>
  read.ok ? [] : (read.problems ?? []).map((p) => `${p.path} ${p.problem}`);

describe("a subcontract", () => {
  it("is read as written, with the contract its sum and every addition", () => {
    const read = readSubcontract(json(subcontract()));
    expect(read.ok).toBe(true);
    if (read.ok) expect(contractOf(read.subcontract).toFixed()).toBe("440000");
    expect(readSubcontract(json(subcontract({ part: null, trade: "" }))).ok).toBe(true);
  });

  it("refuses what isn't a subcontract", () => {
    expect(problemsOf(readSubcontract(json({ ...subcontract(), phone: "12345678" })))).toEqual(["phone unknown"]);
    expect(problemsOf(readSubcontract(json(subcontract({ retention: "51" }))))).toEqual(["retention out-of-range"]);
    expect(problemsOf(readSubcontract(json(subcontract({ name: "  " }))))).toEqual(["name missing"]);
    expect(problemsOf(readSubcontract(json(subcontract({ value: "-1" }))))).toEqual(["value not-a-number"]);
    expect(problemsOf(readSubcontract(json(subcontract({ currency: "XYZ" as "DKK" }))))).toEqual(["currency unknown"]);
    const twice = subcontract({
      extras: [
        { id: "e1", name: "A", value: "1" },
        { id: "e1", name: "B", value: "2" },
      ],
    });
    expect(problemsOf(readSubcontract(json(twice)))).toEqual(["extras.1.id duplicate"]);
    // Deductions never take the contract below nothing.
    expect(
      problemsOf(readSubcontract(json(subcontract({ value: "1000", extras: [{ id: "d", name: "Fradrag", value: "-1000.01" }] })))),
    ).toEqual(["extras out-of-range"]);
  });
});

describe("a subcontractor's invoice", () => {
  it("is read as written: a credit note below 0, approved for all of itself", () => {
    expect(readSubcontractInvoice(json(invoice({ due: "2026-11-27", claimed: "30", assessed: "25", approved: "99000" }))).ok).toBe(true);
    expect(readSubcontractInvoice(json(invoice({ amount: "-20000", approved: "-20000" }))).ok).toBe(true);
  });

  it("refuses what isn't an invoice", () => {
    expect(problemsOf(readSubcontractInvoice(json(invoice({ subcontract: "nope" }))))).toEqual(["subcontract not-text"]);
    expect(problemsOf(readSubcontractInvoice(json(invoice({ due: "2026-10-27" }))))).toEqual(["due out-of-range"]);
    expect(problemsOf(readSubcontractInvoice(json(invoice({ date: "2026-02-30" }))))).toEqual(["date out-of-range"]);
    expect(problemsOf(readSubcontractInvoice(json(invoice({ amount: "0" }))))).toEqual(["amount out-of-range"]);
    expect(problemsOf(readSubcontractInvoice(json(invoice({ claimed: "100.5" }))))).toEqual(["claimed out-of-range"]);
    // What is approved is of this invoice, at most all of it, of its own sign.
    expect(problemsOf(readSubcontractInvoice(json(invoice({ approved: "100000.01" }))))).toEqual(["approved out-of-range"]);
    expect(problemsOf(readSubcontractInvoice(json(invoice({ approved: "-1" }))))).toEqual(["approved out-of-range"]);
    expect(problemsOf(readSubcontractInvoice(json(invoice({ amount: "-20000", approved: "-10000" }))))).toEqual(["approved out-of-range"]);
    expect(problemsOf(readSubcontractInvoice(json({ ...invoice(), iban: "DK00" })))).toEqual(["iban unknown"]);
  });
});

describe("judged by the progress", () => {
  it("takes a stade part's completion at the newest month's end on or before the invoice's", () => {
    expect(stadeProgress(STADE, "a", "2026-10")?.percent.toFixed()).toBe("25");
    expect(stadeProgress(STADE, "a", "2027-01")).toMatchObject({ from: "stade", month: "2026-11" });
    expect(stadeProgress(STADE, "a", "2026-09")).toBeNull();
    expect(stadeProgress(STADE, "z", "2026-11")).toBeNull();
    // A month that doesn't name the part counts it 0.
    expect(stadeProgress(STADE, "b", "2026-10")?.percent.toFixed()).toBe("0");
  });

  it("takes what the office says over the stade, and nothing where neither says", () => {
    expect(progressOf(subcontract(), invoice({ assessed: "40" }), STADE)).toMatchObject({ from: "assessed", month: null });
    expect(progressOf(subcontract(), invoice(), STADE)?.percent.toFixed()).toBe("25");
    expect(progressOf(subcontract({ part: null }), invoice(), STADE)).toBeNull();
    expect(progressOf(subcontract(), invoice(), null)).toBeNull();
  });
});

describe("the figures", () => {
  const s = subcontract();
  const f = subcontractFigures(s, KEPT, (inv) => progressOf(s, inv, STADE));
  const of = (id: string) => f.invoices.find((i) => i.id === id) as InvoiceFigures;

  it("judges each invoice, oldest first, by what the work justifies less what was approved before", () => {
    expect(f.invoices.map((i) => `${i.id} ${i.state}`)).toEqual(["i1 approved", "i2 waiting", "i3 held"]);
    // 440,000 × 25 % × 90 %: the first asked 1,000 more than the work justified, and was approved for what it did.
    expect([of("i1").justified?.toFixed(), of("i1").may?.toFixed(), of("i1").beyond?.toFixed()]).toEqual(["99000", "99000", "1000"]);
    // 440,000 × 50 % × 90 % = 198,000, less 99,000 approved before: 99,000 of the 120,000 asked.
    expect([of("i2").justified?.toFixed(), of("i2").approvedBefore.toFixed(), of("i2").may?.toFixed(), of("i2").beyond?.toFixed()]).toEqual(
      ["198000", "99000", "99000", "21000"],
    );
    expect([of("i3").invoicedTo.toFixed(), of("i3").beyondContract]).toEqual(["470000", true]);
  });

  it("sums the subcontract: invoiced, approved, held, waiting, earned, held back and left", () => {
    expect({
      contract: f.contract.toFixed(),
      invoiced: f.invoiced.toFixed(),
      approved: f.approved.toFixed(),
      held: f.held.toFixed(),
      waiting: f.waiting.toFixed(),
      earned: f.earned?.toFixed(),
      retained: f.retained.toFixed(),
      left: f.left.toFixed(),
    }).toEqual({
      contract: "440000",
      invoiced: "470000",
      approved: "99000",
      held: "250000",
      waiting: "120000",
      earned: "220000",
      // 99,000 is 90 % of the work behind it: 11,000 held back.
      retained: "11000",
      left: "-30000",
    });
  });

  it("counts every approval against one still to decide, whatever its date: approving the newer first frees nothing", () => {
    // F-2 (November, 50 %) approved for 198,000 before F-1 (October, 25 %) is decided: the work justified 99,000 by
    // October, and 198,000 is approved already, so F-1 may be approved for nothing.
    const later = subcontractFigures(
      s,
      [
        { id: "i1", invoice: invoice(), approved: false },
        { id: "i2", invoice: invoice({ number: "F-2", date: "2026-11-25", amount: "198000", approved: "198000" }), approved: true },
      ],
      (inv) => progressOf(s, inv, STADE),
    );
    const first = later.invoices.find((i) => i.id === "i1") as InvoiceFigures;
    expect([first.justified?.toFixed(), first.approvedBefore.toFixed(), first.may?.toFixed(), first.beyond?.toFixed()]).toEqual([
      "99000",
      "198000",
      "0",
      "100000",
    ]);
    // An approved invoice keeps what was approved before it by date: it was decided then.
    expect(later.invoices.find((i) => i.id === "i2")?.approvedBefore.toFixed()).toBe("0");
  });

  it("counts what the invoices still to decide before one may be approved for, so two don't each take the same room", () => {
    // The audit of 2026-12-21: two waiting from one firm, each judged alone, were each "may be approved for" all the
    // room the work left. 198,000 justified at 50 %, 99,000 approved: 99,000 of room. F-2 (60,000) is first by date
    // and takes 60,000 of it; F-3 (100,000) may be approved for the 39,000 left, and goes 61,000 beyond.
    const two = subcontractFigures(
      s,
      [
        { id: "i1", invoice: invoice({ amount: "99000" }), approved: true },
        { id: "i2", invoice: invoice({ number: "F-2", date: "2026-11-20", amount: "60000", assessed: "50" }), approved: false },
        { id: "i3", invoice: invoice({ number: "F-3", date: "2026-11-25", amount: "100000", assessed: "50" }), approved: false },
      ],
      (inv) => progressOf(s, inv, STADE),
    );
    const at = (id: string) => two.invoices.find((i) => i.id === id) as InvoiceFigures;
    expect([at("i2").waitingBefore.toFixed(), at("i2").may?.toFixed(), at("i2").beyond]).toEqual(["0", "60000", null]);
    expect([at("i3").waitingBefore.toFixed(), at("i3").may?.toFixed(), at("i3").beyond?.toFixed()]).toEqual(["60000", "39000", "61000"]);
    // Together they may be approved for the room the work leaves, no more.
    expect(
      at("i2")
        .may?.plus(at("i3").may ?? 0)
        .toFixed(),
    ).toBe("99000");
    // One held counts as one waiting: it comes first, and may yet be approved.
    const held = subcontractFigures(
      s,
      [
        { id: "i1", invoice: invoice({ amount: "99000" }), approved: true },
        {
          id: "i2",
          invoice: invoice({ number: "F-2", date: "2026-11-20", amount: "60000", assessed: "50", hold: "Mangler" }),
          approved: false,
        },
        { id: "i3", invoice: invoice({ number: "F-3", date: "2026-11-25", amount: "100000", assessed: "50" }), approved: false },
      ],
      (inv) => progressOf(s, inv, STADE),
    );
    expect(held.invoices.find((i) => i.id === "i3")?.may?.toFixed()).toBe("39000");
    // An approved invoice was decided on its own: nothing waiting counts against it.
    expect(at("i1").waitingBefore.toFixed()).toBe("0");
  });

  // NA-2077 of the demo: 195,000 asked, 169,490 approved, and the firm credits the 25,510 it wasn't given. It was taken off
  // what is approved a second time: 143,980 where 169,490 is (the usability test of 2026-12-22 led here).
  it("takes a credit note from what was turned down first, so nothing is taken off twice", () => {
    const part = { id: "p", invoice: invoice({ amount: "195000", approved: "169490" }), approved: true };
    const credit = (amount: string, date = "2026-12-20") => ({
      id: "c",
      invoice: invoice({ number: "K", date, amount, approved: amount }),
      approved: true,
    });
    const at = (kept: KeptInvoice[]) => {
      const f = subcontractFigures(s, kept, () => null);
      return [f.invoiced.toFixed(), f.approved.toFixed(), f.turnedDown.toFixed()];
    };
    expect(at([part])).toEqual(["195000", "169490", "25510"]);
    expect(at([part, credit("-25510")])).toEqual(["169490", "169490", "0"]);
    // All of it credited, as one approved in error is: nothing is approved, and nothing is left turned down.
    expect(at([part, credit("-195000")])).toEqual(["0", "0", "0"]);
    // Dated before it, the same.
    expect(at([credit("-25510", "2026-01-02"), part])).toEqual(["169490", "169490", "0"]);
    // Still to decide, it changes nothing yet.
    expect(at([part, { ...credit("-25510"), approved: false }])).toEqual(["169490", "169490", "25510"]);
  });

  it("approves a credit note for all of itself, and judges nothing with no progress", () => {
    const credit = subcontractFigures(s, [{ id: "c", invoice: invoice({ amount: "-20000" }), approved: false }], () => null);
    expect([credit.invoices[0]?.may?.toFixed(), credit.invoices[0]?.beyond]).toEqual(["-20000", null]);
    const none = subcontractFigures(s, [{ id: "n", invoice: invoice(), approved: false }], () => null);
    expect([none.invoices[0]?.may, none.invoices[0]?.justified, none.earned]).toEqual([null, null, null]);
  });
});

describe("what Omnie finds", () => {
  const s = subcontract();
  const f = subcontractFigures(s, KEPT, (inv) => progressOf(s, inv, STADE));
  const flaws = (id: string) => {
    const kept = KEPT.find((k) => k.id === id) as KeptInvoice;
    return invoiceFlaws(kept.invoice, f.invoices.find((i) => i.id === id) as InvoiceFigures, f.contract, "2026-12-15").map((x) =>
      [
        x.kind,
        ...Object.entries(x)
          .filter(([k]) => k !== "kind")
          .map(([, v]) => String(v)),
      ].join(" "),
    );
  };

  it("finds nothing on an approved invoice: it was decided", () => {
    expect(flaws("i1")).toEqual([]);
  });

  it("finds an invoice beyond the work, claimed ahead, and due in 5 days", () => {
    expect(flaws("i2")).toEqual(["beyond-work 21000 99000", "claimed-ahead 60 50", "due 5"]);
  });

  it("finds one held past the contract and beyond the work, and a stade behind", () => {
    // F-2, waiting and first by date, may take the 99,000 of room the work leaves; F-3 after it may take none of it
    // (judged alone, both were "may be approved for 99,000": the audit of 2026-12-21).
    expect(flaws("i3")).toEqual(["beyond-contract 30000", "beyond-work 250000 0"]);
    // In January, November's stade is behind: December's is the newest it could say.
    const late = invoice({ number: "F-4", date: "2027-01-08", amount: "1000" });
    const g = subcontractFigures(s, [{ id: "late", invoice: late, approved: false }], (inv) => progressOf(s, inv, STADE));
    expect(invoiceFlaws(late, g.invoices[0] as InvoiceFigures, g.contract, "2027-01-10").map((x) => x.kind)).toEqual(["stade-old"]);
  });

  it("finds one with nothing to judge it by, and one overdue", () => {
    const loose = subcontract({ part: null });
    const inv = invoice({ due: "2026-12-01" });
    const g = subcontractFigures(loose, [{ id: "x", invoice: inv, approved: false }], (i) => progressOf(loose, i, STADE));
    expect(invoiceFlaws(inv, g.invoices[0] as InvoiceFigures, g.contract, "2026-12-15").map((x) => x.kind)).toEqual(["no-progress", "due"]);
    expect(invoiceFlaws(inv, g.invoices[0] as InvoiceFigures, g.contract, "2026-12-15").at(-1)).toEqual({ kind: "due", days: -14 });
  });

  it("finds one dated after today, which is likely a typing error (the audit of 2026-12-20, M17); not one dated today", () => {
    const ahead = invoice({ number: "T-1", date: "2027-06-01", amount: "1000" });
    const g = subcontractFigures(s, [{ id: "t", invoice: ahead, approved: false }], (inv) => progressOf(s, inv, STADE));
    const found = invoiceFlaws(ahead, g.invoices[0] as InvoiceFigures, g.contract, "2026-12-15");
    expect(found.find((x) => x.kind === "dated-ahead")).toEqual({ kind: "dated-ahead", date: "2027-06-01" });
    const today = invoice({ number: "T-2", date: "2026-12-15", amount: "1000" });
    const h = subcontractFigures(s, [{ id: "u", invoice: today, approved: false }], (inv) => progressOf(s, inv, STADE));
    expect(invoiceFlaws(today, h.invoices[0] as InvoiceFigures, h.contract, "2026-12-15").map((x) => x.kind)).not.toContain("dated-ahead");
  });
});

describe("the portal's rules", () => {
  const others = [
    { id: "i1", number: "F-1" },
    { id: "i2", number: "F-2" },
  ];
  it("refuses an invoice on another project's subcontract, or a number the subcontract has", () => {
    expect(subcontractInvoiceProblem(null, invoice(), false, [], others)).toBe("subcontract-missing");
    expect(subcontractInvoiceProblem(null, invoice({ number: "f-2" }), false, [SC_ID], others)).toBe("invoice-number-exists");
    expect(subcontractInvoiceProblem("i2", invoice({ number: "F-2" }), false, [SC_ID], others)).toBeNull();
    expect(subcontractInvoiceProblem(null, invoice({ number: "F-9" }), false, [SC_ID], others)).toBeNull();
  });

  it("approves only with what is approved of it, and never one on hold", () => {
    expect(subcontractInvoiceProblem("i1", invoice(), true, [SC_ID], others)).toBe("approved-missing");
    expect(subcontractInvoiceProblem("i1", invoice({ approved: "99000", hold: "Mangler" }), true, [SC_ID], others)).toBe("invoice-held");
    expect(subcontractInvoiceProblem("i1", invoice({ approved: "99000" }), true, [SC_ID], others)).toBeNull();
  });
});
