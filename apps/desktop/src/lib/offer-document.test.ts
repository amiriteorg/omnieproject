import { type Calculation, calculate, type PriceRule } from "@omnie/finance";
import { desktopUi } from "@omnie/localization";
import { describe, expect, it } from "vitest";
import type { DocumentBlock, PdfDocument } from "./export.ts";
import offerCase from "./offer-case.json";
import {
  addDays,
  calculationCode,
  carriedOffer,
  defaultOffer,
  freeName,
  HIGH_MARGIN,
  type OfferSource,
  offerDocument,
  offerFlaws,
  recipientLines,
  recipientText,
  today,
  unprintable,
} from "./offer-document.ts";

// Invented figures and names only: two types and the shared costs, priced at a DG of 22 %, to the hundred.
const c = desktopUi("da").calculation.offer;
const NBSP = " ";

function calc(pricing: PriceRule = { rule: "margin", percent: "22", roundTo: "100" }): Calculation {
  return {
    format: 1,
    currency: "DKK",
    pricing,
    budgetLines: [{ number: "1", name: "Montage" }],
    groups: [
      {
        id: "a",
        name: "Type A, hængealtan",
        count: "12",
        description: "Galvaniseret stål og glasværn.",
        lines: [
          { id: "a1", kind: "item", text: "Stålkonsol", quantity: "2", unit: "stk", unitCost: "450.5", budgetLine: "1" },
          { id: "a2", kind: "item", text: "Montage", quantity: "3.5", unit: "time", unitCost: "520", budgetLine: "1" },
          { id: "a3", kind: "percent", text: "Tillæg", percent: "5", budgetLine: "1" },
        ],
      },
      {
        id: "b",
        name: "Type B",
        count: "0",
        lines: [{ id: "b1", kind: "item", text: "Konsol", quantity: "1", unit: "stk", unitCost: "800", budgetLine: "1" }],
      },
      {
        id: "s",
        name: "Byggeplads",
        count: "1",
        lines: [
          { id: "s1", kind: "item", text: "Glasværn", quantity: "4.2", unit: "m", unitCost: "1180.25", budgetLine: "1" },
          { id: "s2", kind: "item", text: "Kørsel", quantity: "1", unit: "stk", unitCost: "950", budgetLine: "1" },
        ],
      },
    ],
  };
}

const source = (
  x: Calculation = calc(),
  saved: OfferSource["saved"] = { id: "7f3a2c1d-0000-4000-8000-000000000001", version: 2 },
): OfferSource => ({
  title: "Altaner, Testvej 12",
  calculation: x,
  figures: calculate(x),
  sender: "Eksempel Altaner ApS",
  to: ["Andelsboligforeningen Testgården", "Testvej 12", "8000 Aarhus C"],
  saved,
  number: "2026-014",
  today: "2026-12-19",
});

function made(s: OfferSource = source()): { document: PdfDocument; name: string } {
  const offer = offerDocument(c, "da", s);
  if (!offer.ok) throw new Error(offer.reason);
  return offer;
}
const block = <K extends DocumentBlock["kind"]>(d: PdfDocument, kind: K) =>
  d.blocks.find((b): b is Extract<DocumentBlock, { kind: K }> => b.kind === kind);

