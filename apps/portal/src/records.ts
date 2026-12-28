// The organization's records over HTTP (ADR-0010), for a signed-in session:
//
//   GET  /api/records/<kind>[?project=<number>]        the records of a kind, newest first
//   GET  /api/records/<kind>?after=<id>                its records whole, by ID, a part at a time: { records: [{ head, body }], cut }
//   POST /api/records/<kind>                           a new record: { title, project, body, note? }
//   GET  /api/records/<kind>/<id>[?version=<n>]        a record, at its head or at version n
//   PUT  /api/records/<kind>/<id>                      a save: { version, title, project, body, note? }; 409 if not from the head
//   GET  /api/records/<kind>/<id>/history              its versions, newest first
//   POST /api/records/<kind>/<id>/approve              { version, note }: freezes it at that version, saying why
//   GET  /api/records-audit[?limit=<n>&before=<seq>]   the organization's audit trail, newest first
//   GET  /api/my-work                                  the projects whose crew names the signed-in person (module 7)
//   GET  /api/crew-plan                                the organization's one crew plan, and its revision
//   PUT  /api/crew-plan                                {revision, plan}; 409 with a colleague's where one saved since
//   GET  /api/fitters                                  the organization's fitters, ID and name, for a crew (module 7)
//   GET  /api/quotes                                   every calculation with its price, quote and customer, for Tilbud
//   GET  /api/offer-number/<calculation>               the number its offers have, or null
//   POST /api/offer-number/<calculation>               the same, given now if it has none: the year's next (OMN12)
//   GET  /api/hours-cost?project=<number>              a project's hours, and their cost at each person's rate (module 7)
//   /api/workbooks…                                    the organization's workbooks: workbooks.ts (ADR-0012)
//
// The store is the session's organization's and no other: its name comes from the session, never from the request, so no path,
// query or body can reach another organization's records. What each role may do is said per kind below; a kind not listed is
// not found.
//
// Some kinds have rules beyond their body, against the organization's other records. A budget belongs to a project (400
// `bad_project` without one), and its basis must be the project's approved calculation (an original, while the project has no
// approved budget) or the project's newest approved budget (a revision), so two budgets never both revise the same one;
// each signed change order it takes in is the project's, at the version signed, in the budget's currency. A change order
// belongs to a project too, its number is the project's one, and one rejected or withdrawn isn't signed. A payment plan
// is the project's one, invoices its sold calculation (or a sum stated) and only its signed change orders, all in the
// plan's currency; it is never approved. A stade is the project's one too, and never approved. A project's crew is its
// one; a person's timesheet is theirs for a month, its days up to today, each line on a project whose crew names them that
// day, and none inside a period approved; a person's hours approved by a period (the organization's settings) are made
// once the period is over, never over another, with what the timesheets hold, and never changed; the organization's
// rates are one list, and so are its settings. A create, save or approval that breaks a rule is answered 409 `bad_basis`
// with the rule's name in `problem`.
//
// A record may be about one person, its subject (a timesheet is its person's), kept as it is made and never changed. A
// role that reaches only its own records of a kind (a fitter, their timesheets) is given only those whose subject it is:
// its list is theirs whatever it asks, another's record is not found, and it can't make one about anyone else.
//
// The session's organization is the one last switched to, perhaps in another tab. So the page names the organization it shows
// (header omnie-organization), and if that is no longer the session's the request is answered 409 `organization_changed`
// before the store is reached: a calculation is never saved into an organization the person isn't looking at. Every answer
// says whose records it is (the same header). A request that names none (not the page's) is answered for the session's.

import {
  approvalProblem,
  approvedDayProblem,
  type BasisProblem,
  basisProblem,
  type ChangeOrderProblem,
  changeOrderProblem,
  changeOrdersProblem,
  EMPTY_CREW_PLAN,
  forgetAway,
  type HoursApproval,
  type HoursProblem,
  hoursByProject,
  newestApproved,
  type OfficeRead,
  onCrew,
  oneOf,
  type PaymentPlanProblem,
  type ProjectCrew,
  paymentPlanProblem,
  plannedOn,
  type QuoteProblem,
  quoteProblem,
  type ResponsibleProblem,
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
  type SettingsProblem,
  type SharedCrewPlan,
  type StadeProblem,
  type SubcontractProblem,
  settingsProblem,
  stadeProblem,
  storedBudgetFigures,
  storedChangeOrderFigures,
  storedFigures,
  storedPaymentPlanFigures,
  storedStadeFigures,
  storedTimesheetFigures,
  subcontractInvoiceProblem,
  type Timesheet,
  timesheetProblem,
  type WorkDays,
  withUsers,
  workOf,
} from "@omnie/finance";
import type { Role } from "./constants.ts";
import { badRequest, type Ctx, forbidden, notFound, readJson } from "./ctx.ts";
import { documentsAnswer, isDocumentsPath } from "./documents.ts";
import { documentsOn, type Env } from "./env.ts";
import { holds, type Session } from "./session.ts";
import {
  type Actor,
  CREW_PLAN_BYTES,
  type KeptCrewPlan,
  type NewestOf,
  type OrgRecords,
  type RecordHead,
  type StoredRecord,
  type Written,
} from "./store/records.ts";
import { json } from "./util.ts";
import { isWorkbooksPath, workbooksAnswer } from "./workbooks.ts";

/** A record's body is bounded: a calculation with every type and line fits well inside. */
export const RECORD_BODY_BYTES = 256 * 1024;
/** And so is its nesting, so a body can't be made to cost the parser more than its size. */
const MAX_DEPTH = 24;
/** A monthly close's: a busy firm's projects, line by line (200 of 60 lines come to about 0.6 MB). */
const CLOSE_BODY_BYTES = 1024 * 1024;

interface Kind {
  readonly read: readonly Role[];
  readonly write: readonly Role[];
  /** Approving freezes a record (a sold calculation, a signed change order), with who approved it, in which role and why
   * (FIN-002). It is a person's act: no integration or agent role is ever given it (FIN-014). */
  readonly approve: readonly Role[];
  /** Checks a body of the kind and gives what is kept: the body as read, with what the server works out itself (a
   * calculation's figures, so a frozen one carries the figures the server worked out, never the client's). Problems
   * are answered 400 `bad_record`. A kind without it keeps any JSON object. */
  readonly prepare?: (body: Record<string, unknown>) => Prepared;
  /** Whether a record of the kind must belong to a project (a budget is a project's), or never does (a person's
   * timesheet spans their projects). */
  readonly project?: "required" | "none";
  /** One for each project, or for the organization where the kind has none: another is answered as a version conflict, with
   * the one there is. */
  readonly once?: boolean;
  /** Kept as it is made and never saved again. */
  readonly fixed?: true;
  /** The title it is kept under and what it restates of that title, both from its prepared body (a close: its month). */
  readonly follows?: (body: Record<string, unknown>) => { readonly title: string; readonly id: string | null };
  /** The most bytes of a body, where it isn't RECORD_BODY_BYTES. */
  readonly bytes?: number;
  /** The person a record of the kind is about, from its prepared body: kept as the record's subject (OMN08). */
  readonly subject?: (body: Record<string, unknown>) => string;
  /** Roles that reach only the records whose subject they are: a fitter, their own timesheets (module 7). */
  readonly own?: readonly Role[];
  /** Checks a prepared body against the organization's other records, on every create, save and approval: why it can't
   * be kept (answered 409 `bad_basis`), or null. A budget names the approved record it is made from (module 3); a change
   * order's number is its project's one (module 4). `at` is the record checked (null when it is created), and whether it
   * is being approved. */
  readonly check?: (store: OrgRecords, body: Record<string, unknown>, project: string | null, at: CheckedAt) => Promise<string | null>;
}

