import { describe, expect, it } from "vitest";
import { leftToInvoice } from "./live.ts";

const dkk = (amount: string) => ({ known: true as const, value: { amount, currency: "DKK", vat: "excl" } });

describe("left to invoice", () => {
  it("is the fixed price minus what's invoiced, exactly", () => {
    expect(leftToInvoice(dkk("258816"), dkk("204736.1"))).toEqual(dkk("54079.9"));
    expect(leftToInvoice(dkk("0.3"), dkk("0.1"))).toEqual(dkk("0.2"));
    expect(leftToInvoice(dkk("100"), dkk("150"))).toEqual(dkk("-50"));
  });

  it("is unknown if either figure is, with that figure's reason", () => {
    const none = { known: false as const, reason: "not-provided" };
    expect(leftToInvoice(none, dkk("1"))).toBe(none);
    expect(leftToInvoice(dkk("1"), none)).toBe(none);
  });

  it("is unknown rather than mixing currencies or VAT bases", () => {
    const mismatch = { known: false, reason: "source-mismatch" };
    expect(leftToInvoice(dkk("100"), { known: true, value: { amount: "50", currency: "EUR", vat: "excl" } })).toEqual(mismatch);
    expect(leftToInvoice(dkk("100"), { known: true, value: { amount: "50", currency: "DKK", vat: "incl" } })).toEqual(mismatch);
  });
});