describe("an offer from a calculation (module 2)", () => {
  it("says what each type is, how many, and its price, with the totals and VAT", () => {
    const { document, name } = made();
    // Type A's unit cost is 2 × 450.5 + 3.5 × 520 and 5 %: 2,857.05; at a DG of 22 % that is 3,662.88, to the hundred
    // 3,700. The site's is 5,907.05: 7,573.14, so 7,600. Type B is counted 0 and left out.
    expect(block(document, "table")?.rows).toEqual([
      { cells: ["Type A, hængealtan", "12", "3.700,00", "44.400,00"], note: "Galvaniseret stål og glasværn." },
      { cells: ["Byggeplads", "1", "7.600,00", "7.600,00"] },
    ]);
    expect(block(document, "totals")?.rows).toEqual([
      { label: "I alt ekskl. moms", amount: `52.000,00${NBSP}kr.` },
      { label: `Moms 25${NBSP}%`, amount: `13.000,00${NBSP}kr.` },
      { label: "I alt inkl. moms", amount: `65.000,00${NBSP}kr.`, strong: true },
    ]);
    expect(block(document, "addressed")).toEqual({
      kind: "addressed",
      to: ["Andelsboligforeningen Testgården", "Testvej 12", "8000 Aarhus C"],
      facts: [
        { label: "Dato", value: "19. december 2026" },
        { label: "Gyldigt til", value: "18. januar 2027" },
        { label: "Tilbud nr.", value: "2026-014" },
      ],
    });
    expect(block(document, "title")?.text).toBe("Tilbud: Altaner, Testvej 12");
    expect(document.title).toBe("Tilbud: Altaner, Testvej 12");
    expect(document.mark).toBeUndefined();
    expect(document.footer).toEqual({ text: "Tilbud 2026-014 · v2", page: "Side {page} af {pages}" });
    expect(block(document, "sign")?.lines).toEqual(["Dato og underskrift, kunden", "Dato og underskrift, Eksempel Altaner ApS"]);
    // The number and the date name the file: never the title, which may hold a customer's name or address.
    expect(name).toBe("tilbud-2026-014-2026-12-19.pdf");
  });

  it("without a number of the series, is named by its calculation and version", () => {
    const { document, name } = made({ ...source(), number: null });
    expect(block(document, "addressed")?.facts[2]).toEqual({ label: "Tilbud nr.", value: "7F3A2C1D-2" });
    expect(document.footer.text).toBe("Tilbud 7F3A2C1D-2");
    expect(name).toBe("tilbud-7F3A2C1D-2-2026-12-19.pdf");
  });

  it("never says a cost, the margin or the DG: they stay in the company", () => {
    const x = calc();
    const f = calculate(x);
    const said = JSON.stringify(made().document);
    const da = (d: { toFixed(): string }) =>
      new Intl.NumberFormat("da-DK", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(d.toFixed()));
    // Every number the document says, whole: "7.600,00" is one, and holds no "800".
    const numbers = said.match(/\d[\d.,]*\d|\d/g) ?? [];
    const secrets = [
      f.cost,
      ...f.groups.flatMap((g) => [g.unitCost, g.cost]),
      ...[f.margin, f.ratio].flatMap((m) => (m.known ? [m.value] : [])),
    ];
    for (const secret of secrets.filter((d) => !d.isZero())) {
      expect(numbers, secret.toFixed()).not.toContain(da(secret));
      expect(numbers, secret.toFixed()).not.toContain(secret.toFixed());
    }
    for (const line of x.groups.flatMap((g) => g.lines)) expect(said).not.toContain(line.text);
  });

  it("a draft has no number and says so across every page", () => {
    const { document, name } = made(source(calc(), null));
    expect(document.mark).toBe("UDKAST");
    expect(block(document, "addressed")?.facts.map((f) => f.label)).toEqual(["Dato", "Gyldigt til"]);
    expect(document.footer.text).toBe("Tilbud, udkast");
    expect(name).toBe("tilbud-2026-12-19.pdf");
  });

  it("is in the offer's own words where it has them", () => {
    const x: Calculation = {
      ...calc(),
      offer: {
        title: "Nye altaner",
        intro: "Kære bestyrelse.\nHer er vores tilbud.",
        validDays: 14,
        vatPercent: "12.5",
        payment: "Netto 8 dage.",
        terms: "Givet efter AB 18.",
      },
    };
    const { document } = made(source(x));
    expect(document.title).toBe("Tilbud: Nye altaner");
    expect(block(document, "addressed")?.facts[1]).toEqual({ label: "Gyldigt til", value: "2. januar 2027" });
    expect(block(document, "totals")?.rows[1]).toEqual({ label: `Moms 12,5${NBSP}%`, amount: `6.500,00${NBSP}kr.` });
    expect(document.blocks.map((b) => (b.kind === "heading" || b.kind === "text" ? `${b.kind}: ${b.text}` : b.kind))).toEqual([
      "addressed",
      "title",
      "text: Kære bestyrelse.\nHer er vores tilbud.",
      "table",
      "totals",
      "heading: Betaling",
      "text: Netto 8 dage.",
      "heading: Forbehold og vilkår",
      "text: Givet efter AB 18.",
      "sign",
    ]);
    // Without payment or terms, no heading stands empty.
    const plain = made().document.blocks.map((b) => b.kind);
    expect(plain).toEqual(["addressed", "title", "text", "table", "totals", "sign"]);
    expect(block(made().document, "text")?.text).toBe(defaultOffer(c).intro);
  });

  it("can't be made with nothing to offer, or a type without a price", () => {
    const none = calc();
    expect(offerDocument(c, "da", source({ ...none, groups: none.groups.map((g) => ({ ...g, count: "0" })) }))).toEqual({
      ok: false,
      reason: "no-lines",
    });
    // A fixed price over a cost of 0 has no unit prices.
    const free = calc({ rule: "fixed", amount: "1000", roundTo: "1" });
    const zero = { ...free, groups: free.groups.map((g) => ({ ...g, lines: [] })) };
    expect(offerDocument(c, "da", source(zero))).toEqual({ ok: false, reason: "no-price" });
  });

  it("says each type's count in its own unit, for any trade", () => {
    // A roofer's offer: a roof by the square metre, the gutters by the running metre, the scaffold as one.
    const roof: Calculation = {
      ...calc(),
      groups: [
        {
          id: "r",
          name: "Tagpap, 2 lag",
          count: "480",
          unit: "m²",
          lines: [{ id: "r1", kind: "item", text: "Tagpap", quantity: "1", unit: "m²", unitCost: "310", budgetLine: "1" }],
        },
        {
          id: "g",
          name: "Tagrender",
          count: "62",
          unit: "lbm",
          lines: [{ id: "g1", kind: "item", text: "Zink", quantity: "1", unit: "m", unitCost: "245", budgetLine: "1" }],
        },
        {
          id: "s",
          name: "Stillads",
          count: "1",
          lines: [{ id: "s1", kind: "item", text: "Leje", quantity: "1", unit: "uge", unitCost: "9000", budgetLine: "1" }],
        },
      ],
    };
    expect(block(made(source(roof)).document, "table")?.rows.map((r) => r.cells[1])).toEqual(["480 m²", "62 lbm", "1"]);
  });

  it("carries the firm's own words to the next calculation's offer, but never its title", () => {
    const words = {
      title: "Tagudskiftning, Testvej 3",
      intro: "Tak.",
      validDays: 14,
      vatPercent: "25",
      payment: "Netto 8 dage.",
      terms: "AB 18.",
    };
    expect(carriedOffer(words)).toEqual({ ...words, title: "" });
    expect(carriedOffer(undefined)).toBeUndefined();
  });

  it("numbers and dates as the offer says them", () => {
    expect(calculationCode({ id: "0b9e-41", version: 12 })).toBe("0B9E41-12");
    expect(addDays("2026-12-19", 30)).toBe("2027-01-18");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
  });

  it("says who it is from as a letterhead does, and asks for it where none of it is given", () => {
    const company = { cvr: "12345678", address: "Eksempelvej 1", city: "5000 Odense C", phone: "", email: "tilbud@firma.example" };
    const lines = ["Eksempelvej 1", "5000 Odense C", "CVR 12 34 56 78", "tilbud@firma.example"];
    const got = offerDocument(c, "da", { ...source(), company });
    expect(got.ok && got.document.sender).toEqual({ name: "Eksempel Altaner ApS", lines });
    const asks = (company: OfferSource["company"]) => offerFlaws(c, { ...source(), company }).some((f) => f.code === "no-company");
    expect([asks(company), asks(null), asks(undefined)]).toEqual([false, true, false]);
  });

  it("is the document Rust writes in its own tests (crates/omnie-wasm tests/export.rs)", () => {
    expect(made().document).toEqual(offerCase);
  });

  it("is in English too", () => {
    const en = desktopUi("en").calculation.offer;
    const offer = offerDocument(en, "en", source());
    if (!offer.ok) throw new Error(offer.reason);
    expect(offer.document.lang).toBe("en");
    expect(block(offer.document, "totals")?.rows.map((r) => r.label)).toEqual(["Total excl. VAT", "VAT 25%", "Total incl. VAT"]);
    expect(offer.name).toBe("offer-2026-014-2026-12-19.pdf");
  });
});