interface CheckedAt {
  readonly id: string | null;
  readonly approving: boolean;
  /** The organization's date, "YYYY-MM-DD" in Denmark, where the work is. */
  readonly today: string;
}

type Prepared =
  | { readonly ok: true; readonly body: Record<string, unknown> }
  | { readonly ok: false; readonly problems: readonly unknown[] };

/** A calculation (module 1): read in full, and its figures worked out by the engine in @omnie/finance. */
function prepareCalculation(body: Record<string, unknown>): Prepared {
  const read = readCalculation(body);
  if (!read.ok) return read;
  return { ok: true, body: { ...read.calculation, figures: storedFigures(read.figures) } };
}

/** A project's budget (module 3): read in full, and its cost, DB and DG worked out by the engine in @omnie/finance. */
function prepareBudget(body: Record<string, unknown>): Prepared {
  const read = readBudget(body);
  if (!read.ok) return read;
  return { ok: true, body: { ...read.budget, figures: storedBudgetFigures(read.figures) } };
}

/** What a budget is made from, as the store has it: the sold calculation or the approved budget it names, and the
 * project's newest approved budget. The rules are @omnie/finance's (`basisProblem`), the demo's too. */
async function checkBudget(store: OrgRecords, body: Record<string, unknown>, project: string | null): Promise<BasisProblem | null> {
  const read = readBudget(body);
  if (!read.ok || project === null) return "basis-missing";
  const { basis } = read.budget;
  const found = await store.get(basis.kind, basis.id);
  // The project's approved budgets and what each revises: the newest is the chain's end.
  const approved = (await wholeOf(store, "budget", { projects: [project] }))
    .filter((r) => r.head.state === "approved")
    .map(({ head, body }) => {
      const revises = body.stage === "revision" ? readBudget(body) : null;
      return { id: head.id, approvedAt: head.approvedAt, revises: revises?.ok ? revises.budget.basis.id : null };
    });
  const problem = basisProblem(read.budget, project, found ? found.head : null, newestApproved(approved));
  if (problem) return problem;
  // The signed change orders it takes in (module 4): each the project's, signed, at the version signed, in its currency.
  const refs = read.budget.changeOrders ?? [];
  const named = new Map(
    await Promise.all(
      refs.map(async (ref) => {
        const kept = await store.get("change-order", ref.id);
        return [ref.id, kept ? { head: kept.head, body: kept.body } : null] as const;
      }),
    ),
  );
  return changeOrdersProblem(read.budget, project, named);
}

/** A change order (module 4): read in full, and its cost, DB and DG worked out by the engine in @omnie/finance. */
function prepareChangeOrder(body: Record<string, unknown>): Prepared {
  const read = readChangeOrder(body);
  if (!read.ok) return read;
  return { ok: true, body: { ...read.order, figures: storedChangeOrderFigures(read.figures) } };
}

/** A change order beside the project's others, as the store has them: its number is the project's one, and one decided
 * against isn't signed. The rules are @omnie/finance's (`changeOrderProblem`), the demo's too. */
async function checkChangeOrder(
  store: OrgRecords,
  body: Record<string, unknown>,
  project: string | null,
  at: CheckedAt,
): Promise<ChangeOrderProblem | null> {
  const read = readChangeOrder(body);
  if (!read.ok || project === null) return null;
  const others = (await wholeOf(store, "change-order", { projects: [project] }))
    .filter((r) => r.head.id !== at.id)
    .map(({ head, body }) => ({ id: head.id, number: typeof body.number === "string" ? body.number : "" }));
  return changeOrderProblem(read.order, at.id, others, at.approving);
}

/** A payment plan (module 5): read in full, and its totals worked out by the engine in @omnie/finance. */
function preparePaymentPlan(body: Record<string, unknown>): Prepared {
  const read = readPaymentPlan(body);
  if (!read.ok) return read;
  return { ok: true, body: { ...read.plan, figures: storedPaymentPlanFigures(read.figures) } };
}

/** A payment plan beside what it names, as the store has them: the project's one, invoicing its sold calculation and
 * its signed change orders. The rules are @omnie/finance's (`paymentPlanProblem`), the demo's too. */
async function checkPaymentPlan(
  store: OrgRecords,
  body: Record<string, unknown>,
  project: string | null,
  at: CheckedAt,
): Promise<PaymentPlanProblem | null> {
  const read = readPaymentPlan(body);
  if (!read.ok || project === null) return null;
  const named = async (kind: string, id: string) => {
    const kept = await store.get(kind, id);
    return kept ? { head: kept.head, body: kept.body } : null;
  };
  const { contract, milestones } = read.plan;
  const others = (await store.list("payment-plan", project)).map((r) => r.id);
  const changeOrders = new Map(
    await Promise.all(
      [...new Set(milestones.flatMap((m) => (m.changeOrder ? [m.changeOrder] : [])))].map(
        async (id) => [id, await named("change-order", id)] as const,
      ),
    ),
  );
  const sold = contract.kind === "calculation" ? await named("calculation", contract.id) : null;
  return paymentPlanProblem(read.plan, project, at.id, others, sold, changeOrders);
}

/** A stade (module 6): read in full, and each month's work done worked out by the engine in @omnie/finance. */
function prepareStade(body: Record<string, unknown>): Prepared {
  const read = readStade(body);
  if (!read.ok) return read;
  return { ok: true, body: { ...read.stade, figures: storedStadeFigures(read.figures) } };
}

/** A stade beside the project's others: it is the project's one (`stadeProblem` in @omnie/finance, the demo's too). */
async function checkStade(
  store: OrgRecords,
  _body: Record<string, unknown>,
  project: string | null,
  at: CheckedAt,
): Promise<StadeProblem | null> {
  if (project === null) return null;
  return stadeProblem(
    at.id,
    (await store.list("stade", project)).map((r) => r.id),
  );
}

/** A project's crew (module 7): read in full. */
function prepareCrew(body: Record<string, unknown>): Prepared {
  const read = readCrew(body);
  return read.ok ? { ok: true, body: { ...read.crew } } : read;
}

/** A crew is the project's one. */
async function checkCrew(
  store: OrgRecords,
  _body: Record<string, unknown>,
  project: string | null,
  at: CheckedAt,
): Promise<HoursProblem | null> {
  if (project === null) return null;
  return oneOf(
    at.id,
    (await store.list("crew", project)).map((r) => r.id),
    "crew-exists",
  );
}

/** A person's timesheet for a month (module 7): read in full, with its hours added up. */
function prepareTimesheet(body: Record<string, unknown>): Prepared {
  const read = readTimesheet(body);
  if (!read.ok) return read;
  return { ok: true, body: { ...read.timesheet, figures: storedTimesheetFigures(read.figures) } };
}

