import { Decimal } from "decimal.js";

// Exact decimal arithmetic for money and ratios. Authoritative money never uses floating point (plan §2.2).
// The constructor is configured here once (34 significant digits, half up) and is not exported from the
// package, so code outside packages/finance can't change its precision or rounding.
export const Dec = Decimal.clone({ precision: 34, rounding: Decimal.ROUND_HALF_UP, toExpNeg: -34, toExpPos: 34 });
export type Dec = Decimal;

// Bounds for an amount: 18 integer and 12 fraction digits, 30 significant digits in all. With 34 digits
// of working precision, sums of up to 10,000 such amounts stay exact.
export const MAX_INTEGER_DIGITS = 18;
export const MAX_FRACTION_DIGITS = 12;

const DECIMAL_STRING = new RegExp(`^-?(0|[1-9]\\d{0,${MAX_INTEGER_DIGITS - 1}})(\\.\\d{1,${MAX_FRACTION_DIGITS}})?$`);

export class InvalidDecimalError extends Error {
  readonly input: unknown;
  constructor(input: unknown) {
    const shown = typeof input === "string" ? JSON.stringify(input.slice(0, 40)) : `a ${input === null ? "null" : typeof input}`;
    super(`Expected a decimal string with at most ${MAX_INTEGER_DIGITS} integer and ${MAX_FRACTION_DIGITS} fraction digits, got ${shown}`);
    this.name = "InvalidDecimalError";
    this.input = input;
  }
}

// Parses a plain decimal string such as "1250000" or "-50000.25". Checked at run time as well as by
// type: parsed JSON can carry numbers, and a JS number may already have lost precision.
export function parseDecimal(value: string): Dec {
  if (typeof value !== "string" || !DECIMAL_STRING.test(value)) throw new InvalidDecimalError(value);
  return new Dec(value);
}

// Plain notation, unrounded, without exponent or trailing zeros: "21.8181…", "-50000", "0".
export function decimalString(value: Dec): string {
  return value.isZero() ? "0" : value.toFixed();
}
