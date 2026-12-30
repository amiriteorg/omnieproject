import { type Period, readHoursApproval } from "@omnie/finance";
import { type DesktopUi, fill, type Lang, LOCALES, shortDates, TIME_ZONE } from "@omnie/localization";
import { type ReactNode, type RefObject, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { MoreMenu } from "../components/more-menu.tsx";
import { FIELD, FIELD_LABEL, LINK, PAGE_BODY, PageHead } from "../components/page.tsx";
import { Panel, PanelHead, PanelLoading, QuietButton, useLate } from "../components/panel.tsx";
import { Mark } from "../components/shell/mark.tsx";
import type { Theme } from "../components/shell/sidebar.tsx";
import { Button } from "../components/ui/button.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu.tsx";
import { Icon } from "../icons.tsx";
import { askFirst } from "../lib/ask-first.ts";
import { install, useInstall } from "../lib/install.ts";
import {
  addDays,
  addMonths,
  byProject,
  changedDays,
  copenhagenDay,
  copied,
  DAY_QUARTERS,
  dayOf,
  dayQuarters,
  emptySheet,
  type Flaw,
  flaws,
  hoursOf,
  type Line,
  lastFilled,
  merged,
  monthDays,
  onDay,
  parseHours,
  quarters,
  type Sheet,
  sheetFrom,
  sheetQuarters,
  usualDay,
  weekday,
  weekNumber,
  weekOf,
  withDay,
  withHours,
  withNote,
} from "../lib/my-hours.ts";
import { periodSpan } from "../lib/org-settings.ts";
import { MAC } from "../lib/platform.ts";
import { projectColours } from "../lib/project-colours.ts";
import { type AwayDays, type Names, type RecordHead, type Records, type RecordsFailure, recordsHere, type Work } from "../lib/records.ts";
import { useRecordsNews } from "../lib/records-news.ts";
import type { KeptApproval } from "../lib/team-hours.ts";
import { holdsUnsaved } from "../lib/unsaved.ts";
import { dropHours, type Edit, type Edits, forgetHours, found as foundAgain, keepHours, keptHere } from "../lib/unsent-hours.ts";
import { cn } from "../lib/utils.ts";
import { SAME, SheetMessage, type SheetSaid, useRecordSheet } from "./as-sheet.tsx";
import { CrewDocuments } from "./documents.tsx";

// Mine timer (module 7): a fitter's page, and all of Omnie they are shown, laid out for a phone first. Today is open on
// arrival; each project they are on that day has its hours, a quarter of an hour at a press or typed as 7,5 or 7:30; the
// day before's lines are one press away. The week's days are a strip of bars to move between, the month a chart by
// project. What Omnie finds (hours on a project they aren't on that day, a day over 12 hours) is said with what fixes it.
// Nothing is saved until Gem, and every change can be undone until then; a month someone approved is frozen, and so is each
// day in a period approved (where hours are approved by the week, say: an approval of the person's). The portal
// decides again on every request (module 7a): a fitter reaches their own timesheets and the projects they are on.
// The office opens a person's month here too, from Timer (module 7c): the same page, with the person's projects from the
// crews, a way back, and a reason asked for each save, which the version keeps with who saved it.

/** The project colours (lib/project-colours.ts), by their number less one. */
const SWATCH = [
  "bg-[var(--project-1)]",
  "bg-[var(--project-2)]",
  "bg-[var(--project-3)]",
  "bg-[var(--project-4)]",
  "bg-[var(--project-5)]",
  "bg-[var(--project-6)]",
  "bg-[var(--project-7)]",
  "bg-[var(--project-8)]",
] as const;
const OTHER = "bg-fill";
/** A day's projects as its bar stacks them: by number, so a project keeps its place from day to day. */
const stacked = <L extends { readonly project: string }>(lines: readonly L[] = []) =>
  [...lines].sort((a, b) => a.project.localeCompare(b.project, "da", { numeric: true }));

interface Kept {
  readonly head: RecordHead;
  readonly sheet: Sheet;
}

/** What the office has read of the person already, in Timer: the projects they are on, and the days they are away. */
interface OfficeRead {
  readonly work: readonly Work[];
  readonly away: readonly AwayDays[];
}

type Loaded =
  | { readonly state: "loading" }
  | { readonly state: "failed"; readonly failure: RecordsFailure }
  | {
      readonly state: "ready";
      readonly work: readonly Work[];
      /** The days they are away, as the office has them in Bemanding. */
      readonly away: readonly AwayDays[];
      readonly kept: ReadonlyMap<string, Kept>;
      /** The person's hours approved by a period: those days are frozen, as an approved month's are. */
      readonly approvals: readonly KeptApproval[];
      readonly names: Names;
    };

/** Who approved the day shown, and when: the month's approval, or the approval of a period with the day in it. */
interface Approval {
  readonly by: string | null;
  readonly at: string | null;
  /** The period approved, where it isn't the month's timesheet: said, as the month may be open around it. */
  readonly period?: Period;
}

type Undo = { readonly month: string; readonly date: string; readonly edit: Edit | undefined };

/** Hours not saved yet, per person and who has them open (the person, or the office from Timer), kept while the app is
 * open: back to Timer or in another place, and the month opened again has them, with the reason written (the audit of
 * 2026-12-20 found the office's corrections lost without a word). Only months with a change are kept. */
const keptHours = new Map<
  string,
  { readonly name: string; readonly edits: Edits; readonly undos: readonly Undo[]; readonly reason: string }
>();
const keptAt = (orgId: string | null, person: string, office: boolean) => `${orgId ?? ""}|${office ? "office" : "self"}|${person}`;
// Leaving the app while any are kept asks first, as the browser does.
const stay = (e: BeforeUnloadEvent) => {
  e.preventDefault();
  e.returnValue = "";
};
let asking = false;
const askWhileKept = () => {
  const any = keptHours.size > 0;
  if (any && !asking) window.addEventListener("beforeunload", stay);
  if (!any && asking) window.removeEventListener("beforeunload", stay);
  asking = any;
};
holdsUnsaved(() => keptHours.size > 0);

/** The people whose month the office opened from Timer and left with hours not saved: who, how many days, and the first
 * such day, to open on. */
export function officeUnsaved(
  orgId: string | null,
): readonly { readonly person: string; readonly name: string; readonly days: number; readonly first: string }[] {
  const prefix = keptAt(orgId, "", true);
  return [...keptHours.entries()]
    .filter(([key]) => key.startsWith(prefix))
    .map(([key, kept]) => {
      const days = Object.values(kept.edits)
        .flatMap((e) => e.touched)
        .sort();
      return { person: key.slice(prefix.length), name: kept.name, days: days.length, first: days[0] ?? "" };
    })
    .filter((x) => x.days > 0);
}

type Status =
  | { readonly kind: "saving" }
  /** No connection: saved by itself when there is one. `kept`: on this device until then, also with the page closed. */
  | { readonly kind: "waiting"; readonly kept: boolean }
  | { readonly kind: "saved"; readonly at: Date }
  | { readonly kind: "note"; readonly text: string }
  | { readonly kind: "error"; readonly text: string };

/** Without a connection a save is tried again after this long, then after twice as long each time, up to a minute (ms). */
const AGAIN_FIRST = 4_000;
const AGAIN_MOST = 60_000;

/** Hours in the language's way, "7,5 t" / "7.5 h". */
const hoursText = (t: DesktopUi, lang: Lang, q: number) => fill(t.hours.unit, { hours: number(lang, q) });
const number = (lang: Lang, q: number) => (lang === "da" ? hoursOf(q).replace(".", ",") : hoursOf(q));

const at = (date: string) => new Date(`${date}T00:00:00Z`);
const longDay = (lang: Lang, date: string) =>
  new Intl.DateTimeFormat(LOCALES[lang], { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(at(date));
const shortDay = (lang: Lang, date: string) =>
  shortDates(lang, { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(at(date));
const weekdayShort = (lang: Lang, date: string) =>
  new Intl.DateTimeFormat(LOCALES[lang], { weekday: "short", timeZone: "UTC" }).format(at(date)).replace(/\.$/, "");
const monthName = (lang: Lang, month: string) =>
  new Intl.DateTimeFormat(LOCALES[lang], { month: "long", year: "numeric", timeZone: "UTC" }).format(at(`${month}-01`));
const clock = (lang: Lang, when: Date) =>
  new Intl.DateTimeFormat(LOCALES[lang], { hour: "2-digit", minute: "2-digit", timeZone: TIME_ZONE }).format(when);
const dayMonth = (lang: Lang, date: string) =>
  new Intl.DateTimeFormat(LOCALES[lang], { day: "numeric", month: "long", timeZone: "UTC" }).format(at(date));
/** The hours' unit alone: "t" / "h". */
const unit = (t: DesktopUi) => fill(t.hours.unit, { hours: "" }).trim();
const capital = (text: string) => text.charAt(0).toLocaleUpperCase() + text.slice(1);

/** What a failure says, in the timesheet's words where it has its own (as failureText in calculation-editor.tsx does,
 * which this page doesn't load). */
function said(t: DesktopUi, failure: RecordsFailure): string {
  if (failure.code === "bad-basis") {
    const rule = failure.problem as keyof DesktopUi["timesheets"]["rules"];
    return t.timesheets.rules[rule] ?? t.calculation.failure.unexpected;
  }
  if (failure.code === "bad-record") {
    return fill(t.timesheets.failure["bad-record"], { fields: failure.problems.map((p) => p.path).join(", ") });
  }
  if (failure.code === "not-found") return t.timesheets.failure["not-found"];
  return t.calculation.failure[failure.code];
}

/** Reads the person's projects (or takes them, where the office opened the month: `given`, from the crews), their
 * timesheets, each month's whole, and their hours approved by a period. A timesheet or an approval that can't be had fails
 * it all, so a month is never shown empty or open that isn't; one gone meanwhile is left out, and a portal without
 * approvals has none. */
async function readMine(records: Records, person: string, given?: OfficeRead): Promise<Loaded> {
  const [mine, list, approvalList] = await Promise.all([
    given ? null : records.myWork(),
    records.list("timesheet", undefined, person),
    records.list("hours-approval", undefined, person),
  ]);
  if (mine && !mine.ok) return { state: "failed", failure: mine.failure };
  if (!list.ok) return { state: "failed", failure: list.failure };
  if (!approvalList.ok && approvalList.failure.code !== "not-found") return { state: "failed", failure: approvalList.failure };
  const work = given?.work ?? (mine?.ok ? mine.value.work : []);
  const away = given?.away ?? (mine?.ok ? mine.value.away : []);
  const heads = list.value.records.filter((h) => h.subject === person);
  const approvalHeads = approvalList.ok ? approvalList.value.records.filter((h) => h.subject === person) : [];
  const [got, gotApprovals] = await Promise.all([
    Promise.all(heads.map((h) => records.get("timesheet", h.id))),
    Promise.all(approvalHeads.map((h) => records.get("hours-approval", h.id))),
  ]);
  const kept = new Map<string, Kept>();
  for (const g of got) {
    if (!g.ok) return { state: "failed", failure: g.failure };
    const sheet = sheetFrom(g.value.body);
    if (sheet && !kept.has(sheet.month)) kept.set(sheet.month, { head: g.value.head, sheet });
  }
  const approvals: KeptApproval[] = [];
  for (const g of gotApprovals) {
    if (!g.ok) {
      if (g.failure.code === "not-found") continue;
      return { state: "failed", failure: g.failure };
    }
    const read = readHoursApproval(g.value.body);
    if (read.ok && read.approval.person === person) approvals.push({ head: g.value.head, approval: read.approval });
  }
  const names = { ...list.value.names, ...(approvalList.ok ? approvalList.value.names : {}) };
  return { state: "ready", work, away, kept, approvals, names };
}

export function MyHoursView({
  t,
  lang,
  orgId,
  waiting,
  person,
  office,
}: {
  t: DesktopUi;
  lang: Lang;
  orgId: string | null;
  /** The portal hasn't said who is signed in yet. */
  waiting: boolean;
  /** The signed-in fitter: their portal ID and name; or, from Timer, the person whose month the office opened. */
  person: { readonly id: string; readonly name: string };
  /** From Timer (module 7c): the person's projects from the crews, the day to open on, whether the office may only look
   * (`locked`), and the way back. */
  office?:
    | (OfficeRead & {
        readonly date: string;
        readonly locked: boolean;
        /** Every project's number, so each has here the colour it has everywhere else. */
        readonly projects: readonly string[];
        readonly back: () => void;
        /** On the way to Regneark with the month of `date`: Timer opens it again when the person comes back. */
        readonly leaving: (date: string) => void;
      })
    | undefined;
}) {
  const m = t.myHours;
  const w = t.teamHours;
  const [records, setRecords] = useState<Records | null | undefined>(undefined);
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
  const [loaded, setLoaded] = useState<Loaded>({ state: "loading" });
  // What was left here not saved, the last time this month was open (`keptHours`).
  const keepAt = keptAt(orgId, person.id, office !== undefined);
  const [kept] = useState(() => keptHours.get(keepAt));
  // Why the office corrects the hours: asked for before each save, kept on the version.
  const [reason, setReason] = useState(kept?.reason ?? "");
  const reasonField = useRef<HTMLInputElement>(null);
  const [edits, setEdits] = useState<Edits>(kept?.edits ?? {});
  const [undos, setUndos] = useState<readonly Undo[]>(kept?.undos ?? []);
  useEffect(() => {
    if (Object.keys(edits).length === 0) keptHours.delete(keepAt);
    else keptHours.set(keepAt, { name: person.name || person.id, edits, undos, reason });
    askWhileKept();
  }, [keepAt, person.name, person.id, edits, undos, reason]);
  // As they are now, also for a save sent before the last of them was written.
  const editsNow = useRef(edits);
  editsNow.current = edits;
  const [status, setStatus] = useState<Status | null>(null);
  /** The month whose save met no connection, tried again until it is through. */
  const [waits, setWaits] = useState<string | null>(null);

  // The person's own hours are on their device until the portal has them, so a phone that closes the page while there is no
  // connection loses none (lib/unsent-hours.ts). The organization they are kept under; null for the office and the demo.
  const ownIn = office === undefined && orgId ? orgId : null;
  const [onDevice, setOnDevice] = useState(false);
  const months = useRef(new Set<string>());
  useEffect(() => {
    if (!ownIn) return;
    for (const mo of months.current) {
      if (edits[mo]) continue;
      months.current.delete(mo);
      void dropHours(ownIn, person.id, mo);
    }
    for (const [mo, edit] of Object.entries(edits)) {
      months.current.add(mo);
      void keepHours(ownIn, person.id, mo, edit).then(setOnDevice);
    }
  }, [ownIn, person.id, edits]);
  /** What was left not saved, until the months it was written on are read again; and whether it has met them. */
  const left = useRef<Promise<Edits> | null>(null);
  const met = useRef(false);
  /** Whether what waits is sent at once: it was left here the last time. */
  const atOnce = useRef(false);
  /** What was left not saved, on what the portal has now: it may have changed since, or been approved. */
  const meet = (before: Edits, now: Extract<Loaded, { state: "ready" }>) => {
    const open = (d: string) => !now.approvals.some((a) => a.approval.from <= d && d <= a.approval.to);
    const next: Record<string, Edit> = {};
    let note: string | null = null;
    let send: string | null = null;
    for (const [mo, mine] of Object.entries(before)) {
      months.current.add(mo);
      const newest = now.kept.get(mo);
      const at = newest ? { sheet: newest.sheet, version: newest.head.version } : null;
      // The person's own save since is no one else's; to the office, it is.
      const got = foundAgain(mine, at, ownIn !== null && newest?.head.updatedBy === person.id, open);
      if (got.kind === "saved") continue;
      if (newest?.head.state === "approved") {
        note = m.approvedMeanwhile;
        continue;
      }
      if (got.edit) next[mo] = got.edit;
      if (got.kind === "send") send ??= mo;
      else note ??= got.approved ? m.approvedDays : office ? w.merged : m.merged;
    }
    setEdits(next);
    setUndos((u) => u.filter((x) => next[x.month] === before[x.month]));
    if (note) setStatus({ kind: "note", text: note });
    else if (send && ownIn) {
      atOnce.current = true;
      setWaits(send);
    }
  };
  // The office's crews are taken as the month is opened: a new array on each of Timer's renders isn't a new read.
  // biome-ignore lint/correctness/useExhaustiveDependencies: office.work, as said.
  const read = useCallback(async (): Promise<Loaded | null> => {
    if (!records) return null;
    left.current ??= kept ? Promise.resolve(kept.edits) : ownIn ? keptHere(ownIn, person.id) : Promise.resolve({});
    const [got, before] = await Promise.all([readMine(records, person.id, office), left.current]);
    if (got.state === "ready" && !met.current) {
      met.current = true;
      meet(before, got);
    }
    setLoaded(got);
    return got;
  }, [records, person.id]);
  useEffect(() => {
    void read();
  }, [read]);
  // The office's change while the page is open (put on a project, a day away, the month approved) comes by itself. With hours
  // not saved, only the projects and the days away: the months stay as those hours were written on, so saving still finds what
  // someone else changed.
  const writing = useRef(false);
  useRecordsNews(async () => {
    if (!records || office || !met.current) return;
    const got = await readMine(records, person.id);
    if (got.state !== "ready") return;
    setLoaded((now) =>
      now.state === "ready" && writing.current ? { ...got, kept: now.kept, approvals: now.approvals, names: now.names } : got,
    );
  });

  // Today in Copenhagen, as the portal has it; read again when the page is shown again, so a phone left open overnight
  // opens on the new day.
  const [today, setToday] = useState(() => copenhagenDay(new Date()));
  useEffect(() => {
    const seen = () => {
      if (document.visibilityState === "visible") setToday(copenhagenDay(new Date()));
    };
    document.addEventListener("visibilitychange", seen);
    return () => document.removeEventListener("visibilitychange", seen);
  }, []);
  const [month, setMonth] = useState(() => (office?.date ?? today).slice(0, 7));
  const [date, setDate] = useState(() => office?.date ?? today);
  useEffect(() => {
    if (status?.kind !== "saved") return;
    const timer = setTimeout(() => setStatus(null), 4000);
    return () => clearTimeout(timer);
  }, [status]);

  const ready = loaded.state === "ready" ? loaded : null;
  const work = ready?.work ?? [];
  const awayOn = (day: string) => ready?.away.find((a) => a.from <= day && day <= a.to)?.kind;
  const stored = ready?.kept.get(month) ?? null;
  const sheetOf = (mo: string) => edits[mo]?.sheet ?? ready?.kept.get(mo)?.sheet ?? null;
  const sheet = sheetOf(month);
  const before = sheetOf(addMonths(month, -1));
  const approved = stored?.head.state === "approved";
  // Frozen: approved, or the office may only look.
  const frozen = approved || (office?.locked ?? false);
  // The approval of a period with `day` in it, where there is one: the day is frozen.
  const cover = (day: string) => ready?.approvals.find((a) => a.approval.from <= day && day <= a.approval.to);
  const covered = cover(date);
  const dayFrozen = frozen || covered !== undefined;
  const approval: Approval | null =
    approved && stored
      ? { by: stored.head.approvedBy, at: stored.head.approvedAt }
      : covered
        ? { by: covered.head.createdBy, at: covered.head.createdAt, period: { from: covered.approval.from, to: covered.approval.to } }
        : null;
  const unsaved = Object.values(edits).reduce((n, e) => n + e.touched.length, 0);
  const saving = status?.kind === "saving";
  writing.current = unsaved > 0 || saving;

  // The earliest month there is something for: the first day on a project, or a timesheet kept.
  const firstMonth = useMemo(() => {
    const months = [today.slice(0, 7), ...work.map((w) => w.from.slice(0, 7)), ...(ready ? [...ready.kept.keys()] : [])];
    return months.sort()[0] ?? today.slice(0, 7);
  }, [today, work, ready]);

  const pick = (next: string) => {
    if (next > today || next.slice(0, 7) < firstMonth) return;
    setMonth(next.slice(0, 7));
    setDate(next);
  };
  const toMonth = (next: string) => {
    if (next > today.slice(0, 7) || next < firstMonth) return;
    setMonth(next);
    setDate(next === today.slice(0, 7) ? today : (monthDays(next).at(-1) ?? today));
  };

  /** The month changed to `next` (on the day shown): one step back for Fortryd (none more where it goes on from the one before,
   * as hours still being typed do), and the days that now differ. */
  const change = (next: Sheet, goesOn = false) => {
    if (frozen) return;
    // A day in a period approved stays as approved.
    if (changedDays(sheet, next).some((d) => cover(d) !== undefined)) return;
    if (!goesOn) setUndos((u) => [...u.slice(-49), { month, date, edit: edits[month] }]);
    const touched = changedDays(stored?.sheet ?? null, next);
    setEdits(({ [month]: _, ...rest }) =>
      touched.length > 0 ? { ...rest, [month]: { sheet: next, touched, from: stored?.head.version ?? null } } : rest,
    );
    if (status?.kind !== "saving") setStatus(null);
  };
  const base = () => sheet ?? emptySheet(person.id, person.name || person.id, month);
  const undo = () => {
    const last = undos.at(-1);
    if (!last || saving) return;
    setUndos((u) => u.slice(0, -1));
    setEdits(({ [last.month]: _, ...rest }) => (last.edit ? { ...rest, [last.month]: last.edit } : rest));
    setMonth(last.month);
    setDate(last.date);
    setStatus(null);
  };

  const sending = useRef(false);
  /** Saves the month `mo`. `quiet`: tried again by itself, so nothing is said until it is through. */
  const save = async (mo = month, quiet = false) => {
    const edit = editsNow.current[mo];
    if (!records || !edit || sending.current) return;
    if (office && reason.trim() === "") {
      setStatus({ kind: "error", text: w.reasonNeeded });
      reasonField.current?.focus();
      return;
    }
    sending.current = true;
    if (!quiet) setStatus({ kind: "saving" });
    const kept = ready?.kept.get(mo) ?? null;
    const empty = emptySheet(person.id, person.name || person.id, mo);
    const steps = new Set(undos);
    const name = edit.sheet.name || person.name || person.id;
    const draft = { title: fill(m.recordTitle, { name, month: mo }), project: null, body: edit.sheet, note: office ? reason.trim() : null };
    const result = kept
      ? await records.save("timesheet", kept.head.id, kept.head.version, draft)
      : await records.create("timesheet", draft);
    sending.current = false;
    setWaits(null);
    // The hours written while these were on their way stay, still to be saved, and Fortryd takes back no further than what
    // is saved now.
    const settled = (sheet: Sheet, from: number) => {
      const onto = (e: Edit | undefined): Edit | undefined => {
        const now = e?.sheet ?? kept?.sheet ?? empty;
        const touched = changedDays(sheet, now);
        return touched.length > 0 ? { sheet: now, touched, from } : undefined;
      };
      setEdits(({ [mo]: now, ...rest }) => {
        const left = onto(now);
        return left ? { ...rest, [mo]: left } : rest;
      });
      setUndos((u) => u.filter((x) => x.month !== mo || !steps.has(x)).map((x) => (x.month === mo ? { ...x, edit: onto(x.edit) } : x)));
      setReason((now) => (now === reason ? "" : now));
      setStatus({ kind: "saved", at: new Date() });
    };
    if (result.ok) {
      const head = result.value.record;
      setLoaded((now) => (now.state === "ready" ? { ...now, kept: new Map(now.kept).set(mo, { head, sheet: edit.sheet }) } : now));
      settled(edit.sheet, head.version);
      return;
    }
    const failure = result.failure;
    // Someone saved the month meanwhile (the office, or this person in another tab): their changes and these together,
    // for the person to look over and save again. Approved meanwhile, nothing more can be saved.
    // Days approved by a period meanwhile: those days are left as approved, the rest kept to save.
    const periodApproved = failure.code === "bad-basis" && failure.problem === "period-approved";
    if (
      failure.code === "conflict" ||
      failure.code === "approved" ||
      periodApproved ||
      (failure.code === "bad-basis" && failure.problem === "timesheet-exists")
    ) {
      const again = await read();
      const newest = again?.state === "ready" ? again.kept.get(mo) : undefined;
      // What was sent is what is there: it was saved the first time, and only the answer was lost.
      if (newest && newest.head.state !== "approved" && changedDays(newest.sheet, edit.sheet).length === 0) {
        settled(newest.sheet, newest.head.version);
        return;
      }
      if (again?.state === "ready" && ((newest && newest.head.state !== "approved") || (periodApproved && !newest))) {
        const open = (d: string) => !again.approvals.some((a) => a.approval.from <= d && d <= a.approval.to);
        const from = newest?.sheet ?? empty;
        const mine = editsNow.current[mo] ?? edit;
        const next = merged(from, mine.sheet, new Set(mine.touched.filter(open)));
        const touched = changedDays(newest?.sheet ?? null, next);
        setEdits(({ [mo]: _, ...rest }) =>
          touched.length > 0 ? { ...rest, [mo]: { sheet: next, touched, from: newest?.head.version ?? null } } : rest,
        );
        setStatus({ kind: "note", text: mine.touched.every(open) ? (office ? w.merged : m.merged) : m.approvedDays });
        return;
      }
      if (newest) {
        setEdits(({ [mo]: _, ...rest }) => rest);
        setUndos((u) => u.filter((x) => x.month !== mo));
        setStatus({ kind: "note", text: m.approvedMeanwhile });
        return;
      }
    }
    // The office's correction has its reason, and is sent by the one who gave it.
    if (failure.code === "network" && !office) {
      setStatus((now) => (now?.kind === "saving" ? null : now));
      setWaits(mo);
      return;
    }
    setStatus({ kind: "error", text: failure.code === "network" ? m.offline : said(t, failure) });
  };

  // ⌘S saves (Ctrl+S elsewhere), anywhere on the page; ⌘Z undoes outside a field; ← and → move a day.
  const keys = useRef({ save, undo, pick, date });
  keys.current = { save, undo, pick, date };
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      const command = MAC ? e.metaKey : e.ctrlKey;
      const field = e.target instanceof HTMLElement && e.target.closest("input, textarea, select, [contenteditable], [role=menu]");
      if (command && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void keys.current.save();
      } else if (command && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "z" && !field) {
        e.preventDefault();
        keys.current.undo();
      } else if (!field && !command && !e.altKey && !e.shiftKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
        e.preventDefault();
        keys.current.pick(addDays(keys.current.date, e.key === "ArrowLeft" ? -1 : 1));
      }
    };
    window.addEventListener("keydown", press);
    return () => window.removeEventListener("keydown", press);
  }, []);

  // A phone put away with hours written has them saved: what is still being typed is taken, then sent. The office gives a
  // reason with each save, so theirs waits for Gem.
  const self = office === undefined;
  useEffect(() => {
    if (!self) return;
    const away = () => {
      if (document.visibilityState !== "hidden") return;
      const at = document.activeElement;
      if (at instanceof HTMLInputElement) flushSync(() => at.blur());
      void keys.current.save();
    };
    document.addEventListener("visibilitychange", away);
    return () => document.removeEventListener("visibilitychange", away);
  }, [self]);

  // No connection when it was to be saved: tried again when the phone says there is one or is taken out again, and by itself
  // in between, as a phone with a bad connection says nothing.
  const waitingFor = waits !== null && edits[waits] !== undefined ? waits : null;
  useEffect(() => {
    if (waitingFor === null) return;
    let gap = atOnce.current ? 0 : AGAIN_FIRST;
    atOnce.current = false;
    let timer = 0;
    const again = () => {
      if (document.visibilityState === "visible") void keys.current.save(waitingFor, true);
    };
    const later = () => {
      timer = window.setTimeout(() => {
        again();
        gap = Math.min(Math.max(gap * 2, AGAIN_FIRST), AGAIN_MOST);
        later();
      }, gap);
    };
    later();
    window.addEventListener("online", again);
    document.addEventListener("visibilitychange", again);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("online", again);
      document.removeEventListener("visibilitychange", again);
    };
  }, [waitingFor]);

  // The month worked in as a spreadsheet, the office's only: a fitter has their hours and no more.
  const [sheetSaid, setSheetSaid] = useState<SheetSaid | null>(null);
  const [shownMonth, setShownMonth] = useState(month);
  if (shownMonth !== month) {
    setShownMonth(month);
    setSheetSaid(null);
  }
  const monthSheet = useRecordSheet({
    t,
    lang,
    returns: `hours:${person.id}:${month}`,
    ready: office !== undefined && ready !== null,
    editable: office !== undefined && ready !== null && !frozen,
    load: async () => {
      const { HOURS_FILE_MARK, hoursBook, hoursFromSheet } = await import("../lib/hours-file.ts");
      const now = base();
      const [first = "", last = ""] = [monthDays(month)[0], monthDays(month).at(-1)];
      const names = new Map(work.filter((x) => x.from <= last && (x.to === null || x.to >= first)).map((x) => [x.project, x.projectName]));
      for (const d of now.days) for (const l of d.lines) if (!names.has(l.project)) names.set(l.project, nameOf(l.project));
      const file = (when: string) =>
        ({
          title: `${person.name}, ${monthName(lang, month)}`,
          sheet: now,
          projects: [...names].map(([project, name]) => ({ project, name })),
          closed: (d: string) => (d > today ? "ahead" : frozen || cover(d) !== undefined ? "locked" : null),
          when,
        }) as const;
      return {
        mark: HOURS_FILE_MARK,
        words: [w.fileWord, person.name, month],
        book: (when) => hoursBook(t, lang, file(when)),
        read: (rows) => {
          const got = hoursFromSheet(t, lang, rows, file(""));
          return got.ok ? { ok: true, value: got.value === now ? SAME : () => change(got.value) } : got;
        },
      };
    },
    say: setSheetSaid,
    leaving: () => office?.leaving(date),
  });

  const late = useLate(400);
  // The office's colours for the projects; a fitter is shown only their own, so theirs are by number among those.
  const colours = projectColours([...(office?.projects ?? []), ...work.map((w) => w.project)]);
  const colour = (project: string) => SWATCH[(colours.get(project) ?? 0) - 1] ?? OTHER;
  const nameOf = (project: string) => work.find((w) => w.project === project)?.projectName ?? "";
  // The projects they are on now or are to be, each once.
  const jobs = [...new Map(work.filter((x) => x.to === null || x.to >= today).map((x) => [x.project, x.projectName]))].map(
    ([project, name]) => ({ project, name: name || project, swatch: colour(project) }),
  );
  const found = ready ? flaws(sheet, work, today) : [];

  return (
    <div className={cn(PAGE_BODY, "my-hours mx-auto grid w-full grid-cols-1 max-w-[640px] gap-4")}>
      <PageHead
        parent={office ? { label: w.title, go: office.back } : undefined}
        className="mb-1"
        title={office ? person.name : m.title}
        summary={office ? capital(monthName(lang, month)) : [person.name, capital(monthName(lang, month))].filter(Boolean).join(" · ")}
        actions={office && ready ? <MoreMenu label={t.app.more} actions={monthSheet.actions} /> : null}
      />
      {office ? monthSheet.parts : null}
      {sheetSaid ? <SheetMessage t={t} said={sheetSaid} undo={undos.length > 0 ? undo : null} className="hours-message" /> : null}
      {office && !frozen ? (
        <p className="banner note m-0" role="note">
          {fill(w.correcting, { name: person.name })}
        </p>
      ) : null}
      {loaded.state === "loading" || records === undefined ? (
        late ? (
          <PanelLoading reading={m.reading} lines={3} />
        ) : null
      ) : loaded.state === "failed" ? (
        <p className="banner critical m-0" role="alert">
          {said(t, loaded.failure)}{" "}
          <button type="button" className={LINK} onClick={() => void read()}>
            {t.app.tryAgain}
          </button>
        </p>
      ) : null}
      {ready ? (
        <>
          {work.length === 0 && ready.kept.size === 0 ? (
            <p className="banner note m-0" role="note">
              {m.noWork}
            </p>
          ) : null}
          <WeekStrip
            t={t}
            lang={lang}
            date={date}
            today={today}
            first={firstMonth}
            sheets={sheetOf}
            awayOn={awayOn}
            colour={colour}
            pick={pick}
          />
          <DayCard
            t={t}
            lang={lang}
            date={date}
            today={today}
            work={work}
            sheet={sheet}
            before={before}
            approved={dayFrozen}
            approval={approval}
            names={ready.names}
            colour={colour}
            nameOf={nameOf}
            pick={pick}
            first={firstMonth}
            change={change}
            base={base}
            office={office !== undefined}
            away={awayOn(date)}
          />
          {found.length > 0 ? (
            <Flaws
              t={t}
              lang={lang}
              found={found}
              locked={(d) => frozen || cover(d) !== undefined}
              sheet={base()}
              change={change}
              show={pick}
            />
          ) : null}
          <MonthCard
            t={t}
            lang={lang}
            month={month}
            date={date}
            today={today}
            first={firstMonth}
            sheet={sheet}
            colour={colour}
            nameOf={nameOf}
            pick={pick}
            toMonth={toMonth}
          />
          {office ? null : <CrewDocuments t={t} lang={lang} orgId={orgId} projects={jobs} />}
          <p className="m-0 hidden text-center text-note text-ink-3 md:block">{fill(m.keys, { save: MAC ? "⌘S" : "Ctrl+S" })}</p>
          <SaveBar
            t={t}
            lang={lang}
            unsaved={unsaved}
            status={status ?? (waitingFor === null ? null : { kind: "waiting", kept: onDevice })}
            canUndo={undos.length > 0}
            undo={undo}
            save={() => void save()}
            reason={office ? { value: reason, set: setReason, field: reasonField } : undefined}
          />
        </>
      ) : null}
    </div>
  );
}

/** The week of the day shown, Monday to Sunday: a column for each day with its hours as a bar by project and in words.
 * A press shows that day; a day still to come can't be chosen. */
function WeekStrip({
  t,
  lang,
  date,
  today,
  first,
  sheets,
  awayOn,
  colour,
  pick,
}: {
  t: DesktopUi;
  lang: Lang;
  date: string;
  today: string;
  first: string;
  sheets: (month: string) => Sheet | null;
  awayOn: (date: string) => AwayDays["kind"] | undefined;
  colour: (project: string) => string;
  pick: (date: string) => void;
}) {
  const m = t.myHours;
  const id = useId();
  const week = weekOf(date);
  const monday = week[0] ?? date;
  const days = week.map((d) => ({ date: d, day: dayOf(sheets(d.slice(0, 7)), d) }));
  const total = days.reduce((a, d) => a + dayQuarters(d.day), 0);
  // The tallest bar is a 12-hour day, or the week's longest where one is longer.
  const top = Math.max(48, ...days.map((d) => dayQuarters(d.day)));
  return (
    <Panel aria-labelledby={id} className="week px-2.5 pt-3 pb-3">
      <div className="flex items-center justify-between gap-2 px-1">
        <QuietButton
          size="icon-sm"
          aria-label={m.previousWeek}
          disabled={addDays(monday, -1).slice(0, 7) < first}
          onClick={() => pick(addDays(monday, -7) < first ? addDays(monday, -1) : addDays(monday, -7))}
        >
          <Icon name="back" />
        </QuietButton>
        <h2 id={id} className="m-0 text-center font-semibold text-title tabular-nums">
          {fill(m.week, { week: weekNumber(monday) })}
          <span className="font-normal text-ink-3 tabular-nums"> · {hoursText(t, lang, total)}</span>
        </h2>
        <QuietButton
          size="icon-sm"
          aria-label={m.nextWeek}
          disabled={addDays(monday, 7) > today}
          onClick={() => pick(addDays(date, 7) > today ? addDays(monday, 7) : addDays(date, 7))}
        >
          <Icon name="forward" />
        </QuietButton>
      </div>
      <ol className="m-0 mt-2.5 grid list-none grid-cols-7 gap-1 p-0">
        {days.map(({ date: d, day }) => {
          const q = dayQuarters(day);
          const ahead = d > today;
          const weekend = weekday(d) > 4;
          const away = awayOn(d);
          return (
            <li key={d} className="min-w-0">
              <button
                type="button"
                aria-pressed={d === date}
                aria-current={d === today ? "date" : undefined}
                disabled={ahead || d.slice(0, 7) < first}
                onClick={() => pick(d)}
                className={cn(
                  "day grid w-full min-w-0 cursor-pointer justify-items-center gap-1 rounded-[12px] border border-transparent px-0.5 pt-1.5 pb-1.5 text-ink-2",
                  "hover:bg-hover disabled:cursor-default disabled:opacity-45 disabled:hover:bg-transparent",
                  "aria-pressed:border-[color-mix(in_srgb,var(--accent)_55%,transparent)] aria-pressed:bg-[color-mix(in_srgb,var(--surface)_86%,var(--accent))] aria-pressed:text-ink",
                  "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring",
                  "forced-colors:aria-pressed:outline-2 forced-colors:aria-pressed:outline-[CanvasText] forced-colors:aria-pressed:outline-solid",
                  weekend && "text-ink-3",
                )}
              >
                {/* Named by what it shows, the month and the unit said too: "tirs 15. december 7,5 t". */}
                <span className="text-note uppercase tracking-[0.04em]">{weekdayShort(lang, d)} </span>
                <span className={cn("font-semibold text-lead tabular-nums leading-none", d === today && d !== date && "text-ring")}>
                  <span aria-hidden="true">{Number(d.slice(8))}</span>
                  <span className="sr-only">{dayMonth(lang, d)} </span>
                </span>
                <span
                  className="relative flex h-[34px] w-[10px] flex-col-reverse gap-[2px] overflow-hidden rounded-[4px] bg-track"
                  aria-hidden="true"
                >
                  {stacked(day?.lines).map((l) => (
                    <span
                      key={l.project}
                      className={cn("w-full shrink-0 first:rounded-b-[4px] last:rounded-t-[4px]", colour(l.project))}
                      style={{ height: `${(quarters(l.hours) / top) * 100}%` }}
                    />
                  ))}
                </span>
                {q > 0 ? (
                  <span className="text-note tabular-nums">
                    {number(lang, q)}
                    <span className="sr-only"> {unit(t)}</span>
                  </span>
                ) : (
                  <span className="text-note">
                    {away && !weekend ? (
                      // The whole word where there is room for it, else its first letters: the day's card says it in full.
                      <span className="day-away block max-w-full truncate">{t.crew.away.kinds[away]}</span>
                    ) : (
                      <span aria-hidden="true">–</span>
                    )}
                    <span className="sr-only">{away && !weekend ? "" : m.none}</span>
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ol>
    </Panel>
  );
}

/** The day shown: each project the person is on, with its hours and a note; the last day's lines offered in one press;
 * what isn't kept said with why. */
function DayCard({
  t,
  lang,
  date,
  today,
  first,
  work,
  sheet,
  before,
  approved,
  approval,
  names,
  colour,
  nameOf,
  pick,
  change,
  base,
  office = false,
  away,
}: {
  t: DesktopUi;
  lang: Lang;
  date: string;
  today: string;
  first: string;
  /** Opened by the office (Timer): what an approval says is said to the office. */
  office?: boolean;
  /** Away that day, by the office's plan: said, and hours can still be kept on it. */
  away: AwayDays["kind"] | undefined;
  work: readonly Work[];
  sheet: Sheet | null;
  before: Sheet | null;
  approved: boolean;
  approval: Approval | null;
  names: Names;
  colour: (project: string) => string;
  nameOf: (project: string) => string;
  pick: (date: string) => void;
  change: (next: Sheet, goesOn?: boolean) => void;
  base: () => Sheet;
}) {
  const m = t.myHours;
  const id = useId();
  const hintId = useId();
  const day = dayOf(sheet, date);
  const lines = day?.lines ?? [];
  const total = dayQuarters(day);
  const on = onDay(work, date);
  // The person's projects that day, then any line on one they aren't on (kept by someone, or before the crew changed).
  const rows: { project: string; line: Line | undefined; on: boolean }[] = [
    ...on.map((w) => ({ project: w.project, line: lines.find((l) => l.project === w.project), on: true })),
    ...lines.filter((l) => !on.some((w) => w.project === l.project)).map((l) => ({ project: l.project, line: l, on: false })),
  ];
  const ahead = date > today;
  const locked = approved || ahead;
  const last = !locked && lines.length === 0 ? lastFilled(date, [sheet, before]) : null;
  const offered = last ? copied(last, date, work) : [];
  const usual = usualDay([sheet, before]);
  const yesterday = addDays(today, -1);
  const when = date === today ? m.today : date === yesterday ? m.yesterday : null;
  const approver = approval?.by ? names[approval.by] : undefined;
  return (
    <Panel aria-labelledby={id} className="day-card">
      <header className="flex items-start justify-between gap-3 px-5 pt-4">
        <div className="grid min-w-0 gap-0.5">
          <h2 id={id} className="m-0 font-semibold text-lead tracking-[-0.01em]">
            {capital(longDay(lang, date))}
          </h2>
          <p className="m-0 text-body text-ink-3 tabular-nums">
            {when ? <span className="font-medium text-ring">{when} · </span> : null}
            {fill(m.dayTotal, { hours: hoursText(t, lang, total) })}
            {away ? <span className="day-away font-medium text-ink-2"> · {t.crew.away.kinds[away]}</span> : null}
          </p>
        </div>
        <div className="flex shrink-0 gap-1.5">
          <QuietButton
            size="icon"
            aria-label={m.previousDay}
            disabled={addDays(date, -1).slice(0, 7) < first}
            onClick={() => pick(addDays(date, -1))}
          >
            <Icon name="back" />
          </QuietButton>
          <QuietButton size="icon" aria-label={m.nextDay} disabled={addDays(date, 1) > today} onClick={() => pick(addDays(date, 1))}>
            <Icon name="forward" />
          </QuietButton>
        </div>
      </header>
      {approved && approval?.at ? (
        <p className="m-0 mx-5 mt-3 flex items-start gap-2 rounded-lg bg-good-soft px-3 py-2 text-body text-ink-2" role="note">
          <Icon name="check" className="mt-[2px] text-good" />
          {fill(
            office
              ? approval.period
                ? approver
                  ? t.teamHours.approvedOfficePeriod
                  : t.teamHours.approvedOfficePeriodSomeone
                : approver
                  ? t.teamHours.approvedOffice
                  : t.teamHours.approvedOfficeSomeone
              : approver
                ? m.approved
                : m.approvedSomeone,
            // The day and the month, without a weekday's abbreviation, whose full stop would meet the sentence's.
            {
              who: approver ?? "",
              date: dayMonth(lang, copenhagenDay(new Date(approval.at))),
              period: approval.period ? capital(periodSpan(lang, approval.period)) : "",
            },
          )}
        </p>
      ) : null}
      {ahead ? <p className="m-0 px-5 pt-3 pb-4 text-body text-ink-3">{m.future}</p> : null}
      {!ahead && rows.length === 0 ? <p className="m-0 px-5 pt-3 pb-4 text-body text-ink-3">{m.noWorkDay}</p> : null}
      {offered.length > 0 && last ? (
        <div className="px-5 pt-3">
          <button
            type="button"
            className="same flex w-full cursor-pointer items-center gap-3 rounded-[12px] border border-[color-mix(in_srgb,var(--accent)_45%,transparent)] border-dashed bg-[color-mix(in_srgb,var(--surface)_92%,var(--accent))] px-3.5 py-2.5 text-left hover:bg-[color-mix(in_srgb,var(--surface)_86%,var(--accent))] focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
            onClick={() => change(withDay(base(), date, offered))}
          >
            <Icon name="copy" className="text-ring" />
            <span className="grid min-w-0 gap-0.5">
              <span className="font-semibold text-body text-ink">
                {last.date === addDays(date, -1) && date === today ? m.sameYesterday : fill(m.same, { day: shortDay(lang, last.date) })}
              </span>
              <span className="text-note text-ink-3 tabular-nums">
                {offered.map((l) => `${l.project} ${hoursText(t, lang, quarters(l.hours))}`).join(" · ")}
              </span>
            </span>
          </button>
        </div>
      ) : null}
      {!ahead && rows.length > 0 ? (
        <ul className="m-0 list-none p-0 pt-1 pb-2">
          {rows.map((row) => (
            <HoursRow
              key={row.project}
              t={t}
              lang={lang}
              project={row.project}
              name={nameOf(row.project)}
              colour={colour(row.project)}
              line={row.line}
              room={DAY_QUARTERS - (total - (row.line ? quarters(row.line.hours) : 0))}
              usual={Math.max(1, Math.min(usual - total, DAY_QUARTERS - total))}
              locked={approved}
              notOn={!row.on}
              hintId={hintId}
              setHours={(q, goesOn) => change(withHours(base(), date, row.project, q), goesOn)}
              setNote={(note) => change(withNote(base(), date, row.project, note))}
            />
          ))}
        </ul>
      ) : null}
      <p id={hintId} className="sr-only">
        {m.hint}
      </p>
    </Panel>
  );
}

/** One project's hours on the day: − and + a quarter of an hour (the first + on an empty line the person's usual day),
 * or typed; and its note. */
function HoursRow({
  t,
  lang,
  project,
  name,
  colour,
  line,
  room,
  usual,
  locked,
  notOn,
  hintId,
  setHours,
  setNote,
}: {
  t: DesktopUi;
  lang: Lang;
  project: string;
  name: string;
  colour: string;
  line: Line | undefined;
  /** The most this line may have, in quarters, with the day's other lines as they are. */
  room: number;
  usual: number;
  locked: boolean;
  notOn: boolean;
  hintId: string;
  setHours: (q: number, goesOn?: boolean) => void;
  setNote: (note: string) => void;
}) {
  const m = t.myHours;
  const q = line ? quarters(line.hours) : 0;
  const label = name ? `${project} ${name}` : project;
  const [noting, setNoting] = useState(false);
  const noteId = useId();
  return (
    <li className={cn("row grid gap-2 border-border border-t px-5 py-3 first:border-t-0", notOn && "bg-warn-soft")}>
      <div className="flex items-center gap-3">
        <span className={cn("size-2.5 shrink-0 rounded-full", colour)} aria-hidden="true" />
        <div className="grid min-w-0 flex-1 justify-items-start gap-0.5">
          <span className="line-clamp-2 max-w-full break-words font-medium text-title leading-snug">{label}</span>
          {line && !notOn && !locked && !noting && !line.note ? (
            <button type="button" className={cn(LINK, "text-note text-ink-3")} onClick={() => setNoting(true)}>
              {m.addNote}
            </button>
          ) : null}
          {notOn ? (
            <span className="flex items-center gap-1 text-note text-warn">
              <Icon name="attention" size={13} />
              {fill(m.notOn, { project })}
            </span>
          ) : null}
        </div>
        {notOn && !locked ? (
          <QuietButton onClick={() => setHours(0)}>
            <Icon name="remove" />
            {m.remove}
          </QuietButton>
        ) : (
          <div className="stepper flex shrink-0 items-center gap-1.5">
            <Button
              type="button"
              variant="outline"
              size="icon-lg"
              className="rounded-full"
              aria-label={fill(m.less, { project: label })}
              disabled={locked || q === 0}
              onClick={() => setHours(Math.max(0, q - 1))}
            >
              <Icon name="minus" />
            </Button>
            <HoursField
              t={t}
              lang={lang}
              q={q}
              room={room}
              label={fill(m.hoursOn, { project: label })}
              hintId={hintId}
              disabled={locked}
              commit={setHours}
            />
            <Button
              type="button"
              variant="outline"
              size="icon-lg"
              className="rounded-full"
              aria-label={fill(m.more, { project: label })}
              disabled={locked || q >= room}
              onClick={() => setHours(q === 0 ? Math.min(usual, room) : Math.min(q + 1, room))}
            >
              <Icon name="plus" />
            </Button>
          </div>
        )}
      </div>
      {line && !notOn && (noting || line.note) ? (
        <NoteField
          id={noteId}
          label={fill(m.noteOn, { project: label })}
          note={line.note}
          disabled={locked}
          focus={noting}
          commit={(note) => {
            setNoting(false);
            if (note !== line.note) setNote(note);
          }}
        />
      ) : null}
    </li>
  );
}

/** Hours typed: 7,5, 7.5, 7½ or 7:30, rounded to the quarter and shown so; something that isn't hours of a day is said
 * and left for the person to put right (Escape takes it back). */
function HoursField({
  t,
  lang,
  q,
  room,
  label,
  hintId,
  disabled,
  commit,
}: {
  t: DesktopUi;
  lang: Lang;
  q: number;
  room: number;
  label: string;
  hintId: string;
  disabled: boolean;
  /** `goesOn`: still the same typing. */
  commit: (q: number, goesOn?: boolean) => void;
}) {
  const shown = q === 0 ? "" : number(lang, q);
  // What the person is typing, while they are; the hours as kept otherwise, so a press of − or + shows at once.
  const [typed, setTyped] = useState<string | null>(null);
  const [bad, setBad] = useState(false);
  const errorId = useId();
  const text = typed ?? shown;
  // The hours before this typing, once it has changed them: hours are taken as they are typed, so Gem is there at once (a
  // phone's number keys have no Enter), and all of it is one step back.
  const from = useRef<number | null>(null);
  const type = (next: string) => {
    setTyped(next);
    const parsed = parseHours(next);
    // Not 0, which may be on its way to 0,5: it would take the line's note away.
    if (parsed === null || parsed === 0 || parsed > room || parsed === q) return;
    setBad(false);
    commit(parsed, from.current !== null);
    from.current ??= q;
  };
  const done = () => {
    if (typed === null) return;
    const parsed = parseHours(typed);
    if (parsed === null || parsed > room) {
      setBad(true);
      return;
    }
    setBad(false);
    setTyped(null);
    if (parsed !== q) commit(parsed, from.current !== null);
    from.current = null;
  };
  return (
    <span className="relative">
      <input
        type="text"
        inputMode="decimal"
        enterKeyHint="done"
        autoComplete="off"
        placeholder="0"
        value={text}
        disabled={disabled}
        aria-label={label}
        aria-invalid={bad || undefined}
        aria-describedby={bad ? errorId : hintId}
        onChange={(e) => type(e.target.value)}
        onFocus={(e) => e.currentTarget.select()}
        onBlur={done}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            done();
          } else if (e.key === "Escape") {
            if (from.current !== null) commit(from.current, true);
            from.current = null;
            setTyped(null);
            setBad(false);
          }
        }}
        className={cn(
          "hours h-10 w-[68px] rounded-[12px] border border-input bg-field px-1 text-center font-semibold text-lead text-ink tabular-nums",
          "placeholder:text-ink-3 focus-visible:border-ring focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60",
          "aria-invalid:border-bad aria-invalid:ring-[3px] aria-invalid:ring-bad/25",
        )}
      />
      {bad ? (
        <span
          id={errorId}
          role="alert"
          className="absolute top-full right-0 z-10 mt-1 w-[220px] rounded-md bg-card px-2 py-1 text-note text-bad shadow-[var(--shadow)]"
        >
          {t.myHours.notHours}
        </span>
      ) : null}
    </span>
  );
}

function NoteField({
  id,
  label,
  note,
  disabled,
  focus,
  commit,
}: {
  id: string;
  label: string;
  note: string;
  disabled: boolean;
  focus: boolean;
  commit: (note: string) => void;
}) {
  const [text, setText] = useState(note);
  useEffect(() => setText(note), [note]);
  return (
    <input
      id={id}
      type="text"
      aria-label={label}
      value={text}
      maxLength={500}
      disabled={disabled}
      // biome-ignore lint/a11y/noAutofocus: opened by the person's own press on Tilføj note, to type in.
      autoFocus={focus}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => commit(text.trim())}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") setText(note);
      }}
      className="h-9 w-full rounded-md border border-input bg-field px-3 text-body text-ink placeholder:text-ink-3 focus-visible:border-ring focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
    />
  );
}

/** What Omnie found in the month, each with what fixes it: a line on a project the person isn't on, a day on its way,
 * taken away in a press; a long day, shown to check. */
function Flaws({
  t,
  lang,
  found,
  locked,
  sheet,
  change,
  show,
}: {
  t: DesktopUi;
  lang: Lang;
  found: readonly Flaw[];
  /** Whether a day is frozen: its month approved, the day in a period approved, or the office may only look. */
  locked: (date: string) => boolean;
  sheet: Sheet;
  change: (next: Sheet) => void;
  show: (date: string) => void;
}) {
  const m = t.myHours;
  const id = useId();
  return (
    <Panel aria-labelledby={id} className="flaws border-[color-mix(in_srgb,var(--warn)_35%,var(--line))]">
      <PanelHead
        id={id}
        title={
          <>
            <Icon name="attention" className="text-warn" />
            {found.length === 1 ? m.lookOne : fill(m.look, { count: found.length })}
          </>
        }
      />
      <ul className="m-0 grid list-none gap-0 p-0 pt-2 pb-2">
        {found.map((f) => {
          const day = capital(shortDay(lang, f.date));
          const text =
            f.kind === "not-on"
              ? fill(m.flaw["not-on"], { day, project: f.project })
              : f.kind === "long-day"
                ? fill(m.flaw["long-day"], { day, hours: hoursText(t, lang, f.quarters) })
                : fill(m.flaw.ahead, { day });
          return (
            <li
              key={`${f.kind}${f.date}${f.kind === "not-on" ? f.project : ""}`}
              className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-5 py-2"
            >
              <span className="min-w-0 flex-1 text-body text-ink-2">{text}</span>
              {f.kind === "long-day" ? (
                <QuietButton onClick={() => show(f.date)}>{m.showDay}</QuietButton>
              ) : locked(f.date) ? null : (
                <QuietButton
                  onClick={() => change(f.kind === "not-on" ? withHours(sheet, f.date, f.project, 0) : withDay(sheet, f.date, []))}
                >
                  <Icon name="remove" />
                  {m.remove}
                </QuietButton>
              )}
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}

/** The month: its hours in all, a bar for each day stacked by project (a press shows the day), and each project's hours
 * in words beside its colour, so no figure is told by colour alone. */
function MonthCard({
  t,
  lang,
  month,
  date,
  today,
  first,
  sheet,
  colour,
  nameOf,
  pick,
  toMonth,
}: {
  t: DesktopUi;
  lang: Lang;
  month: string;
  date: string;
  today: string;
  first: string;
  sheet: Sheet | null;
  colour: (project: string) => string;
  nameOf: (project: string) => string;
  pick: (date: string) => void;
  toMonth: (month: string) => void;
}) {
  const m = t.myHours;
  const id = useId();
  const days = monthDays(month);
  const total = sheetQuarters(sheet);
  const worked = sheet?.days.filter((d) => d.lines.length > 0).length ?? 0;
  const projects = byProject(sheet);
  const top = Math.max(48, ...days.map((d) => dayQuarters(dayOf(sheet, d))));
  const name = monthName(lang, month);
  return (
    <Panel aria-labelledby={id} className="month">
      <header className="flex items-center justify-between gap-2 px-4 pt-3.5">
        <QuietButton
          size="icon-sm"
          aria-label={m.previousMonth}
          disabled={addMonths(month, -1) < first}
          onClick={() => toMonth(addMonths(month, -1))}
        >
          <Icon name="back" />
        </QuietButton>
        <h2 id={id} className="m-0 font-semibold text-title">
          {capital(fill(m.month, { month: name }))}
        </h2>
        <QuietButton
          size="icon-sm"
          aria-label={m.nextMonth}
          disabled={addMonths(month, 1) > today.slice(0, 7)}
          onClick={() => toMonth(addMonths(month, 1))}
        >
          <Icon name="forward" />
        </QuietButton>
      </header>
      <div className="px-5 pt-3">
        <p className="m-0 font-semibold text-answer leading-none tracking-[-0.02em] tabular-nums">{hoursText(t, lang, total)}</p>
        <p className="m-0 mt-1.5 text-body text-ink-3 tabular-nums">
          {total === 0
            ? fill(m.monthNone, { month: name })
            : fill(worked === 1 ? m.monthSummaryOne : m.monthSummary, { hours: hoursText(t, lang, total), days: worked })}
        </p>
      </div>
      {/* The bars say what the words below and the week's strip say; a press on one is a shortcut for a pointer. */}
      <div className="month-bars mx-4 mt-3 flex h-[96px] items-end gap-[2px]" aria-hidden="true">
        {days.map((d) => {
          const day = dayOf(sheet, d);
          const ahead = d > today;
          return (
            <button
              key={d}
              type="button"
              tabIndex={-1}
              disabled={ahead}
              onClick={() => pick(d)}
              className={cn(
                "relative flex h-full min-w-0 flex-1 cursor-pointer flex-col-reverse gap-[2px] rounded-t-[4px] pb-0 disabled:cursor-default",
                weekday(d) === 0 && d !== days[0] && "ml-[5px]",
                // The day shown: the axis under it drawn thick in the accent, as a chosen tab is underlined. An outline the
                // bars' full height read as a day bigger than any, and a tinted column as a bar (the QC of 2026-12-20).
                d === date &&
                  "chosen after:absolute after:-inset-x-[1px] after:-bottom-[3px] after:h-[4px] after:rounded-full after:bg-[var(--accent)] forced-colors:after:bg-[CanvasText]",
              )}
              data-chosen={d === date || undefined}
            >
              {stacked(day?.lines).map((l) => (
                <span
                  key={l.project}
                  className={cn("w-full shrink-0 last:rounded-t-[4px]", colour(l.project))}
                  style={{ height: `${(quarters(l.hours) / top) * 100}%` }}
                />
              ))}
              {d === today ? <span className="absolute -bottom-[9px] left-1/2 size-[4px] -translate-x-1/2 rounded-full bg-ring" /> : null}
            </button>
          );
        })}
      </div>
      <div className="mx-4 h-px bg-line-strong" aria-hidden="true" />
      {projects.length > 0 ? (
        <ul className="m-0 grid list-none gap-1.5 px-5 pt-3.5 pb-4">
          {projects.map((p) => (
            <li key={p.project} className="flex items-center gap-2.5 text-body">
              <span className={cn("size-2.5 shrink-0 rounded-[4px]", colour(p.project))} aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate text-ink-2">
                {p.project} {nameOf(p.project)}
              </span>
              <span className="font-medium tabular-nums">{hoursText(t, lang, p.quarters)}</span>
            </li>
          ))}
        </ul>
      ) : (
        <div className="pb-4" />
      )}
    </Panel>
  );
}

/** Under the page while something isn't saved, or was just: how many days, Fortryd and Gem; or what the last save said. */
function SaveBar({
  t,
  lang,
  unsaved,
  status,
  canUndo,
  undo,
  save,
  reason,
}: {
  t: DesktopUi;
  lang: Lang;
  unsaved: number;
  status: Status | null;
  canUndo: boolean;
  undo: () => void;
  save: () => void;
  /** The office's reason for a correction (from Timer): asked for beside Gem. */
  reason?:
    | { readonly value: string; readonly set: (value: string) => void; readonly field: RefObject<HTMLInputElement | null> }
    | undefined;
}) {
  const m = t.myHours;
  const reasonId = useId();
  if (unsaved === 0 && status === null) return null;
  const text: ReactNode =
    status?.kind === "saving"
      ? m.saving
      : status?.kind === "waiting"
        ? status.kept
          ? m.waitingKept
          : m.waiting
        : status?.kind === "saved"
          ? fill(m.saved, { time: clock(lang, status.at) })
          : status?.kind === "note" || status?.kind === "error"
            ? status.text
            : unsaved === 1
              ? m.unsavedOne
              : fill(m.unsaved, { count: unsaved });
  return (
    <div
      className={cn(
        "save-bar liquid sticky bottom-[max(12px,env(safe-area-inset-bottom))] z-20 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border px-4 py-3 max-[620px]:gap-x-2 max-[620px]:px-3 max-[620px]:py-1.5",
        status?.kind === "error" && "border-[color-mix(in_srgb,var(--bad-fill)_45%,var(--line))]",
      )}
    >
      <p
        className={cn("m-0 min-w-[10ch] flex-1 text-body", status?.kind === "error" ? "text-bad" : "text-ink-2")}
        role={status?.kind === "error" ? "alert" : "status"}
      >
        {status?.kind === "saved" ? <Icon name="check" className="mr-1.5 inline align-[-3px] text-good" /> : null}
        {text}
      </p>
      {reason && unsaved > 0 ? (
        <label className="grid w-full gap-1 order-first" htmlFor={reasonId}>
          <span className={FIELD_LABEL}>{t.teamHours.reason}</span>
          <input
            ref={reason.field}
            id={reasonId}
            className={FIELD}
            maxLength={500}
            value={reason.value}
            onChange={(e) => reason.set(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") save();
            }}
          />
        </label>
      ) : null}
      {canUndo && unsaved > 0 ? (
        <QuietButton size="default" onClick={undo} disabled={status?.kind === "saving"}>
          <Icon name="undo" />
          <span className="max-[340px]:sr-only">{m.undo}</span>
        </QuietButton>
      ) : null}
      {unsaved > 0 ? (
        <Button type="button" className="min-w-[96px] max-[340px]:min-w-0" onClick={save} disabled={status?.kind === "saving"}>
          {m.save}
        </Button>
      ) : null}
    </div>
  );
}

/** All of the app a fitter is shown: Omnie and their organization, Mine timer, and a menu with the language, the look
 * and signing out. No sidebar, no other place: the portal refuses them anyway. */
export function FitterApp({
  t,
  lang,
  setLang,
  theme,
  setTheme,
  organization,
  orgId,
  waiting,
  person,
  demo,
}: {
  t: DesktopUi;
  lang: Lang;
  setLang: (lang: Lang) => void;
  theme: Theme;
  setTheme: (theme: Theme) => void;
  organization: string;
  orgId: string | null;
  waiting: boolean;
  person: { readonly id: string; readonly name: string };
  /** The demo: who it is seen as, chosen. */
  demo: ReactNode;
}) {
  const m = t.myHours;
  const installs = useInstall();
  const [failed, setFailed] = useState(false);
  const signOut = async () => {
    setFailed(false);
    // Signed out, nothing of theirs is left on the phone: with hours not sent yet, that is asked about first.
    const own = keptHours.get(keptAt(orgId, person.id, false));
    if (own && !(await askFirst({ text: m.signOutUnsent, action: m.signOut, cancel: t.portal.cancel }))) return;
    try {
      await (await import("../lib/web/portal.ts")).signOut();
    } catch (e) {
      // Signed out already is what was wanted.
      if (e !== "signed-out") {
        setFailed(true);
        return;
      }
    }
    await forgetHours(person.id);
    keptHours.clear();
    askWhileKept();
    window.location.assign("/");
  };
  return (
    <div className="fitter-app min-h-screen">
      <header className="sticky top-0 z-30 border-border border-b bg-[color-mix(in_srgb,var(--ground)_82%,transparent)] backdrop-blur-md">
        <div className="mx-auto flex max-w-[680px] items-center gap-3 px-4 py-2.5 pt-[max(10px,env(safe-area-inset-top))]">
          <Mark className="size-[26px]" />
          <span className="min-w-0 flex-1 truncate font-semibold text-title tracking-[-0.01em]">{organization}</span>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <QuietButton size="icon" aria-label={m.menu}>
                <Icon name="menu" />
              </QuietButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              <DropdownMenuLabel>{t.app.language}</DropdownMenuLabel>
              <DropdownMenuRadioGroup value={lang} onValueChange={(v) => setLang(v === "en" ? "en" : "da")}>
                <DropdownMenuRadioItem value="da">Dansk</DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="en">English</DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
              <DropdownMenuSeparator />
              <DropdownMenuLabel>{t.app.appearance}</DropdownMenuLabel>
              <DropdownMenuRadioGroup value={theme} onValueChange={(v) => setTheme(v === "dark" ? "dark" : "light")}>
                <DropdownMenuRadioItem value="light">{t.app.light}</DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="dark">{t.app.dark}</DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
              {installs ? (
                <>
                  <DropdownMenuSeparator />
                  {installs === "ask" ? (
                    <DropdownMenuItem onSelect={install}>
                      <Icon name="export" />
                      {t.install.omnie}
                    </DropdownMenuItem>
                  ) : (
                    <DropdownMenuLabel>
                      {t.install.title}
                      <span className="block font-normal text-ink-3 text-note">{t.install.byHand}</span>
                    </DropdownMenuLabel>
                  )}
                </>
              ) : null}
              <DropdownMenuSeparator />
              <DropdownMenuLabel className="truncate font-normal text-ink-3 text-note">
                {person.name} · {t.portal.roles.fitter}
              </DropdownMenuLabel>
              {demo ? null : <DropdownMenuItem onSelect={() => void signOut()}>{m.signOut}</DropdownMenuItem>}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>
      <main className="main mx-auto max-w-[680px] px-[18px] pt-4 pb-[max(40px,env(safe-area-inset-bottom))]">
        {demo ? (
          <p className="demo-banner m-0" role="note">
            {t.app.demoBanner}
            {demo}
          </p>
        ) : null}
        {failed ? (
          <p className="banner critical" role="alert">
            {t.portal.signOutFailed}
          </p>
        ) : null}
        <MyHoursView t={t} lang={lang} orgId={orgId} waiting={waiting} person={person} />
      </main>
    </div>
  );
}