/** The project's crew as the store has it, or null where it has none (or one this version can't read). */
async function crewOf(store: OrgRecords, project: string): Promise<ProjectCrew | null> {
  const head = (await store.list("crew", project))[0];
  const kept = head ? await store.get("crew", head.id) : null;
  const read = kept ? readCrew(kept.body) : null;
  return read?.ok ? read.crew : null;
}

/** A timesheet beside the person's others, the projects' crews, the crew plan and the periods approved for them (`timesheetProblem` and
 * `approvedDayProblem` in @omnie/finance, the demo's too). */
async function checkTimesheet(
  store: OrgRecords,
  body: Record<string, unknown>,
  _project: string | null,
  at: CheckedAt,
): Promise<HoursProblem | null> {
  const read = readTimesheet(body);
  if (!read.ok) return null;
  const sheet = read.timesheet;
  // The person's timesheets for the same month: a person has a few a year, each read for its month.
  const mine = await personsTimesheets(store, sheet.person);
  const others = mine.filter((m) => m.sheet.month === sheet.month).map((m) => m.id);
  const projects = [...new Set(sheet.days.flatMap((d) => d.lines.map((l) => l.project)))];
  const crews = new Map(await Promise.all(projects.map(async (p) => [p, await crewOf(store, p)] as const)));
  const plan = await planOf(store);
  const onProject = (project: string, day: string) => {
    const crew = crews.get(project);
    return (crew ? onCrew(crew, sheet.person, day) : false) || plannedOn(plan, sheet.person, project, day);
  };
  const kept = mine.find((m) => m.id === at.id)?.sheet ?? null;
  return (
    timesheetProblem(at.id, sheet, others, onProject, at.today, kept) ??
    approvedDayProblem(
      sheet,
      (await personsApprovals(store, sheet.person)).map((a) => a.approval),
    )
  );
}

/** The crew plan as the store has it: empty where none was kept, or this version can't read it (then it puts no one on a
 * project, and the plan's own page says so). */
async function planOf(store: OrgRecords): Promise<SharedCrewPlan> {
  const { body } = await store.crewPlan();
  const read = body === null ? null : readCrewPlan(body);
  return read?.ok ? read.plan : EMPTY_CREW_PLAN;
}

/** Every record of a kind (some projects', or one person's) at its head with its body, a part at a time: one call for as many
 * as a part holds, where each on its own was a call to the store. */
async function wholeOf(store: OrgRecords, kind: string, of: Pick<NewestOf, "projects" | "subject"> = {}): Promise<StoredRecord[]> {
  const all: StoredRecord[] = [];
  for (let after = ""; ; after = all.at(-1)?.head.id ?? "") {
    const part = await store.newest(kind, { ...of, after });
    all.push(...part.records);
    if (!part.cut || part.records.length === 0) return all;
  }
}

/** A person's timesheets as the store has them, each read (one this version can't read is left out). */
async function personsTimesheets(store: OrgRecords, person: string): Promise<{ readonly id: string; readonly sheet: Timesheet }[]> {
  const read = (await wholeOf(store, "timesheet", { subject: person })).map((r) => ({ id: r.head.id, read: readTimesheet(r.body) }));
  return read.flatMap((r) => (r.read.ok ? [{ id: r.id, sheet: r.read.timesheet }] : []));
}

/** A person's hours approved by a period, each read. */
async function personsApprovals(store: OrgRecords, person: string): Promise<{ readonly id: string; readonly approval: HoursApproval }[]> {
  const read = (await wholeOf(store, HOURS_APPROVAL, { subject: person })).map((r) => ({ id: r.head.id, read: readHoursApproval(r.body) }));
  return read.flatMap((r) => (r.read.ok ? [{ id: r.id, approval: r.read.approval }] : []));
}

const HOURS_APPROVAL = "hours-approval";

/** A person's hours approved by a period: read in full. */
function prepareHoursApproval(body: Record<string, unknown>): Prepared {
  const read = readHoursApproval(body);
  return read.ok ? { ok: true, body: { ...read.approval } } : read;
}

/** An approval beside the person's others and their timesheets (`approvalProblem` in @omnie/finance, the demo's too). */
async function checkHoursApproval(
  store: OrgRecords,
  body: Record<string, unknown>,
  _project: string | null,
  at: CheckedAt,
): Promise<HoursProblem | null> {
  const read = readHoursApproval(body);
  if (!read.ok) return null;
  const approval = read.approval;
  const others = (await personsApprovals(store, approval.person)).filter((a) => a.id !== at.id).map((a) => a.approval);
  // The months the period meets: their timesheets hold what the copy must.
  const first = approval.from.slice(0, 7);
  const last = approval.to.slice(0, 7);
  const sheets = (await personsTimesheets(store, approval.person)).map((m) => m.sheet).filter((m) => first <= m.month && m.month <= last);
  return approvalProblem(at.id, approval, others, sheets, at.today);
}

/** The organization's rates (module 7): read in full; one list. */
function prepareRates(body: Record<string, unknown>): Prepared {
  const read = readRates(body);
  return read.ok ? { ok: true, body: { ...read.rates } } : read;
}

async function checkRates(
  store: OrgRecords,
  _body: Record<string, unknown>,
  _project: string | null,
  at: CheckedAt,
): Promise<HoursProblem | null> {
  return oneOf(
    at.id,
    (await store.list("rates")).map((r) => r.id),
    "rates-exist",
  );
}

/** A firm's subcontract on a project (module 8): read in full. */
function prepareSubcontract(body: Record<string, unknown>): Prepared {
  const read = readSubcontract(body);
  return read.ok ? { ok: true, body: { ...read.subcontract } } : read;
}

/** A subcontractor's invoice (module 8): read in full. */
function prepareSubcontractInvoice(body: Record<string, unknown>): Prepared {
  const read = readSubcontractInvoice(body);
  return read.ok ? { ok: true, body: { ...read.invoice } } : read;
}

/** An invoice beside the project's subcontracts and its subcontract's other invoices (`subcontractInvoiceProblem` in
 * @omnie/finance, the demo's too): on one of the project's subcontracts, its number once there, and approved only with
 * what is approved of it and no hold. */
async function checkSubcontractInvoice(
  store: OrgRecords,
  body: Record<string, unknown>,
  project: string | null,
  at: CheckedAt,
): Promise<SubcontractProblem | null> {
  const read = readSubcontractInvoice(body);
  if (!read.ok || project === null) return null;
  const subcontracts = (await store.list("subcontract", project)).map((r) => r.id);
  const others = (await wholeOf(store, "subcontract-invoice", { projects: [project] })).map(({ head, body: of }) => ({
    id: head.id,
    number: of.subcontract === read.invoice.subcontract && typeof of.number === "string" ? of.number : "",
  }));
  return subcontractInvoiceProblem(
    at.id,
    read.invoice,
    at.approving,
    subcontracts,
    others.filter((o) => o.number !== ""),
  );
}

/** The organization's settings (docs/plans/org-settings.md): read in full. */
function prepareSettings(body: Record<string, unknown>): Prepared {
  const read = readSettings(body);
  return read.ok ? { ok: true, body: { ...read.settings } } : read;
}

/** The settings are the organization's one record of the kind. */
async function checkSettings(
  store: OrgRecords,
  _body: Record<string, unknown>,
  _project: string | null,
  at: CheckedAt,
): Promise<SettingsProblem | null> {
  return settingsProblem(
    at.id,
    (await store.list("settings")).map((r) => r.id),
  );
}