describe("what to look at before an offer is sent", () => {
  const codes = (s: OfferSource) => offerFlaws(c, s).map((f) => f.code);

  it("nothing, for a saved offer to someone with every type named and priced", () => {
    expect(offerFlaws(c, source())).toEqual([{ code: "left-out", level: "note", names: ["Type B"] }]);
  });

  it("stops where there is nothing to offer, or a type without a price", () => {
    const x = calc();
    expect(codes(source({ ...x, groups: x.groups.map((g) => ({ ...g, count: "0" })) }))).toEqual(expect.arrayContaining(["no-lines"]));
    const free = calc({ rule: "fixed", amount: "1000", roundTo: "1" });
    expect(codes(source({ ...free, groups: free.groups.map((g) => ({ ...g, lines: [] })) }))).toContain("no-price");
    expect(offerFlaws(c, source()).filter((f) => f.level === "stop")).toEqual([]);
  });

  it("asks about a type still called what it was given, with nothing said of it", () => {
    const x = calc();
    const [a] = x.groups;
    if (!a) throw new Error("fixture missing");
    const flaws = (g: Partial<typeof a>) =>
      offerFlaws(c, source({ ...x, groups: [{ ...a, ...g }] })).filter((f) => f.code === "default-name");
    expect(flaws({ name: "Type A", description: "" })).toEqual([
      { code: "default-name", level: "check", group: a.id, name: "Type A", only: true },
    ]);
    expect(flaws({ name: "Type A", description: "Med glas" })).toEqual([]);
    expect(flaws({ name: "Type Alu", description: "" })).toEqual([]);
  });

  it("finds a type offered for nothing, one without a name, and two with the same", () => {
    const x = calc();
    const [a, , site] = x.groups;
    if (!a || !site) throw new Error("fixture missing");
    const groups = [
      { ...a, name: "  " },
      { ...site, id: "s2", name: "Byggeplads", lines: [] },
      site,
      { ...site, id: "s3", name: "byggeplads " },
    ];
    expect(offerFlaws(c, source({ ...x, groups }))).toEqual([
      { code: "unnamed", level: "check", group: "a" },
      { code: "zero-price", level: "check", group: "s2" },
      { code: "same-name", level: "check", group: "s", name: "Byggeplads" },
      { code: "same-name", level: "check", group: "s3", name: "byggeplads" },
    ]);
  });

  it("says where an agreed price, its unit prices rounded, comes to another", () => {
    // The audit of 2026-12-21: 400.000 agreed, 399.800 offered, said nowhere. 50.000 shared by cost and rounded to the
    // hundred is 12 × 3.600 and 7.300: 50.500.
    const off = calc({ rule: "fixed", amount: "50000", roundTo: "100" });
    expect(offerFlaws(c, source(off)).filter((f) => f.code === "off-agreed")).toEqual([
      { code: "off-agreed", level: "check", agreed: "50000", price: "50500" },
    ]);
    // 52.000 rounds to itself (12 × 3.700 and 7.600): nothing to say. Nor for a price by DG, which agrees to nothing.
    expect(codes(source(calc({ rule: "fixed", amount: "52000", roundTo: "100" })))).not.toContain("off-agreed");
    expect(codes(source())).not.toContain("off-agreed");
  });

  it("says a price under the cost, and a DG high enough to be a slip", () => {
    // The audit of 2026-12-21: a DG of -50 and one of 95 were said nowhere. DG -50 is a price of cost / 1.5.
    const at = (percent: string) => offerFlaws(c, source(calc({ rule: "margin", percent, roundTo: "1" })));
    const loss = at("-50").filter((f) => f.code === "loss" || f.code === "high-margin");
    expect(loss).toHaveLength(1);
    expect(loss[0]?.code).toBe("loss");
    const figures = calculate(calc({ rule: "margin", percent: "-50", roundTo: "1" }));
    if (!figures.margin.known) throw new Error("fixture has no DB");
    expect(loss[0]).toEqual({ code: "loss", level: "check", amount: figures.margin.value.negated().toDecimalPlaces(2).toFixed() });
    expect(at("95").filter((f) => f.code === "high-margin")).toEqual([{ code: "high-margin", level: "check", ratio: "95" }]);
    expect(at(String(HIGH_MARGIN)).map((f) => f.code)).toContain("high-margin");
    // Under it, nothing; at 0 the unit prices, rounded down to the krone, come to 0,65 under the cost of 40.191,65: so
    // it says, as it is so.
    for (const percent of ["59.9", "22"]) expect(at(percent).map((f) => f.code)).not.toContain("loss");
    expect(at("0").filter((f) => f.code === "loss")).toEqual([{ code: "loss", level: "check", amount: "0.65" }]);
    expect(at("59.9").map((f) => f.code)).not.toContain("high-margin");
    expect(codes(source())).not.toContain("loss");
  });

  it("finds an offer to nobody, a draft, and letters the PDF can't show", () => {
    const x: Calculation = { ...calc(), offer: { ...defaultOffer(c), intro: "Til Łukasz og Dvořák 👍" } };
    expect(offerFlaws(c, { ...source(x, null), to: ["", " "] })).toEqual([
      { code: "no-recipient", level: "check" },
      { code: "unprintable", level: "check", letters: "Ł ř 👍" },
      { code: "left-out", level: "note", names: ["Type B"] },
      { code: "draft", level: "note" },
    ]);
  });

  it("says which letters the PDF shows as they are: Danish, Western European, the signs of WinAnsi", () => {
    expect(unprintable("Æblegrød på 25 m² – 1.000 € “citat” • ½\nny linje")).toEqual([]);
    expect(unprintable("č č ł 日\t")).toEqual(["č", "ł", "日", "\t"]);
    // As the PDF writes them (pdf_write's tests): an accent typed apart is put with its letter, and what shows as
    // nothing is left out, so neither is a flaw; an accent with no letter to go with is.
    expect(unprintable("e\u0301")).toEqual([]);
    expect(unprintable("a\u200bb\u00adc\ufeff\u200ed\u2028")).toEqual([]);
    expect(unprintable("q\u0301")).toEqual(["\u0301"]);
  });
});

