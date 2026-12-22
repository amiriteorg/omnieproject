import type { ProjectChangeOrder } from "@omnie/finance";
import { desktopUi } from "@omnie/localization";
import { describe, expect, it } from "vitest";
import { canPrint, changeOrderDocument } from "./change-order-document.ts";

// Invented figures and names only.
const order: ProjectChangeOrder = {
  format: 1,
  currency: "DKK",
  number: "AS-3",
  state: "submitted",
  description: "Ekstra gelænder på 2. sal.",
  revenue: "12500.5",
  lines: [{ number: "1", name: "Montage", cost: "8123" }],
};
const paper = {
  order,
  project: { number: "036", label: "036 Prøvevej 12" },
  sender: "Eksempel Altaner ApS",
  saved: true,
  signedOn: null,
  today: "2026-12-22",
};
const made = (over: Partial<typeof paper> | { signedOn: string } = {}, lang: "da" | "en" = "da") =>
  changeOrderDocument(desktopUi(lang).changeOrderRecords.editor.paper, lang, { ...paper, ...over });
const said = (x: unknown) => JSON.stringify(x).replace(/[  ]/g, " ");

describe("the change order the customer signs (module 4)", () => {
  it("says what is agreed and what it costs the customer, with the places to sign", () => {
    const { document, name } = made();
    expect(document.title).toBe("Aftaleseddel nr. AS-3");
    expect(said(document.blocks)).toContain("Ekstra gelænder på 2. sal.");
    expect(said(document.blocks)).toContain('"label":"Pris ekskl. moms","amount":"12.500,50 kr."');
    expect(document.blocks.at(-1)).toEqual({
      kind: "sign",
      lines: ["Dato og underskrift, kunden", "Dato og underskrift, Eksempel Altaner ApS"],
    });
    expect(document.mark).toBeUndefined();
    // The numbers alone: a project's name may be an address.
    expect(name).toBe("aftaleseddel-036-AS-3-2026-12-22.pdf");
  });

  it("never says what it costs the firm, its DB or its DG", () => {
    const all = said(made().document);
    for (const own of ["8.123", "8123", "4.377", "Montage", "DB", "DG", "Omkostning"]) expect(all).not.toContain(own);
  });

  it("is marked across the page while it isn't saved as it stands", () => {
    expect(made({ saved: false }).document.mark).toBe("UDKAST");
  });

  it("signed, says when, with no places left to sign", () => {
    const { document } = made({ signedOn: "2026-12-20" });
    expect(said(document.blocks)).toContain("20. december 2026");
    expect(document.blocks.some((b) => b.kind === "sign")).toBe(false);
  });

  it("writes a deduction with a true minus, and is in English too", () => {
    const less = changeOrderDocument(desktopUi("da").changeOrderRecords.editor.paper, "da", {
      ...paper,
      order: { ...order, revenue: "-900" },
    });
    expect(said(less.document.blocks)).toContain("−900,00 kr.");
    expect(made({}, "en").document.title).toBe("Change order no. AS-3");
  });

  it("needs a project, a number and what is agreed", () => {
    expect(canPrint(order, "036")).toBe(true);
    expect(canPrint(order, null)).toBe(false);
    expect(canPrint({ ...order, number: " " }, "036")).toBe(false);
    expect(canPrint({ ...order, description: " " }, "036")).toBe(false);
  });
});