/** Where a quote stands (ADR-0010 amendment 3): read in full. */
function prepareQuote(body: Record<string, unknown>): Prepared {
  const read = readQuote(body);
  return read.ok ? { ok: true, body: { ...read.quote } } : read;
}

/** A quote beside its calculation: there is one, it has the version said to be sent, and no other quote is of it. */
async function checkQuote(
  store: OrgRecords,
  body: Record<string, unknown>,
  _project: string | null,
  at: CheckedAt,
): Promise<QuoteProblem | null> {
  const read = readQuote(body);
  if (!read.ok) return null;
  const of = read.quote.calculation;
  const [calculation, named] = await Promise.all([store.get("calculation", of), store.quotesOf(of)]);
  const others = named.filter((id) => id !== at.id).map(() => of);
  return quoteProblem(read.quote, calculation?.head.version ?? null, others, at.today);
}

/** Who is responsible for the projects and quotes (ADR-0010 amendment 6): read in full. */
function prepareResponsible(body: Record<string, unknown>): Prepared {
  const read = readResponsible(body);
  return read.ok ? { ok: true, body: { ...read.responsible } } : read;
}

/** It is the organization's one record of the kind. */
async function checkResponsible(
  store: OrgRecords,
  _body: Record<string, unknown>,
  _project: string | null,
  at: CheckedAt,
): Promise<ResponsibleProblem | null> {
  return responsibleProblem(
    at.id,
    (await store.list("responsible")).map((r) => r.id),
  );
}

/** What the office shares (ADR-0010 amendment 7), each read in full. */
const prepareOffice =
  (read: (body: unknown) => OfficeRead<object>) =>
  (body: Record<string, unknown>): Prepared => {
    const got = read(body);
    return got.ok ? { ok: true, body: { ...got.value } } : got;
  };

const EVERYONE_BUT_INTEGRATION: readonly Role[] = ["organization-admin", "management", "finance", "project-manager", "sales", "auditor"];

export const KINDS: Readonly<Record<string, Kind>> = {
  // The sales calculation and its offer (module 1).
  calculation: {
    read: EVERYONE_BUT_INTEGRATION,
    write: ["management", "finance", "project-manager", "sales"],
    approve: ["management", "finance"],
    prepare: prepareCalculation,
  },
  // Where a calculation's quote stands: sent, to follow up, won or lost, and why. Kept by who writes calculations, on an
  // approved one too, each change a version. Never approved: approving the calculation is what sells it.
  quote: {
    read: EVERYONE_BUT_INTEGRATION,
    write: ["management", "finance", "project-manager", "sales"],
    approve: [],
    prepare: prepareQuote,
    project: "none",
    check: checkQuote,
  },
  // A project's budget and its revisions (module 3): kept by who runs the project, approved by management or finance.
  budget: {
    read: EVERYONE_BUT_INTEGRATION,
    write: ["management", "finance", "project-manager"],
    approve: ["management", "finance"],
    prepare: prepareBudget,
    project: "required",
    check: checkBudget,
  },
  // A project's change orders (module 4): kept by who runs the project. Approving one records that the customer signed it,
  // which the project manager who has the signature may do too; it is sold from then on (FIN-007), and a budget counts it
  // only once a revision that includes it is approved by management or finance.
  "change-order": {
    read: EVERYONE_BUT_INTEGRATION,
    write: ["management", "finance", "project-manager"],
    approve: ["management", "finance", "project-manager"],
    prepare: prepareChangeOrder,
    project: "required",
    check: checkChangeOrder,
  },
  // A project's payment plan (module 5): kept by who runs the project and who invoices. No one approves it: it is kept
  // as it changes, each save a version with who saved it and why, as the invoicing it plans goes on.
  "payment-plan": {
    read: EVERYONE_BUT_INTEGRATION,
    write: ["management", "finance", "project-manager"],
    approve: [],
    prepare: preparePaymentPlan,
    project: "required",
    check: checkPaymentPlan,
  },
  // A project's stade (module 6): how far its work has got, month by month, kept by who runs the project and finance. No
  // one approves it: each month adds to it, each save a version with who saved it and why; the monthly close keeps what a
  // month's figures were.
  stade: {
    read: EVERYONE_BUT_INTEGRATION,
    write: ["management", "finance", "project-manager"],
    approve: [],
    prepare: prepareStade,
    project: "required",
    check: checkStade,
  },
  // Who is on a project (module 7): kept by who runs it. A fitter never reads it: /api/my-work gives them their own place
  // on the projects they are on, and nothing more.
  crew: {
    read: EVERYONE_BUT_INTEGRATION,
    write: ["management", "project-manager"],
    approve: [],
    prepare: prepareCrew,
    project: "required",
    check: checkCrew,
  },
  // A person's hours for a month (module 7): a fitter keeps their own and reaches no one else's; who runs projects keeps
  // anyone's, and approves a month, which freezes it; finance and auditors read them. Each save a version that says who
  // changed what (compliance plan §3).
  timesheet: {
    read: ["management", "finance", "project-manager", "auditor", "fitter"],
    write: ["management", "project-manager", "fitter"],
    approve: ["management", "project-manager"],
    prepare: prepareTimesheet,
    project: "none",
    subject: (body) => String(body.person),
    own: ["fitter"],
    check: checkTimesheet,
  },
  // A person's hours approved by a period other than the month (the organization's settings): who approves a month
  // approves one, and it is kept as it is made, never changed or approved again. The fitter reads their own, so Mine
  // timer shows those days frozen; finance and auditors read them all.
  [HOURS_APPROVAL]: {
    read: ["management", "finance", "project-manager", "auditor", "fitter"],
    write: ["management", "project-manager"],
    approve: [],
    prepare: prepareHoursApproval,
    project: "none",
    subject: (body) => String(body.person),
    own: ["fitter"],
    check: checkHoursApproval,
  },
  // What an hour of each person's costs (module 7): management and finance only. Project managers see the cost it comes
  // to on their projects, never a person's rate.
  rates: {
    read: ["management", "finance"],
    write: ["management", "finance"],
    approve: [],
    prepare: prepareRates,
    project: "none",
    check: checkRates,
  },
  // A firm's subcontract on a project (module 8): kept by who runs the project and finance. Never approved: it changes as
  // the work goes on, each save a version.
  subcontract: {
    read: EVERYONE_BUT_INTEGRATION,
    write: ["management", "finance", "project-manager"],
    approve: [],
    prepare: prepareSubcontract,
    project: "required",
  },
  // How the organization works (2026-12-21): the period hours are approved by, and whose word counts for "Betalt". Kept
  // by its administrator and management, read by the office. Never approved: each save a version with who saved it, so
  // a changed period says who changed it and when. Without the record the defaults hold (@omnie/finance).
  settings: {
    read: EVERYONE_BUT_INTEGRATION,
    write: ["organization-admin", "management"],
    approve: [],
    prepare: prepareSettings,
    project: "none",
    check: checkSettings,
  },
  // Who runs each project, who sold it and who has each quote (ADR-0010 amendment 6): the organization's one record, by
  // user IDs alone, changed by who runs projects and who sells. Never approved, each save a version.
  responsible: {
    read: EVERYONE_BUT_INTEGRATION,
    write: ["management", "finance", "project-manager", "sales"],
    approve: [],
    prepare: prepareResponsible,
    project: "none",
    check: checkResponsible,
  },
  // What the office shares (ADR-0010 amendment 7), kept on each computer before: what is ordered on a project and not yet
  // invoiced, and its phases, one record a project, each change a version with who made it.
  orders: {
    read: EVERYONE_BUT_INTEGRATION,
    write: ["management", "finance", "project-manager"],
    approve: [],
    prepare: prepareOffice(readOfficeOrders),
    project: "required",
    once: true,
  },
  phases: {
    read: EVERYONE_BUT_INTEGRATION,
    write: ["management", "finance", "project-manager", "sales"],
    approve: [],
    prepare: prepareOffice(readOfficePhases),
    project: "required",
    once: true,
  },
  // A month's close: made by management or finance, never changed, and closed again only as a restatement of the last one.
  // Of e-conomic's figures it has a keyed fingerprint alone (ADR-0002 decision 6), and the key is its own record, so
  // everyone's closes can be set against each other's.
  "month-close": {
    read: EVERYONE_BUT_INTEGRATION,
    write: ["management", "finance"],
    approve: [],
    prepare: prepareOffice(readOfficeClose),
    project: "none",
    fixed: true,
    follows: (body) => ({ title: String(body.period), id: typeof body.restates === "string" ? body.restates : null }),
    bytes: CLOSE_BODY_BYTES,
  },
  "close-key": {
    read: EVERYONE_BUT_INTEGRATION,
    write: ["management", "finance"],
    approve: [],
    prepare: prepareOffice(readOfficeCloseKey),
    project: "none",
    once: true,
    fixed: true,
  },
  // The budgets of a project's lines revised in Omnie (amendment 8): kept beside its Budgetark, which is never written to.
  "budget-edits": {
    read: EVERYONE_BUT_INTEGRATION,
    write: ["management", "finance", "project-manager"],
    approve: [],
    prepare: prepareOffice(readOfficeEdits),
    project: "required",
    once: true,
  },
  // Which of the budget's lines an e-conomic cost type is counted on, and the projects that are done with their Budgetark:
  // both change a forecast, so they are the organization's and not one computer's.
  "cost-types": {
    read: EVERYONE_BUT_INTEGRATION,
    write: ["management", "finance", "project-manager"],
    approve: [],
    prepare: prepareOffice(readOfficeCostTypes),
    project: "none",
    once: true,
  },
  "budget-source": {
    read: EVERYONE_BUT_INTEGRATION,
    write: ["management", "finance"],
    approve: [],
    prepare: prepareOffice(readOfficeBudgetSource),
    project: "none",
    once: true,
  },
  // A subcontractor's invoice (module 8), judged by how far the firm's work has got. Approving it says what is approved
  // of it, for paying in e-conomic; it is frozen from then on and kept as bookkeeping material (compliance plan §2).
  "subcontract-invoice": {
    read: EVERYONE_BUT_INTEGRATION,
    write: ["management", "finance", "project-manager"],
    approve: ["management", "finance", "project-manager"],
    prepare: prepareSubcontractInvoice,
    project: "required",
    check: checkSubcontractInvoice,
  },
};

