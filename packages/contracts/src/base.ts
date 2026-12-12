import { z } from "zod";

// Omnie Project's API contract. Money and ratios travel as plain decimal strings, never JSON
// numbers, so nothing is lost to floating point (plan §2.2). An unknown figure carries its reason
// instead of a zero (FIN-011); clients localize the reason.

// An amount: at most 18 integer and 12 fraction digits, the bounds the finance engine accepts.
export const AmountString = z.string().regex(/^-?(0|[1-9]\d{0,17})(\.\d{1,12})?$/, "a decimal amount");
// A computed ratio such as DG, at full precision; clients round for display.
export const RatioString = z
  .string()
  .max(64)
  .regex(/^-?(0|[1-9]\d*)(\.\d+)?$/, "a decimal ratio");

export const CurrencyCode = z.enum(["DKK", "EUR", "SEK", "NOK"]);
export const VatBasis = z.enum(["excl", "incl"]);

export const MoneyJson = z.object({ amount: AmountString, currency: CurrencyCode, vat: VatBasis });
export type MoneyJson = z.infer<typeof MoneyJson>;

export const UnknownReason = z.enum([
  "zero-revenue",
  "negative-revenue",
  "zero-estimate",
  "negative-estimate",
  "source-unavailable",
  "source-mismatch",
  "not-provided",
  "incomplete",
]);

export function figureOf<T extends z.ZodType>(value: T) {
  return z.discriminatedUnion("known", [
    z.object({ known: z.literal(true), value }),
    z.object({ known: z.literal(false), reason: UnknownReason }),
  ]);
}

const Percent = figureOf(RatioString);

export const SourceStatus = z.object({
  // "partial": some source figures could be read and others couldn't.
  status: z.enum(["available", "partial", "unavailable"]),
  // When the figures were read from the source; every source-derived number shows it (ADR-0002).
  retrievedAt: z.iso.datetime().nullable(),
});

// The baselines a summary can compare against. Only the sold baseline exists until budget versions do.
export const Baseline = z.enum(["sold"]);

export const FinancialSummaryJson = z.object({
  projectId: z.string(),
  calculationVersion: z.string(),
  computedAt: z.iso.datetime(),
  baseline: Baseline,
  sold: z.object({ revenue: MoneyJson, cost: MoneyJson, db: MoneyJson, dg: Percent }),
  approved: z.object({ revenue: MoneyJson, pendingChangeRevenue: MoneyJson }),
  forecast: figureOf(z.object({ revenue: MoneyJson, eac: MoneyJson, db: MoneyJson, dg: Percent })),
  variance: figureOf(z.object({ db: MoneyJson, cost: MoneyJson, dgPoints: Percent })),
  costProgress: Percent,
  uninvoiced: figureOf(z.object({ amount: MoneyJson, overbilled: z.boolean() })),
  sources: z.object({ accounting: SourceStatus }),
});
export type FinancialSummaryJson = z.infer<typeof FinancialSummaryJson>;

export const ProjectRefJson = z.object({ id: z.string(), number: z.string(), name: z.string(), currency: CurrencyCode });
export const ProjectListJson = z.object({ projects: z.array(ProjectRefJson) });
export type ProjectListJson = z.infer<typeof ProjectListJson>;

// Every error has a stable code, a message in the request's language and the request ID.
export const ApiErrorJson = z.object({
  error: z.object({ code: z.string(), message: z.string(), requestId: z.string() }),
});
export type ApiErrorJson = z.infer<typeof ApiErrorJson>;
