import { type Dec, type InvoiceFlaw, type ProjectStade, parseDecimal, type Subcontract, type SubcontractInvoice } from "@omnie/finance";
import { type DesktopUi, fill, formatDate, formatDateShort, formatMonth, formatPercent, type Lang } from "@omnie/localization";
import { type FormEvent, type KeyboardEvent, Suspense, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { EmptyForRole, EmptyPlace } from "../components/empty-place.tsx";
import { GridComing } from "../components/grid-coming.tsx";
import { LookPicker } from "../components/look-button.tsx";
import { Answer, FIELD, FIELD_LABEL, H3, LINK, PAGE_BODY, PageHead, SELECT, TD, TH } from "../components/page.tsx";
import { ChartKey, KpiStrip, Panel, PanelHead, QuietButton, Reading } from "../components/panel.tsx";
import { ProjectField } from "../components/project-field.tsx";
import { AddChips, CountTile, LEAD, useSectionFromTile } from "../components/record-tiles.tsx";
import { bringTo } from "../components/section-bar.tsx";
import { StateChip } from "../components/state-chip.tsx";
import { tint } from "../components/tile.tsx";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "../components/ui/alert-dialog.tsx";
import { Button } from "../components/ui/button.tsx";
import { ExportButton } from "../components.tsx";
import { Icon } from "../icons.tsx";
import { amountForInput, parseTypedNumber } from "../lib/adjust.ts";
import { forReading } from "../lib/calculation.ts";
import { headlineAmount, headlineMoney } from "../lib/finances.ts";
import { glide } from "../lib/glide.ts";
import { type Look, useLook } from "../lib/look.ts";
import { copenhagenDay } from "../lib/my-hours.ts";
import { projectColours } from "../lib/project-colours.ts";
import { mayApprove, mayWrite, type Records, recordsHere } from "../lib/records.ts";
import { useRecordsNews } from "../lib/records-news.ts";
import {
  addDays,
  type Decision,
  decisions,
  dueOf,
  type FirmRow,
  type KeptBill,
  newInvoice,
  newSubcontract,
  readSubcontracts,
  type SubcontractsRead,
  totals,
  withMade,
} from "../lib/subcontracts.ts";
import { kroner, subcontractsSays } from "../lib/subcontracts-says.ts";
import { perProject } from "../lib/tile-sums.ts";
import { holdsUnsaved } from "../lib/unsaved.ts";
import { cn } from "../lib/utils.ts";
import { approvalNote, type Going, kr, onceAPress, pct, TakeBack, useApprovals } from "./approving.tsx";
import { amount, failureText, Key, money } from "./record-words.tsx";
import { retryable } from "./retryable.ts";
import { ContractBar, DONE_MARK, FirmBars, OPEN_PART } from "./subcontracts-chart.tsx";

/** The sheet of firms, loaded when it is shown: a phone never asks for it. */
const SubcontractsGrid = retryable(() => import("./subcontracts-grid.tsx").then((m) => ({ default: m.SubcontractsGrid })));

// Underentreprenører (module 8): the place where a subcontractor's invoice is set against how far the firm's work has
// got, and decided. The invoices waiting come first, the overdue at the top, each with what the progress justifies and
// what Omnie finds, and the fix beside it: approve what the work justifies, hold it with why, or judge the progress where
// nothing measures it. Then each firm's invoicing against its work done as bars, and the firms with their figures, each
// opening on its invoices. A subcontract and an invoice are registered here with today's date and the usual 30 days
// filled in. An approval is frozen and kept as bookkeeping material; Omnie pays nothing (ADR-0002).

const WIDE = "hidden @min-[900px]/work:table-cell";
/** Left out of a narrow window, where the firm, its progress and what is approved are what fits. */
const NARROW = "@max-[560px]/work:hidden";
/** An amount in a cell: whole, never broken in two (the audit of 2026-12-21, money 7: "205.00" over "0" at 320px). */
const MONEY = "whitespace-nowrap text-right tabular-nums [overflow-wrap:normal]";
// The most invoices that glide to their places when a firm is chosen (lib/glide.ts), as Projekter's rows do; a longer list
// changes at once instead.
const GLIDE_MAX = 60;

type Read = { readonly state: "loading" } | SubcontractsRead;
type Form =
  | { readonly kind: "firm"; readonly edit: FirmRow | null; readonly project?: string | null }
  | { readonly kind: "invoice"; readonly firm: string | null; readonly from?: FromInvoice | null };
/** An invoice the form starts from: one still waiting, to correct, or one approved, to credit. */
type FromInvoice = { readonly bill: KeptBill; readonly as: "edit" | "credit" };
/** A new invoice being written, kept while its page is left for another: in this page's memory only, until it is saved or
 * let go of. */
interface Written {
  readonly firm: string | null;
  readonly who: string;
  readonly number: string;
  readonly date: string;
  readonly due: string;
  readonly value: string;
  readonly claimed: string;
  readonly assessed: string;
}
let written: Written | null = null;
/** A new subcontract being written, kept in the same way. */
interface WrittenFirm {
  readonly project: string;
  readonly name: string;
  readonly trade: string;
  readonly value: string;
  readonly retention: string;
  readonly part: string | null;
  readonly extras: readonly (Subcontract["extras"][number] & { readonly text: string })[];
}
let writtenFirm: WrittenFirm | null = null;
holdsUnsaved(() => written !== null || writtenFirm !== null);
type Said = { readonly text: string; readonly bad?: boolean; readonly undo?: () => Promise<void> };

const dayDiff = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/** A sentence ending on an abbreviation (kr., dec.): its full stop is the abbreviation's, not a second one. */
const sentence = (text: string) => text.replace(/\.\.$/, ".");

/** When an invoice is due, said from today. */
export function dueText(
  u: DesktopUi["subcontracts"],
  lang: Lang,
  due: string,
  today: string,
): { text: string; tone: "bad" | "warn" | null } {
  const days = dayDiff(today, due);
  if (days < 0) return { text: days === -1 ? u.overdueOne : fill(u.overdue, { days: -days }), tone: "bad" };
  if (days === 0) return { text: u.dueToday, tone: "warn" };
  if (days === 1) return { text: u.dueTomorrow, tone: "warn" };
  if (days <= 5) return { text: fill(u.dueIn, { days }), tone: "warn" };
  return { text: fill(u.dueOn, { date: formatDate(lang, due) }), tone: null };
}

/** An amount as typed in the language: to the øre, below 0 only for a credit note, never 0. */
function parseAmount(
  text: string,
  lang: Lang,
): { ok: true; amount: string } | { ok: false; problem: keyof DesktopUi["subcontracts"]["amountProblems"] } {
  const read = parseTypedNumber(text, lang, { whole: 13, decimals: 2, negative: true });
  if (!read.ok) return read;
  if (/^-?0(\.0*)?$/.test(read.amount)) return { ok: false, problem: "zero" };
  return read;
}

/** An amount in a field, to be read before it is changed: grouped as the page writes it, its øre only where there are
 * some ("169490" → "169.490"). Typed back grouped or not (the audit of 2026-12-21, money 14). */
function forField(amount: string, lang: Lang): string {
  const [whole = "0", fraction = ""] = amount.split(".");
  return forReading(/^0*$/.test(fraction) ? whole : `${whole}.${fraction.padEnd(2, "0")}`, lang);
}

/** Says a form's problem and puts the focus on the field it is about, where the typing goes next (the audit of 2026-12-21,
 * money 18). */
function refuse(setProblem: (text: string) => void, text: string, field: string): void {
  setProblem(text);
  document.getElementById(field)?.focus();
}

/** A percent as typed: 0 to 100, to two decimals; null where it is left empty. */
function parsePercent(text: string, lang: Lang): { ok: true; percent: string | null } | { ok: false } {
  if (text.trim() === "") return { ok: true, percent: null };
  const read = parseTypedNumber(text.replace(/%$/, "").trim(), lang, { whole: 3, decimals: 2, negative: false });
  if (!read.ok || parseDecimal(read.amount).gt(100)) return { ok: false };
  return { ok: true, percent: read.amount };
}

/** The project shown, kept while the app is open: back on the place, it is as it was left. */
let lastOnly: string | null = null;
/** What the project's page asked for: the place shown for its project, a new subcontract's form open on it where `add`. */
let askedFor: { readonly project: string | null; readonly add: boolean } | null = null;

/** Shows the place for `project` (all projects for null) when it next opens; with `add`, a new subcontract's form on it. */
export function showInSubcontracts(project: string | null, add = false): void {
  askedFor = { project, add };
}

/** What Gå til asked for: a firm's subcontract, or an invoice, by its record's ID. */
let askedRecord: { readonly kind: "firm" | "invoice"; readonly id: string } | null = null;
/** Shows the firm, or the invoice with its firm, when the place next opens. */
export function showFirmInSubcontracts(kind: "firm" | "invoice", id: string): void {
  askedRecord = { kind, id };
  askedFor = { project: null, add: false };
}

export function SubcontractsView({
  t,
  lang,
  orgId,
  waiting = false,
  role,
  projects,
  toStade,
}: {
  t: DesktopUi;
  lang: Lang;
  orgId: string | null;
  waiting?: boolean;
  role: string | null;
  projects: readonly { readonly number: string; readonly name: string }[];
  /** Opens a project's stade, where a stade behind is brought up to date. */
  toStade?: ((project: string) => void) | null;
}) {
  const u = t.subcontracts;
  const [look, setLook] = useLook("subcontracts", true);
  // A firm's tile leads to its row in the list, open; Back leads to the tiles again.
  const section = useSectionFromTile();
  const [fromTile, setFromTile] = useState<string | null>(null);
  const [records, setRecords] = useState<Records | null | undefined>(undefined);
  const [read, setRead] = useState<Read>({ state: "loading" });
  const [form, setForm] = useState<Form | null>(
    writtenFirm ? { kind: "firm", edit: null } : written && { kind: "invoice", firm: written.firm },
  );
  // A form closed, the keyboard goes back to the button that opened it.
  const opener = useRef<HTMLElement | null>(null);
  const openForm = (next: Form) => {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setForm(next);
  };
  const closeForm = () => {
    written = null;
    writtenFirm = null;
    setForm(null);
    opener.current?.focus();
  };
  // Asked for from another place, the place opens on that project: set only once the firms were read, it showed every
  // project's for a frame or two first.
  const [only, setOnlyState] = useState<string | null>(askedFor ? askedFor.project : lastOnly);
  const setOnly = (project: string | null) => {
    lastOnly = project;
    setOnlyState(project);
  };
  // One firm taken from the firms shown (place 6), by its record's ID; every firm while none is.
  const [chosen, setChosen] = useState<string | null>(null);
  // The firm Gå til opened, and the invoice of it: its row is open in the list of firms, the invoice's marked.
  const [found, setFound] = useState<{ readonly firm: string; readonly bill: string | null } | null>(null);
  const firmId = useId();
  const [approving, setApproving] = useState<Decision | null>(null);
  const [said, setSaid] = useState<Said | null>(null);
  const [busy, setBusy] = useState(false);
  // Where the keyboard goes once a decision is read back: the invoice named, or the list's heading where it isn't there,
  // never the page itself (the audit of 2026-12-21, money 4, as of the audit before). `still`: after a tap or a click the
  // page stays where it is, so nothing slides under the finger; a key brings the next one into sight.
  const [land, setLand] = useState<{ readonly bill: string | null; readonly still?: boolean } | null>(null);
  const today = copenhagenDay(new Date());

  useEffect(() => {
    if (waiting) return;
    let alive = true;
    void recordsHere(orgId).then((got) => {
      if (alive) setRecords(got);
    });
    return () => {
      alive = false;
    };
  }, [orgId, waiting]);
  const reread = useCallback(
    async (quiet = false, gliding = false) => {
      if (!records) return;
      if (!quiet) setRead({ state: "loading" });
      const got = await readSubcontracts(records, today);
      if (got.state === "failed" && quiet) return;
      if (gliding) glide(() => setRead(got));
      else setRead(got);
    },
    [records, today],
  );
  useEffect(() => {
    void reread();
  }, [reread]);
  useRecordsNews(() => reread(true));

  const ready = read.state === "ready" ? read : null;
  useEffect(() => {
    if (land === null || read.state !== "ready") return;
    setLand(null);
    const line = land.bill === null ? null : document.querySelector(`.ue-decisions li[data-glide="${CSS.escape(land.bill)}"]`);
    const button = line?.querySelector<HTMLElement>(".decision-actions button:not(:disabled)");
    if (button) return button.focus({ preventScroll: land.still === true });
    const heading = document.getElementById("ue-decisions");
    if (heading) {
      heading.tabIndex = -1;
      heading.focus();
    }
  }, [land, read]);
  // Asked for from a project's page: its project, and the form for a new subcontract on it where asked.
  // biome-ignore lint/correctness/useExhaustiveDependencies: taken once, when the firms are read.
  useEffect(() => {
    if (!ready || askedFor === null) return;
    const asked = askedFor;
    askedFor = null;
    setOnly(asked.project);
    if (asked.add) openForm({ kind: "firm", edit: null, project: asked.project });
    const { kind, id } = askedRecord ?? {};
    askedRecord = null;
    const row = id && ready.firms.find((r) => (kind === "firm" ? r.firm.head.id === id : r.bills.some((b) => b.head.id === id)));
    if (!row) return;
    setChosen(row.firm.head.id);
    // An invoice still to decide is shown where it is decided; one that is decided, marked in its firm's list.
    const toDecideIt = kind === "invoice" && decisions([row]).some((d) => d.bill.head.id === id);
    setFound({ firm: row.firm.head.id, bill: kind === "invoice" && !toDecideIt ? id : null });
    if (toDecideIt) setLand({ bill: id });
  }, [ready]);
  const all = ready?.firms ?? [];
  const rows = useMemo(() => (only === null ? all : all.filter((r) => r.firm.head.project === only)), [all, only]);
  // The projects with firms, and the one shown if it has none yet.
  const withFirms = useMemo(() => {
    const numbers = [...new Set(all.map((r) => r.firm.head.project ?? ""))].filter(Boolean);
    return only !== null && !numbers.includes(only) ? [...numbers, only] : numbers;
  }, [all, only]);
  const writes = mayWrite(role, "subcontract-invoice");
  const approves = mayApprove(role, "subcontract-invoice");
  const names = useMemo(() => new Map(projects.map((p) => [p.number, p.name] as const)), [projects]);
  const picked = chosen === null ? null : (rows.find((r) => r.firm.head.id === chosen) ?? null);
  // The firm chosen, or every firm shown: the sentence, the key figures and the invoices to decide are theirs; the page's
  // summary stays every firm's.
  const shown = useMemo(() => (picked ? [picked] : rows), [picked, rows]);
  const toDecide = useMemo(() => decisions(shown), [shown]);
  // With a firm chosen, how many wait from the others: said where the chosen one has none, so the list never says all is
  // decided while others wait (the audit of 2026-12-21, money 15).
  // Those waiting, and those held under their own heading: the list counts what waits as the key figure does, 5 to
  // decide, not 6 with KF-118 held (the audit of 2026-12-21, money 10).
  const waitingNow = useMemo(() => toDecide.filter((d) => d.figures.state !== "held"), [toDecide]);
  const heldNow = useMemo(() => toDecide.filter((d) => d.figures.state === "held"), [toDecide]);
  const fromOthers = useMemo(
    () => (picked ? decisions(rows).filter((d) => d.figures.state !== "held").length - waitingNow.length : 0),
    [picked, rows, waitingNow],
  );
  const sums = useMemo(() => totals(shown, today), [shown, today]);
  const pageSums = useMemo(() => (picked ? totals(rows, today) : sums), [picked, rows, sums, today]);
  /** Shows a firm, or every firm: the invoices that stay glide to their places (the Same Marks Rule); pressed in the chart,
   * the firm pressed stays under the pointer. */
  const choose = (firm: string | null, from: HTMLElement | null = null) =>
    glide(() => setChosen(firm), toDecide.length <= GLIDE_MAX, document, from);
  const putBack = () => {
    choose(null);
    document.getElementById(firmId)?.focus();
  };
  const projectText = (project: string | null) => (project ? `${project} ${names.get(project) ?? ""}`.trim() : "–");

  /** The invoice to decide after this one, or the one before where it is the last: where the keyboard goes on to. */
  const after = (bill: KeptBill) => {
    const at = toDecide.findIndex((x) => x.bill.head.id === bill.head.id);
    return (toDecide[at + 1] ?? toDecide[at - 1])?.bill.head.id ?? null;
  };
  /** Saves an invoice's new body, saying `text`, the keyboard then on `next`'s actions; Fortryd puts the one before back,
   * the keyboard on it. */
  const change = async (bill: KeptBill, body: SubcontractInvoice, text: string, next: string | null, note: string | null = null) => {
    if (!records || busy) return;
    setBusy(true);
    const got = await records.save("subcontract-invoice", bill.head.id, bill.head.version, {
      title: bill.head.title,
      project: bill.head.project,
      body,
      note,
    });
    setBusy(false);
    if (!got.ok) {
      setSaid({ text: got.failure.code === "conflict" ? u.said.conflict : failureText(t, got.failure, "subcontract-invoice"), bad: true });
      await reread(true);
      setLand({ bill: bill.head.id });
      return;
    }
    const before = bill.body;
    const version = got.value.record.version;
    setSaid({
      text,
      undo: async () => {
        const back = await records.save("subcontract-invoice", bill.head.id, version, {
          title: bill.head.title,
          project: bill.head.project,
          body: before,
          note: null,
        });
        setSaid(back.ok ? { text: u.said.undone } : { text: failureText(t, back.failure, "subcontract-invoice"), bad: true });
        await reread(true);
        if (back.ok) setLand({ bill: bill.head.id });
      },
    });
    await reread(true);
    setLand({ bill: next });
  };

  const { going, heard, approve, takeBack } = useApprovals({
    t,
    lang,
    records: records ?? null,
    reread: () => reread(true, true),
    failed: (text) => setSaid({ text, bad: true }),
  });
  /** Approved here, and frozen: they keep their place in the list until the page is left. */
  const made = [...going.values()]
    .filter((g) => g.state === "frozen" && shown.some((r) => r.firm.head.id === g.d.row.firm.head.id))
    .map((g) => g.d);
  /** Approves an invoice in one press; the keyboard goes on to the next still to decide, so a pile is worked through a
   * press at a time. */
  const approveNow = (d: Decision, byKeys: boolean, other?: { readonly given: Dec; readonly note: string }) => {
    if (busy || !approve(d, other)) return;
    setSaid(null);
    const id = d.bill.head.id;
    const at = toDecide.findIndex((x) => x.bill.head.id === id);
    const open = (x: Decision) => x.bill.head.id !== id && !going.has(x.bill.head.id);
    const next = toDecide.slice(at + 1).find(open) ?? toDecide.slice(0, Math.max(at, 0)).findLast(open);
    setLand({ bill: next?.bill.head.id ?? id, still: !byKeys });
  };

  if (records === undefined) {
    return (
      <div className={PAGE_BODY}>
        <PageHead title={u.title} />
        <Reading>{u.reading}</Reading>
      </div>
    );
  }

  const summary =
    records !== null && ready && rows.length > 0
      ? [
          rows.length === 1 ? u.summaryFirmsOne : fill(u.summaryFirms, { count: rows.length }),
          pageSums.waitingCount > 0 ? fill(u.summaryWaiting, { count: pageSums.waitingCount }) : u.summaryNothing,
        ].join(" · ")
      : null;

  // Tiles first, for every firm; one asked for from another place, or narrowed to, is the list's.
  // On a computer the firms under the invoices are a sheet, not rings.
  const tiles = look !== "list" && section.at === null && rows.length > 0 && only === null && picked === null && found === null;
  const colours = projectColours(projects.map((p) => p.number));
  const shownFirm = section.at !== null && fromTile !== null ? { firm: fromTile, bill: null } : found;
  const toFirm = (firm: string) => {
    setFromTile(firm);
    section.to("ue-firms");
  };
  const toTiles = (next: Look) => {
    setOnly(null);
    setChosen(null);
    setFound(null);
    if (section.at !== null) section.back();
    setLook(next);
  };
  // An invoice to decide, waiting or held: one line, its actions on it.
  const line = (d: Decision) => (
    <DecisionLine
      key={d.bill.head.id}
      t={t}
      lang={lang}
      d={d}
      today={today}
      project={projectText(d.row.firm.head.project)}
      colour={tiles ? (colours.get(d.row.firm.head.project ?? "") ?? null) : undefined}
      writes={writes}
      approves={approves}
      busy={busy}
      going={going.get(d.bill.head.id) ?? null}
      approve={(byKeys) => approveNow(d, byKeys)}
      takeBack={() => {
        if (takeBack(d)) setLand({ bill: d.bill.head.id, still: true });
      }}
      choose={() => setApproving(d)}
      hold={(reason) =>
        void change(
          d.bill,
          { ...d.bill.body, hold: reason },
          fill(u.said.held, { number: d.bill.body.number, firm: d.row.firm.body.name }),
          after(d.bill),
          reason,
        )
      }
      unhold={() =>
        void change(
          d.bill,
          { ...d.bill.body, hold: "" },
          fill(u.said.unheld, { number: d.bill.body.number, firm: d.row.firm.body.name }),
          d.bill.head.id,
        )
      }
      assess={(percent) =>
        void change(
          d.bill,
          { ...d.bill.body, assessed: percent },
          fill(u.said.assessed, { number: d.bill.body.number, firm: d.row.firm.body.name, percent: pct(lang, percent) }),
          d.bill.head.id,
        )
      }
      toStade={toStade && d.row.firm.head.project ? () => toStade(d.row.firm.head.project ?? "") : null}
    />
  );
  const filter =
    withFirms.length > 1 || only !== null || rows.length > 1 ? (
      <div className="ue-filter flex flex-wrap items-center gap-x-4 gap-y-2 @max-[480px]/work:grid @max-[480px]/work:grid-cols-[auto_minmax(0,1fr)]">
        {withFirms.length > 1 || only !== null ? (
          <span className="flex flex-wrap items-center gap-2 @max-[480px]/work:contents [&>button]:col-start-2 [&>button]:justify-self-start">
            <label htmlFor="ue-project" className={FIELD_LABEL}>
              {u.filter}
            </label>
            <select
              id="ue-project"
              className={cn(SELECT, "h-8 w-auto min-w-[16rem] @max-[480px]/work:w-full @max-[480px]/work:min-w-0")}
              value={only ?? ""}
              onChange={(e) => {
                const project = e.target.value === "" ? null : e.target.value;
                // A firm on another project is put back with it.
                if (picked && project !== null && picked.firm.head.project !== project) setChosen(null);
                setOnly(project);
              }}
            >
              <option value="">{u.allProjects}</option>
              {withFirms.map((number) => (
                <option key={number} value={number}>
                  {projectText(number)}
                </option>
              ))}
            </select>
          </span>
        ) : null}
        {rows.length > 1 ? (
          <span className="flex flex-wrap items-center gap-2 @max-[480px]/work:contents [&>button]:col-start-2 [&>button]:justify-self-start">
            <label htmlFor={firmId} className={FIELD_LABEL}>
              {u.firm}
            </label>
            <select
              id={firmId}
              className={cn(SELECT, "ue-show h-8 w-auto min-w-[14rem] @max-[480px]/work:w-full @max-[480px]/work:min-w-0")}
              value={picked?.firm.head.id ?? ""}
              onChange={(e) => choose(e.target.value === "" ? null : e.target.value)}
              onKeyDown={(e) => {
                // Escape puts every firm back (the Same Marks Rule).
                if (e.key === "Escape" && picked) {
                  e.preventDefault();
                  choose(null);
                }
              }}
            >
              <option value="">{u.allFirms}</option>
              {rows.map((r) => (
                <option key={r.firm.head.id} value={r.firm.head.id}>
                  {r.firm.body.name}
                </option>
              ))}
            </select>
            {picked ? <QuietButton onClick={putBack}>{u.putBack}</QuietButton> : null}
          </span>
        ) : null}
      </div>
    ) : null;
  return (
    <div className={cn(PAGE_BODY, "subcontracts")}>
      <PageHead
        title={u.title}
        summary={tiles ? null : summary}
        actions={
          records === null || !ready ? null : (
            <div className="flex flex-wrap items-center gap-2">
              {writes && !tiles ? (
                <QuietButton onClick={() => openForm({ kind: "firm", edit: null })}>
                  <Icon name="plus" />
                  {u.addFirm}
                </QuietButton>
              ) : null}
              {rows.length > 0 ? (
                <ExportButton
                  below
                  t={t}
                  lang={lang}
                  words={() => (only ? [u.export.fileWord, only] : [u.export.fileWord])}
                  report={async () => {
                    const { subcontractsReport } = await import("../lib/subcontracts.ts");
                    const { leftIn, saidLeft } = await import("../lib/grid-left.ts");
                    return saidLeft(
                      t,
                      "subcontracts",
                      subcontractsReport(
                        u,
                        leftIn("subcontracts", rows, (r) => r.firm.head.id),
                        names,
                      ),
                    );
                  }}
                />
              ) : null}
              {rows.length > 0 ? (
                <LookPicker t={t} look={tiles ? look : "list"} set={(next) => (next === "list" ? setLook("list") : toTiles(next))} />
              ) : null}
              {writes && rows.length > 0 ? (
                <Button size="sm" onClick={() => openForm({ kind: "invoice", firm: null })}>
                  <Icon name="plus" />
                  {u.addInvoice}
                </Button>
              ) : null}
            </div>
          )
        }
      />
      {records === null ? (
        <p className="banner note m-0" role="note">
          {u.notHere}
        </p>
      ) : read.state === "loading" ? (
        <Reading>{u.reading}</Reading>
      ) : read.state === "failed" ? (
        <p className="banner critical" role="alert">
          {failureText(t, read.failure, "subcontract")}{" "}
          <button type="button" className={LINK} onClick={() => void reread()}>
            {t.app.tryAgain}
          </button>
        </p>
      ) : (
        <div className="grid gap-4">
          {/* The answer first (DESIGN.md, place 6): the invoices waiting for a decision, their sum and how many are
              overdue; a firm chosen, its own. */}
          {rows.length > 0 ? (
            <Answer live className={cn("ue-says-text", tiles && "sr-only")}>
              {subcontractsSays(t, lang, sums, shown.length, picked?.firm.body.name)}
            </Answer>
          ) : null}
          {said ? (
            <p className={cn("banner m-0", said.bad ? "critical" : "note")} role={said.bad ? "alert" : "status"}>
              {sentence(said.text)}{" "}
              {said.undo && !said.bad ? (
                <button
                  type="button"
                  className={LINK}
                  disabled={busy}
                  onClick={() => {
                    const undo = said.undo;
                    setSaid(null);
                    void undo?.();
                  }}
                >
                  {u.said.undo}
                </button>
              ) : null}
            </p>
          ) : null}
          {read.unreadable > 0 ? (
            <p className="banner warning m-0" role="status">
              {read.unreadable === 1 ? u.unreadableOne : fill(u.unreadable, { count: read.unreadable })}
            </p>
          ) : null}
          {form?.kind === "firm" ? (
            // Its fields are read once, so another firm is another form: the first one's terms were saved on the second.
            <FirmForm
              key={form.edit?.firm.head.id ?? "new"}
              t={t}
              lang={lang}
              records={records}
              projects={projects}
              stades={read.stades}
              edit={form.edit}
              project={form.project ?? only}
              close={closeForm}
              done={(text) => {
                closeForm();
                setSaid({ text });
                void reread(true);
              }}
            />
          ) : null}
          {form?.kind === "invoice" ? (
            <InvoiceForm
              key={`${form.firm ?? ""} ${form.from?.bill.head.id ?? "new"}`}
              t={t}
              lang={lang}
              records={records}
              rows={rows}
              firm={form.firm}
              from={form.from ?? null}
              today={today}
              projectText={projectText}
              close={closeForm}
              done={(text) => {
                closeForm();
                setSaid({ text });
                void reread(true);
              }}
            />
          ) : null}
          {rows.length === 0 ? filter : null}
          {rows.length === 0 ? (
            form ? null : (
              <Panel>
                {only !== null || writes ? (
                  <EmptyPlace icon="subcontract" says={only !== null ? u.project.none : u.noneWrite} />
                ) : (
                  <EmptyForRole t={t} icon="subcontract" says={u.none} who="run" />
                )}
              </Panel>
            )
          ) : (
            <>
              {tiles ? (
                <div className={cn("tiles ue-lead", LEAD)}>
                  <CountTile
                    name={u.kpi.waiting}
                    icon="check"
                    tone={sums.overdue > 0 ? "bad" : sums.waitingCount > 0 ? "out" : "plain"}
                    dark={sums.waitingCount > 0}
                    go={() => bringTo(document.getElementById("ue-decisions"), "start")}
                    parts={perProject(waitingNow.map((d) => [d.row.firm.head.project ?? "", Number(d.bill.body.amount)] as const)).map(
                      ([n, size]) => ({ colour: colours.get(n), size }),
                    )}
                    className="col-span-2"
                  >
                    {headlineMoney(lang, sums.waiting)}
                  </CountTile>
                  <CountTile name={u.kpi.beyond} icon="attention" tone={sums.beyond.gt(0) ? "warn" : "plain"}>
                    {headlineMoney(lang, sums.beyond)}
                  </CountTile>
                  <CountTile name={u.kpi.retained} icon="closed">
                    {headlineMoney(lang, sums.retained)}
                  </CountTile>
                </div>
              ) : (
                filter
              )}
              <Panel aria-labelledby="ue-decisions" className="ue-decisions overflow-clip">
                <PanelHead
                  id="ue-decisions"
                  title={u.decisions.title}
                  info={tiles ? undefined : u.decisions.note}
                  className={tiles ? "sr-only" : ""}
                />
                {/* A press in the list is said here, not in a line over it: nothing may move under the next press. */}
                <p className="ue-heard sr-only" role="status">
                  {heard}
                </p>
                {waitingNow.length + made.length === 0 ? (
                  <p className="m-0 px-5 pt-3 pb-4 text-body text-ink-3">
                    {!picked
                      ? u.decisions.none
                      : fill(
                          fromOthers === 0
                            ? u.decisions.noneFrom
                            : fromOthers === 1
                              ? u.decisions.noneFromOther
                              : u.decisions.noneFromOthers,
                          { firm: picked.firm.body.name, count: fromOthers },
                        )}
                  </p>
                ) : (
                  <>
                    {tiles && waitingNow.some((d) => d.figures.justified !== null) ? (
                      <ChartKey
                        className="ue-key px-5 pt-4 pb-3"
                        keys={[
                          [cn("h-[8px] w-[14px] rounded-[2px] [--part:var(--series-cost)]", OPEN_PART), u.tiles.before],
                          ["h-[8px] w-[14px] rounded-[2px] bg-series-cost forced-colors:bg-[Highlight]", u.tiles.here],
                          ...(waitingNow.some((d) => d.figures.beyond?.gt(0))
                            ? [["h-[8px] w-[14px] rounded-[2px] bg-warn forced-colors:bg-[Mark]", u.kpi.beyond] as const]
                            : []),
                          [DONE_MARK, u.chart.payable],
                        ]}
                      />
                    ) : null}
                    <ul className={cn("ue-waiting m-0 grid list-none gap-0 p-0", tiles ? "[&>li:first-child]:border-t-0" : "mt-3")}>
                      {withMade(waitingNow, made).map(line)}
                    </ul>
                  </>
                )}
                {heldNow.length > 0 ? (
                  <>
                    <h3 className={cn(H3, "ue-held-title mt-4 px-5")}>{fill(u.decisions.held, { count: heldNow.length })}</h3>
                    <ul className="ue-held m-0 mt-1 grid list-none gap-0 p-0">{heldNow.map(line)}</ul>
                  </>
                ) : null}
              </Panel>
              {tiles ? (
                <>
                  {look === "grid" ? (
                    <Suspense fallback={<GridComing />}>
                      <SubcontractsGrid t={t} lang={lang} rows={rows} names={names} colours={colours} open={toFirm} />
                    </Suspense>
                  ) : (
                    <Panel aria-labelledby="ue-bars" className="ue-bars px-5 pb-3">
                      <PanelHead id="ue-bars" className="px-0" title={u.chart.title} info={u.chart.note} />
                      <FirmBars t={t} lang={lang} rows={rows} colours={colours} open={toFirm} className="mt-3" />
                    </Panel>
                  )}
                  <AddChips
                    chips={
                      writes ? [{ key: "firm", name: u.addFirm, said: u.addFirm, make: () => openForm({ kind: "firm", edit: null }) }] : []
                    }
                  />
                </>
              ) : (
                <>
                  <KpiStrip label={u.figures} className="mb-0">
                    <Key
                      label={u.kpi.waiting}
                      value={money(lang, sums.waiting)}
                      note={[
                        sums.waitingCount === 1 ? u.kpi.waitingNoteOne : fill(u.kpi.waitingNote, { count: sums.waitingCount }),
                        ...(sums.overdue === 1
                          ? [u.kpi.overdueNoteOne]
                          : sums.overdue > 1
                            ? [fill(u.kpi.overdueNote, { count: sums.overdue })]
                            : []),
                      ].join(" · ")}
                    />
                    <Key
                      label={u.kpi.beyond}
                      value={money(lang, sums.beyond)}
                      note={sums.beyondCount > 0 ? u.kpi.beyondNote : u.kpi.beyondNone}
                    />
                    <Key
                      label={u.kpi.held}
                      value={money(lang, sums.held)}
                      note={
                        sums.heldCount === 0
                          ? u.kpi.heldNone
                          : sums.heldCount === 1
                            ? u.kpi.heldNoteOne
                            : fill(u.kpi.heldNote, { count: sums.heldCount })
                      }
                    />
                    <Key label={u.kpi.retained} value={money(lang, sums.retained)} note={`${u.kpi.retainedNote} · ${u.exclVat}`} />
                  </KpiStrip>
                  <FirmsChart t={t} lang={lang} rows={rows} chosen={picked?.firm.head.id ?? null} choose={choose} />
                  <FirmsTable
                    key={shownFirm?.firm}
                    t={t}
                    lang={lang}
                    rows={rows}
                    chosen={picked?.firm.head.id ?? null}
                    found={shownFirm}
                    today={today}
                    projectText={projectText}
                    writes={writes}
                    edit={(row) => openForm({ kind: "firm", edit: row })}
                    invoice={(row, from) => openForm({ kind: "invoice", firm: row.firm.head.id, from: from ?? null })}
                  />
                </>
              )}
            </>
          )}
        </div>
      )}
      {records ? (
        <ApproveDialog
          t={t}
          lang={lang}
          d={approving}
          close={() => setApproving(null)}
          // Another amount, or a note, has its Fortryd too: said in the invoice's line, as one press is.
          done={(given, note) => {
            const d = approving;
            setApproving(null);
            if (d) approveNow(d, true, { given, note });
          }}
        />
      ) : null}
    </div>
  );
}

/** How an invoice is judged, drawn short: "Stade 52 % · Hele projektet · nov. 2026", or "Kontoret: 75 %". */
function judgedShort(u: DesktopUi["subcontracts"], lang: Lang, d: Decision): string | null {
  const p = d.figures.progress;
  if (!p) return null;
  if (p.from === "assessed") return fill(u.judgedOfficeShort, { percent: pct(lang, p.percent) });
  // Without a part's name (or a month), that piece is left out rather than said empty.
  return fill(u.judgedStadeShort, {
    percent: pct(lang, p.percent),
    part: d.row.partName ?? "",
    month: p.month ? formatMonth(lang, p.month, "short") : "",
  })
    .split(" · ")
    .filter((piece) => piece.trim() !== "")
    .join(" · ");
}

/** Among the tiles, an invoice against its firm's contract in one wide bar (ContractBar), and how far it goes beyond the
 * work under it. Null where nothing measures the work, or for a credit note. */
function InvoiceBar({ t, lang, d }: { t: DesktopUi; lang: Lang; d: Decision }) {
  const { figures, row } = d;
  const now = parseDecimal(d.bill.body.amount);
  if (figures.justified === null || now.isNegative()) return null;
  const beyond = figures.beyond ?? parseDecimal("0");
  return (
    <div
      aria-hidden="true"
      className="invoice-bar order-1 grid min-w-0 basis-full gap-[3px] @min-[900px]/work:order-none @min-[900px]/work:flex-1 @min-[900px]/work:basis-0"
    >
      <ContractBar
        contract={row.figures.contract}
        before={figures.approvedBefore.plus(figures.waitingBefore)}
        now={now}
        beyond={beyond}
        done={figures.justified}
      />
      {beyond.gt(0) ? (
        <span className="flex items-center gap-1 font-medium text-note text-warn tabular-nums">
          <Icon name="attention" size={13} />
          {fill(t.subcontracts.chart.beyond, { amount: kroner(lang, beyond) })}
        </span>
      ) : null}
    </div>
  );
}

/** In the list, an invoice against the work, drawn as the firm's bars below are (subcontracts-chart.tsx): what the work justifies in
 * the stade's orange; what is invoiced in the costs' steel blue, what was approved before open (its edge in the blue),
 * this invoice filled after a gap, and the part of it beyond the work in red; the words say how much was before (the QC
 * of 2026-12-20: two shades of blue, at 40 %, said nowhere). Both as shares of the contract (or more, where the invoices pass it). Words
 * for a screen reader are the line's own; this is drawing only. */
function WorkMeter({
  lang,
  d,
  words,
}: {
  lang: Lang;
  d: Decision;
  /** Said beside the bars. */
  words: { justified: string; invoiced: string; invoicedBefore: string };
}) {
  const { figures } = d;
  const justified = figures.justified;
  const amount = parseDecimal(d.bill.body.amount);
  if (justified === null || amount.isNegative()) return null;
  // Approved before, and what those still to decide before it may take: the room this one is judged in.
  const before = figures.approvedBefore.plus(figures.waitingBefore);
  const inside = figures.may ?? amount;
  const beyond = figures.beyond ?? parseDecimal("0");
  const invoiced = before.plus(amount);
  const whole = [d.row.figures.contract, justified, invoiced].reduce((a, b) => (b.gt(a) ? b : a));
  const at = (x: Dec) => (whole.isZero() ? 0 : Math.max(0, Math.min(100, Number(x.dividedBy(whole).times(100).toFixed(2)))));
  const BAR = "relative h-[6px] overflow-hidden rounded-[3px] bg-track forced-colors:border forced-colors:border-[CanvasText]";
  const PART = "absolute inset-y-0";
  return (
    <div
      className="work-meter grid grid-cols-[minmax(0,13rem)_auto] items-center gap-x-3 gap-y-[5px] text-note tabular-nums"
      aria-hidden="true"
    >
      <span className={BAR}>
        <span className={cn(PART, "left-0 bg-series-earned forced-colors:bg-[CanvasText]")} style={{ width: `${at(justified)}%` }} />
      </span>
      <span className="text-ink-3">{fill(words.justified, { amount: kroner(lang, justified) })}</span>
      <span className={BAR}>
        {before.gt(0) ? (
          <span className={cn(PART, "left-0 rounded-[3px] [--part:var(--series-cost)]", OPEN_PART)} style={{ width: `${at(before)}%` }} />
        ) : null}
        <span
          className={cn(
            PART,
            "bg-series-cost forced-colors:bg-[Highlight]",
            // A gap of the card's colour between the two, as between any two fills.
            before.gt(0) && "border-l-2 border-l-[var(--surface)]",
          )}
          style={{ left: `${at(before)}%`, width: `${at(before.plus(inside)) - at(before)}%` }}
        />
        {beyond.gt(0) ? (
          <span
            // The warning's colour, as the sentence that says it and its icon (the audit of 2026-12-21, charts 7).
            className={cn(PART, "bg-warn forced-colors:bg-[Mark]")}
            style={{ left: `${at(before.plus(inside))}%`, width: `${at(invoiced) - at(before.plus(inside))}%` }}
          />
        ) : null}
      </span>
      <span className="text-ink-3">
        {before.gt(0)
          ? fill(words.invoicedBefore, { amount: kroner(lang, invoiced), before: kroner(lang, before) })
          : fill(words.invoiced, { amount: kroner(lang, invoiced) })}
      </span>
    </div>
  );
}

/** How an invoice is judged, said: the stade part and month, or the office's judgement. */
function judgedText(u: DesktopUi["subcontracts"], lang: Lang, d: Decision): string | null {
  const p = d.figures.progress;
  if (!p) return null;
  if (p.from === "assessed") return fill(u.judgedOffice, { percent: pct(lang, p.percent) });
  return fill(u.judgedStade, {
    percent: pct(lang, p.percent),
    part: d.row.partName ?? "",
    month: formatMonth(lang, p.month ?? ""),
  });
}

export function flawText(u: DesktopUi["subcontracts"], lang: Lang, f: InvoiceFlaw): string | null {
  switch (f.kind) {
    case "beyond-work":
      return fill(u.flaws["beyond-work"], { beyond: kr(lang, f.beyond), may: kr(lang, f.may) });
    case "beyond-contract":
      return fill(u.flaws["beyond-contract"], { over: kr(lang, f.over) });
    case "claimed-ahead":
      return fill(u.flaws["claimed-ahead"], { claimed: pct(lang, f.claimed), judged: pct(lang, f.judged) });
    case "no-progress":
      return u.flaws["no-progress"];
    case "stade-old":
      return fill(u.flaws["stade-old"], { month: formatMonth(lang, f.month) });
    case "dated-ahead":
      return fill(u.flaws["dated-ahead"], { date: formatDate(lang, f.date) });
    case "due":
      return null;
  }
}

/** An invoice to decide: what it is and when it is due, what the work justifies, what Omnie finds, and the fix. */
function DecisionLine({
  t,
  lang,
  d,
  today,
  project,
  colour,
  writes,
  approves,
  busy,
  going,
  approve,
  takeBack,
  choose,
  hold,
  unhold,
  assess,
  toStade,
}: {
  t: DesktopUi;
  lang: Lang;
  d: Decision;
  today: string;
  project: string;
  /** Among the tiles: its project's mark, and as few words as decide it. Undefined in the list. */
  colour: number | null | undefined;
  writes: boolean;
  approves: boolean;
  busy: boolean;
  /** Approved in one press and not frozen yet. */
  going: Going | null;
  approve: (byKeys: boolean) => void;
  takeBack: () => void;
  /** Opens the dialog: another amount, or a note of the person's own. */
  choose: () => void;
  hold: (reason: string) => void;
  unhold: () => void;
  assess: (percent: string) => void;
  toStade: (() => void) | null;
}) {
  const u = t.subcontracts;
  const { bill, figures, row } = d;
  const brief = colour !== undefined;
  const [open, setOpen] = useState<"hold" | "assess" | null>(null);
  // Left with Escape or Annullér, the keyboard goes back to the button that opened the field.
  const back = useRef<HTMLElement | null>(null);
  const openLine = (kind: "hold" | "assess", button: HTMLElement) => {
    back.current = button;
    setOpen(kind);
  };
  const due = bill.body.due ? dueText(u, lang, bill.body.due, today) : null;
  const judged = judgedText(u, lang, d);
  const judgedDrawn = judgedShort(u, lang, d);
  // Among the tiles the bar shows an invoice beyond the work, so its sentences are for a screen reader.
  const drawnBeyond = brief && figures.justified !== null && d.flaws.some((f) => f.kind === "beyond-work");
  const found = d.flaws.flatMap((f) => {
    const text = flawText(u, lang, f);
    return text === null ? [] : [{ text, drawn: drawnBeyond && (f.kind === "beyond-work" || f.kind === "claimed-ahead") }];
  });
  const held = figures.state === "held";
  const labels = { number: bill.body.number, firm: row.firm.body.name };
  return (
    <li
      data-glide={bill.head.id}
      className={cn(
        "decision flex flex-wrap items-start gap-x-5 gap-y-2 border-border border-t px-5 py-3.5 motion-safe:transition-colors motion-safe:duration-200",
        going && (going.state === "frozen" ? "made bg-good-soft" : "going bg-good-soft"),
      )}
    >
      <div
        className={cn(
          "grid min-w-[16rem] flex-1 gap-1",
          // The bar has the row's middle; without one the name keeps it, so every amount stands in its column.
          brief && figures.justified !== null && "@min-[900px]/work:max-w-[20rem]",
        )}
      >
        <span className="font-medium text-body text-ink">
          {brief ? (
            <span
              aria-hidden="true"
              style={tint(colour ?? undefined)}
              className="mr-2 inline-block size-[10px] rounded-full bg-[var(--tint,var(--fill))]"
            />
          ) : null}
          {row.firm.body.name}{" "}
          {brief ? (
            // Its colour and number; the name is on its tip and for a screen reader.
            <span className="font-normal text-ink-3 tabular-nums" title={project}>
              · <span aria-hidden="true">{row.firm.head.project ?? "–"}</span>
              <span className="sr-only">{project}</span>
            </span>
          ) : (
            <span className="font-normal text-ink-3">· {project}</span>
          )}
        </span>
        <span className="text-note text-ink-3 tabular-nums">
          {brief ? bill.body.number : fill(u.invoiceLine, { number: bill.body.number, date: formatDate(lang, bill.body.date) })}
          {due ? (
            <>
              {" · "}
              {due.tone === null ? (
                due.text
              ) : (
                <StateChip tone={due.tone} icon="attention" className="align-middle">
                  {due.text}
                </StateChip>
              )}
            </>
          ) : null}
        </span>
        {judged ? (
          // Said in full to a screen reader; drawn short, with the work against the invoices as two bars (one, beside this,
          // among the tiles).
          <div className={cn("grid gap-[5px]", brief && "sr-only")}>
            <span className="sr-only">
              {judged}
              {figures.justified ? (
                <>
                  {" · "}
                  {figures.waitingBefore.gt(0)
                    ? fill(u.justifiesWaiting, {
                        amount: kr(lang, figures.justified),
                        before: kr(lang, figures.approvedBefore),
                        waiting: kr(lang, figures.waitingBefore),
                      })
                    : figures.approvedBefore.isZero()
                      ? fill(u.justifiesFirst, { amount: kr(lang, figures.justified) })
                      : fill(u.justifies, { amount: kr(lang, figures.justified), before: kr(lang, figures.approvedBefore) })}
                </>
              ) : null}
            </span>
            {brief ? null : (
              <>
                <span aria-hidden="true" className="text-note text-ink-2">
                  {judgedDrawn}
                </span>
                <WorkMeter
                  lang={lang}
                  d={d}
                  words={{ justified: u.meterJustified, invoiced: u.meterInvoiced, invoicedBefore: u.meterInvoicedBefore }}
                />
              </>
            )}
          </div>
        ) : null}
        {held ? (
          <span className="flex items-center gap-1.5 text-body text-ink-2">
            <Icon name="attention" size={13} className="text-warn" />
            {fill(u.heldBecause, { reason: bill.body.hold })}
          </span>
        ) : null}
        {found.length > 0 ? (
          <ul className="m-0 grid list-none gap-0.5 p-0">
            {found.map(({ text, drawn }) => (
              <li key={text} className={drawn ? "sr-only" : "flex items-start gap-1.5 text-body text-warn"}>
                <Icon name="attention" size={13} className="mt-[3px]" />
                <span>{text}</span>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      {brief ? <InvoiceBar t={t} lang={lang} d={d} /> : null}
      <div className="grid gap-0.5 @min-[760px]/work:min-w-[9rem] @min-[760px]/work:justify-items-end @min-[760px]/work:text-right">
        <span className="font-semibold text-lead tabular-nums">{amount(lang, parseDecimal(bill.body.amount))}</span>
        {figures.may && !figures.may.eq(parseDecimal(bill.body.amount)) ? (
          // Narrow, the button beside it says the same amount: read out only, so the invoice's own keeps its place at the right.
          <span
            className={cn(
              "text-note text-ink-2 tabular-nums",
              writes && approves && !held && !figures.may.isZero() && (brief ? "sr-only" : "sr-only @min-[760px]/work:not-sr-only"),
            )}
          >
            {fill(u.may, { amount: amount(lang, figures.may) })}
          </span>
        ) : null}
      </div>
      {writes ? (
        <div
          className={cn(
            "relative ml-auto @min-[760px]/work:ml-0",
            brief ? "@min-[760px]/work:w-full @min-[900px]/work:w-[18rem]" : "@min-[760px]/work:w-[18rem]",
            // Narrow, the bar and the buttons have a line each under the amount, and start where the firm's name does.
            brief && "order-2 @min-[900px]/work:order-none @max-[900px]/work:[&>div]:justify-start",
          )}
        >
          {/* Approved, its buttons keep their place unseen, so no line moves under the next press at any width. */}
          <div className={cn("flex flex-wrap items-center justify-end gap-2", going ? "invisible" : "decision-actions")}>
            {!held && figures.may !== null && approves ? (
              figures.may.isZero() ? (
                // Nothing left that the work justifies: no "Godkend 0" in one press (the audit of 2026-12-20, M17). Approving
                // asks for the amount, and its note says what goes beyond the work.
                <QuietButton disabled={busy} aria-label={fill(u.approveChooseLabel, labels)} onClick={choose}>
                  {u.approveChoose}
                </QuietButton>
              ) : (
                <span className="inline-flex">
                  <Button
                    size="sm"
                    variant="row"
                    className="rounded-r-none focus-visible:z-[1]"
                    disabled={busy}
                    aria-label={fill(u.approveLabel, { ...labels, amount: kr(lang, figures.may), plain: amount(lang, figures.may) })}
                    // A press of Enter or the space bar is a click with no pointer behind it.
                    onKeyDown={onceAPress}
                    onClick={(e) => approve(e.detail === 0)}
                  >
                    <Icon name="check" />
                    {fill(u.approve, { amount: amount(lang, figures.may) })}
                  </Button>
                  <Button
                    size="sm"
                    variant="row"
                    className="approve-other -ml-px rounded-l-none px-1.5 focus-visible:z-[1]"
                    disabled={busy}
                    aria-label={fill(u.approveOther, labels)}
                    title={fill(u.approveOther, labels)}
                    aria-haspopup="dialog"
                    onClick={choose}
                  >
                    <Icon name="down" size={14} />
                  </Button>
                </span>
              )
            ) : null}
            {!held && figures.may === null ? (
              <QuietButton aria-label={fill(u.assessLabel, labels)} disabled={busy} onClick={(e) => openLine("assess", e.currentTarget)}>
                {u.assess}
              </QuietButton>
            ) : null}
            {d.flaws.some((f) => f.kind === "stade-old") && toStade ? (
              <QuietButton onClick={toStade}>
                <Icon name="stade" />
                {u.toStade}
              </QuietButton>
            ) : null}
            {held ? (
              <QuietButton aria-label={fill(u.unholdLabel, labels)} disabled={busy} onClick={unhold}>
                {u.unhold}
              </QuietButton>
            ) : (
              <QuietButton aria-label={fill(u.holdLabel, labels)} disabled={busy} onClick={(e) => openLine("hold", e.currentTarget)}>
                {u.hold}
              </QuietButton>
            )}
          </div>
          {going ? (
            // Where the button was, what it did; Fortryd where Hold was, so a second click on the same spot does nothing.
            <TakeBack
              className="decision-actions absolute top-0 right-0"
              did={fill(u.approvedNow, { amount: amount(lang, going.given) })}
              undo={u.said.undo}
              label={fill(u.approvedUndo, labels)}
              busy={going.state === "freezing" ? u.freezing : null}
              done={going.state === "frozen"}
              onUndo={takeBack}
            />
          ) : null}
        </div>
      ) : null}
      {open ? (
        <LineForm
          u={u}
          lang={lang}
          kind={open}
          busy={busy}
          close={() => {
            setOpen(null);
            back.current?.focus();
          }}
          save={(value) => {
            setOpen(null);
            if (open === "hold") hold(value);
            else assess(value);
          }}
        />
      ) : null}
    </li>
  );
}

/** A hold's reason, or the office's judgement of the progress, typed in the line; Enter saves, Escape leaves it. */
function LineForm({
  u,
  lang,
  kind,
  busy,
  close,
  save,
}: {
  u: DesktopUi["subcontracts"];
  lang: Lang;
  kind: "hold" | "assess";
  busy: boolean;
  close: () => void;
  save: (value: string) => void;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => input.current?.focus(), []);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (kind === "hold") {
      if (text.trim() === "") return setProblem(u.holdNeeded);
      return save(text.trim());
    }
    const read = parsePercent(text, lang);
    if (!read.ok || read.percent === null) return setProblem(u.percentProblem);
    save(read.percent);
  };
  return (
    <form
      onSubmit={submit}
      onKeyDown={(e: KeyboardEvent) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        e.stopPropagation();
        close();
      }}
      className="line-form order-3 flex basis-full flex-wrap items-end gap-3 pt-1"
    >
      <div className={cn("grid gap-1", kind === "hold" ? "min-w-[16rem] flex-1" : "w-[12rem]")}>
        <label htmlFor={id} className={FIELD_LABEL}>
          {kind === "hold" ? u.holdReason : u.assessField}
        </label>
        <input
          ref={input}
          id={id}
          className={cn(FIELD, kind === "assess" && "text-right tabular-nums")}
          inputMode={kind === "assess" ? "decimal" : undefined}
          autoComplete="off"
          maxLength={kind === "hold" ? 500 : 8}
          placeholder={kind === "hold" ? u.holdHint : undefined}
          value={text}
          aria-invalid={problem ? true : undefined}
          aria-describedby={problem ? `${id}-problem` : undefined}
          onChange={(e) => {
            setText(e.target.value);
            setProblem(null);
          }}
        />
      </div>
      <Button type="submit" size="sm" disabled={busy}>
        {kind === "hold" ? u.holdSave : u.assessSave}
      </Button>
      <QuietButton onClick={close}>{u.cancel}</QuietButton>
      {problem ? (
        <p id={`${id}-problem`} className="m-0 basis-full text-body text-bad" role="alert">
          {problem}
        </p>
      ) : null}
    </form>
  );
}

/** Approving an invoice for another amount, or with a note: what the work justifies said beside the amount, and the note
 * the approval keeps. */
function ApproveDialog({
  t,
  lang,
  d,
  close,
  done,
}: {
  t: DesktopUi;
  lang: Lang;
  d: Decision | null;
  close: () => void;
  done: (given: Dec, note: string) => void;
}) {
  const u = t.subcontracts;
  const a = u.approveDialog;
  const [value, setValue] = useState("");
  const [note, setNote] = useState("");
  // The note is Omnie's own until the person writes in it: it follows the amount, so it never says less than is approved.
  const [written, setWritten] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const amountId = useId();
  const noteId = useId();
  const noteFor = (given: Dec | null): string => (d ? approvalNote(u, lang, d, given) : "");
  /** The amount typed, where it reads as one. */
  const typed = (text: string): Dec | null => {
    const read = parseAmount(text, lang);
    return read.ok ? parseDecimal(read.amount) : null;
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new invoice starts from what its work justifies.
  useEffect(() => {
    if (!d) return;
    const may = d.figures.may ?? parseDecimal(d.bill.body.amount);
    setValue(forField(may.toDecimalPlaces(2).toFixed(), lang));
    setProblem(null);
    setWritten(false);
    setNote(noteFor(may));
  }, [d]);
  const given = typed(value);
  const over = d?.figures.may && given?.gt(d.figures.may) ? given.minus(d.figures.may) : null;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!d) return;
    const read = parseAmount(value, lang);
    if (!read.ok) return setProblem(u.amountProblems[read.problem]);
    const whole = parseDecimal(d.bill.body.amount);
    const given = parseDecimal(read.amount);
    const fits = whole.isNegative() ? given.eq(whole) : !given.isNegative() && given.lte(whole);
    if (!fits) return setProblem(sentence(fill(a.amountOver, { amount: kr(lang, whole) })));
    if (note.trim() === "") return setProblem(a.needsNote);
    done(given, note.trim());
  };
  return (
    <AlertDialog open={d !== null} onOpenChange={(open) => (open ? null : close())}>
      <AlertDialogContent className="approve-invoice sm:max-w-md">
        <form onSubmit={submit} className="grid gap-4">
          {/* Left on a phone too, as the fields under it are: the padlock's line reads from its icon. */}
          <AlertDialogHeader className="place-items-start text-left">
            <AlertDialogTitle className="text-lead text-ink">{fill(a.title, { number: d?.bill.body.number ?? "" })}</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="grid gap-1 text-body text-ink-2">
                <p className="m-0">{d ? fill(a.body, { firm: d.row.firm.body.name, amount: kr(lang, d.bill.body.amount) }) : ""}</p>
                <p className="approve-frozen m-0 flex items-start gap-1.5 text-note text-ink-3">
                  <Icon name="closed" size={13} className="mt-[2px]" />
                  {/* "e-conomic" kept whole where the line wraps, as the key figures keep it. */}
                  <span>{a.frozen.replaceAll("e-conomic", "e\u2011conomic")}</span>
                </p>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="grid gap-1.5">
            <label htmlFor={amountId} className={FIELD_LABEL}>
              {a.amount}
            </label>
            <input
              id={amountId}
              className={cn(FIELD, "text-right tabular-nums")}
              inputMode="decimal"
              autoComplete="off"
              value={value}
              aria-describedby={`${amountId}-hint`}
              onChange={(e) => {
                setValue(e.target.value);
                setProblem(null);
                if (!written) setNote(noteFor(typed(e.target.value)));
              }}
            />
            {d?.figures.may ? (
              <span id={`${amountId}-hint`} className="text-note text-ink-3">
                {fill(a.amountHint, { may: kr(lang, d.figures.may) })}
                {over ? (
                  // Approving more than the work justifies is allowed, and said where it is typed, with the amount.
                  <span className="mt-1 flex items-center gap-1 text-warn">
                    <Icon name="attention" size={13} />
                    {fill(a.overWork, { over: kr(lang, over) })}
                  </span>
                ) : null}
              </span>
            ) : (
              <span id={`${amountId}-hint`} className="sr-only" />
            )}
          </div>
          <div className="grid gap-1.5">
            <label htmlFor={noteId} className={FIELD_LABEL}>
              {a.note}
            </label>
            {/* Two lines that grow with it, so the whole note is read before it is kept: one line cut it off (the audit of
                2026-12-21, money 17). Still one line of text: Enter approves, as it did. */}
            <textarea
              id={noteId}
              rows={2}
              className={cn(FIELD, "h-auto resize-none py-1.5 leading-snug [field-sizing:content]")}
              maxLength={500}
              value={note}
              onKeyDown={(e) => {
                if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
                e.preventDefault();
                e.currentTarget.form?.requestSubmit();
              }}
              onChange={(e) => {
                setNote(e.target.value.replace(/[\r\n]+/g, " "));
                setWritten(true);
              }}
            />
          </div>
          {problem ? (
            <p className="m-0 text-body text-bad" role="alert">
              {problem}
            </p>
          ) : null}
          <AlertDialogFooter>
            <Button type="button" variant="outline" className="border-input bg-surface-2 text-ink hover:bg-hover" onClick={close}>
              {u.cancel}
            </Button>
            <Button type="submit">{a.confirm}</Button>
          </AlertDialogFooter>
        </form>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** Each firm's invoicing against its work done (views/subcontracts-chart.tsx), in its panel. */
function FirmsChart({
  t,
  lang,
  rows,
  chosen,
  choose,
}: {
  t: DesktopUi;
  lang: Lang;
  rows: readonly FirmRow[];
  chosen: string | null;
  choose: (firm: string | null, from: HTMLElement) => void;
}) {
  const u = t.subcontracts;
  return (
    <Panel aria-labelledby="ue-chart" className="ue-chart px-5 pb-5">
      <PanelHead id="ue-chart" className="px-0" title={u.chart.title} info={u.chart.note} />
      <FirmBars t={t} lang={lang} rows={rows} className="mt-3" chosen={chosen} {...(rows.length > 1 ? { choose } : {})} />
    </Panel>
  );
}

/** The firms with their figures; each opens on its invoices. */
function FirmsTable({
  t,
  lang,
  rows,
  chosen,
  found,
  today,
  projectText,
  writes,
  edit,
  invoice,
}: {
  t: DesktopUi;
  lang: Lang;
  rows: readonly FirmRow[];
  /** The firm chosen above: its row marked, as its bars are. */
  chosen: string | null;
  /** What Gå til opened: the firm's row open from the start, the invoice's marked. */
  found: { readonly firm: string; readonly bill: string | null } | null;
  today: string;
  projectText: (project: string | null) => string;
  writes: boolean;
  edit: (row: FirmRow) => void;
  invoice: (row: FirmRow, from?: FromInvoice) => void;
}) {
  const u = t.subcontracts;
  const [shown, setShown] = useState<string | null>(found?.firm ?? null);
  return (
    <Panel as="div" id="ue-firms" className="ue-firms scroll-mt-20 overflow-clip">
      {/* The open row spans all seven columns, so a column a narrow window hides is still there; the widths below give
          every shown column its share, leaving none to the hidden ones (money 7: Godkendt was 17px wide at 320px). */}
      <table className="w-full table-fixed border-collapse text-body">
        <caption className="sr-only">{u.table.caption}</caption>
        <thead>
          <tr>
            <th scope="col" className={cn(TH, "w-[40%] pl-5 @max-[560px]/work:w-[46%] @min-[900px]/work:w-[32%]")}>
              {u.table.firm}
            </th>
            <th scope="col" className={cn(TH, "w-[20%] text-right @min-[900px]/work:w-auto", NARROW)}>
              {u.table.contract}
            </th>
            <th scope="col" className={cn(TH, "w-[20%] @max-[560px]/work:w-[26%] @min-[900px]/work:w-[15%]")}>
              {u.table.progress}
            </th>
            <th scope="col" className={cn(TH, "text-right", WIDE)}>
              {u.table.invoiced}
            </th>
            <th scope="col" className={cn(TH, "w-[20%] text-right @max-[560px]/work:w-[28%] @min-[900px]/work:w-auto")}>
              {u.table.approved}
            </th>
            <th scope="col" className={cn(TH, "text-right", WIDE)}>
              {u.table.retained}
            </th>
            <th scope="col" className={cn(TH, "pr-5 text-right", WIDE)}>
              {u.table.left}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const open = shown === r.firm.head.id;
            const extras = r.firm.body.extras.length;
            const p = r.figures.progress;
            return [
              <tr
                key={r.firm.head.id}
                aria-current={chosen === r.firm.head.id ? "true" : undefined}
                className={cn("border-border border-t hover:bg-hover", chosen === r.firm.head.id && "picked bg-hover")}
              >
                <th
                  scope="row"
                  className={cn(TD, "pl-5 text-left font-normal", chosen === r.firm.head.id && "shadow-[inset_3px_0_0_var(--accent)]")}
                >
                  <button
                    type="button"
                    aria-expanded={open}
                    className="flex cursor-pointer items-start gap-1.5 border-0 bg-transparent p-0 text-left"
                    onClick={() => setShown(open ? null : r.firm.head.id)}
                  >
                    <Icon name={open ? "down" : "forward"} size={14} className="mt-[3px] text-ink-3" />
                    <span className="grid gap-0.5">
                      <span className="font-medium text-ink">{r.firm.body.name}</span>
                      <span className="text-note text-ink-3">
                        {[projectText(r.firm.head.project), r.firm.body.trade].filter(Boolean).join(" · ")}
                      </span>
                    </span>
                  </button>
                </th>
                <td className={cn(TD, MONEY, NARROW)}>
                  {amount(lang, r.figures.contract)}
                  {extras > 0 ? (
                    <span className="block whitespace-normal text-note text-ink-3">
                      {extras === 1 ? u.table.extrasOne : fill(u.table.extras, { count: extras })}
                    </span>
                  ) : null}
                </td>
                <td className={TD}>
                  {p ? (
                    <span className="grid gap-1">
                      <span className="whitespace-nowrap font-semibold tabular-nums">{pct(lang, p.percent)}</span>
                      <span className="block h-[6px] overflow-hidden rounded-full bg-[var(--track)]" aria-hidden="true">
                        <span
                          className="block h-full rounded-full bg-series-earned"
                          style={{ width: `${Math.min(100, Number(p.percent.toFixed(2)))}%` }}
                        />
                      </span>
                      <span className={cn("text-note text-ink-3", NARROW)}>
                        {r.partName ? fill(u.table.measuredBy, { part: r.partName }) : u.table.byOffice}
                      </span>
                    </span>
                  ) : (
                    <span className="text-note text-ink-3">{u.chart.notMeasured}</span>
                  )}
                </td>
                <td className={cn(TD, MONEY, WIDE)}>{amount(lang, r.figures.invoiced)}</td>
                <td className={cn(TD, MONEY)}>{amount(lang, r.figures.approved)}</td>
                <td className={cn(TD, MONEY, WIDE)}>{amount(lang, r.figures.retained)}</td>
                <td className={cn(TD, MONEY, "pr-5", WIDE, r.figures.left.isNegative() && "font-medium text-bad")}>
                  {amount(lang, r.figures.left)}
                </td>
              </tr>,
              open ? (
                <tr key={`${r.firm.head.id}-open`} className="ue-firm-open bg-surface-2/50">
                  <td colSpan={7} className="px-5 pt-1 pb-4">
                    {/* The figures a narrower window leaves out of the row, here (money 7): Kontrakt under 560px, the rest
                        under 900px. */}
                    <dl className="ue-firm-figures m-0 mt-1 mb-3 grid w-fit grid-cols-[auto_auto] gap-x-5 gap-y-1 text-body @min-[900px]/work:hidden">
                      {[
                        { name: u.table.contract, value: r.figures.contract, only: "@min-[560px]/work:hidden" },
                        { name: u.table.invoiced, value: r.figures.invoiced, only: "" },
                        { name: u.table.retained, value: r.figures.retained, only: "" },
                        { name: u.table.left, value: r.figures.left, only: "" },
                      ].map((figure) => (
                        <div key={figure.name} className={cn("contents", figure.only)}>
                          <dt className="text-ink-3">{figure.name}</dt>
                          <dd className={cn("m-0", MONEY, figure.value.isNegative() && "font-medium text-bad")}>
                            {amount(lang, figure.value)}
                          </dd>
                        </div>
                      ))}
                    </dl>
                    <FirmInvoices
                      t={t}
                      lang={lang}
                      row={r}
                      today={today}
                      found={found?.bill ?? null}
                      open={writes ? (from) => invoice(r, from) : null}
                    />
                    {writes ? (
                      <div className="mt-3 flex flex-wrap gap-2">
                        <QuietButton onClick={() => invoice(r)}>
                          <Icon name="plus" />
                          {u.addInvoice}
                        </QuietButton>
                        <QuietButton aria-label={fill(u.table.editLabel, { firm: r.firm.body.name })} onClick={() => edit(r)}>
                          {u.table.edit}
                        </QuietButton>
                      </div>
                    ) : null}
                  </td>
                </tr>
              ) : null,
            ];
          })}
        </tbody>
      </table>
    </Panel>
  );
}

/** The number a credit note of an invoice gets, unless another is typed: an invoice that has one is credited already. */
const creditNumber = (number: string) => `${number.slice(0, 38)}-K`;

/** A firm's invoices, oldest first: what each asked, what it was judged by, and how it was decided. One still waiting can be
 * corrected. One approved is frozen, as bookkeeping material is, so what was approved in error is credited: a credit note
 * filled in, to approve as any other (the usability test of 2026-12-22 found no way back once Fortryd had run out). */
function FirmInvoices({
  t,
  lang,
  row,
  today,
  found,
  open,
}: {
  t: DesktopUi;
  lang: Lang;
  row: FirmRow;
  today: string;
  /** The invoice Gå til opened, marked and brought into sight. */
  found: string | null;
  /** Opens the form on an invoice; null for one who may only read. */
  open: ((from: FromInvoice) => void) | null;
}) {
  const u = t.subcontracts;
  const mark = useRef<HTMLTableRowElement>(null);
  useEffect(() => {
    if (found) mark.current?.scrollIntoView({ block: "center" });
  }, [found]);
  if (row.figures.invoices.length === 0) return <p className="m-0 pt-2 text-body text-ink-3">{u.table.noInvoices}</p>;
  return (
    <table className="mt-1 w-full border-collapse text-body">
      <caption className="sr-only">{fill(u.table.invoices, { firm: row.firm.body.name })}</caption>
      <thead>
        <tr className="text-note text-ink-3">
          <th scope="col" className="py-1.5 pr-3 text-left font-medium">
            <span className="@max-[560px]/work:sr-only">{u.export.number}</span>
            <span aria-hidden="true" className="hidden @max-[560px]/work:inline">
              {u.table.invoice}
            </span>
          </th>
          <th scope="col" className={cn("py-1.5 pr-3 text-left font-medium", NARROW)}>
            {u.export.date}
          </th>
          <th scope="col" className="py-1.5 pr-3 text-right font-medium">
            {u.export.amount}
          </th>
          <th scope="col" className={cn("py-1.5 pr-3 text-right font-medium", NARROW)}>
            {u.table.progress}
          </th>
          <th scope="col" className={cn("py-1.5 pr-3 text-right font-medium", NARROW)}>
            {u.export.justified}
          </th>
          <th scope="col" className="py-1.5 text-left font-medium">
            {u.export.state}
          </th>
        </tr>
      </thead>
      <tbody>
        {row.figures.invoices.map((f) => {
          const bill = row.bills.find((b) => b.head.id === f.id);
          if (!bill) return null;
          const due = bill.body.due && f.state === "waiting" ? dueText(u, lang, bill.body.due, today) : null;
          const credited = row.bills.some((b) => b.body.number === creditNumber(bill.body.number));
          const as = f.state !== "approved" ? "edit" : parseDecimal(bill.body.approved ?? "0").gt(0) && !credited ? "credit" : null;
          return (
            <tr
              key={f.id}
              ref={found === f.id ? mark : undefined}
              aria-current={found === f.id ? "true" : undefined}
              className={cn("border-border border-t", found === f.id && "bg-highlight")}
            >
              <td className="py-1.5 pr-3 tabular-nums">
                {bill.body.number}
                {/* Narrow, the date sits under the number, short, so the list fits a phone (money 7). */}
                <span className="block text-note text-ink-3 @min-[560px]/work:hidden">{formatDateShort(lang, bill.body.date)}</span>
              </td>
              <td className={cn("py-1.5 pr-3 tabular-nums", NARROW)}>{formatDate(lang, bill.body.date)}</td>
              <td className="py-1.5 pr-3 text-right tabular-nums">{amount(lang, parseDecimal(bill.body.amount))}</td>
              <td className={cn("py-1.5 pr-3 text-right tabular-nums", NARROW)}>{f.progress ? pct(lang, f.progress.percent) : "–"}</td>
              <td className={cn("py-1.5 pr-3 text-right tabular-nums", NARROW)}>{f.justified ? amount(lang, f.justified) : "–"}</td>
              <td className="py-1.5">
                <span className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                  {f.state === "approved" ? (
                    <span className="text-good">
                      {bill.body.approved !== null && bill.body.approved !== bill.body.amount
                        ? fill(u.table.state.approvedPart, { amount: kr(lang, bill.body.approved), whole: kr(lang, bill.body.amount) })
                        : fill(u.table.state.approved, { amount: kr(lang, bill.body.amount) })}
                    </span>
                  ) : f.state === "held" ? (
                    <span className="text-warn">{u.table.state.held}</span>
                  ) : (
                    <span>
                      {u.table.state.waiting}
                      {due ? (
                        <span className={cn("ml-1", due.tone === "bad" ? "text-bad" : "text-ink-3")}>
                          · {due.tone === "bad" ? <Icon name="attention" size={13} className="inline align-[-2px]" /> : null} {due.text}
                        </span>
                      ) : null}
                    </span>
                  )}
                  {open && as ? (
                    <QuietButton
                      size="sm"
                      aria-label={fill(as === "edit" ? u.table.correctLabel : u.table.creditLabel, { number: bill.body.number })}
                      onClick={() => open({ bill, as })}
                    >
                      {as === "edit" ? u.table.correct : u.table.credit}
                    </QuietButton>
                  ) : null}
                </span>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/** A subcontract, new or changed: the firm, its trade, the contract and its additions, what is held back, and the stade
 * part it is measured by (the project's one part, where it has only one). */
function FirmForm({
  t,
  lang,
  records,
  projects,
  stades,
  edit,
  project: startProject = null,
  close,
  done,
}: {
  t: DesktopUi;
  lang: Lang;
  records: Records;
  projects: readonly { readonly number: string; readonly name: string }[];
  stades: ReadonlyMap<string, ProjectStade>;
  edit: FirmRow | null;
  /** A new one's project, where the place is shown for one. */
  project?: string | null;
  close: () => void;
  done: (text: string) => void;
}) {
  const u = t.subcontracts;
  const f = u.firmForm;
  const id = useId();
  const first = useRef<HTMLSelectElement & HTMLInputElement>(null);
  const kept = edit ? null : writtenFirm;
  const [project, setProject] = useState(edit?.firm.head.project ?? kept?.project ?? startProject ?? "");
  const start: Subcontract = edit?.firm.body ?? newSubcontract(startProject ? (stades.get(startProject) ?? null) : null);
  const [name, setName] = useState(kept?.name ?? start.name);
  const [trade, setTrade] = useState(kept?.trade ?? start.trade);
  const [value, setValue] = useState(kept?.value ?? (edit ? forField(start.value, lang) : ""));
  const [retention, setRetention] = useState(kept?.retention ?? amountForInput(start.retention, lang));
  const [part, setPart] = useState<string | null>(kept ? kept.part : start.part);
  const [extras, setExtras] = useState<WrittenFirm["extras"]>(
    kept?.extras ?? start.extras.map((e) => ({ ...e, text: forField(e.value, lang) })),
  );
  useEffect(() => {
    if (edit) return;
    writtenFirm =
      [name, trade, value].some((x) => x.trim() !== "") || extras.length > 0
        ? { project, name, trade, value, retention, part, extras }
        : null;
  }, [edit, project, name, trade, value, retention, part, extras]);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const stade = project ? (stades.get(project) ?? null) : null;
  useEffect(() => first.current?.focus(), []);
  const pickProject = (next: string) => {
    setProject(next);
    setPart(newSubcontract(stades.get(next) ?? null).part);
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!project) return refuse(setProblem, f.projectNeeded, `${id}-project`);
    if (name.trim() === "") return refuse(setProblem, f.nameNeeded, `${id}-name`);
    const sum = parseAmount(value, lang);
    if (!sum.ok || sum.amount.startsWith("-"))
      return refuse(setProblem, u.amountProblems[sum.ok ? "negative" : sum.problem], `${id}-value`);
    const held = parsePercent(retention, lang);
    if (!held.ok || (held.percent !== null && parseDecimal(held.percent).gt(50)))
      return refuse(setProblem, u.percentProblem, `${id}-retention`);
    const read: Subcontract["extras"][number][] = [];
    for (const [i, x] of extras.entries()) {
      if (x.name.trim() === "") return refuse(setProblem, f.extraNeeded, `${id}-extra-${i}-name`);
      const v = parseAmount(x.text, lang);
      if (!v.ok) return refuse(setProblem, u.amountProblems[v.problem], `${id}-extra-${i}-value`);
      read.push({ id: x.id, name: x.name.trim(), value: v.amount });
    }
    const body: Subcontract = {
      ...start,
      name: name.trim(),
      trade: trade.trim(),
      value: sum.amount,
      retention: held.percent ?? "0",
      part,
      extras: read,
    };
    const draft = { title: `${project} ${body.name}`, project, body, note: null };
    setBusy(true);
    const got = edit
      ? await records.save("subcontract", edit.firm.head.id, edit.firm.head.version, draft)
      : await records.create("subcontract", draft);
    setBusy(false);
    if (!got.ok) return setProblem(got.failure.code === "conflict" ? u.said.conflict : failureText(t, got.failure, "subcontract"));
    done(
      edit
        ? fill(u.said.firmSaved, { firm: body.name })
        : fill(u.said.firm, { firm: body.name, project: `${project} ${projects.find((p) => p.number === project)?.name ?? ""}`.trim() }),
    );
  };
  return (
    <Panel aria-labelledby={`${id}-title`} className="ue-firm-form">
      <PanelHead id={`${id}-title`} title={edit ? fill(f.editTitle, { firm: edit.firm.body.name }) : f.title} />
      <form
        onSubmit={(e) => void submit(e)}
        onKeyDown={(e: KeyboardEvent) => {
          if (e.key !== "Escape") return;
          e.preventDefault();
          close();
        }}
        className="grid gap-3.5 px-5 pt-3 pb-5"
      >
        <div className="grid grid-cols-2 gap-3 @max-[700px]/work:grid-cols-1">
          {edit ? null : (
            <div className="grid gap-1">
              <label htmlFor={`${id}-project`} className={FIELD_LABEL}>
                {f.project}
              </label>
              <ProjectField
                t={t}
                id={`${id}-project`}
                projects={projects}
                value={project || null}
                none={f.projectPick}
                onChange={(next) => pickProject(next ?? "")}
                field={first}
              />
            </div>
          )}
          <div className="grid gap-1">
            <label htmlFor={`${id}-name`} className={FIELD_LABEL}>
              {f.name}
            </label>
            <input
              ref={edit ? first : undefined}
              id={`${id}-name`}
              className={FIELD}
              maxLength={200}
              autoComplete="off"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="grid gap-1">
            <label htmlFor={`${id}-trade`} className={FIELD_LABEL}>
              {f.trade}
            </label>
            <input
              id={`${id}-trade`}
              className={FIELD}
              maxLength={120}
              autoComplete="off"
              placeholder={f.tradeHint}
              value={trade}
              onChange={(e) => setTrade(e.target.value)}
            />
          </div>
          <div className="grid gap-1">
            <label htmlFor={`${id}-value`} className={FIELD_LABEL}>
              {f.value}
            </label>
            <input
              id={`${id}-value`}
              className={cn(FIELD, "text-right tabular-nums")}
              inputMode="decimal"
              autoComplete="off"
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
          </div>
          <div className="grid gap-1">
            <label htmlFor={`${id}-retention`} className={FIELD_LABEL}>
              {f.retention}
            </label>
            <input
              id={`${id}-retention`}
              className={cn(FIELD, "text-right tabular-nums")}
              inputMode="decimal"
              autoComplete="off"
              value={retention}
              onChange={(e) => setRetention(e.target.value)}
            />
          </div>
          <div className="grid gap-1">
            <label htmlFor={`${id}-part`} className={FIELD_LABEL}>
              {f.part}
            </label>
            <select
              id={`${id}-part`}
              className={SELECT}
              value={part ?? ""}
              disabled={!stade}
              aria-describedby={stade ? undefined : `${id}-nostade`}
              onChange={(e) => setPart(e.target.value === "" ? null : e.target.value)}
            >
              <option value="">{f.partNone}</option>
              {(stade?.parts ?? []).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            {project && !stade ? (
              <span id={`${id}-nostade`} className="text-note text-ink-3">
                {f.noStade}
              </span>
            ) : null}
          </div>
        </div>
        <fieldset className="m-0 grid gap-2 border-0 p-0">
          <legend className={cn(FIELD_LABEL, "mb-1")}>{f.extras}</legend>
          {extras.map((x, i) => (
            <div key={x.id} className="flex flex-wrap items-center gap-2">
              <input
                id={`${id}-extra-${i}-name`}
                aria-label={f.extraName}
                className={cn(FIELD, "min-w-[12rem] flex-1")}
                maxLength={200}
                value={x.name}
                onChange={(e) => setExtras(extras.map((y, j) => (j === i ? { ...y, name: e.target.value } : y)))}
              />
              <input
                id={`${id}-extra-${i}-value`}
                aria-label={f.extraValue}
                className={cn(FIELD, "w-[10rem] text-right tabular-nums")}
                inputMode="decimal"
                value={x.text}
                onChange={(e) => setExtras(extras.map((y, j) => (j === i ? { ...y, text: e.target.value } : y)))}
              />
              <QuietButton
                size="icon"
                aria-label={fill(f.extraRemove, { name: x.name || f.extraName })}
                onClick={() => setExtras(extras.filter((_, j) => j !== i))}
              >
                <Icon name="remove" />
              </QuietButton>
            </div>
          ))}
          <div>
            <QuietButton
              onClick={() => setExtras([...extras, { id: `x${Date.now().toString(36)}${extras.length}`, name: "", value: "0", text: "" }])}
            >
              <Icon name="plus" />
              {f.extraAdd}
            </QuietButton>
          </div>
        </fieldset>
        {problem ? (
          <p className="banner critical m-0" role="alert">
            {problem}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" size="sm" disabled={busy}>
            {edit ? f.saveEdit : f.save}
          </Button>
          <QuietButton onClick={close}>{u.cancel}</QuietButton>
        </div>
      </form>
    </Panel>
  );
}

/** An invoice as it came: whose, its number, its dates (due 30 days on, unless changed), its amount, and the progress the
 * firm claims or the office judges, both optional. */
function InvoiceForm({
  t,
  lang,
  records,
  rows,
  firm,
  from,
  today,
  projectText,
  close,
  done,
}: {
  t: DesktopUi;
  lang: Lang;
  records: Records;
  rows: readonly FirmRow[];
  firm: string | null;
  from: FromInvoice | null;
  today: string;
  projectText: (project: string | null) => string;
  close: () => void;
  done: (text: string) => void;
}) {
  const u = t.subcontracts;
  const f = u.invoiceForm;
  const id = useId();
  const first = useRef<HTMLSelectElement & HTMLInputElement>(null);
  const kept = from === null && written?.firm === firm ? written : null;
  const [who, setWho] = useState(kept?.who ?? firm ?? (rows.length === 1 ? (rows[0]?.firm.head.id ?? "") : ""));
  const was = from?.bill.body ?? null;
  const editing = from?.as === "edit" ? from.bill : null;
  const crediting = from?.as === "credit" ? from.bill : null;
  const [number, setNumber] = useState(crediting ? creditNumber(crediting.body.number) : (was?.number ?? kept?.number ?? ""));
  const [date, setDate] = useState(editing ? editing.body.date : (kept?.date ?? today));
  const [due, setDue] = useState(editing ? (editing.body.due ?? "") : (kept?.due ?? dueOf(today)));
  const [dueTouched, setDueTouched] = useState(editing !== null || (kept !== null && kept.due !== dueOf(kept.date)));
  const [value, setValue] = useState(() => {
    if (crediting) return forField(parseDecimal(crediting.body.amount).negated().toFixed(), lang);
    return was ? forField(was.amount, lang) : (kept?.value ?? "");
  });
  const [claimed, setClaimed] = useState(editing?.body.claimed ? forField(editing.body.claimed, lang) : (kept?.claimed ?? ""));
  const [assessed, setAssessed] = useState(editing?.body.assessed ? forField(editing.body.assessed, lang) : (kept?.assessed ?? ""));
  useEffect(() => {
    if (from !== null) return;
    written = [number, value, claimed, assessed].some((x) => x.trim() !== "")
      ? { firm, who, number, date, due, value, claimed, assessed }
      : null;
  }, [from, firm, who, number, date, due, value, claimed, assessed]);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => first.current?.focus(), []);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const row = rows.find((r) => r.firm.head.id === who);
    if (!row) return refuse(setProblem, f.firmNeeded, `${id}-firm`);
    if (number.trim() === "") return refuse(setProblem, f.numberNeeded, `${id}-number`);
    // Checked here, in the page's language: the browser's own check said it in its language (the audit of 2026-12-21,
    // money 13).
    if (date === "") return refuse(setProblem, f.dateNeeded, `${id}-date`);
    if (due !== "" && due < date) return refuse(setProblem, fill(f.dueBefore, { date: formatDate(lang, date) }), `${id}-due`);
    const sum = parseAmount(value, lang);
    if (!sum.ok) return refuse(setProblem, u.amountProblems[sum.problem], `${id}-amount`);
    const c = parsePercent(claimed, lang);
    if (!c.ok) return refuse(setProblem, u.percentProblem, `${id}-claimed`);
    const a = parsePercent(assessed, lang);
    if (!a.ok) return refuse(setProblem, u.percentProblem, `${id}-assessed`);
    const body: SubcontractInvoice = {
      ...(editing ? { ...editing.body, subcontract: row.firm.head.id } : newInvoice(row.firm.head.id, date)),
      number: number.trim(),
      date,
      due: due || null,
      amount: sum.amount,
      claimed: c.percent,
      assessed: a.percent,
    };
    setBusy(true);
    const draft = { title: `${row.firm.body.name} ${body.number}`, project: row.firm.head.project, body, note: null };
    const got = editing
      ? await records.save("subcontract-invoice", editing.head.id, editing.head.version, draft)
      : await records.create("subcontract-invoice", draft);
    setBusy(false);
    if (!got.ok) return setProblem(failureText(t, got.failure, "subcontract-invoice"));
    done(fill(editing ? u.said.corrected : u.said.invoice, { number: body.number, firm: row.firm.body.name }));
  };
  return (
    <Panel aria-labelledby={`${id}-title`} className="ue-invoice-form">
      <PanelHead
        id={`${id}-title`}
        title={from ? fill(editing ? f.editTitle : f.creditTitle, { number: from.bill.body.number }) : f.title}
      />
      <form
        noValidate
        onSubmit={(e) => void submit(e)}
        onKeyDown={(e: KeyboardEvent) => {
          if (e.key !== "Escape") return;
          e.preventDefault();
          close();
        }}
        className="grid gap-3.5 px-5 pt-3 pb-5"
      >
        <div className="grid grid-cols-3 gap-3 @max-[760px]/work:grid-cols-2 @max-[520px]/work:grid-cols-1">
          <div className="col-span-2 grid gap-1 @max-[520px]/work:col-span-1">
            <label htmlFor={`${id}-firm`} className={FIELD_LABEL}>
              {f.firm}
            </label>
            <select
              ref={firm ? undefined : first}
              id={`${id}-firm`}
              className={SELECT}
              value={who}
              onChange={(e) => setWho(e.target.value)}
            >
              <option value="">{f.firmPick}</option>
              {rows.map((r) => (
                <option key={r.firm.head.id} value={r.firm.head.id}>
                  {r.firm.body.name} · {projectText(r.firm.head.project)}
                </option>
              ))}
            </select>
          </div>
          <div className="grid gap-1">
            <label htmlFor={`${id}-number`} className={FIELD_LABEL}>
              {f.number}
            </label>
            <input
              ref={firm ? first : undefined}
              id={`${id}-number`}
              className={FIELD}
              maxLength={40}
              autoComplete="off"
              value={number}
              onChange={(e) => setNumber(e.target.value)}
            />
          </div>
          <div className="grid gap-1">
            <label htmlFor={`${id}-date`} className={FIELD_LABEL}>
              {f.date}
            </label>
            <input
              id={`${id}-date`}
              type="date"
              className={FIELD}
              value={date}
              required
              onChange={(e) => {
                setDate(e.target.value);
                // The due date follows the date until it is set on its own.
                if (!dueTouched && e.target.value) setDue(addDays(e.target.value, 30));
              }}
            />
          </div>
          <div className="grid gap-1">
            <label htmlFor={`${id}-due`} className={FIELD_LABEL}>
              {f.due}
            </label>
            <input
              id={`${id}-due`}
              type="date"
              className={FIELD}
              value={due}
              min={date}
              onChange={(e) => {
                setDue(e.target.value);
                setDueTouched(true);
              }}
            />
          </div>
          <div className="grid gap-1">
            <label htmlFor={`${id}-amount`} className={FIELD_LABEL}>
              {f.amount}
            </label>
            <input
              id={`${id}-amount`}
              className={cn(FIELD, "text-right tabular-nums")}
              inputMode="decimal"
              autoComplete="off"
              value={value}
              aria-describedby={`${id}-amount-hint`}
              onChange={(e) => setValue(e.target.value)}
            />
            <span id={`${id}-amount-hint`} className="text-note text-ink-3">
              {f.amountHint}
            </span>
          </div>
          {/* A credit takes money back; it says nothing of the work, so it isn't asked for. */}
          <div className={cn("grid gap-1", crediting && "hidden")}>
            <label htmlFor={`${id}-claimed`} className={FIELD_LABEL}>
              {f.claimed}
            </label>
            <input
              id={`${id}-claimed`}
              className={cn(FIELD, "text-right tabular-nums")}
              inputMode="decimal"
              autoComplete="off"
              value={claimed}
              aria-describedby={`${id}-claimed-hint`}
              onChange={(e) => setClaimed(e.target.value)}
            />
            <span id={`${id}-claimed-hint`} className="text-note text-ink-3">
              {f.claimedHint}
            </span>
          </div>
          <div className={cn("grid gap-1", crediting && "hidden")}>
            <label htmlFor={`${id}-assessed`} className={FIELD_LABEL}>
              {f.assessed}
            </label>
            <input
              id={`${id}-assessed`}
              className={cn(FIELD, "text-right tabular-nums")}
              inputMode="decimal"
              autoComplete="off"
              value={assessed}
              aria-describedby={`${id}-assessed-hint`}
              onChange={(e) => setAssessed(e.target.value)}
            />
            <span id={`${id}-assessed-hint`} className="text-note text-ink-3">
              {f.assessedHint}
            </span>
          </div>
        </div>
        {crediting ? <p className="m-0 text-body text-ink-3">{f.creditNote}</p> : null}
        {problem ? (
          <p className="banner critical m-0" role="alert">
            {problem}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" size="sm" disabled={busy}>
            {editing ? f.saveEdit : f.save}
          </Button>
          <QuietButton onClick={close}>{u.cancel}</QuietButton>
        </div>
      </form>
    </Panel>
  );
}