const AUDIT_READERS: readonly Role[] = ["organization-admin", "management", "finance", "auditor"];
/** Who sees the crew plan, days away included, and who plans: the office. Not an auditor or an administrator, whose work it
 * is no part of, and never a fitter, who is told their own (`/api/my-work`). */
const PLAN_READERS: readonly Role[] = ["management", "finance", "project-manager", "sales"];
const PLAN_WRITERS: readonly Role[] = ["management", "finance", "project-manager"];
/** Who sees what a project's hours cost (module 7): who runs projects and who keeps the books. The cost, never the rates:
 * a project manager doesn't read those. */
const HOURS_COST_READERS: readonly Role[] = ["management", "finance", "project-manager", "auditor"];

/** The session's organization's store, or null where the Worker has none bound (a portal without ADR-0010's binding). */
export function storeOf(env: Env, orgId: string): OrgRecords | null {
  const namespace = env.ORG_STORE;
  if (!namespace) return null;
  const eu = namespace.jurisdiction("eu");
  return eu.get(eu.idFromName(orgId)) as unknown as OrgRecords;
}

/** The customer beside a calculation (ADR-0010 amendment 2): their name and address, as an offer is addressed. */
const CUSTOMER_PATH = /^\/api\/customers\/([0-9a-f-]{36})$/;
/** A calculation's offer number (ADR-0010 amendment 5). */
const OFFER_NUMBER_PATH = /^\/api\/offer-number\/([0-9a-f-]{36})$/;
/** As long as an offer's recipient may be: six lines of 120. */
const CUSTOMER_CHARS = 6 * 120 + 5;

const RECORD_PATH = /^\/api\/records\/([a-z-]{1,40})(?:\/([0-9a-f-]{36})(?:\/(history|approve))?)?$/;

export function isRecordsPath(path: string): boolean {
  return (
    path === "/api/records-audit" ||
    path === "/api/records-mark" ||
    path === "/api/my-work" ||
    path === "/api/fitters" ||
    path === "/api/office" ||
    path === "/api/hours-cost" ||
    path === "/api/quotes" ||
    path === "/api/crew-plan" ||
    isWorkbooksPath(path) ||
    isDocumentsPath(path) ||
    CUSTOMER_PATH.test(path) ||
    OFFER_NUMBER_PATH.test(path) ||
    RECORD_PATH.test(path)
  );
}

/** A person's portal user ID, as a subject asked for. */
const PERSON = /^[A-Za-z0-9_-]{1,64}$/;
const ID = /^[0-9a-f-]{36}$/;
/** The most records asked for by ID at once: as many as an address has room for. */
const IDS_AT_ONCE = 100;

/** The day in Denmark at `ms`, "YYYY-MM-DD": where the work is, whatever the Worker's clock zone. */
export function danishDate(ms: number): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Copenhagen", year: "numeric", month: "2-digit", day: "2-digit" }).format(
    new Date(ms),
  );
}

/** What an answer's mark stands for: a workbook and a document are kept apart, and aren't in it. */
const marked = (path: string) => !isWorkbooksPath(path) && !isDocumentsPath(path);

export async function recordsRoute(ctx: Ctx): Promise<Response> {
  const session = ctx.session;
  if (!session) return forbidden();
  // What the store had when the answer was read, or earlier: asked first, and the store takes its calls in order. The page
  // keeps what it read by it, and asks again only once it is another (lib/web/kept-records.ts).
  const store =
    !switched(ctx, session) && ctx.request.method === "GET" && marked(ctx.url.pathname) ? storeOf(ctx.env, session.orgId) : null;
  const [mark, response] = await Promise.all([store?.mark() ?? null, answer(ctx, session)]);
  response.headers.set("omnie-organization", session.orgId);
  if (mark !== null && response.ok) response.headers.set("omnie-mark", mark);
  return response;
}

/** The organization's fitters who aren't suspended, by name. */
async function fittersOf(ctx: Ctx, org: string): Promise<{ user: string; name: string }[]> {
  const { results } = await ctx.env.DB.prepare(
    `SELECT u.id AS user, u.display_name AS name FROM memberships m JOIN users u ON u.id = m.user_id
      WHERE m.org_id = ?1 AND m.role = 'fitter' AND m.suspended_at IS NULL ORDER BY u.display_name, u.id`,
  )
    .bind(org)
    .all<{ user: string; name: string }>();
  return results;
}

