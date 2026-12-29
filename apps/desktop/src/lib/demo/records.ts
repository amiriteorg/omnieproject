import {
  approvalProblem,
  approvedDayProblem,
  type BasisProblem,
  basisProblem,
  type Company,
  changeOrderProblem,
  changeOrdersProblem,
  DEFAULT_SETTINGS,
  EMPTY_CREW_PLAN,
  forgetAway,
  type HoursApproval,
  hoursByProject,
  type LostReason,
  newestApproved,
  newQuote,
  type OfficeClose,
  onCrew,
  oneOf,
  type ProjectCrew,
  paymentPlanProblem,
  plannedOn,
  progressOf,
  type Quote,
  type QuoteSource,
  quoteProblem,
  readBudget,
  readCalculation,
  readChangeOrder,
  readCrew,
  readCrewPlan,
  readHoursApproval,
  readOfficeBudgetSource,
  readOfficeClose,
  readOfficeCloseKey,
  readOfficeCostTypes,
  readOfficeEdits,
  readOfficeOrders,
  readOfficePhases,
  readPaymentPlan,
  readQuote,
  readRates,
  readResponsible,
  readSettings,
  readStade,
  readSubcontract,
  readSubcontractInvoice,
  readTimesheet,
  responsibleProblem,
  type SharedCrewPlan,
  type SubcontractInvoice,
  settingsProblem,
  stadeProblem,
  storedBudgetFigures,
  storedChangeOrderFigures,
  storedFigures,
  storedPaymentPlanFigures,
  storedStadeFigures,
  storedTimesheetFigures,
  subcontractFigures,
  subcontractInvoiceProblem,
  type Timesheet,
  timesheetProblem,
  withUsers,
  workOf,
} from "@omnie/finance";
import { DEMO_FITTER, DEMO_PEOPLE, type DemoPerson } from "../demo-people.ts";
import { holds } from "../held.ts";
import { copenhagenDay } from "../my-hours.ts";
import type {
  Customer,
  Draft,
  HoursCost,
  KeptCrew,
  Names,
  RecordHead,
  Records,
  RecordsFailure,
  Result,
  StoredRecord,
  VersionInfo,
  Written,
} from "../records.ts";
import {
  AUDIT_AT_ONCE,
  AUDIT_READERS,
  type AuditEvent,
  CREW_PLAN_ROLES,
  HOURS_COST_READERS,
  mayApprove,
  mayRead,
  mayWrite,
  RECORD_KINDS,
  type RecordKind,
} from "../records.ts";
import { holdsUnsaved } from "../unsaved.ts";
import { commitments, company, crew as inventedCrew, phases } from "./portfolio.ts";

// The demo's records (vite --mode demo): the organization's store as the portal keeps it (ADR-0010), in the page's
// memory only, with the portal's rules: a save names the version it was made from and is refused as a conflict if that is
// no longer the newest, an approval freezes a record, nothing is deleted, and a calculation is read and its figures worked
// out by @omnie/finance as the portal does; a budget belongs to a project and is made only from what it may be (module 3,
// `basisProblem`); a change order belongs to a project, has the project's one number, and isn't signed once decided
// against (module 4, `changeOrderProblem`); who is on a project, a person's month of hours and what an hour costs (module 7),
// with a fitter's reach: the demo is seen as one of its people (lib/demo-people.ts), and a fitter reaches
// their own timesheets and the projects they are on, nothing else, as the portal has it; subcontracts and their invoices
// (module 8), an invoice on one of its project's subcontracts, its number once there, approved only with what is approved
// of it and no hold (`subcontractInvoiceProblem`). Two invented calculations to start from and
// a year of quotes, four stades and a payment
// plan for each of those projects, five fitters on five projects with their hours, six firms with their invoices. Gone
// when the page is closed.

export const DEMO_PERSON = DEMO_PEOPLE[0];
const FITTERS = [
  DEMO_FITTER,
  { id: "demo-sara", name: "Sara Lind" },
  { id: "demo-ahmed", name: "Ahmed Rahimi" },
  { id: "demo-peter", name: "Peter Holm" },
  { id: "demo-nora", name: "Nora Bech" },
  // On no project yet: one to put on a crew.
  { id: "demo-jonas", name: "Jonas Friis" },
] as const;
/** The office, for who runs a project and who sells. */
const PEOPLE = [
  ...DEMO_PEOPLE.filter((p) => ["management", "finance", "project-manager", "sales"].includes(p.role)),
  { id: "demo-jakob", name: "Jakob Storm" },
] as const;
/** The one of the demo's people with this role. */
const personOf = (role: string): DemoPerson => DEMO_PEOPLE.find((p) => p.role === role) ?? DEMO_PERSON;
/** Who runs each of the invented projects, and who sold it. 046 is without a manager: one to choose. */
const RESPONSIBLE = [
  { project: "036", manager: "demo-line", seller: "demo-mette" },
  { project: "038", manager: "demo-jakob", seller: "demo-mette" },
  { project: "039", manager: "demo-line", seller: "demo" },
  { project: "041", manager: "demo-jakob", seller: "demo-mette" },
  { project: "044", manager: "demo-line", seller: "demo" },
  { project: "046", manager: null, seller: "demo-mette" },
  { project: "048", manager: "demo-jakob", seller: "demo" },
] as const;
const USERS = FITTERS.map((p) => ({ user: p.id, name: p.name }));
const NAMES: Names = Object.fromEntries([...DEMO_PEOPLE, ...PEOPLE, ...FITTERS].map((p) => [p.id, p.name]));

interface Kept {
  head: RecordHead;
  readonly versions: { readonly info: VersionInfo; readonly body: unknown }[];
}

/** What the office shares (ADR-0010 amendment 7), as the portal's KINDS have it: one a project or an organization, but for the
 * closes, each made after the month's last. */
const OFFICE = {
  orders: readOfficeOrders,
  phases: readOfficePhases,
  "month-close": readOfficeClose,
  "close-key": readOfficeCloseKey,
  "cost-types": readOfficeCostTypes,
  "budget-source": readOfficeBudgetSource,
  "budget-edits": readOfficeEdits,
} as const;
const OF_A_PROJECT: readonly string[] = ["orders", "phases", "budget-edits"];
const FIXED: readonly string[] = ["month-close", "close-key"];

/** What the portal keeps of a body: for a calculation, the calculation as read with its figures; problems otherwise. */
function prepare(
  kind: string,
  body: unknown,
): { readonly ok: true; readonly body: unknown } | { readonly ok: false; readonly problems: { path: string; problem: string }[] } {
  if (kind === "budget") {
    const read = readBudget(body);
    if (!read.ok) return { ok: false, problems: [...read.problems] };
    return { ok: true, body: { ...read.budget, figures: storedBudgetFigures(read.figures) } };
  }
  if (kind === "change-order") {
    const read = readChangeOrder(body);
    if (!read.ok) return { ok: false, problems: [...read.problems] };
    return { ok: true, body: { ...read.order, figures: storedChangeOrderFigures(read.figures) } };
  }
  if (kind === "payment-plan") {
    const read = readPaymentPlan(body);
    if (!read.ok) return { ok: false, problems: [...read.problems] };
    return { ok: true, body: { ...read.plan, figures: storedPaymentPlanFigures(read.figures) } };
  }
  if (kind === "stade") {
    const read = readStade(body);
    if (!read.ok) return { ok: false, problems: [...read.problems] };
    return { ok: true, body: { ...read.stade, figures: storedStadeFigures(read.figures) } };
  }
  if (kind === "crew") {
    const read = readCrew(body);
    return read.ok ? { ok: true, body: { ...read.crew } } : { ok: false, problems: [...read.problems] };
  }
  if (kind === "timesheet") {
    const read = readTimesheet(body);
    if (!read.ok) return { ok: false, problems: [...read.problems] };
    return { ok: true, body: { ...read.timesheet, figures: storedTimesheetFigures(read.figures) } };
  }
  if (kind === "hours-approval") {
    const read = readHoursApproval(body);
    return read.ok ? { ok: true, body: { ...read.approval } } : { ok: false, problems: [...read.problems] };
  }
  if (kind === "rates") {
    const read = readRates(body);
    return read.ok ? { ok: true, body: { ...read.rates } } : { ok: false, problems: [...read.problems] };
  }
  if (kind === "subcontract") {
    const read = readSubcontract(body);
    return read.ok ? { ok: true, body: { ...read.subcontract } } : { ok: false, problems: [...read.problems] };
  }
  if (kind === "subcontract-invoice") {
    const read = readSubcontractInvoice(body);
    return read.ok ? { ok: true, body: { ...read.invoice } } : { ok: false, problems: [...read.problems] };
  }
  if (kind === "settings") {
    const read = readSettings(body);
    return read.ok ? { ok: true, body: { ...read.settings } } : { ok: false, problems: [...read.problems] };
  }
  if (kind === "responsible") {
    const read = readResponsible(body);
    return read.ok ? { ok: true, body: { ...read.responsible } } : { ok: false, problems: [...read.problems] };
  }
  if (kind === "quote") {
    const read = readQuote(body);
    return read.ok ? { ok: true, body: { ...read.quote } } : { ok: false, problems: [...read.problems] };
  }
  const office = OFFICE[kind as keyof typeof OFFICE];
  if (office) {
    const read = office(body);
    return read.ok ? { ok: true, body: { ...read.value } } : { ok: false, problems: [...read.problems] };
  }
  if (kind !== "calculation") return { ok: false, problems: [{ path: "", problem: "unknown" }] };
  const read = readCalculation(body);
  if (!read.ok) return { ok: false, problems: [...read.problems] };
  return { ok: true, body: { ...read.calculation, figures: storedFigures(read.figures) } };
}

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// ---- The invented stades (module 6) -----------------------------------------------------------------------------------

