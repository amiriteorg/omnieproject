import { Dec, decimalString, parseDecimal } from "./decimal.ts";

// Currencies Omnie handles, with their minor units. Add one deliberately.
export const CURRENCIES = { DKK: 2, EUR: 2, SEK: 2, NOK: 2 } as const;
export type Currency = keyof typeof CURRENCIES;

// Whether an amount includes VAT. Profitability is calculated excluding VAT; cash and
// payments include it (plan §2.2). Mixing the two is refused, like mixing currencies.
export type VatBasis = "excl" | "incl";

export interface Unit {
  readonly currency: Currency;
  readonly vat: VatBasis;
}

export interface Money extends Unit {
  readonly amount: Dec;
}

export const DKK_EXCL: Unit = Object.freeze({ currency: "DKK", vat: "excl" });

export class IncompatibleMoneyError extends Error {
  constructor(a: Unit, b: Unit) {
    super(`Cannot combine ${a.currency} (${a.vat}. VAT) with ${b.currency} (${b.vat}. VAT)`);
    this.name = "IncompatibleMoneyError";
  }
}

export class InvalidUnitError extends Error {
  constructor(unit: unknown) {
    super(`Unknown currency or VAT basis: ${String(JSON.stringify(unit)).slice(0, 80)}`);
    this.name = "InvalidUnitError";
  }
}

// Checked at run time: a currency without a known minor unit would round wrongly, and a missing VAT
// basis would let excl. and incl. VAT amounts be combined.
function checkedUnit(unit: Unit): Unit {
  const u = unit as Partial<Unit> | null;
  if (typeof u !== "object" || u === null || typeof u.currency !== "string" || !Object.hasOwn(CURRENCIES, u.currency)) {
    throw new InvalidUnitError(unit);
  }
  if (u.vat !== "excl" && u.vat !== "incl") throw new InvalidUnitError(unit);
  return unit;
}

export function money(amount: string, unit: Unit = DKK_EXCL): Money {
  const u = checkedUnit(unit);
  return Object.freeze({ amount: parseDecimal(amount), currency: u.currency, vat: u.vat });
}

export function zero(unit: Unit = DKK_EXCL): Money {
  const u = checkedUnit(unit);
  return Object.freeze({ amount: new Dec(0), currency: u.currency, vat: u.vat });
}

function make(amount: Dec, unit: Unit): Money {
  return Object.freeze({ amount, currency: unit.currency, vat: unit.vat });
}

// FIN-006: never add amounts in different currencies or on different VAT bases.
export function assertCompatible(a: Unit, b: Unit): void {
  if (a.currency !== b.currency || a.vat !== b.vat) throw new IncompatibleMoneyError(a, b);
}

export function sameUnit(a: Unit, b: Unit): boolean {
  return a.currency === b.currency && a.vat === b.vat;
}

export function add(a: Money, b: Money): Money {
  assertCompatible(a, b);
  return make(a.amount.plus(b.amount), a);
}

export function subtract(a: Money, b: Money): Money {
  assertCompatible(a, b);
  return make(a.amount.minus(b.amount), a);
}

export function negate(a: Money): Money {
  return make(a.amount.negated(), a);
}

// The unit is explicit so an empty list still has a currency and VAT basis.
export function sum(items: readonly Money[], unit: Unit): Money {
  let total = zero(unit);
  for (const item of items) total = add(total, item);
  return total;
}

export function compare(a: Money, b: Money): -1 | 0 | 1 {
  assertCompatible(a, b);
  return a.amount.comparedTo(b.amount) as -1 | 0 | 1;
}

export function isNegative(a: Money): boolean {
  return a.amount.isNegative() && !a.amount.isZero();
}

export function isZero(a: Money): boolean {
  return a.amount.isZero();
}

// Rounds to the currency's minor unit, half away from zero. The rounding policy is a default
// until finance approves one (plan §2.2); calculations keep full precision and round only here.
export function roundToMinorUnit(a: Money): Money {
  return make(a.amount.toDecimalPlaces(CURRENCIES[a.currency], Dec.ROUND_HALF_UP), a);
}

export function amountString(a: Money): string {
  return decimalString(a.amount);
}
