export {
  type Bridge,
  type BridgeInputs,
  BridgeMismatchError,
  type BridgeStep,
  marginBridge,
  type WorkInProgress,
  workInProgress,
} from "./bridge.ts";
export {
  type BudgetLine,
  type BudgetLineFigures,
  CALCULATION_ENGINE,
  CALCULATION_FORMAT,
  CALCULATION_LIMITS,
  type Calculation,
  type CalculationFigures,
  type CalculationGroup,
  type CalculationLine,
  type CalculationProblem,
  calculate,
  type GroupFigures,
  type PriceRule,
  type ReadCalculation,
  ROUNDING_STEPS,
  type RoundingStep,
  readCalculation,
  type StoredFigures,
  storedFigures,
} from "./calculation.ts";
export {
  type AssumptionStatus,
  approvedBudgetCost,
  approvedContractRevenue,
  type ChangeOrder,
  type ChangeOrderKind,
  type ChangeOrderStatus,
  type ForecastAssumption,
  forecastRevenue,
  PENDING_STATUSES,
  pendingChangeRevenue,
} from "./contract.ts";
// The configured Decimal constructor stays inside this package; only its type is exported.
export { type Dec, decimalString, InvalidDecimalError, MAX_FRACTION_DIGITS, MAX_INTEGER_DIGITS, parseDecimal } from "./decimal.ts";
export {
  combine,
  type Figure,
  flatMapFigure,
  known,
  mapFigure,
  UNKNOWN_REASONS,
  type UnknownReason,
  unknown,
} from "./figure.ts";
export {
  type Baseline,
  type CostToComplete,
  estimateAtCompletion,
  type Forecast,
  forecast,
  type RemainingCommitment,
  remainingCommitment,
  type Variance,
  varianceToBaseline,
} from "./forecast.ts";
export { contributionMargin, contributionRatio } from "./margin.ts";
export {
  add,
  amountString,
  assertCompatible,
  CURRENCIES,
  type Currency,
  compare,
  DKK_EXCL,
  IncompatibleMoneyError,
  InvalidUnitError,
  isNegative,
  isZero,
  type Money,
  money,
  negate,
  roundToMinorUnit,
  sameUnit,
  subtract,
  sum,
  type Unit,
  type VatBasis,
  zero,
} from "./money.ts";
export { type PortfolioMargin, type ProjectMargin, portfolioMargin } from "./portfolio.ts";
export { costProgress, type Uninvoiced, uninvoicedContract } from "./progress.ts";
export { CALCULATION_VERSION, type ProjectInputs, type ProjectSummary, projectSummary } from "./summary.ts";