// The demo firm's projects under way (demo/portfolio.ts): their parts at the approved revenue there (the contract and its
// signed changes), and how far the work got, month by month, from the sheet's first month to the month just ended. The
// pace differs, so the list shows a project invoiced behind its work and one ahead of it.
interface StadeSpec {
  readonly project: string;
  readonly name: string;
  /** Months from this one to the first measured (-8: eight months ago). */
  readonly start: number;
  /** How far the work has got by the month just ended, 0–1, and how it got there: below 1 early, above 1 late. */
  readonly done: number;
  readonly pace: number;
  readonly parts: readonly { readonly id: string; readonly name: string; readonly value: string; readonly from?: number }[];
}

const STADES: readonly StadeSpec[] = [
  {
    project: "036",
    name: "Strandvejen 12",
    start: -8,
    done: 0.95,
    pace: 0.75,
    parts: [
      { id: "a", name: "Opgang A", value: "1040000" },
      { id: "b", name: "Opgang B", value: "800000" },
      { id: "t1", name: "Tillægsaftale nr. 1 Ekstra gelænder", value: "44000", from: 4 },
    ],
  },
  {
    project: "038",
    name: "Østerbrogade 88",
    start: -5,
    done: 0.52,
    pace: 1.4,
    parts: [{ id: "whole", name: "Hele projektet", value: "2360900" }],
  },
  {
    project: "041",
    name: "Frederiksberg Allé 3, bagbygning",
    start: -11,
    done: 1,
    pace: 1,
    parts: [{ id: "whole", name: "Hele projektet", value: "1486000" }],
  },
  {
    project: "046",
    name: "Valby Langgade 60",
    start: -6,
    done: 0.74,
    pace: 0.9,
    parts: [{ id: "whole", name: "Hele projektet", value: "1786000" }],
  },
];

/** The projects under way with a payment plan in Omnie (module 5), and when each instalment not yet invoiced falls due,
 * in days from today, in the plan's order. 036 has its last one this month; 046 is behind on its invoicing (Stade has it
 * underinvoiced), so its next one is overdue; 041 is invoiced in full. */
const PLANS: readonly { readonly project: string; readonly ahead: readonly number[] }[] = [
  { project: "036", ahead: [18] },
  { project: "038", ahead: [40, 120] },
  { project: "041", ahead: [] },
  { project: "046", ahead: [-12, 75] },
];

/** What the invented firm is on its paper. No firm has this CVR number (its last digit doesn't check). */
const DEMO_COMPANY: Company = {
  cvr: "12345678",
  address: "Eksempelvej 1",
  city: "5000 Odense C",
  phone: "",
  email: "tilbud@eksempel-altaner.example",
};

/** Whether the demo starts with its payment plans: unless the page set `omnie.demo.plans` to "none" (a check of a first
 * plan). Outside a page (the unit tests), it does. */
function startsWithPlans(): boolean {
  try {
    return globalThis.localStorage?.getItem("omnie.demo.plans") !== "none";
  } catch {
    return true;
  }
}

