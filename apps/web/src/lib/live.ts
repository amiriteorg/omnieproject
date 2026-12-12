import { amountString, money, subtract } from "@omnie/finance";

// Figures the live e-conomic views work out on the page, exactly (with the finance engine, never floats).

type MoneyJson = { readonly amount: string; readonly currency: string; readonly vat: string };
type Fig<R> = { readonly known: true; readonly value: MoneyJson } | { readonly known: false; readonly reason: R };

const unitOf = (m: MoneyJson) => ({ currency: m.currency as "DKK", vat: m.vat as "excl" });

// What's left to invoice of a fixed price: fixed price minus invoiced. Unknown if either is, and unknown
// ("source-mismatch") if they're in different currencies or VAT bases, rather than mixed.
export function leftToInvoice<R>(price: Fig<R>, invoiced: Fig<R>): Fig<R | "source-mismatch"> {
  if (!price.known) return price;
  if (!invoiced.known) return invoiced;
  if (price.value.currency !== invoiced.value.currency || price.value.vat !== invoiced.value.vat) {
    return { known: false, reason: "source-mismatch" };
  }
  const left = subtract(money(price.value.amount, unitOf(price.value)), money(invoiced.value.amount, unitOf(invoiced.value)));
  return { known: true, value: { amount: amountString(left), currency: left.currency, vat: left.vat } };
}
