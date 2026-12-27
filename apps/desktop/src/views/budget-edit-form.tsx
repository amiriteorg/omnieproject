import { type DesktopUi, fill, formatAmount, formatDate, formatDateTime, formatMoney, type Lang } from "@omnie/localization";
import { type FormEvent, type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import { Confirm } from "../components/confirm.tsx";
import { FIELD, FIELD_LABEL, LINK } from "../components/page.tsx";
import { QuietButton } from "../components/panel.tsx";
import { Button } from "../components/ui/button.tsx";
import { errorText, TAG } from "../components.tsx";
import { Icon } from "../icons.tsx";
import { amountForInput, lineRef, noteText, orphanEdits, parseAmountInput, sheetFigure } from "../lib/adjust.ts";
import { unplacedLine } from "../lib/export.ts";
import type { BudgetEdit, CostLine, LineRef, Portfolio, ProjectId, SheetValue, UnplacedEdit } from "../lib/ipc.ts";
import { useUndoKey } from "../lib/undo-key.ts";
import { cn } from "../lib/utils.ts";

import { type BudgetEditing, sameEdit } from "./budget-edit.tsx";

// The cost table's editor and what is said about an edit (the owner's choice, "Edit budgets in Omnie"): the part of
// budget-edit.tsx that only a project's page and Indstillinger show, so it loads with them and not on the first screen.

/** The longest note (budget_edits.rs). */
const NOTE_CHARS = 200;

/** A line as the page names it: its number in the sheet, then its name. */
export function lineLabel(line: { readonly number: string | null; readonly name: string }): string {
  const name = line.name.trim();
  return line.number ? `${line.number} ${name}` : name;
}

/** The sheet's own figure in words for a sentence: the amount in kroner to the øre, or a blank cell. */
function sheetWords(t: DesktopUi, lang: Lang, sheet: string | null): string {
  return sheet === null ? t.adjust.blankCell : formatMoney(lang, sheet, "DKK");
}

/** An edited budget in a table cell: "Justeret i Omnie" before it, and the Budgetark's own figure under it, quiet. */
export function EditedAmount({ t, lang, value, sheet }: { t: DesktopUi; lang: Lang; value: SheetValue; sheet: SheetValue }) {
  const shown = (v: SheetValue) =>
    v.state === "amount" ? formatAmount(lang, v.amount).replace(/^-/, "−") : v.state === "blank" ? "–" : "?";
  return (
    // Where the work area is narrow, the tag stands over the figure rather than beside it, so the column stays narrow.
    <span className="edited-amount inline-grid justify-items-end gap-[3px]">
      <span className="@max-[820px]/work:flex @max-[820px]/work:flex-col @max-[820px]/work:items-end @max-[820px]/work:gap-[3px]">
        <span
          className={cn(
            TAG,
            "@max-[820px]/work:mr-0 @max-[820px]/work:inline-block @max-[820px]/work:max-w-[6em] @max-[820px]/work:whitespace-normal @max-[820px]/work:text-center",
          )}
        >
          {t.adjust.tag}
        </span>
        {/* A no-break space: WebKit (the Mac app's webview) drops a plain one alone in a hidden span, and its text ran
            the tag into the figure ("Justeret i Omnie250.000"). */}
        <span className="sr-only">{"\u00a0"}</span>
        {shown(value)}
      </span>
      <span className="edited-sheet font-normal text-note text-ink-3 @max-[820px]/work:max-w-[6em] @max-[820px]/work:whitespace-normal">
        {fill(t.adjust.sheet, { amount: shown(sheet) })}
      </span>
    </span>
  );
}

/** Under an edited line's name: when it was edited and its note; where the sheet has changed since, that, in amber with
 * its icon. */
export function EditedNote({ t, lang, line }: { t: DesktopUi; lang: Lang; line: CostLine }) {
  if (!line.edit) return null;
  const { edit, changed } = line.edit;
  return (
    <span className="edited-note mt-[3px] grid gap-[2px] text-note text-ink-3">
      <span>
        {fill(t.adjust.madeAt, { when: formatDateTime(lang, edit.at) })}
        {edit.note ? ` · ${edit.note}` : ""}
      </span>
      {changed ? (
        <span className="edited-changed inline-flex items-center gap-[6px] text-warn">
          <Icon name="attention" size={14} />
          {t.adjust.changed}
        </span>
      ) : null}
    </span>
  );
}

/**
 * The editor under a line of the cost table: the revised budget, typed in the language's own way, and a note; Gem or
 * Annullér (Escape too), and Fjern justering, asked first, where the line has an edit. Where the sheet has changed since,
 * what it said then and now, and Behold justering. `close` gets whether something changed; the focus goes back to the
 * line's Justér button from there.
 */
export function EditForm({
  t,
  lang,
  who,
  line,
  editing,
  colSpan,
  close,
  first = "amount",
}: {
  t: DesktopUi;
  lang: Lang;
  /** The project as its Budgetark names it now. */
  who: ProjectId;
  line: CostLine;
  editing: BudgetEditing;
  colSpan: number;
  close: () => void;
  /** The field the cursor is put in: what was pressed for. */
  first?: "amount" | "note";
}) {
  const project = who.project;
  const own = sheetFigure(line) ?? null;
  const current = line.edit?.edit ?? null;
  const [amount, setAmount] = useState(() =>
    current ? amountForInput(current.amount, lang) : own === null ? "" : amountForInput(own, lang),
  );
  const [note, setNote] = useState(current?.note ?? "");
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const words = useRef<HTMLInputElement>(null);
  const id = useId();
  const label = lineLabel(line);
  useEffect(() => {
    const at = first === "note" ? words.current : input.current;
    at?.focus();
    at?.select();
  }, [first]);
  // The office's may be read again while this is open: a colleague's change of the line is said before anything is put over it.
  const [opened, setOpened] = useState(current);
  const run = async (action: () => Promise<string | null>) => {
    if (editing.shared && !sameEdit(opened, current)) {
      setOpened(current);
      setProblem(errorText(t, "shared-changed"));
      return;
    }
    setBusy(true);
    const failed = await action();
    setBusy(false);
    if (failed) setProblem(errorText(t, failed));
    else close();
  };
  const save = (e: FormEvent) => {
    e.preventDefault();
    const parsed = parseAmountInput(amount, lang);
    if (!parsed.ok) {
      setProblem(t.adjust.problems[parsed.problem]);
      input.current?.focus();
      return;
    }
    void run(() => editing.set(who, lineRef(line), parsed.amount, noteText(note, NOTE_CHARS), own, label));
  };
  // Escape cancels, from anywhere in the form; not from the dialog asking about a removal, which is over it (a portal,
  // whose keys still pass through here) and closes itself.
  const key = (e: KeyboardEvent<HTMLFormElement>) => {
    if (e.key !== "Escape" || !e.currentTarget.contains(e.target as Node)) return;
    e.preventDefault();
    e.stopPropagation();
    close();
  };
  return (
    <tr className="cost-edit">
      <td colSpan={colSpan} className="border-border border-t bg-surface-2 px-4 py-4 whitespace-normal @max-[820px]/work:px-[10px]">
        {/* As wide as the panel shows, at most 760px, and held at its left edge: where the table scrolls inside a narrow
            panel, the editor stays in view whole rather than scroll away with the columns. */}
        <form
          className="edit-form sticky left-4 grid w-[min(760px,calc(100cqw-34px))] gap-3 @max-[820px]/work:left-[10px] @max-[820px]/work:w-[calc(100cqw-22px)]"
          aria-labelledby={`${id}-title`}
          noValidate
          onSubmit={save}
          onKeyDown={key}
        >
          <div className="grid gap-1">
            <p id={`${id}-title`} className="m-0 font-semibold text-body text-ink">
              {fill(t.adjust.title, { line: label })}
            </p>
            <p className="m-0 text-body text-ink-3">
              {own === null
                ? editing.shared
                  ? t.adjust.introBlankShared
                  : t.adjust.introBlank
                : fill(editing.shared ? t.adjust.introShared : t.adjust.intro, { sheet: formatMoney(lang, own, "DKK") })}
            </p>
            {line.edit?.changed && current ? (
              <p className="edit-changed m-0 inline-flex items-start gap-[6px] text-body text-warn">
                <Icon name="attention" size={15} className="mt-[2px]" />
                <span>
                  {t.adjust.changed}.{" "}
                  {fill(t.adjust.changedDetail, { was: sheetWords(t, lang, current.sheet), now: sheetWords(t, lang, own) })}
                </span>
              </p>
            ) : null}
          </div>
          <div className="flex flex-wrap items-start gap-4">
            <label className="grid w-[220px] gap-1.5">
              <span className={FIELD_LABEL}>{t.adjust.amount}</span>
              <input
                ref={input}
                className={cn(FIELD, "edit-amount text-right tabular-nums")}
                inputMode="decimal"
                autoComplete="off"
                spellCheck={false}
                value={amount}
                onChange={(e) => {
                  setAmount(e.target.value);
                  setProblem(null);
                }}
                aria-invalid={problem !== null}
                aria-describedby={problem ? `${id}-hint ${id}-problem` : `${id}-hint`}
              />
              <span id={`${id}-hint`} className="text-note text-ink-3">
                {t.adjust.amountHint}
              </span>
            </label>
            <label className="grid min-w-[220px] max-w-[420px] flex-1 gap-1.5">
              <span className={FIELD_LABEL}>{t.adjust.note}</span>
              <input
                ref={words}
                className={cn(FIELD, "edit-note")}
                maxLength={NOTE_CHARS}
                autoComplete="off"
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </label>
          </div>
          {problem ? (
            <p id={`${id}-problem`} className="banner critical m-0" role="alert">
              {problem}
            </p>
          ) : null}
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" size="sm" disabled={busy}>
              {t.adjust.save}
            </Button>
            <QuietButton onClick={close} disabled={busy}>
              {t.adjust.cancel}
            </QuietButton>
            {current && line.edit?.changed ? (
              <QuietButton
                disabled={busy}
                onClick={() => void run(() => editing.set(who, lineRef(line), current.amount, current.note, own, label, "kept"))}
              >
                {t.adjust.keep}
              </QuietButton>
            ) : null}
            {current ? (
              <Confirm
                trigger={<QuietButton disabled={busy}>{t.adjust.remove}</QuietButton>}
                title={t.adjust.removeTitle}
                body={
                  own === null
                    ? fill(t.adjust.removeBodyBlank, { line: label })
                    : fill(t.adjust.removeBody, { line: label, sheet: formatMoney(lang, own, "DKK") })
                }
                action={t.adjust.remove}
                cancel={t.confirm.cancel}
                onConfirm={() => void run(() => editing.remove(project, lineRef(line), label))}
              />
            ) : null}
          </div>
        </form>
      </td>
    </tr>
  );
}

/** What the last change did, said where it was made, with Fortryd until it is undone. A live region, there from the
 * start, so each change is announced. */
export function EditStatus({
  t,
  lang,
  project,
  editing,
  undone,
}: {
  t: DesktopUi;
  lang: Lang;
  project: string;
  editing: BudgetEditing;
  /** After Fortryd, the focus goes to the line's own button, as its message's button goes. */
  undone: (line: LineRef) => void;
}) {
  const [problem, setProblem] = useState<string | null>(null);
  const last = editing.last?.project === project ? editing.last : null;
  const back = () =>
    void editing.undo().then((failed) => {
      setProblem(failed);
      if (!failed && last) undone(last.line);
    });
  // By ⌘Z too, as in a sheet: the line that says it may be far above the cell written in (the audit of 2026-12-26).
  useUndoKey(back, last !== null && last.said !== "undone");
  // The office's: who changed a budget of the project's last, and the day, until something is changed here.
  const by = last ? undefined : editing.by[project];
  return (
    <>
      {by?.name ? (
        <p className="edits-by m-0 px-5 pb-1 text-note text-ink-3">
          {fill(t.adjust.lastBy, { date: formatDate(lang, by.at.slice(0, 10)), name: by.name })}
        </p>
      ) : null}
      <div role="status" className="edit-status px-5 empty:hidden">
        {last ? (
          <p className="m-0 flex flex-wrap items-baseline gap-x-2 rounded-md border border-border bg-surface-2 px-3 py-2 text-body text-ink-2">
            <span>{fill(t.adjust[last.said], { line: last.label })}</span>
            {last.said === "undone" ? null : (
              <button type="button" className={LINK} onClick={back}>
                {t.adjust.undo}
              </button>
            )}
          </p>
        ) : null}
        {problem ? <p className="banner critical m-0 mt-2">{errorText(t, problem)}</p> : null}
      </div>
    </>
  );
}

/** Edits the sheet no longer has a place for: kept until the person removes them, each saying why it isn't used. */
export function UnplacedEdits({
  t,
  lang,
  who,
  unplaced,
  editing,
}: {
  t: DesktopUi;
  lang: Lang;
  /** The project as its Budgetark names it now. */
  who: ProjectId;
  unplaced: readonly UnplacedEdit[];
  editing: BudgetEditing | undefined;
}) {
  const project = who.project;
  const [problem, setProblem] = useState<string | null>(null);
  if (unplaced.length === 0) return null;
  return (
    <section className="unplaced-edits banner warning mx-5 mt-1 mb-3 grid gap-2" aria-label={t.adjust.unplacedTitle}>
      <p className="m-0 inline-flex items-center gap-[6px] font-medium">
        <Icon name="attention" size={15} />
        {t.adjust.unplacedTitle}
      </p>
      <ul className="m-0 grid list-none gap-2 p-0">
        {unplaced.map((u) => {
          const { edit, why, keep } = u;
          const label = lineLabel(edit.line);
          const said = unplacedLine(t, lang, u, `${who.project} ${who.projectName}`.trim());
          return (
            <li
              key={`${edit.line.number ?? ""}\u0000${edit.line.name}`}
              className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1"
            >
              <span>{said}</span>
              {editing && !editing.problem && editing.may ? (
                <span className="flex flex-wrap gap-2">
                  {/* Another project's edit, on a line this sheet has: kept for this project, and used from then on. */}
                  {why === "other-project" && keep !== undefined ? (
                    <QuietButton
                      onClick={() => void editing.set(who, edit.line, edit.amount, edit.note, keep, label, "kept").then(setProblem)}
                    >
                      {t.adjust.keep}
                    </QuietButton>
                  ) : null}
                  <Confirm
                    trigger={<QuietButton>{t.adjust.remove}</QuietButton>}
                    title={t.adjust.removeTitle}
                    body={fill(t.adjust.removeUnplacedBody, { line: label })}
                    action={t.adjust.remove}
                    cancel={t.confirm.cancel}
                    onConfirm={() => void editing.remove(project, edit.line, label).then(setProblem)}
                  />
                </span>
              ) : null}
            </li>
          );
        })}
      </ul>
      {problem ? <p className="m-0">{errorText(t, problem)}</p> : null}
    </section>
  );
}

/** Indstillinger → Budgetark: edits for projects no Budgetark in the list has now, by project, each with what it holds
 * and "Fjern justeringerne", asked first. Nothing while the list isn't read (it can't be told then), or none is left. */
export function OrphanEdits({
  t,
  lang,
  portfolio,
  editing,
}: {
  t: DesktopUi;
  lang: Lang;
  /** The list as read, with its files' problems: null until it is. */
  portfolio: Pick<Portfolio, "projects" | "files" | "budgetFolder"> | null;
  editing: BudgetEditing;
}) {
  const [said, setSaid] = useState<string | null>(null);
  const orphans = orphanEdits(editing.edits, portfolio);
  if (!orphans || (orphans.length === 0 && said === null)) return null;
  const remove = async (project: string, label: string, edits: readonly BudgetEdit[]) => {
    for (const e of edits) {
      const failed = await editing.remove(project, e.line, lineLabel(e.line));
      if (failed) {
        setSaid(errorText(t, failed));
        return;
      }
    }
    setSaid(fill(t.adjust.orphansRemoved, { project: label }));
  };
  return (
    <section
      className="orphan-edits grid gap-2 rounded-lg border border-border bg-surface-2/50 px-3.5 py-3 text-body"
      aria-labelledby="orphan-edits-title"
    >
      {orphans.length > 0 ? (
        <>
          <h3 id="orphan-edits-title" className="m-0 inline-flex items-center gap-[6px] font-medium text-body text-ink">
            <Icon name="attention" size={15} className="text-warn" />
            {t.adjust.orphansTitle}
          </h3>
          <p className="m-0 max-w-[68ch] text-ink-3">{editing.shared ? t.adjust.orphansIntroShared : t.adjust.orphansIntro}</p>
          <ul className="m-0 grid list-none gap-2 p-0">
            {orphans.map(({ project, projectName, edits, certain, unreadable }) => {
              const label = projectName ? `${project} ${projectName}` : project;
              const lines = edits.length === 1 ? t.adjust.orphanLinesOne : fill(t.adjust.orphanLines, { count: edits.length });
              return (
                <li key={project} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
                  <span>
                    <span className="font-medium text-ink">{label}</span>
                    <span className="text-ink-2">
                      {" · "}
                      {lines}
                      {": "}
                      {edits.map((e) => `${lineLabel(e.line)} (${formatMoney(lang, e.amount, "DKK")})`).join(", ")}
                    </span>
                    {/* Whether the project is known to be gone: only then can its edits be removed from here. */}
                    <span className="orphan-why block text-ink-3">
                      {certain
                        ? t.adjust.orphanGone
                        : unreadable
                          ? fill(t.adjust.orphanFileUnreadable, { file: unreadable })
                          : t.adjust.orphanUnknown}
                    </span>
                  </span>
                  {editing.problem || !editing.may || !certain ? null : (
                    <Confirm
                      trigger={<QuietButton>{t.adjust.orphanRemove}</QuietButton>}
                      title={fill(t.adjust.orphanRemoveTitle, { project: label })}
                      body={fill(editing.shared ? t.adjust.orphanRemoveBodyShared : t.adjust.orphanRemoveBody, { project: label, lines })}
                      action={t.adjust.orphanRemove}
                      cancel={t.confirm.cancel}
                      onConfirm={() => void remove(project, label, edits)}
                    />
                  )}
                </li>
              );
            })}
          </ul>
        </>
      ) : null}
      <p role="status" className="orphan-status m-0 text-ink-2 empty:hidden">
        {said}
      </p>
    </section>
  );
}