const dayAfter = (day: string, days: number): string => {
  const at = new Date(`${day}T12:00:00Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
};

/** Each project's payment plan as its Faktureringsskema has it as of `now`: the instalments and signed change orders,
 * those invoiced with their invoice's number and date (as e-conomic has them), the rest dated ahead (`PLANS`). The
 * contract is the sum agreed: the contract and its signed change orders. */
export function demoPaymentPlans(now: Date): { readonly project: string; readonly name: string; readonly body: unknown }[] {
  const today = copenhagenDay(now);
  const made = company(now).made;
  return PLANS.flatMap((spec) => {
    const plan = made.find((m) => m.plan.number === spec.project)?.plan;
    const items = plan?.paymentPlan?.items ?? [];
    if (!plan || items.length === 0) return [];
    let next = 0;
    const milestones = items.flatMap((item, i) => {
      if (item.exclVat.state !== "amount") return [];
      const due = item.invoice ? item.invoice.date : dayAfter(today, spec.ahead[next++] ?? 150);
      return [
        {
          id: `m${i + 1}`,
          name: item.label,
          phase: null,
          due,
          amount: item.exclVat.amount,
          changeOrder: null,
          invoice: item.invoice?.number ?? null,
        },
      ];
    });
    const sum = milestones.reduce((a, m) => a + Math.round(Number(m.amount) * 100), 0);
    return [
      {
        project: spec.project,
        name: plan.name,
        body: {
          format: 1,
          currency: "DKK",
          contract: { kind: "stated", amount: (sum / 100).toFixed(2) },
          vatPercent: "25",
          termsDays: 30,
          milestones,
          note: "",
        },
      },
    ];
  });
}

/** A spec's stade as of `today`: each month from its first to the one just ended, each part's completion on the curve. */
function demoStade(spec: StadeSpec, today: Date): unknown {
  const first = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + spec.start, 1));
  const count = -spec.start;
  const months = Array.from({ length: count }, (_, k) => {
    const at = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + k, 1));
    const month = `${at.getUTCFullYear()}-${String(at.getUTCMonth() + 1).padStart(2, "0")}`;
    const share = spec.done * ((k + 1) / count) ** spec.pace;
    const percents: Record<string, string> = {};
    for (const part of spec.parts) {
      const from = part.from ?? 0;
      if (k < from) continue;
      const own = from === 0 ? share : Math.min(1, ((k - from + 1) / (count - from)) * spec.done);
      percents[part.id] = String(Math.min(100, Math.round(own * 1000) / 10));
    }
    return { month, percents, note: "" };
  });
  return { format: 1, currency: "DKK", parts: spec.parts.map(({ from: _, ...p }) => p), months, note: "" };
}

// ---- The invented subcontractors (module 8) ----------------------------------------------------------------------------

// Six invented firms on five projects, their invoices dated in days from today. One is ready to approve as it is, one
// asks beyond the work and claims more than the stade says, one is overdue, one held for want of documentation, one
// firm's work is judged by what the office says, as no stade part measures it, and one has nothing to judge it by yet.
interface InvoiceSpec {
  readonly number: string;
  /** Days from today. */
  readonly date: number;
  /** Days added to the usual 30 to its due date. */
  readonly due?: number;
  readonly amount: string;
  readonly claimed?: string;
  readonly assessed?: string;
  readonly hold?: string;
  readonly approved?: boolean;
}

const SUBCONTRACTS: readonly {
  readonly project: string;
  readonly name: string;
  readonly trade: string;
  readonly value: string;
  readonly extras?: readonly { readonly id: string; readonly name: string; readonly value: string }[];
  readonly retention: string;
  readonly part: string | null;
  readonly invoices: readonly InvoiceSpec[];
}[] = [
  {
    project: "036",
    name: "Nordlys Altanmontage ApS",
    trade: "Montage af altaner",
    value: "420000",
    extras: [{ id: "x1", name: "Ekstra gelænder, opgang A", value: "18000" }],
    retention: "10",
    part: "a",
    invoices: [
      { number: "NA-2041", date: -78, amount: "95000", approved: true },
      { number: "NA-2058", date: -47, amount: "110000", approved: true },
      { number: "NA-2077", date: -5, due: -20, amount: "195000", claimed: "100" },
    ],
  },
  {
    project: "036",
    name: "Højt & Sikkert Stillads ApS",
    trade: "Stillads",
    value: "96000",
    retention: "0",
    part: null,
    invoices: [
      { number: "S-5510", date: -16, amount: "48000", assessed: "50", approved: true },
      { number: "S-5602", date: -7, due: -18, amount: "24000", assessed: "75" },
    ],
  },
  {
    project: "038",
    name: "Fugemester Nord ApS",
    trade: "Facade og fuger",
    value: "310000",
    retention: "5",
    part: "whole",
    invoices: [
      { number: "KF-118", date: -25, amount: "90000", hold: "Mangler dokumentation for fugerne i opgang 2" },
      { number: "KF-131", date: -12, due: -21, amount: "60000", claimed: "45" },
    ],
  },
  {
    project: "046",
    name: "Lysbuen El ApS",
    trade: "El",
    value: "140000",
    extras: [{ id: "x1", name: "Lys i altanlofter", value: "12500" }],
    retention: "10",
    part: "whole",
    invoices: [
      { number: "EP-9001", date: -61, amount: "40000", approved: true },
      { number: "EP-9044", date: -20, amount: "30000", approved: true },
      { number: "EP-9080", date: -4, amount: "25000" },
    ],
  },
  {
    project: "039",
    name: "Glasværket Amager ApS",
    trade: "Glas til værn",
    value: "64000",
    retention: "10",
    part: null,
    invoices: [{ number: "GA-77", date: -3, amount: "32000", claimed: "50" }],
  },
  {
    project: "041",
    name: "Tagværket Øst ApS",
    trade: "Tag",
    value: "210000",
    retention: "10",
    part: "whole",
    invoices: [
      { number: "TØ-301", date: -150, amount: "90000", approved: true },
      { number: "TØ-322", date: -40, amount: "99000", approved: true },
    ],
  },
];

// ---- The invented crews and hours (module 7) ---------------------------------------------------------------------------

const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const DAY_MS = 86_400_000;

/** The first of the month `months` from the one `today` is in, YYYY-MM-DD; or, with `last`, the month's last day. */
function monthDay(today: string, months: number, last = false): string {
  const [y, m] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))];
  return isoDay(Date.UTC(y, m - 1 + months + (last ? 1 : 0), last ? 0 : 1));
}

/** Who is on which project, from the first of a month (`from`, months from this one) to the last of one (`to`), or open. */
const CREWS: readonly {
  readonly project: string;
  readonly name: string;
  readonly people: readonly { readonly who: (typeof FITTERS)[number]; readonly from: number; readonly to?: number }[];
}[] = [
  {
    project: "036",
    name: "Strandvejen 12",
    people: [
      { who: FITTERS[0], from: -8 },
      { who: FITTERS[1], from: -8 },
      { who: FITTERS[3], from: -8, to: -3 },
    ],
  },
  {
    project: "038",
    name: "Østerbrogade 88",
    people: [
      { who: FITTERS[1], from: -5 },
      { who: FITTERS[2], from: -5 },
      // Mads is new on it this month: his list has it from the first.
      { who: FITTERS[0], from: 0 },
    ],
  },
  {
    project: "039",
    name: "Amagerbrogade 140",
    people: [
      { who: FITTERS[2], from: -3 },
      { who: FITTERS[4], from: -1 },
    ],
  },
  {
    project: "041",
    name: "Frederiksberg Allé 3, bagbygning",
    people: [{ who: FITTERS[3], from: -11, to: -1 }],
  },
  {
    project: "046",
    name: "Valby Langgade 60",
    people: [
      { who: FITTERS[0], from: -6 },
      { who: FITTERS[3], from: -6 },
      { who: FITTERS[4], from: -6, to: -1 },
    ],
  },
];

function demoCrew(spec: (typeof CREWS)[number], today: string): ProjectCrew {
  return {
    format: 1,
    projectName: spec.name,
    people: spec.people.map((p) => ({
      user: p.who.id,
      name: p.who.name,
      from: monthDay(today, p.from),
      to: p.to === undefined ? null : monthDay(today, p.to, true),
    })),
    note: "",
  };
}

/** The invented crew plan as the shared one, with two of them away: a week's holiday soon, and a few days now. */
function demoCrewPlan(now: Date): SharedCrewPlan {
  const { people, assignments } = inventedCrew(now);
  const monday = assignments.map((a) => a.from).sort()[0] ?? copenhagenDay(now);
  // Weeks from the first one planned, three before this one.
  const on = (id: number, person: number, kind: "holiday" | "absent", from: number, days: number) => ({
    id: `00000000-0000-4000-8000-0000000002${String(id).padStart(2, "0")}`,
    person: people[person]?.id ?? "",
    kind,
    from: dayAfter(monday, from),
    to: dayAfter(monday, from + days - 1),
  });
  return {
    ...EMPTY_CREW_PLAN,
    people: people.map(({ id, name, role }) => ({ id, name, role, user: null })),
    assignments,
    away: [on(1, 2, "holiday", 7 * 7, 12), on(2, 4, "holiday", 5 * 7, 5), on(3, 1, "absent", 3 * 7 + 2, 3)],
  };
}

/** A small number from text, the same every time: what makes one invented day differ from the next. */
function seed(text: string): number {
  let h = 7;
  for (const c of text) h = (h * 31 + c.charCodeAt(0)) % 1_000_003;
  return h;
}

/** A person's invented month of hours, `months` from this one: each weekday on the projects they are on that day, up to
 * yesterday; now and then a day off (no reason is ever kept), a long day, or a day split over two projects. */
function demoTimesheet(
  person: (typeof FITTERS)[number],
  crews: readonly ProjectCrew[],
  projects: readonly string[],
  today: string,
  months: number,
) {
  const first = monthDay(today, months);
  const last = monthDay(today, months, true);
  const days: { date: string; lines: { project: string; hours: string; note: string }[] }[] = [];
  for (let at = Date.parse(first); isoDay(at) <= last && isoDay(at) < today; at += DAY_MS) {
    const date = isoDay(at);
    const weekday = (new Date(at).getUTCDay() + 6) % 7; // Monday 0
    if (weekday > 4) continue;
    const n = seed(`${person.id}${date}`);
    // A day off now and then, never in the last few days: the person registers as they go.
    if (n % 19 === 0 && Date.parse(today) - at > 3 * DAY_MS) continue;
    const on = projects.filter((_, i) => {
      const crew = crews[i];
      const me = crew?.people.find((p) => p.user === person.id);
      return me !== undefined && me.from <= date && (me.to === null || date <= me.to);
    });
    if (on.length === 0) continue;
    const day = n % 11 === 0 ? 9 : weekday === 4 ? 7 : 7.5;
    const lines =
      on.length > 1 && n % 3 !== 0
        ? [
            { project: on[weekday % on.length] as string, hours: "4", note: "" },
            { project: on[(weekday + 1) % on.length] as string, hours: String(day - 4), note: "" },
          ]
        : [{ project: on[weekday % on.length] as string, hours: String(day), note: n % 23 === 0 ? "Ventede på kran" : "" }];
    days.push({ date, lines });
  }
  return { format: 1, person: person.id, name: person.name, month: first.slice(0, 7), days, note: "" };
}

/** A timesheet's title: the person and the month. */
export const timesheetTitle = (name: string, month: string) => `${name}, timer ${month}`;

// ---- The invented calculations ---------------------------------------------------------------------------------------

// The demo firm's numbered Budgetark lines (demo/portfolio.ts), and its labour line, which the template leaves unnumbered:
// a calculation's budget lines are its own, so it numbers it.
const BUDGET_LINES = [
  { number: "1", name: "Montage altaner (Timeløn)" },
  { number: "2", name: "Stål" },
  { number: "4", name: "Stillads og platform" },
  { number: "8", name: "Container/Byggeplads/Skurvogn/Transport/Kran" },
  { number: "9", name: "Øvrige (statik, landmåler, gebyr, parkering)" },
  { number: "12", name: "Hårdtræ" },
  { number: "13", name: "Håndliste" },
  { number: "14", name: "Glas" },
];

// Project 048's sold calculation agrees with the demo portfolio's figures for it (a cost budget of about 2.08 million, a
// contract of about 2.54 million); the other is an offer not yet tied to a project.
let n = 0;
const line = (text: string, quantity: string, unit: string, unitCost: string, budgetLine: string) => ({
  id: `demo-${++n}`,
  kind: "item" as const,
  text,
  quantity,
  unit,
  unitCost,
  budgetLine,
});

function balconies(typeCount: string, glass: string, dg: string) {
  return {
    format: 1,
    currency: "DKK",
    pricing: { rule: "margin", percent: dg, roundTo: "100" },
    budgetLines: BUDGET_LINES,
    groups: [
      {
        id: `demo-${++n}`,
        name: "Type A",
        count: typeCount,
        lines: [
          line("Stålkonstruktion, galvaniseret", "1", "stk", "18500", "2"),
          line("Glasværn", glass, "m²", "1450", "14"),
          line("Bund, hårdtræ", "3.1", "m²", "890", "12"),
          line("Håndliste", "3.2", "m", "320", "13"),
          line("Montage", "14", "timer", "425", "1"),
          { id: `demo-${++n}`, kind: "percent" as const, text: "Uforudsete udgifter", percent: "5", budgetLine: "9" },
        ],
      },
      {
        id: `demo-${++n}`,
        name: "Fælles",
        count: "1",
        lines: [line("Stillads og platform", "1", "stk", "24000", "4"), line("Container og kran", "1", "stk", "18000", "8")],
      },
    ],
  };
}

/** The demo's quotes (Tilbud): invented jobs over the past year, most of them decided. Days are from today: `sent` 30 is
 * thirty days ago; `follow` 3 is three days from now, -2 two days ago. */
interface QuoteSpec {
  readonly title: string;
  readonly customer: string;
  readonly count: string;
  readonly glass: string;
  readonly dg: string;
  readonly source: QuoteSource | null;
  readonly made: number;
  readonly sent?: number;
  readonly follow?: number;
  readonly won?: number;
  readonly lost?: number;
  readonly reason?: LostReason;
}
const QUOTES: readonly QuoteSpec[] = [
  {
    title: "Rosenvangen 14-18",
    customer: "Ejerforeningen Rosenvangen",
    count: "24",
    glass: "6.4",
    dg: "22",
    source: "recommended",
    made: 330,
    sent: 322,
    won: 300,
  },
  {
    title: "Havnegade 31",
    customer: "Eksempel Ejendomme A/S",
    count: "18",
    glass: "5.8",
    dg: "24",
    source: "tender",
    made: 318,
    sent: 310,
    lost: 290,
    reason: "price",
  },
  {
    title: "Birkevej 7",
    customer: "Andelsforeningen Birken",
    count: "12",
    glass: "6.2",
    dg: "26",
    source: "known",
    made: 280,
    sent: 275,
    won: 262,
  },
  {
    title: "Skovbrynet 2-6",
    customer: "Boligselskabet Prøven",
    count: "36",
    glass: "6.4",
    dg: "19",
    source: "tender",
    made: 262,
    sent: 250,
    lost: 221,
    reason: "price",
  },
  {
    title: "Møllegade 9",
    customer: "Ejerforeningen Møllen",
    count: "10",
    glass: "6",
    dg: "28",
    source: "web",
    made: 236,
    sent: 230,
    won: 210,
  },
  {
    title: "Kastanjevej 40",
    customer: "Andelsforeningen Kastanjen",
    count: "16",
    glass: "6.2",
    dg: "23",
    source: "adviser",
    made: 205,
    sent: 198,
    won: 176,
  },
  {
    title: "Vestergade 52",
    customer: "Eksempel Ejendomme A/S",
    count: "20",
    glass: "5.6",
    dg: "25",
    source: "known",
    made: 170,
    sent: 166,
    lost: 139,
    reason: "time",
  },
  {
    title: "Lindealle 11",
    customer: "Ejerforeningen Linden",
    count: "14",
    glass: "6.4",
    dg: "24",
    source: "recommended",
    made: 150,
    sent: 144,
    won: 128,
  },
  {
    title: "Strandpromenaden 8",
    customer: "Boligselskabet Prøven",
    count: "42",
    glass: "6.6",
    dg: "18",
    source: "tender",
    made: 132,
    sent: 120,
    lost: 92,
    reason: "other-firm",
  },
  {
    title: "Nørre Alle 23",
    customer: "Andelsforeningen Nørren",
    count: "15",
    glass: "6",
    dg: "25",
    source: "known",
    made: 104,
    sent: 98,
    won: 81,
  },
  {
    title: "Engvej 5",
    customer: "Ejerforeningen Engen",
    count: "8",
    glass: "6.2",
    dg: "29",
    source: "web",
    made: 77,
    sent: 73,
    lost: 55,
    reason: "dropped",
  },
  {
    title: "Parkvej 60",
    customer: "Andelsforeningen Parken",
    count: "22",
    glass: "6.4",
    dg: "22",
    source: "recommended",
    made: 46,
    sent: 41,
    won: 3,
  },
  {
    title: "Fjordgade 17",
    customer: "Ejerforeningen Fjorden",
    count: "28",
    glass: "6.4",
    dg: "21",
    source: "adviser",
    made: 34,
    sent: 30,
    follow: -2,
  },
  {
    title: "Søndergade 4",
    customer: "Eksempel Ejendomme A/S",
    count: "11",
    glass: "5.9",
    dg: "26",
    source: "known",
    made: 22,
    sent: 14,
    follow: 0,
  },
  {
    title: "Bakkevej 33",
    customer: "Boligselskabet Prøven",
    count: "32",
    glass: "6.4",
    dg: "20",
    source: "tender",
    made: 15,
    sent: 9,
    follow: 5,
  },
  {
    title: "Ahornvej 12",
    customer: "Andelsforeningen Ahorn",
    count: "9",
    glass: "6.1",
    dg: "27",
    source: "web",
    made: 6,
    sent: 4,
    follow: 10,
  },
];

export function demoRecords(now: () => Date = () => new Date(), actor: () => DemoPerson = () => DEMO_PERSON): Records {
  const kept = new Map<string, Kept>();
  // The demo's records are kept in the page: once anything is created, saved or approved, a reload would lose it.
  let changed = false;
  holdsUnsaved(() => changed);
  const key = (kind: string, id: string) => `${kind}/${id}`;
  /** Who the calculations' offers are to, beside them as the portal has it. */
  const customers = new Map<string, Customer>();
  /** The numbers offers were given, by their calculation: each year's own series, as the portal gives them. */
  const offerNumbers = new Map<string, string>();
  const giveNumber = (calculation: string, year: string): string => {
    const had = offerNumbers.get(calculation);
    if (had) return had;
    const last = Math.max(0, ...[...offerNumbers.values()].filter((n) => n.startsWith(`${year}-`)).map((n) => Number(n.slice(5))));
    const number = `${year}-${String(last + 1).padStart(3, "0")}`;
    offerNumbers.set(calculation, number);
    return number;
  };
  /** The organization's one crew plan (ADR-0010 amendment 4): the invented one to start with, its fitters among its people. */
  let crewPlan: KeptCrew = { plan: withUsers(demoCrewPlan(now()), USERS), revision: 1, at: now().toISOString(), byName: DEMO_PERSON.name };
  const stamp = () => now().toISOString();
  /** Who is asking, and in what role: what they may is what the portal lets the role do (`mayRead`, `mayWrite`, `mayApprove`). */
  const who = actor;
  const role = () => who().role;
  /** Of their own kinds a fitter reaches only what is about them. */
  const fitter = () => role() === "fitter";
  const is = (kind: string): kind is RecordKind => (RECORD_KINDS as readonly string[]).includes(kind);
  /** A kind there is none of has nothing to keep from anyone: its list is empty. */
  const reaches = (kind: string) => !is(kind) || mayRead(role(), kind);
  const writes = (kind: string) => is(kind) && mayWrite(role(), kind);
  /** Everything done to the records since the page was opened, and what the invented ones began with. */
  const trail: AuditEvent[] = [];
  const did = (action: AuditEvent["action"], record: Kept) => {
    const [head, last] = [record.head, record.versions.at(-1)?.info];
    const approved = action === "approve";
    trail.push({
      seq: trail.length + 1,
      at: (approved ? head.approvedAt : last?.at) ?? head.updatedAt,
      actor: (approved ? head.approvedBy : last?.by) ?? "",
      actorName: NAMES[(approved ? head.approvedBy : last?.by) ?? ""] ?? "",
      action,
      kind: head.kind,
      id: head.id,
      title: head.title,
      project: head.project,
      version: head.version,
      role: approved ? head.approvedRole : null,
      note: approved ? head.approvedNote : (last?.note ?? null),
    });
  };
  const sees = (head: RecordHead) => !fitter() || head.subject === DEMO_FITTER.id;
  const heads = (kind: string) => [...kept.values()].filter((r) => r.head.kind === kind);
  /** What stands in the way of a new record the office shares: the project's or organization's one, or, for a close, the
   * month's last where it isn't the one restated. */
  const standing = (kind: string, body: unknown, project: string | null): RecordHead | null => {
    if (!Object.hasOwn(OFFICE, kind)) return null;
    if (kind !== "month-close") return heads(kind).find((r) => r.head.project === project)?.head ?? null;
    const close = body as OfficeClose;
    const month = heads(kind).filter((r) => r.head.title === close.period);
    const said = month.map((r) => ({ head: r.head, close: r.versions.at(-1)?.body as OfficeClose }));
    const end = said.find((c) => !said.some((o) => o.close.restates === c.close.id));
    return end && end.close.id !== close.restates ? end.head : null;
  };
  /** Every project's crew as kept. */
  const crews = () =>
    heads("crew").flatMap((r) => {
      const read = readCrew(r.versions.at(-1)?.body);
      return read.ok && r.head.project !== null ? [{ project: r.head.project, crew: read.crew }] : [];
    });
  /** A project's crew as kept, or null. */
  const crewOf = (project: string): ProjectCrew | null => {
    const found = heads("crew").find((r) => r.head.project === project);
    const read = found ? readCrew(found.versions.at(-1)?.body) : null;
    return read?.ok ? read.crew : null;
  };

  /** A person's hours approved by a period, as kept. */
  const approvalsOf = (person: string): HoursApproval[] =>
    heads("hours-approval")
      .filter((r) => r.head.subject === person)
      .flatMap((r) => {
        const read = readHoursApproval(r.versions.at(-1)?.body);
        return read.ok ? [read.approval] : [];
      });

  /** A record as a rule reads it: its head, and its body at the head's version; null where the store hasn't it. */
  const named = (kind: string, id: string) => {
    const it = kept.get(key(kind, id));
    return it ? { head: it.head, body: it.versions[it.head.version - 1]?.body } : null;
  };

  /** Why a budget, change order or payment plan can't be kept for its project, or signed (`approving`), as the portal
   * checks it (apps/portal/src/records.ts), or null; any other kind, null. `id` is the record's own, null for a new one. */
  function refused(kind: string, body: unknown, project: string | null, id: string | null, approving = false): RecordsFailure | null {
    if (kind === "crew") {
      if (project === null) return { code: "bad-input" };
      const problem = oneOf(
        id,
        heads("crew")
          .filter((r) => r.head.project === project)
          .map((r) => r.head.id),
        "crew-exists",
      );
      return problem ? { code: "bad-basis", problem } : null;
    }
    if (kind === "rates") {
      if (project !== null) return { code: "bad-input" };
      const problem = oneOf(
        id,
        heads("rates").map((r) => r.head.id),
        "rates-exist",
      );
      return problem ? { code: "bad-basis", problem } : null;
    }
    if (kind === "timesheet") {
      if (project !== null) return { code: "bad-input" };
      const read = readTimesheet(body);
      if (!read.ok) return null;
      const sheet = read.timesheet;
      const others = heads("timesheet")
        .filter((r) => r.head.subject === sheet.person && (r.versions.at(-1)?.body as { month?: unknown })?.month === sheet.month)
        .map((r) => r.head.id);
      // On a project by its crew or by the crew plan, as the portal has it.
      const on = (project: string, day: string) => {
        const crew = crewOf(project);
        return (crew !== null && onCrew(crew, sheet.person, day)) || plannedOn(crewPlan.plan, sheet.person, project, day);
      };
      const was = id === null ? null : readTimesheet(kept.get(key("timesheet", id))?.versions.at(-1)?.body);
      const problem =
        timesheetProblem(id, sheet, others, on, copenhagenDay(now()), was?.ok ? was.timesheet : null) ??
        approvedDayProblem(sheet, approvalsOf(sheet.person));
      return problem ? { code: "bad-basis", problem } : null;
    }
    if (kind === "hours-approval") {
      if (project !== null) return { code: "bad-input" };
      const read = readHoursApproval(body);
      if (!read.ok) return null;
      const approval = read.approval;
      const others = heads("hours-approval")
        .filter((r) => r.head.subject === approval.person && r.head.id !== id)
        .flatMap((r) => {
          const o = readHoursApproval(r.versions.at(-1)?.body);
          return o.ok ? [o.approval] : [];
        });
      // The months the period meets: their timesheets hold what the copy must.
      const [first, last] = [approval.from.slice(0, 7), approval.to.slice(0, 7)];
      const sheets = heads("timesheet")
        .filter((r) => r.head.subject === approval.person)
        .flatMap((r) => {
          const o = readTimesheet(r.versions.at(-1)?.body);
          return o.ok && first <= o.timesheet.month && o.timesheet.month <= last ? [o.timesheet] : [];
        });
      const problem = approvalProblem(id, approval, others, sheets, copenhagenDay(now()));
      return problem ? { code: "bad-basis", problem } : null;
    }
    if (kind === "settings") {
      if (project !== null) return { code: "bad-input" };
      const problem = settingsProblem(
        id,
        heads("settings").map((r) => r.head.id),
      );
      return problem ? { code: "bad-basis", problem } : null;
    }
    if (kind === "responsible") {
      if (project !== null) return { code: "bad-input" };
      const problem = responsibleProblem(
        id,
        heads("responsible").map((r) => r.head.id),
      );
      return problem ? { code: "bad-basis", problem } : null;
    }
    if (kind === "quote") {
      if (project !== null) return { code: "bad-input" };
      const read = readQuote(body);
      if (!read.ok) return null;
      const others = heads("quote")
        .filter((r) => r.head.id !== id)
        .map((r) => (r.versions.at(-1)?.body as { calculation: string } | undefined)?.calculation ?? "");
      const of = kept.get(key("calculation", read.quote.calculation));
      const problem = quoteProblem(read.quote, of?.head.version ?? null, others, copenhagenDay(now()));
      return problem ? { code: "bad-basis", problem } : null;
    }
    if (Object.hasOwn(OFFICE, kind)) return (project !== null) === OF_A_PROJECT.includes(kind) ? null : { code: "bad-input" };
    if (kind === "subcontract") return project === null ? { code: "bad-input" } : null;
    if (kind === "subcontract-invoice") {
      if (project === null) return { code: "bad-input" };
      const read = readSubcontractInvoice(body);
      if (!read.ok) return null;
      const subcontracts = heads("subcontract")
        .filter((r) => r.head.project === project)
        .map((r) => r.head.id);
      const others = heads("subcontract-invoice")
        .filter((r) => r.head.project === project)
        .flatMap((r) => {
          const o = readSubcontractInvoice(r.versions.at(-1)?.body);
          return o.ok && o.invoice.subcontract === read.invoice.subcontract ? [{ id: r.head.id, number: o.invoice.number }] : [];
        });
      const problem = subcontractInvoiceProblem(id, read.invoice, approving, subcontracts, others);
      return problem ? { code: "bad-basis", problem } : null;
    }
    if (kind === "stade") {
      if (project === null) return { code: "bad-input" };
      const others = [...kept.values()].filter((r) => r.head.kind === "stade" && r.head.project === project).map((r) => r.head.id);
      const problem = stadeProblem(id, others);
      return problem ? { code: "bad-basis", problem } : null;
    }
    if (kind === "payment-plan") {
      if (project === null) return { code: "bad-input" };
      const read = readPaymentPlan(body);
      if (!read.ok) return null;
      const { contract, milestones } = read.plan;
      const others = [...kept.values()].filter((r) => r.head.kind === "payment-plan" && r.head.project === project).map((r) => r.head.id);
      const orders = new Map(
        milestones.flatMap((m) => (m.changeOrder ? [[m.changeOrder, named("change-order", m.changeOrder)] as const] : [])),
      );
      const sold = contract.kind === "calculation" ? named("calculation", contract.id) : null;
      const problem = paymentPlanProblem(read.plan, project, id, others, sold, orders);
      return problem ? { code: "bad-basis", problem } : null;
    }
    if (kind === "change-order") {
      if (project === null) return { code: "bad-input" };
      const read = readChangeOrder(body);
      if (!read.ok) return null;
      const others = [...kept.values()]
        .filter((r) => r.head.kind === "change-order" && r.head.project === project && r.head.id !== id)
        .map((r) => {
          const o = readChangeOrder(r.versions.at(-1)?.body);
          return { id: r.head.id, number: o.ok ? o.order.number : "" };
        });
      const problem = changeOrderProblem(read.order, id, others, approving);
      return problem ? { code: "bad-basis", problem } : null;
    }
    if (kind !== "budget") return null;
    if (project === null) return { code: "bad-input" };
    const read = readBudget(body);
    if (!read.ok) return null;
    const found = kept.get(key(read.budget.basis.kind, read.budget.basis.id));
    const approved = [...kept.values()]
      .filter((r) => r.head.kind === "budget" && r.head.project === project && r.head.state === "approved")
      .map((r) => {
        const b = readBudget(r.versions.at(-1)?.body);
        return { id: r.head.id, approvedAt: r.head.approvedAt, revises: b.ok && b.budget.stage === "revision" ? b.budget.basis.id : null };
      });
    const takes = new Map((read.budget.changeOrders ?? []).map((ref) => [ref.id, named("change-order", ref.id)] as const));
    const problem: BasisProblem | null =
      basisProblem(read.budget, project, found ? found.head : null, newestApproved(approved)) ??
      changeOrdersProblem(read.budget, project, takes);
    return problem ? { code: "bad-basis", problem } : null;
  }

  /** A record as made by `by` (the one asking, or for the invented ones, who would have made it), approved where `approve`
   * says why, by `approver` in their role. */
  /** The invented ones have the same id each time, so the address of one still opens it once the page is loaded again. */
  let seeds = 0;
  let seeding = true;
  const nextId = () => (seeding ? `00000000-0000-4000-8000-${String(++seeds).padStart(12, "0")}` : crypto.randomUUID());
  async function put(
    kind: string,
    draft: Draft,
    at: string,
    approve?: string,
    by: { readonly id: string; readonly name: string } = DEMO_PERSON,
    approver: { readonly id: string; readonly role: string } = DEMO_PERSON,
  ): Promise<Kept> {
    const prepared = prepare(kind, draft.body);
    if (!prepared.ok) throw new Error("demo record");
    const id = nextId();
    const head: RecordHead = {
      kind,
      id,
      project: draft.project,
      subject: kind === "timesheet" || kind === "hours-approval" ? (prepared.body as { person: string }).person : null,
      title: draft.title,
      version: 1,
      state: approve ? "approved" : "draft",
      createdAt: at,
      createdBy: by.id,
      updatedAt: at,
      updatedBy: by.id,
      approvedAt: approve ? at : null,
      approvedBy: approve ? approver.id : null,
      approvedRole: approve ? approver.role : null,
      approvedNote: approve ?? null,
    };
    const info: VersionInfo = {
      version: 1,
      at,
      by: by.id,
      byName: by.name,
      note: draft.note,
      sha256: await sha256(JSON.stringify(prepared.body)),
    };
    const record = { head, versions: [{ info, body: prepared.body }] };
    kept.set(key(kind, id), record);
    did("create", record);
    if (approve) did("approve", record);
    return record;
  }

  /** The invented projects' phases, and what is ordered on two of them (demo/portfolio.ts), each kept by who runs it. */
  async function seedOffice(at: Date) {
    const by = (project: string) => PEOPLE.find((p) => p.id === RESPONSIBLE.find((r) => r.project === project)?.manager) ?? DEMO_PERSON;
    for (const { id: _, project, ...change } of phases(at).changes) {
      const body = { format: 1, nextId: 2, changes: [{ id: 1, ...change }] };
      await put("phases", { title: `${project} Fase`, project, body, note: null }, change.at, undefined, by(project));
    }
    for (const [key, list] of Object.entries(commitments(at).projects)) {
      const project = key.slice("plan:".length);
      const body = { format: 1, orders: list.map((o) => ({ ...o, project: key })) };
      const on = new Date(at.getTime() - 6 * 24 * 3600 * 1000).toISOString();
      await put("orders", { title: `${project} Disponeret`, project, body, note: null }, on, undefined, by(project));
    }
  }

  /** The invented subcontracts (module 8) and their invoices, each approved one for what the work justified then. */
  async function seedSubcontracts(at: Date, day: number) {
    const dayOf = (offset: number) => copenhagenDay(new Date(at.getTime() + offset * day));
    const stadeOf = (project: string) => {
      const r = heads("stade").find((x) => x.head.project === project);
      const read = readStade(r?.versions.at(-1)?.body);
      return read.ok ? read.stade : null;
    };
    for (const spec of SUBCONTRACTS) {
      const sc = {
        format: 1,
        currency: "DKK",
        name: spec.name,
        trade: spec.trade,
        value: spec.value,
        extras: spec.extras ?? [],
        retention: spec.retention,
        part: spec.part,
        note: "",
      };
      const made = await put(
        "subcontract",
        { title: `${spec.project} ${spec.name}`, project: spec.project, body: sc, note: null },
        new Date(at.getTime() - 120 * day).toISOString(),
        undefined,
        personOf("project-manager"),
      );
      const read = readSubcontract(sc);
      if (!read.ok) throw new Error("demo subcontract");
      const stade = stadeOf(spec.project);
      const kept: { id: string; invoice: SubcontractInvoice; approved: boolean }[] = [];
      for (const inv of spec.invoices) {
        const body: SubcontractInvoice = {
          format: 1,
          subcontract: made.head.id,
          number: inv.number,
          date: dayOf(inv.date),
          due: dayOf(inv.date + 30 + (inv.due ?? 0)),
          amount: inv.amount,
          claimed: inv.claimed ?? null,
          assessed: inv.assessed ?? null,
          approved: null,
          hold: inv.hold ?? "",
          note: "",
        };
        // An approved one was approved for what the work justified when it came.
        const figures = subcontractFigures(read.subcontract, [...kept, { id: "this", invoice: body, approved: false }], (i) =>
          progressOf(read.subcontract, i, stade),
        );
        const may = figures.invoices.find((f) => f.id === "this")?.may;
        const final = inv.approved ? { ...body, approved: may ? may.toFixed() : body.amount } : body;
        const r = await put(
          "subcontract-invoice",
          { title: `${spec.name} ${inv.number}`, project: spec.project, body: final, note: null },
          new Date(at.getTime() + (inv.date + 1) * day).toISOString(),
          inv.approved ? "Godkendt efter stade" : undefined,
          personOf("project-manager"),
          personOf("project-manager"),
        );
        kept.push({ id: r.head.id, invoice: final, approved: Boolean(inv.approved) });
      }
    }
  }

  const ready = (async () => {
    const day = 86_400_000;
    await put(
      "calculation",
      { title: "Lyngby Hovedgade 22, solgt", project: "048", body: balconies("52", "6.4", "18"), note: null },
      new Date(now().getTime() - 40 * day).toISOString(),
      "Solgt til kunden efter møde",
    );
    await put(
      "calculation",
      { title: "Eksempelvej 7, tilbud", project: null, body: balconies("6", "6.2", "30"), note: null },
      new Date(now().getTime() - 2 * day).toISOString(),
    );
    // Jobs quoted over the past year, so Tilbud has something to show.
    const sentOn = new Map<string, string>();
    const sellers: { calculation: string; seller: string }[] = [];
    for (const spec of QUOTES) {
      const on = (ago: number) => copenhagenDay(new Date(now().getTime() - ago * day));
      const seller = sellers.length % 3 === 2 ? DEMO_PERSON : personOf("sales");
      const calculation = await put(
        "calculation",
        { title: spec.title, project: null, body: balconies(spec.count, spec.glass, spec.dg), note: null },
        new Date(now().getTime() - spec.made * day).toISOString(),
        // Approved when it was won, but for the newest, which waits for it.
        spec.won !== undefined && spec.won > 7 ? "Solgt til kunden" : undefined,
        seller,
      );
      customers.set(calculation.head.id, { text: spec.customer, revision: 1, at: calculation.head.createdAt, byName: seller.name });
      const quote: Quote = {
        ...newQuote(calculation.head.id),
        source: spec.source,
        sent: spec.sent === undefined ? null : { on: on(spec.sent), version: 1 },
        followUp: spec.follow === undefined ? null : on(-spec.follow),
        decided:
          spec.won !== undefined
            ? { outcome: "won", on: on(spec.won) }
            : spec.lost !== undefined
              ? { outcome: "lost", on: on(spec.lost), reason: spec.reason ?? null }
              : null,
      };
      await put("quote", { title: spec.title, project: null, body: quote, note: null }, calculation.head.createdAt, undefined, seller);
      if (quote.sent) sentOn.set(calculation.head.id, quote.sent.on);
      sellers.push({ calculation: calculation.head.id, seller: seller.id });
    }
    await put(
      "responsible",
      { title: "Ansvarlige", project: null, body: { format: 1, projects: RESPONSIBLE, quotes: sellers }, note: null },
      new Date(now().getTime() - 60 * day).toISOString(),
      undefined,
      DEMO_PERSON,
    );
    // What the invented firm is on its offers and change orders (docs/plans/org-settings.md), none of it a real one's.
    await put(
      "settings",
      { title: "Arbejdsgang", project: null, body: { ...DEFAULT_SETTINGS, company: DEMO_COMPANY }, note: null },
      new Date(now().getTime() - 60 * day).toISOString(),
      undefined,
      DEMO_PERSON,
    );
    await seedOffice(now());
    // Each numbered the day it was sent.
    for (const [id, day] of [...sentOn].sort((a, b) => a[1].localeCompare(b[1]))) giveNumber(id, day.slice(0, 4));
    // Four projects under way with a stade each (module 6), measured to the month just ended; the rest have none yet.
    for (const spec of STADES) {
      await put(
        "stade",
        { title: `${spec.project} ${spec.name}, stade`, project: spec.project, body: demoStade(spec, now()), note: null },
        new Date(now().getTime() - 3 * day).toISOString(),
        undefined,
        personOf("project-manager"),
      );
    }
    // A payment plan for each project under way (module 5), as its Faktureringsskema has it, so Nøgletal's Til
    // fakturering and Forfalden, and Ind og ud's customers' half, have something to show. Not where the page asks to
    // start without them (`omnie.demo.plans` "none"): the checks of a first plan, and of a firm with none, do.
    for (const plan of startsWithPlans() ? demoPaymentPlans(now()) : []) {
      await put(
        "payment-plan",
        { title: `${plan.project} ${plan.name}, betalingsplan`, project: plan.project, body: plan.body, note: null },
        new Date(now().getTime() - 30 * day).toISOString(),
        undefined,
        personOf("finance"),
      );
    }
    await seedSubcontracts(now(), day);
    // Five fitters on five projects (module 7): each project's crew, and each person's hours last month and this, up to
    // yesterday. Last month approved by a project manager, but for one person, who is still waiting.
    const today = copenhagenDay(now());
    const crews = CREWS.map((spec) => demoCrew(spec, today));
    for (const [i, spec] of CREWS.entries()) {
      await put(
        "crew",
        { title: `${spec.project} ${spec.name}, montører`, project: spec.project, body: crews[i], note: null },
        new Date(now().getTime() - 60 * day).toISOString(),
        undefined,
        DEMO_PERSON,
      );
    }
    const projects = CREWS.map((c) => c.project);
    // Last month is handed in and approved once it has ended: the morning of the 3rd, or now if that hasn't come yet.
    const closed = new Date(Math.min(now().getTime(), Date.parse(monthDay(today, 0)) + 2 * day + 8 * 3_600_000)).toISOString();
    for (const person of FITTERS) {
      for (const months of [-1, 0]) {
        const sheet = demoTimesheet(person, crews, projects, today, months);
        if (sheet.days.length === 0) continue;
        const approved = months === -1 && person.id !== "demo-ahmed";
        await put(
          "timesheet",
          { title: timesheetTitle(person.name, sheet.month), project: null, body: sheet, note: null },
          months === -1 ? closed : new Date(now().getTime() - day).toISOString(),
          approved ? "Gennemgået og godkendt" : undefined,
          person,
          personOf("project-manager"),
        );
      }
    }
    await put(
      "rates",
      {
        title: "Timesatser",
        project: null,
        body: {
          format: 1,
          currency: "DKK",
          // Jonas, new and on no project yet, has no rate: Timesatser says so, with the way to set it.
          people: FITTERS.filter((p) => p.id !== "demo-jonas").map((p, i) => ({
            user: p.id,
            name: p.name,
            rate: String(395 + i * 15),
            from: monthDay(today, -12),
          })),
        },
        note: null,
      },
      new Date(now().getTime() - 90 * day).toISOString(),
      undefined,
      personOf("finance"),
    );
    // Told as it happened, not as it was put in here.
    trail.sort((a, b) => a.at.localeCompare(b.at));
    for (const [i, e] of trail.entries()) trail[i] = { ...e, seq: i + 1 };
    seeding = false;
  })();

  const ok = <T>(value: T): Result<T> => ({ ok: true, value });
  const missing = <T>(): Result<T> => ({ ok: false, failure: { code: "not-found" } });

  const forbidden = <T>(): Result<T> => ({ ok: false, failure: { code: "forbidden" } });
  /** The names of the people the heads name, as the portal answers them. */
  const namesOf = (...shown: RecordHead[]): Names =>
    Object.fromEntries(
      shown
        .flatMap((h) => [h.createdBy, h.updatedBy, h.approvedBy])
        .filter((id): id is string => id !== null && NAMES[id] !== undefined)
        .map((id) => [id, NAMES[id] as string]),
    );

  return {
    async list(kind, project, subject) {
      await ready;
      if (!reaches(kind)) return forbidden();
      // The fitter's list is theirs, whatever was asked.
      const about = fitter() ? DEMO_FITTER.id : subject;
      const records = [...kept.values()]
        .map((r) => r.head)
        .filter((h) => h.kind === kind && (project === undefined || h.project === project) && (about === undefined || h.subject === about))
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      return ok({ records, names: namesOf(...records) });
    },
    async whole(kind) {
      await ready;
      if (!reaches(kind)) return forbidden();
      const records = heads(kind)
        .filter((r) => sees(r.head))
        .map((r) => ({ head: r.head, body: structuredClone(r.versions.at(-1)?.body) }));
      return ok({ records, names: namesOf(...records.map((r) => r.head)) });
    },
    async get(kind, id, version) {
      await ready;
      if (!reaches(kind)) return forbidden();
      const record = kept.get(key(kind, id));
      const at = record?.versions[(version ?? record.head.version) - 1];
      if (!record || !at || !sees(record.head)) return missing();
      return ok<StoredRecord>({ head: record.head, shown: at.info, body: structuredClone(at.body), names: namesOf(record.head) });
    },
    async history(kind, id) {
      await ready;
      if (!reaches(kind)) return forbidden();
      const record = kept.get(key(kind, id));
      return record && sees(record.head) ? ok([...record.versions].reverse().map((v) => v.info)) : missing();
    },
    async create(kind, draft) {
      await ready;
      if (!reaches(kind) || !writes(kind)) return forbidden();
      const prepared = prepare(kind, draft.body);
      if (!prepared.ok) return { ok: false, failure: { code: "bad-record", problems: prepared.problems } };
      // A fitter's timesheet is about them: one about anyone else is refused, as the portal refuses it.
      if (fitter() && (prepared.body as { person?: unknown }).person !== DEMO_FITTER.id) return forbidden();
      const no = refused(kind, prepared.body, draft.project, null);
      if (no) return { ok: false, failure: no };
      const there = standing(kind, prepared.body, draft.project);
      if (there) return { ok: false, failure: { code: "conflict", head: there, names: namesOf(there) } };
      const record = await put(
        kind,
        kind === "month-close" ? { ...draft, title: (prepared.body as OfficeClose).period } : draft,
        stamp(),
        undefined,
        who(),
      );
      changed = true;
      return ok<Written>({ record: record.head, names: namesOf(record.head) });
    },
    async save(kind, id, version, draft) {
      await ready;
      if (!reaches(kind) || !writes(kind) || FIXED.includes(kind)) return forbidden();
      const record = kept.get(key(kind, id));
      if (!record || !sees(record.head)) return missing();
      if (record.head.state === "approved")
        return { ok: false, failure: { code: "approved", head: record.head, names: namesOf(record.head) } };
      if (record.head.version !== version)
        return { ok: false, failure: { code: "conflict", head: record.head, names: namesOf(record.head) } };
      const prepared = prepare(kind, draft.body);
      if (!prepared.ok) return { ok: false, failure: { code: "bad-record", problems: prepared.problems } };
      // A record keeps its subject (OMN08).
      if ((kind === "timesheet" || kind === "hours-approval") && (prepared.body as { person?: unknown }).person !== record.head.subject) {
        return { ok: false, failure: { code: "bad-input" } };
      }
      const no = refused(kind, prepared.body, draft.project, id);
      if (no) return { ok: false, failure: no };
      const at = stamp();
      const next = version + 1;
      const by = who();
      record.versions.push({
        info: {
          version: next,
          at,
          by: by.id,
          byName: by.name,
          note: draft.note,
          sha256: await sha256(JSON.stringify(prepared.body)),
        },
        body: prepared.body,
      });
      record.head = { ...record.head, version: next, title: draft.title, project: draft.project, updatedAt: at, updatedBy: by.id };
      did("save", record);
      changed = true;
      return ok<Written>({ record: record.head, names: namesOf(record.head) });
    },
    async approve(kind, id, version, note) {
      await ready;
      // The portal answers 403 before it looks for the record: many kinds no one approves.
      if (!is(kind) || !mayApprove(role(), kind)) return forbidden();
      const record = kept.get(key(kind, id));
      if (!record) return missing();
      if (record.head.state === "approved")
        return { ok: false, failure: { code: "approved", head: record.head, names: namesOf(record.head) } };
      if (record.head.version !== version)
        return { ok: false, failure: { code: "conflict", head: record.head, names: namesOf(record.head) } };
      if (note.trim() === "") return { ok: false, failure: { code: "bad-input" } };
      // Checked again as it is approved: another budget may have been approved since it was saved, and a change order
      // decided against isn't signed.
      const no = refused(kind, record.versions.at(-1)?.body, record.head.project, id, true);
      if (no) return { ok: false, failure: no };
      record.head = {
        ...record.head,
        state: "approved",
        approvedAt: stamp(),
        approvedBy: who().id,
        approvedRole: role(),
        approvedNote: note.trim(),
      };
      did("approve", record);
      changed = true;
      return ok<Written>({ record: record.head, names: namesOf(record.head) });
    },
    async myWork() {
      await ready;
      const me = who().id;
      const person = crewPlan.plan.people.find((p) => p.user === me)?.id;
      const away = crewPlan.plan.away
        .filter((a) => a.person === person)
        .map(({ kind, from, to }) => ({ kind, from, to }))
        .sort((a, b) => a.from.localeCompare(b.from));
      return ok({ work: workOf(me, crews(), crewPlan.plan), away });
    },
    async crewPlan() {
      if (!holds(role(), CREW_PLAN_ROLES.read)) return forbidden();
      return ok(structuredClone(crewPlan));
    },
    async keepCrewPlan(revision, plan) {
      if (!holds(role(), CREW_PLAN_ROLES.write)) return forbidden();
      const read = readCrewPlan(plan);
      if (!read.ok) return { ok: false, failure: { code: "bad-record", problems: read.problems } };
      if (revision !== crewPlan.revision) return ok({ kept: false, crew: structuredClone(crewPlan) });
      const next = withUsers(forgetAway(read.plan, copenhagenDay(now())), USERS);
      crewPlan = { plan: next, revision: revision + 1, at: stamp(), byName: who().name };
      changed = true;
      return ok({ kept: true, crew: structuredClone(crewPlan) });
    },
    async audit(before = Number.POSITIVE_INFINITY) {
      await ready;
      if (!holds(role(), AUDIT_READERS)) return forbidden();
      const shown = trail
        .filter((e) => e.seq < before)
        .reverse()
        .slice(0, AUDIT_AT_ONCE);
      return ok(
        shown.map((e) => {
          // A record's title is what it is now, as the portal has it.
          const head = kept.get(key(e.kind, e.id))?.head;
          return reaches(e.kind)
            ? { ...e, title: head?.title ?? e.title, project: head?.project ?? null }
            : { ...e, title: null, project: null, note: null };
        }),
      );
    },
    async quotes() {
      await ready;
      if (!reaches("calculation")) return forbidden();
      const quotes = new Map(
        heads("quote").map((r) => {
          const body = r.versions.at(-1)?.body as { calculation: string };
          return [body.calculation, { id: r.head.id, version: r.head.version, body: structuredClone(body) }] as const;
        }),
      );
      const rows = heads("calculation").sort((a, b) => b.head.updatedAt.localeCompare(a.head.updatedAt));
      return ok({
        quotes: rows.map((r) => {
          const body = r.versions.at(-1)?.body as { currency: string; figures: { price: string | null } };
          return {
            head: r.head,
            price: body.figures.price,
            currency: body.currency,
            quote: quotes.get(r.head.id) ?? null,
            customer: customers.get(r.head.id)?.text?.split("\n")[0]?.trim() || null,
            number: offerNumbers.get(r.head.id) ?? null,
          };
        }),
        cut: false,
        names: namesOf(...rows.map((r) => r.head)),
      });
    },
    async offerNumber(calculation) {
      await ready;
      if (!reaches("calculation")) return forbidden();
      if (!kept.has(key("calculation", calculation))) return { ok: false, failure: { code: "not-found" } };
      return ok(offerNumbers.get(calculation) ?? null);
    },
    async giveOfferNumber(calculation) {
      await ready;
      if (!writes("calculation")) return forbidden();
      if (!kept.has(key("calculation", calculation))) return { ok: false, failure: { code: "not-found" } };
      changed = true;
      return ok(giveNumber(calculation, copenhagenDay(now()).slice(0, 4)));
    },
    async customer(calculation) {
      await ready;
      if (!reaches("calculation")) return { ok: false, failure: { code: "forbidden" } };
      if (!kept.has(key("calculation", calculation))) return { ok: false, failure: { code: "not-found" } };
      return ok(customers.get(calculation) ?? { text: null, revision: 0, at: null, byName: null });
    },
    async keepCustomer(calculation, revision, text) {
      await ready;
      // An administrator, who writes none, may still blank it.
      if (!writes("calculation") && !(text === null && role() === "organization-admin"))
        return { ok: false, failure: { code: "forbidden" } };
      if (!kept.has(key("calculation", calculation))) return { ok: false, failure: { code: "not-found" } };
      const now = customers.get(calculation) ?? { text: null, revision: 0, at: null, byName: null };
      if (now.revision !== revision) return ok({ kept: false, customer: now });
      const customer = { text, revision: revision + 1, at: stamp(), byName: who().name };
      customers.set(calculation, customer);
      changed = true;
      return ok({ kept: true, customer });
    },
    async office() {
      await ready;
      if (!reaches("responsible")) return forbidden();
      return ok(PEOPLE.map((p) => ({ user: p.id, name: p.name, active: true })).sort((a, b) => a.name.localeCompare(b.name, "da")));
    },
    async fitters() {
      await ready;
      if (!reaches("crew")) return { ok: false, failure: { code: "forbidden" } };
      return ok([...FITTERS].map((p) => ({ user: p.id, name: p.name })).sort((a, b) => a.name.localeCompare(b.name, "da")));
    },
    // As the portal works it out (apps/portal/src/records.ts): the project's lines from every timesheet, at each person's
    // rate on each day; by person, hours only.
    async hoursCost(project) {
      await ready;
      if (!holds(role(), HOURS_COST_READERS)) return { ok: false, failure: { code: "forbidden" } };
      const sheets: Timesheet[] = [];
      for (const r of heads("timesheet")) {
        const read = readTimesheet(r.versions.at(-1)?.body);
        if (!read.ok) continue;
        const days = read.timesheet.days
          .map((d) => ({ ...d, lines: d.lines.filter((l) => l.project === project) }))
          .filter((d) => d.lines.length > 0);
        if (days.length > 0) sheets.push({ ...read.timesheet, days });
      }
      const ratesRead = readRates(heads("rates")[0]?.versions.at(-1)?.body);
      const rates = ratesRead.ok ? ratesRead.rates : null;
      const sum = (of: readonly Timesheet[]) => {
        const f = hoursByProject(of, rates)[0];
        return { hours: f?.hours.toFixed() ?? "0", cost: f?.cost.toFixed(2) ?? "0.00", unpriced: f?.unpriced.toFixed() ?? "0" };
      };
      const months = [...new Set(sheets.map((s) => s.month))]
        .sort()
        .map((month) => ({ month, ...sum(sheets.filter((s) => s.month === month)) }));
      const people = [...new Set(sheets.map((s) => s.person))]
        .map((user) => {
          const theirs = sheets.filter((s) => s.person === user).sort((a, b) => a.month.localeCompare(b.month));
          return { user, name: theirs.at(-1)?.name ?? "", hours: sum(theirs).hours };
        })
        .sort((a, b) => a.name.localeCompare(b.name, "da") || a.user.localeCompare(b.user));
      return ok<HoursCost>({ project, currency: rates?.currency ?? null, ...sum(sheets), months, people });
    },
  };
}