/** The projects a person is on, by their crews and by the crew plan, with their days on each. */
async function workFor(store: OrgRecords, user: string, plan: SharedCrewPlan): Promise<WorkDays[]> {
  const crews: { project: string; crew: ProjectCrew }[] = [];
  for (const { head, body } of await wholeOf(store, "crew")) {
    if (head.project === null) continue;
    const read = readCrew(body);
    if (read.ok) crews.push({ project: head.project, crew: read.crew });
  }
  return workOf(user, crews, plan);
}

/** The organization's people in the office, by name: who may run a project or sell one. One suspended is given too, as no
 * longer `active`: what they had still says who. */
async function officeOf(ctx: Ctx, org: string): Promise<{ user: string; name: string; active: boolean }[]> {
  const { results } = await ctx.env.DB.prepare(
    `SELECT u.id AS user, u.display_name AS name, m.suspended_at IS NULL AS active FROM memberships m JOIN users u ON u.id = m.user_id
      WHERE m.org_id = ?1
        AND (m.role IN ('management', 'finance', 'project-manager', 'sales') OR (m.role = 'organization-admin' AND m.office_role IS NOT NULL))
      ORDER BY u.display_name, u.id`,
  )
    .bind(org)
    .all<{ user: string; name: string; active: number }>();
  return results.map((r) => ({ ...r, active: r.active === 1 }));
}

/** The page names another organization than the session's: switched in another tab since, so no store is asked. */
function switched(ctx: Ctx, session: Session): boolean {
  const named = ctx.request.headers.get("omnie-organization");
  return named !== null && named !== session.orgId;
}