describe("the panel's small parts", () => {
  it("keeps a recipient to the lines and characters the PDF takes, line breaks and all", () => {
    expect(recipientText("A\r\nB\rC\tD")).toBe("A\nB\nC D");
    expect(recipientText(["1", "2", "3", "4", "5", "6", "7"].join("\n"))).toBe("1\n2\n3\n4\n5\n6");
    expect(recipientText("x".repeat(130)).length).toBe(120);
    // Lines kept while typing, empty ones and spaces included; the offer has the trimmed ones with something in them.
    expect(recipientText("Testgården\n\n")).toBe("Testgården\n\n");
    expect(recipientLines("  Testgården \n\n Testvej 12\n ")).toEqual(["Testgården", "Testvej 12"]);
  });

  it("dates the offer in Denmark, whatever the clock's own zone", () => {
    // 23:30 UTC on the 19th is already the 20th in Copenhagen.
    expect(today(new Date("2026-12-19T23:30:00Z"))).toBe("2026-12-20");
    expect(today(new Date("2026-06-30T21:59:00Z"))).toBe("2026-06-30");
  });

  it("finds a name no other type has, within the length a name may be", () => {
    const x = calc();
    const twice = {
      ...x,
      groups: [...x.groups, { ...x.groups[1], id: "b2", name: "Type B" }, { ...x.groups[1], id: "b3", name: "type b (2)" }],
    } as Calculation;
    expect(freeName(twice, "Type B", 200)).toBe("Type B (3)");
    expect(freeName(x, "y".repeat(200), 200)).toBe(`${"y".repeat(196)} (2)`);
  });
});