async function answer(ctx: Ctx, session: Session): Promise<Response> {
  if (switched(ctx, session)) return json({ error: "organization_changed" }, 409);
  const store = storeOf(ctx.env, session.orgId);
  if (!store) return json({ error: "store_unavailable" }, 503);
  const method = ctx.request.method;
  const path = ctx.url.pathname;
  if (isWorkbooksPath(path)) return workbooksAnswer(ctx, session, store);
  if (isDocumentsPath(path)) {
    if (!documentsOn(ctx.env)) return notFound();
    return documentsAnswer(ctx, session, store, async () => {
      const today = danishDate(ctx.deps.now());
      const work = await workFor(store, session.userId, await planOf(store));
      return new Set(work.filter((w) => w.to === null || w.to >= today).map((w) => w.project));
    });
  }

  if (path === "/api/records-audit") {
    if (method !== "GET") return notFound();
    if (!holds(session, AUDIT_READERS)) return forbidden();
    const limit = Number(ctx.url.searchParams.get("limit") ?? "100");
    const asked = ctx.url.searchParams.get("before");
    const before = asked === null ? undefined : Number(asked);
    if (before !== undefined && !(Number.isSafeInteger(before) && before > 0)) return badRequest("bad_before");
    const events = await store.audit(Number.isFinite(limit) ? limit : 100, before);
    // What a record is called and its project, only to who reads that kind: a timesheet's names its person and month.
    const reads = (kind: string) => holds(session, KINDS[kind]?.read ?? []);
    return json({ events: events.map((e) => (reads(e.kind) ? e : { ...e, title: null, project: null, note: null })) });
  }

  // Whether anything has been written since the page read: its mark is in the answer's header, for any role.
  if (path === "/api/records-mark") return method === "GET" ? json({ ok: true }) : notFound();

  // The organization's fitters who aren't suspended, by ID and name: whom a project's crew can name. Who reads crews reads
  // this; no address, no other role, nothing of anyone else.
  if (path === "/api/fitters") {
    if (method !== "GET") return notFound();
    if (!holds(session, KINDS.crew?.read ?? [])) return forbidden();
    return json({ fitters: await fittersOf(ctx, session.orgId) });
  }

  // The people in the office, by ID and name: whom a project or a quote can be given to. No address and no role.
  if (path === "/api/office") {
    if (method !== "GET") return notFound();
    if (!holds(session, KINDS.responsible?.read ?? [])) return forbidden();
    return json({ people: await officeOf(ctx, session.orgId) });
  }

  // A project's hours from everyone's timesheets, and what they cost at each person's rate on each day: in all, by month,
  // and the hours by person. The cost is worked out here, so who runs a project sees it without the rates; hours with no
  // rate for their person and day are said apart (`unpriced`), never costed at nothing.
  if (path === "/api/hours-cost") {
    if (method !== "GET") return notFound();
    if (!holds(session, HOURS_COST_READERS)) return forbidden();
    const project = ctx.url.searchParams.get("project");
    if (project === null || !plainText(project, 40) || project.trim() === "") return badRequest("bad_project");
    const sheets: Timesheet[] = [];
    for (const { body } of await wholeOf(store, "timesheet")) {
      const read = readTimesheet(body);
      if (!read.ok) continue;
      const days = read.timesheet.days
        .map((d) => ({ ...d, lines: d.lines.filter((l) => l.project === project) }))
        .filter((d) => d.lines.length > 0);
      if (days.length > 0) sheets.push({ ...read.timesheet, days });
    }
    const ratesHead = (await store.list("rates"))[0];
    const ratesKept = ratesHead ? await store.get("rates", ratesHead.id) : null;
    const ratesRead = ratesKept ? readRates(ratesKept.body) : null;
    const rates = ratesRead?.ok ? ratesRead.rates : null;
    const sum = (of: readonly Timesheet[]) => {
      const f = hoursByProject(of, rates)[0];
      return { hours: f?.hours.toFixed() ?? "0", cost: f?.cost.toFixed(2) ?? "0.00", unpriced: f?.unpriced.toFixed() ?? "0" };
    };
    const months = [...new Set(sheets.map((s) => s.month))]
      .sort()
      .map((month) => ({ month, ...sum(sheets.filter((s) => s.month === month)) }));
    const people = [...new Set(sheets.map((s) => s.person))]
      .map((user) => {
        const theirs = sheets.filter((s) => s.person === user);
        // Their name as their newest month has it.
        const newest = [...theirs].sort((a, b) => a.month.localeCompare(b.month)).at(-1);
        return { user, name: newest?.name ?? "", hours: sum(theirs).hours };
      })
      .sort((a, b) => a.name.localeCompare(b.name, "da") || a.user.localeCompare(b.user));
    return json({ project, currency: rates?.currency ?? null, ...sum(sheets), months, people });
  }

  // The projects the signed-in person is on, by their crews and by the crew plan, with their days on each: all of a project
  // a fitter is shown. And the days they are away themselves, as the office has them: never a colleague's.
  if (path === "/api/my-work") {
    if (method !== "GET") return notFound();
    const plan = await planOf(store);
    const me = plan.people.find((p) => p.user === session.userId);
    const away = plan.away
      .filter((a) => a.person === me?.id)
      .map(({ kind, from, to }) => ({ kind, from, to }))
      .sort((a, b) => a.from.localeCompare(b.from));
    return json({ work: await workFor(store, session.userId, plan), away });
  }

  // The organization's one crew plan (ADR-0010 amendment 4), with every fitter among its people. Saved whole, from the
  // revision it was read at: one a colleague has saved since is answered with theirs, for the page to put its change into.
  if (path === "/api/crew-plan") {
    if (!holds(session, PLAN_READERS)) return forbidden();
    const today = danishDate(ctx.deps.now());
    const users = await fittersOf(ctx, session.orgId);
    const shown = (kept: KeptCrewPlan) => {
      const read = kept.body === null ? null : readCrewPlan(kept.body);
      if (read && !read.ok) return null;
      return { plan: withUsers(read?.plan ?? EMPTY_CREW_PLAN, users), revision: kept.revision, at: kept.at, byName: kept.byName };
    };
    // One this version can't read is said, never answered as empty: the next save would be over it.
    const unreadable = () => json({ error: "crew_plan_unreadable" }, 409);
    if (method === "GET") {
      const plan = shown(await store.crewPlan());
      return plan ? json(plan) : unreadable();
    }
    if (method !== "PUT") return notFound();
    if (!holds(session, PLAN_WRITERS)) return forbidden();
    const body = await readJson(ctx.request, CREW_PLAN_BYTES + 100_000);
    const revision = body?.revision;
    if (!Number.isInteger(revision) || (revision as number) < 0) return badRequest("bad_revision");
    const read = readCrewPlan(body?.plan);
    if (!read.ok) return json({ error: "bad_record", problems: read.problems }, 400);
    const got = await store.keepCrewPlan({
      expected: revision as number,
      body: { ...withUsers(forgetAway(read.plan, today), users) },
      actor: { id: session.userId, name: session.displayName },
      at: new Date(ctx.deps.now()).toISOString(),
    });
    if (!got.ok && got.error === "too-large") return json({ error: "record_too_large" }, 413);
    const plan = shown(got.plan);
    if (!plan) return unreadable();
    return got.ok ? json(plan) : json({ error: "crew_plan_conflict", ...plan }, 409);
  }

  // Every calculation as the sales list shows it: its price, its quote and who it is to, none of its lines. For who reads
  // calculations, who may read each of those one by one.
  if (path === "/api/quotes") {
    if (method !== "GET") return notFound();
    if (!holds(session, KINDS.calculation?.read ?? [])) return forbidden();
    const { quotes, cut } = await store.quotes();
    return json({
      quotes,
      cut,
      names: await names(
        ctx,
        quotes.map((q) => q.head),
      ),
    });
  }

  // The number a calculation's offers have, in the organization's own series: given once, when its first offer is made, by who
  // writes calculations. The page never names one, so it can't choose or repeat it.
  const numbered = OFFER_NUMBER_PATH.exec(path)?.[1];
  if (numbered) {
    const calculation = KINDS.calculation;
    if (!calculation || !holds(session, calculation.read)) return forbidden();
    if (method === "GET") {
      return (await store.get("calculation", numbered)) ? json({ number: await store.offerNumber(numbered) }) : notFound();
    }
    if (method !== "POST") return notFound();
    if (!holds(session, calculation.write)) return forbidden();
    const now = ctx.deps.now();
    const number = await store.giveOfferNumber({
      calculation: numbered,
      year: Number(danishDate(now).slice(0, 4)),
      actor: { id: session.userId, name: session.displayName },
      at: new Date(now).toISOString(),
    });
    return number === null ? notFound() : json({ number });
  }

  // Who a calculation's offer is to. Who writes calculations writes it, on one approved too: it is no part of what was
  // approved. An administrator, who writes none, may still blank it.
  const customerOf = CUSTOMER_PATH.exec(path)?.[1];
  if (customerOf) {
    const calculation = KINDS.calculation;
    if (!calculation || !holds(session, calculation.read)) return forbidden();
    if (method === "GET") {
      const customer = await store.customer("calculation", customerOf);
      return customer ? json({ customer }) : notFound();
    }
    if (method !== "PUT") return notFound();
    const body = await readJson(ctx.request);
    const revision = body?.revision;
    const typed = body?.text;
    if (!Number.isInteger(revision) || (revision as number) < 0) return badRequest("bad_revision");
    if (typed !== null && (typeof typed !== "string" || !plainText(typed, CUSTOMER_CHARS))) return badRequest("bad_customer");
    const text = typeof typed === "string" && typed.trim() !== "" ? typed.trim() : null;
    if (!holds(session, calculation.write) && !(text === null && session.role === "organization-admin")) return forbidden();
    const got = await store.keepCustomer({
      kind: "calculation",
      id: customerOf,
      expected: revision as number,
      text,
      actor: { id: session.userId, name: session.displayName },
      at: new Date(ctx.deps.now()).toISOString(),
    });
    if (got.ok) return json({ customer: got.customer });
    return got.error === "not-found" ? notFound() : json({ error: "customer_conflict", customer: got.customer }, 409);
  }

  const match = RECORD_PATH.exec(path);
  const kindName = match?.[1];
  const kind = kindName ? KINDS[kindName] : undefined;
  if (!match || !kindName || !kind) return notFound();
  const id = match[2];
  const action = match[3];
  const may = (roles: readonly Role[]) => holds(session, roles);
  if (!may(kind.read)) return forbidden();
  // A role that reaches only its own records of the kind.
  const mine = kind.own?.includes(session.role) ?? false;
  /** Whether the session may see a record with this head: always, unless it reaches only its own. */
  const sees = (head: RecordHead) => !mine || head.subject === session.userId;
  const actor: Actor = { id: session.userId, name: session.displayName };
  const at = new Date(ctx.deps.now()).toISOString();
  const today = danishDate(ctx.deps.now());
  const bindsProject = (project: string | null) =>
    (kind.project === "required" && project === null) || (kind.project === "none" && project !== null);

  if (!id) {
    if (method === "GET") {
      const project = ctx.url.searchParams.get("project");
      const asked = ctx.url.searchParams.get("subject");
      if (asked !== null && !PERSON.test(asked)) return badRequest("bad_subject");
      const subject = mine ? session.userId : (asked ?? undefined);
      // The kind's records whole, each at its head, a part at a time: `after` is the last ID of the part before, "" for the
      // first, and `cut` says there is another.
      const after = ctx.url.searchParams.get("after");
      if (after !== null) {
        if (after !== "" && !ID.test(after)) return badRequest("bad_after");
        const part = await store.newest(kindName, { after, ...(subject === undefined ? {} : { subject }) });
        const heads = part.records.map((r) => r.head);
        return json({ records: part.records.map(({ head, body }) => ({ head, body })), cut: part.cut, names: await names(ctx, heads) });
      }
      // These records whole, each at its head: what a page needs of a list it has just read, in one answer. One that isn't
      // there, or isn't the person's to see, is left out; `cut` says the answer had no room for them all.
      const ids = ctx.url.searchParams.get("ids")?.split(",");
      if (ids) {
        if (ids.length > IDS_AT_ONCE || !ids.every((x) => ID.test(x))) return badRequest("bad_ids");
        const part = await store.newest(kindName, { ids, after: "", ...(subject === undefined ? {} : { subject }) });
        const heads = part.records.map((r) => r.head);
        return json({ records: part.records, cut: part.cut, names: await names(ctx, heads) });
      }
      const records = await store.list(kindName, project === null ? undefined : project, subject);
      return json({ records, names: await names(ctx, records) });
    }
    if (method === "POST") {
      if (!may(kind.write)) return forbidden();
      const input = await recordInput(ctx, false, kind.bytes);
      if (typeof input === "string") return badRequest(input);
      const prepared = kind.prepare ? kind.prepare(input.body) : { ok: true as const, body: input.body };
      if (!prepared.ok) return json({ error: "bad_record", problems: prepared.problems.slice(0, 20) }, 400);
      if (bindsProject(input.project)) return badRequest("bad_project");
      const subject = kind.subject ? kind.subject(prepared.body) : null;
      // Only about themselves, for a role that reaches only its own.
      if (mine && subject !== session.userId) return forbidden();
      const refused = kind.check ? await kind.check(store, prepared.body, input.project, { id: null, approving: false, today }) : null;
      if (refused) return json({ error: "bad_basis", problem: refused }, 409);
      const follows = kind.follows?.(prepared.body);
      const bound = { ...(kind.once ? { once: true } : {}), ...(follows ? { title: follows.title, follows: { id: follows.id } } : {}) };
      return written(ctx, await store.create({ kind: kindName, ...input, ...bound, subject, body: prepared.body, actor, at }), 201);
    }
    return notFound();
  }

  if (!action) {
    if (method === "GET") {
      const asked = ctx.url.searchParams.get("version");
      const n = asked === null ? undefined : Number(asked);
      if (n !== undefined && !(Number.isInteger(n) && n >= 1)) return badRequest("bad_version");
      const found = await store.get(kindName, id, n);
      if (!found || !sees(found.head)) return notFound();
      return json({ ...found, names: await names(ctx, [found.head]) });
    }
    if (method === "PUT") {
      if (kind.fixed || !may(kind.write)) return forbidden();
      const input = await recordInput(ctx, true);
      if (typeof input === "string") return badRequest(input);
      const prepared = kind.prepare ? kind.prepare(input.body) : { ok: true as const, body: input.body };
      if (!prepared.ok) return json({ error: "bad_record", problems: prepared.problems.slice(0, 20) }, 400);
      if (bindsProject(input.project)) return badRequest("bad_project");
      if (kind.subject || kind.once || mine) {
        const now = await store.get(kindName, id);
        if (!now || !sees(now.head)) return notFound();
        // A project's only one stays that project's.
        if (kind.once && input.project !== now.head.project) return badRequest("bad_project");
        // Whose it is doesn't change: a person's hours stay theirs (OMN08).
        if (kind.subject && kind.subject(prepared.body) !== now.head.subject) return badRequest("bad_subject");
      }
      const refused = kind.check ? await kind.check(store, prepared.body, input.project, { id, approving: false, today }) : null;
      if (refused) return json({ error: "bad_basis", problem: refused }, 409);
      const { expected, ...rest } = input;
      return written(ctx, await store.save({ kind: kindName, id, expected: expected ?? 0, ...rest, body: prepared.body, actor, at }));
    }
    return notFound();
  }

  if (action === "history" && method === "GET") {
    if (mine) {
      const now = await store.get(kindName, id);
      if (!now || !sees(now.head)) return notFound();
    }
    const versions = await store.history(kindName, id);
    return versions ? json({ versions }) : notFound();
  }
  if (action === "approve" && method === "POST") {
    if (!may(kind.approve)) return forbidden();
    const body = await readJson(ctx.request);
    const expected = body?.version;
    if (!Number.isInteger(expected) || (expected as number) < 1) return badRequest("bad_version");
    const note = body?.note;
    if (typeof note !== "string" || !plainText(note, 500) || note.trim() === "") return badRequest("bad_note");
    // Its rules are checked again as it is approved: another budget may have been approved since it was saved, and a change
    // order decided against isn't signed.
    if (kind.check) {
      const shown = await store.get(kindName, id, expected as number);
      // A missing, stale or already approved one is answered by the store as it always is.
      const open = shown !== null && shown.head.version === expected && shown.head.state !== "approved";
      const refused = open ? await kind.check(store, shown.body, shown.head.project, { id, approving: true, today }) : null;
      if (refused) return json({ error: "bad_basis", problem: refused }, 409);
    }
    // The role that lets them: an administrator approves as what they are as well.
    const as = kind.approve.includes(session.role) ? session.role : (session.officeRole ?? session.role);
    const approval = { kind: kindName, id, expected: expected as number, actor, role: as, note: note.trim(), at };
    return written(ctx, await store.approve(approval));
  }
  return notFound();
}

async function written(ctx: Ctx, result: Written, status = 200): Promise<Response> {
  if (result.ok) return json({ record: result.head, names: await names(ctx, [result.head]) }, status);
  if (result.error === "not-found") return notFound();
  // The head as it is now, so the page can say who saved in between, and offer theirs.
  const error = result.error === "conflict" ? "version_conflict" : "record_approved";
  return json({ error, record: result.head, names: await names(ctx, [result.head]) }, 409);
}

/** The display names of the people a list of records names, from the portal's own users: the store keeps their IDs. */
async function names(ctx: Ctx, records: readonly RecordHead[]): Promise<Record<string, string>> {
  const ids = [...new Set(records.flatMap((r) => [r.createdBy, r.updatedBy, ...(r.approvedBy ? [r.approvedBy] : [])]))];
  if (ids.length === 0) return {};
  const rows = await ctx.env.DB.prepare("SELECT id, display_name FROM users WHERE id IN (SELECT value FROM json_each(?1))")
    .bind(JSON.stringify(ids))
    .all<{ id: string; display_name: string }>();
  return Object.fromEntries(rows.results.map((r) => [r.id, r.display_name]));
}

interface RecordInput {
  readonly title: string;
  readonly project: string | null;
  readonly body: Record<string, unknown>;
  readonly note: string | null;
  readonly expected?: number;
}

/** A create's or save's body, checked: a title, a project number or null, the record's own body (a JSON object within the
 * bounds), a note, and for a save the version it was made from. A string is the error code. */
async function recordInput(ctx: Ctx, save = false, bytes = RECORD_BODY_BYTES): Promise<RecordInput | string> {
  const raw = await readJson(ctx.request, bytes);
  if (!raw) return "bad_body";
  const { title, project, body, note, version } = raw;
  if (typeof title !== "string" || !plainText(title, 200) || title.trim() === "") return "bad_title";
  if (!(project === null || (typeof project === "string" && plainText(project, 40) && project.trim() !== ""))) return "bad_project";
  if (body === null || typeof body !== "object" || Array.isArray(body) || depth(body) > MAX_DEPTH) return "bad_body";
  if (!(note === undefined || note === null || (typeof note === "string" && plainText(note, 500)))) return "bad_note";
  if (save && !(Number.isInteger(version) && (version as number) >= 1)) return "bad_version";
  return {
    title: title.trim(),
    project: project === null ? null : project.trim(),
    body: body as Record<string, unknown>,
    note: typeof note === "string" && note.trim() !== "" ? note.trim() : null,
    ...(save ? { expected: version as number } : {}),
  };
}

/** Text a person typed: at most `max` characters, and no control characters (a line break in a note is allowed). */
function plainText(value: string, max: number): boolean {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is refused
  return value.length <= max && !/[\u0000-\u0009\u000b-\u001f\u007f]/.test(value);
}

function depth(value: unknown, at = 0): number {
  if (at > MAX_DEPTH || value === null || typeof value !== "object") return at;
  let deepest = at;
  for (const child of Object.values(value)) deepest = Math.max(deepest, depth(child, at + 1));
  return deepest;
}
