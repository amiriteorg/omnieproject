import { type DesktopUi, fill, formatMoney, formatMonth, type Lang } from "@omnie/localization";
import { type FormEvent, type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import { Confirm } from "../components/confirm.tsx";
import { FIELD, FIELD_LABEL, LINK, SELECT } from "../components/page.tsx";
import { Panel, PanelHead, QuietButton } from "../components/panel.tsx";
import { Button } from "../components/ui/button.tsx";
import { errorText, Money } from "../components.tsx";
import { Icon } from "../icons.tsx";
import { amountForInput, noteText } from "../lib/adjust.ts";
import { changedBy } from "../lib/changed-by.ts";
import {
  type AmountProblem,
  commitmentsTotal,
  earlierKeys,
  invoicePassed,
  lineChoices,
  lineFound,
  lineKey,
  monthChoices,
  moveCommitments,
  moveState,
  newCommitmentId,
  orphanCommitments,
  parseCommitmentAmount,
} from "../lib/commitments.ts";
import type { Commitment, Portfolio, ProjectRow } from "../lib/ipc.ts";
import { holdsUnsaved } from "../lib/unsaved.ts";
import { cn } from "../lib/utils.ts";
import { lineLabel } from "./budget-edit-form.tsx";
import type { Committing } from "./commitments.tsx";

// Disponeret on a project's page (commitments.rs): what has been ordered and not yet invoiced, each with what and from
// whom, its amount, and, if given, its cost line and the month it is expected to be invoiced; their total; and a form to
// add one or change one. Removing one is asked first. Kept on this computer only and never sent anywhere; the project's
// forecast counts them (lib/forecast.ts). It loads with the project's page; the app's hook is views/commitments.tsx.

/** The longest description (commitments.rs). */
const DESCRIPTION_CHARS = 200;

/** A money amount with the minus sign amounts have (U+2212), not a hyphen. */
const moneyText = (lang: Lang, amount: string) => formatMoney(lang, amount, "DKK").replace(/^-/, "−");

/** What saving the one being changed answers where another window has removed it since: nothing is saved (the review of #47). */
const GONE = "commitment-gone";

/** The one action for commitments kept under a project's earlier key (`from`): move them to its key now (`to`), or, where a
 * move whose second save failed has copied them already (`moveState`), take them from the earlier key, which is all that is
 * left. `done` gets what to say, and whether it went through. */
function RenumberedAction({
  t,
  committing,
  from,
  to,
  done,
}: {
  t: DesktopUi;
  committing: Committing;
  from: string;
  to: string;
  done: (said: string, ok: boolean) => void;
}) {
  const count = committing.projects[from]?.length ?? 0;
  const before = from.slice(5);
  const now = to.slice(5);
  const label =
    moveState(committing.projects, from, to) === "copied"
      ? fill(count === 1 ? t.commitments.removeOldOne : t.commitments.removeOld, { before })
      : fill(count === 1 ? t.commitments.moveToOne : t.commitments.moveTo, { now });
  return (
    <QuietButton
      className="commitments-move"
      disabled={committing.busy}
      onClick={() =>
        void moveCommitments(committing, from, to).then((code) =>
          done(
            code ? errorText(t, code) : fill(count === 1 ? t.commitments.movedOne : t.commitments.moved, { before, now }),
            code === null,
          ),
        )
      }
    >
      {label}
    </QuietButton>
  );
}

/** Gives an element the focus, focusable for it where it isn't (a heading, a line), and only while it has it. */
function focusOn(element: HTMLElement | null) {
  if (!element) return;
  if (!element.hasAttribute("tabindex")) {
    element.setAttribute("tabindex", "-1");
    element.addEventListener("blur", () => element.removeAttribute("tabindex"), { once: true });
  }
  element.focus();
}

/** What the form holds: the one being changed (null for a new one), and its fields as typed. */
interface Draft {
  readonly id: string | null;
  readonly description: string;
  readonly amount: string;
  /** The line's key (lib/commitments.ts lineKey), or "" for none. */
  readonly line: string;
  /** "YYYY-MM", or "" for none. */
  readonly month: string;
}

type Refusal = "no-description" | AmountProblem;

/** One begun and not saved, by its project: kept in this page's memory while its page is left for another, as an invoice being
 * written is (the audit of 2026-12-26). */
const begun = new Map<string, Draft>();
holdsUnsaved(() => begun.size > 0);

export function CommitmentsPanel({ t, lang, row, committing }: { t: DesktopUi; lang: Lang; row: ProjectRow; committing: Committing }) {
  const id = useId();
  const list = committing.projects[row.key] ?? [];
  const total = commitmentsTotal(list);
  const lines = lineChoices(row.plan);
  const [draft, setDraft] = useState<Draft | null>(begun.get(row.key) ?? null);
  const [said, setSaid] = useState<string | null>(null);
  // The one just removed and where it was, while what was said of it is shown: Fortryd puts it back there (the audit of
  // 2026-12-21, money 12: removing asked first, and had no way back).
  const [removed, setRemoved] = useState<{ readonly item: Commitment; readonly at: number } | null>(null);
  const say = (text: string | null, gone: { readonly item: Commitment; readonly at: number } | null = null) => {
    setSaid(text);
    setRemoved(gone);
  };
  const addButton = useRef<HTMLButtonElement>(null);
  // Once the form closes, the focus goes to the panel's Tilføj, there again then: the button that opened the form may be gone.
  const refocus = useRef(false);
  useEffect(() => {
    if (draft !== null || !refocus.current) return;
    refocus.current = false;
    addButton.current?.focus();
  }, [draft]);
  const unreadable = committing.problem !== null;
  const { may } = committing;
  // After a move, the notice with its button is gone, and after a removal the line with its: the focus goes to the panel's
  // Tilføj, or its heading where that isn't there (the fourth review of #47; for a removal, the audit of 2026-12-21, money
  // 4), once the panel shows the commitments as they are now.
  const [moved, setMoved] = useState(0);
  useEffect(() => {
    if (moved > 0) focusOn(addButton.current ?? document.getElementById("commitments-title"));
  }, [moved]);

  /** Saves the project's list as it is to be; answers the error code, or null. */
  const save = async (next: readonly Commitment[], done: string): Promise<string | null> => {
    const code = await committing.save(row.key, next);
    if (!code) say(done);
    return code;
  };

  return (
    <Panel className="commitments-panel mt-4" aria-labelledby="commitments-title">
      <PanelHead
        id="commitments-title"
        title={t.commitments.title}
        info={t.commitments.intro}
        kept={committing.shared ? t.app.keptShared : t.app.keptHere}
        shared={committing.shared}
        description={list.length > 0 ? changedBy(t, lang, committing.by[row.key]) : undefined}
        says={list.length > 0 && total !== null ? <Money lang={lang} amount={total} /> : undefined}
        actions={
          unreadable || !may || !committing.ready || draft ? undefined : (
            <QuietButton
              ref={addButton}
              className="commitment-add"
              onClick={() => {
                say(null);
                setDraft({ id: null, description: "", amount: "", line: "", month: "" });
              }}
            >
              {t.commitments.add}
            </QuietButton>
          )
        }
      />
      {unreadable ? (
        <p className="banner warning m-0 mx-5 mt-3 mb-4" role="status">
          {errorText(t, committing.problem ?? "commitments-unreadable")}
        </p>
      ) : (
        <>
          {earlierKeys(committing.projects, row.key).map((before) => {
            const kept = committing.projects[before] ?? [];
            const sum = commitmentsTotal(kept);
            const amount = sum === null ? "–" : moneyText(lang, sum);
            const number = before.slice(5);
            return (
              <div key={before} className="commitments-renumbered banner warning mx-5 mt-3 grid gap-2" role="status">
                <p className="m-0">
                  {moveState(committing.projects, before, row.key) === "copied"
                    ? fill(kept.length === 1 ? t.commitments.renumberedCopiedOne : t.commitments.renumberedCopied, {
                        before: number,
                        now: row.key.slice(5),
                      })
                    : fill(kept.length === 1 ? t.commitments.renumberedNoticeOne : t.commitments.renumberedNotice, {
                        count: kept.length,
                        amount,
                        before: number,
                      })}
                </p>
                <ul className="m-0 grid list-none gap-[2px] p-0 pl-3">
                  {kept.map((c) => (
                    <li key={c.id}>
                      {c.description} · {moneyText(lang, c.amount)}
                    </li>
                  ))}
                </ul>
                <span>
                  <RenumberedAction
                    t={t}
                    committing={committing}
                    from={before}
                    to={row.key}
                    done={(text, ok) => {
                      say(text);
                      if (ok) setMoved((n) => n + 1);
                    }}
                  />
                </span>
              </div>
            );
          })}
          {list.length === 0 ? (
            committing.ready && !draft ? (
              <p className="commitments-none m-0 mt-3 px-5 text-body text-ink-3">{t.commitments.none}</p>
            ) : null
          ) : (
            <ul className="commitments-list m-0 mt-[10px] grid list-none grid-cols-[minmax(0,1fr)_auto_auto] gap-x-5 p-0 px-5 @max-[620px]/work:grid-cols-[minmax(0,1fr)_auto]">
              {list.map((c) => (
                <li
                  key={c.id}
                  className="commitment-row col-span-full grid grid-cols-subgrid items-baseline border-border border-t py-[8px] text-body first:border-t-0"
                >
                  <span className="commitment-text grid gap-[2px] [overflow-wrap:anywhere]">
                    <span className="commitment-description text-ink">{c.description}</span>
                    {c.line || c.month ? (
                      <span className="commitment-meta text-note text-ink-3">
                        {[
                          c.line ? `${t.commitments.columns.line}: ${lineLabel(c.line)}` : null,
                          c.month ? `${t.commitments.columns.month}: ${formatMonth(lang, c.month)}` : null,
                        ]
                          .filter((part) => part !== null)
                          .join(" · ")}
                      </span>
                    ) : null}
                    {/* A line the sheet no longer has exactly once: the forecast adds the amount in full on top, and says so. */}
                    {c.line && !lineFound(row.plan, c.line) ? (
                      <span className="commitment-line-gone inline-flex items-start gap-[6px] text-note text-warn">
                        <Icon name="attention" size={14} className="mt-[2px] shrink-0" />
                        {t.commitments.lineGone}
                      </span>
                    ) : null}
                    {/* Its month has passed: the invoice may be booked, and then it counts twice until it is removed. */}
                    {invoicePassed(c.month, new Date()) && c.month ? (
                      <span className="commitment-overdue inline-flex items-start gap-[6px] text-note text-warn">
                        <Icon name="attention" size={14} className="mt-[2px] shrink-0" />
                        {fill(t.commitments.overdue, { month: formatMonth(lang, c.month) })}
                      </span>
                    ) : null}
                  </span>
                  <span className="commitment-amount whitespace-nowrap text-right tabular-nums">{moneyText(lang, c.amount)}</span>
                  <span
                    hidden={!may}
                    className="commitment-actions flex [&[hidden]]:hidden flex-wrap justify-end gap-2 @max-[620px]/work:col-span-full @max-[620px]/work:justify-start"
                  >
                    <QuietButton
                      aria-label={fill(t.commitments.editNamed, { description: c.description })}
                      disabled={committing.busy || draft !== null}
                      onClick={() => {
                        say(null);
                        setDraft({
                          id: c.id,
                          description: c.description,
                          amount: amountForInput(c.amount, lang),
                          line: c.line ? lineKey(c.line) : "",
                          month: c.month ?? "",
                        });
                      }}
                    >
                      {t.commitments.edit}
                    </QuietButton>
                    {/* Removed at once, said, with Fortryd beside it: no question first. */}
                    <QuietButton
                      aria-label={fill(t.commitments.removeNamed, { description: c.description })}
                      disabled={committing.busy || draft !== null}
                      onClick={() => {
                        const at = list.findIndex((other) => other.id === c.id);
                        void save(
                          list.filter((other) => other.id !== c.id),
                          fill(t.commitments.removed, { description: c.description }),
                        ).then((code) => {
                          if (code) say(errorText(t, code));
                          else {
                            setRemoved({ item: c, at });
                            setMoved((n) => n + 1);
                          }
                        });
                      }}
                    >
                      {t.commitments.remove}
                    </QuietButton>
                  </span>
                </li>
              ))}
              {/* In the amounts' own column, as a sum is. */}
              <li className="commitments-total col-span-full mt-[6px] grid grid-cols-subgrid border-line-strong border-t pt-[8px] pb-[14px] font-semibold text-body tabular-nums">
                <span>{t.commitments.total}</span>
                <span className="text-right">{total === null ? "–" : moneyText(lang, total)}</span>
              </li>
            </ul>
          )}
          {draft ? (
            <CommitmentForm
              t={t}
              lang={lang}
              id={id}
              draft={draft}
              lines={lines}
              busy={committing.busy}
              keep={(now) => {
                if (now) begun.set(row.key, now);
                else begun.delete(row.key);
              }}
              close={() => {
                begun.delete(row.key);
                refocus.current = true;
                setDraft(null);
              }}
              submit={(made) => {
                // The one being changed was removed in another window (and read again since): nothing is saved, and the form,
                // with what was written, becomes a new one, to be saved as such if the person wants it.
                if (draft.id !== null && !list.some((c) => c.id === draft.id)) {
                  setDraft({ ...draft, id: null });
                  return Promise.resolve(GONE);
                }
                const next = draft.id === null ? [...list, made] : list.map((c) => (c.id === draft.id ? made : c));
                return save(next, fill(t.commitments.saved, { description: made.description }));
              }}
            />
          ) : null}
          <div role="status" className="commitments-status px-5 pb-4 empty:hidden">
            {said ? (
              <p className="m-0 mt-2 rounded-md border border-border bg-surface-2 px-3 py-2 text-body text-ink-2">
                {said}
                {removed ? (
                  <>
                    {" "}
                    <button
                      type="button"
                      className={cn(LINK, "commitment-undo")}
                      disabled={committing.busy}
                      onClick={() => {
                        // Back where it was, in the list as it is now; already back (another window), nothing is saved.
                        const now = committing.projects[row.key] ?? [];
                        const { item, at } = removed;
                        if (now.some((other) => other.id === item.id)) return say(null);
                        void save(
                          [...now.slice(0, at), item, ...now.slice(at)],
                          fill(t.commitments.undone, { description: item.description }),
                        ).then((code) => {
                          if (code) say(errorText(t, code));
                          else setMoved((n) => n + 1);
                        });
                      }}
                    >
                      {t.commitments.undo}
                    </button>
                  </>
                ) : null}
              </p>
            ) : null}
          </div>
        </>
      )}
    </Panel>
  );
}

/** The form to add a commitment or change one: what and from whom, the amount in the language's own way, the cost line
 * and the month, each labelled; Gem or Annullér (Escape too). What is wrong is said in words beside the field. */
function CommitmentForm({
  t,
  lang,
  id,
  draft,
  lines,
  busy,
  keep,
  close,
  submit,
}: {
  t: DesktopUi;
  lang: Lang;
  id: string;
  draft: Draft;
  lines: ReturnType<typeof lineChoices>;
  busy: boolean;
  /** What is written so far, or null while nothing is. */
  keep: (now: Draft | null) => void;
  close: () => void;
  /** Saves it; answers the error code it failed with, or null. */
  submit: (made: Commitment) => Promise<string | null>;
}) {
  const [description, setDescription] = useState(draft.description);
  const [amount, setAmount] = useState(draft.amount);
  const [line, setLine] = useState(draft.line);
  const [month, setMonth] = useState(draft.month);
  const keeps = useRef(keep);
  keeps.current = keep;
  useEffect(() => {
    keeps.current(description.trim() === "" && amount.trim() === "" ? null : { id: draft.id, description, amount, line, month });
  }, [draft.id, description, amount, line, month]);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const first = useRef<HTMLInputElement>(null);
  const amountField = useRef<HTMLInputElement>(null);
  useEffect(() => {
    first.current?.focus();
  }, []);
  // The line kept on one the sheet no longer has: still offered, so a change to the rest doesn't take it away unseen.
  const kept = draft.line && !lines.some((l) => lineKey(l) === draft.line) ? draft.line : null;
  const months = monthChoices(new Date(), draft.month || null);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setFailed(null);
    const text = noteText(description, DESCRIPTION_CHARS);
    if (text === "") {
      setRefusal("no-description");
      first.current?.focus();
      return;
    }
    const parsed = parseCommitmentAmount(amount, lang);
    if (!parsed.ok) {
      setRefusal(parsed.problem);
      amountField.current?.focus();
      return;
    }
    setRefusal(null);
    const [number = "", name = ""] = line ? line.split("\u0000") : [];
    const made: Commitment = {
      id: draft.id ?? newCommitmentId(),
      description: text,
      amount: parsed.amount,
      line: line ? { number: number === "" ? null : number, name } : null,
      month: month || null,
    };
    const code = await submit(made);
    if (code) setFailed(code === GONE ? t.commitments.gone : errorText(t, code));
    else close();
  };
  // Escape cancels, from anywhere in the form.
  const key = (e: KeyboardEvent<HTMLFormElement>) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    close();
  };
  const onDescription = refusal === "no-description";
  const onAmount = refusal !== null && !onDescription;
  const problemId = `${id}-problem`;
  return (
    <form
      className="commitment-form mx-5 mt-3 mb-1 grid gap-3 rounded-lg border border-border bg-surface-2 px-4 py-4"
      aria-labelledby={`${id}-form-title`}
      noValidate
      onSubmit={(e) => void save(e)}
      onKeyDown={key}
    >
      <p id={`${id}-form-title`} className="m-0 font-semibold text-body text-ink">
        {draft.id === null ? t.commitments.addTitle : t.commitments.editTitle}
      </p>
      <div className="flex flex-wrap items-start gap-4">
        <label className="grid min-w-[240px] max-w-[460px] flex-1 gap-1.5">
          <span className={FIELD_LABEL}>{t.commitments.description}</span>
          <input
            ref={first}
            className={cn(FIELD, "commitment-description-field")}
            maxLength={DESCRIPTION_CHARS}
            autoComplete="off"
            value={description}
            onChange={(e) => {
              setDescription(e.target.value);
              if (onDescription) setRefusal(null);
            }}
            aria-invalid={onDescription}
            aria-describedby={onDescription ? problemId : undefined}
          />
        </label>
        <label className="grid w-[200px] gap-1.5">
          <span className={FIELD_LABEL}>{t.commitments.amount}</span>
          <input
            ref={amountField}
            className={cn(FIELD, "commitment-amount-field text-right tabular-nums")}
            inputMode="decimal"
            autoComplete="off"
            spellCheck={false}
            value={amount}
            onChange={(e) => {
              setAmount(e.target.value);
              if (onAmount) setRefusal(null);
            }}
            aria-invalid={onAmount}
            aria-describedby={onAmount ? `${id}-amount-hint ${problemId}` : `${id}-amount-hint`}
          />
          <span id={`${id}-amount-hint`} className="text-note text-ink-3">
            {t.commitments.amountHint}
          </span>
        </label>
      </div>
      <div className="flex flex-wrap items-start gap-4">
        <label className="grid min-w-[240px] max-w-[460px] flex-1 gap-1.5">
          <span className={FIELD_LABEL}>{t.commitments.line}</span>
          <select
            className={cn(SELECT, "commitment-line-field")}
            value={line}
            onChange={(e) => setLine(e.target.value)}
            aria-describedby={`${id}-line-hint`}
          >
            <option value="">{t.commitments.noLine}</option>
            {lines.map((l) => (
              <option key={lineKey(l)} value={lineKey(l)}>
                {lineLabel(l)}
              </option>
            ))}
            {kept ? (
              <option value={kept}>{lineLabel({ number: kept.split("\u0000")[0] || null, name: kept.split("\u0000")[1] ?? "" })}</option>
            ) : null}
          </select>
          <span id={`${id}-line-hint`} className="text-note text-ink-3">
            {t.commitments.lineHint}
          </span>
        </label>
        <label className="grid w-[200px] gap-1.5">
          <span className={FIELD_LABEL}>{t.commitments.month}</span>
          <select className={cn(SELECT, "commitment-month-field")} value={month} onChange={(e) => setMonth(e.target.value)}>
            <option value="">{t.commitments.noMonth}</option>
            {months.map((m) => (
              <option key={m} value={m}>
                {formatMonth(lang, m)}
              </option>
            ))}
          </select>
        </label>
      </div>
      {refusal || failed ? (
        <p id={problemId} className="commitment-problem banner critical m-0" role="alert">
          {refusal ? t.commitments.problems[refusal] : failed}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" size="sm" className="commitment-save" disabled={busy}>
          {t.commitments.save}
        </Button>
        <QuietButton onClick={close} disabled={busy}>
          {t.commitments.cancel}
        </QuietButton>
      </div>
    </form>
  );
}

/** Indstillinger → Budgetark: the commitments kept under a project the list doesn't have now (its Budgetark gone, renamed or
 * not read), by project, with how many and their total, and "Fjern dem", asked first. Nothing while the list isn't read, or
 * none is left. They are never let go of silently (the review of #47). */
export function OrphanCommitments({
  t,
  lang,
  portfolio,
  committing,
}: {
  t: DesktopUi;
  lang: Lang;
  portfolio: Pick<Portfolio, "projects" | "files" | "budgetFolder" | "liveProblem" | "readProblem"> | null;
  committing: Committing;
}) {
  const [said, setSaid] = useState<string | null>(null);
  const orphans = orphanCommitments(committing.projects, portfolio);
  // After a move the item and its button are gone: the focus goes to what was said of it (the fourth review of #47).
  const status = useRef<HTMLParagraphElement>(null);
  const [moved, setMoved] = useState(0);
  useEffect(() => {
    if (moved > 0) focusOn(status.current);
  }, [moved]);
  if (orphans.length === 0 && said === null) return null;
  return (
    <section
      className="orphan-commitments grid gap-2 rounded-lg border border-border bg-surface-2/50 px-3.5 py-3 text-body"
      aria-labelledby="orphan-commitments-title"
    >
      {orphans.length > 0 ? (
        <>
          <h3 id="orphan-commitments-title" className="m-0 inline-flex items-center gap-[6px] font-medium text-body text-ink">
            <Icon name="attention" size={15} className="text-warn" />
            {t.commitments.orphansTitle}
          </h3>
          <p className="m-0 max-w-[68ch] text-ink-3">
            {t.commitments.orphansIntro}
            {/* Only where removal is offered for one of them. */}
            {orphans.some((o) => o.certain) ? ` ${t.commitments.orphansRemoveHint}` : null}
          </p>
          <ul className="m-0 grid list-none gap-2 p-0">
            {orphans.map(({ key, count, total, certain, why, file, now }) => {
              const amount = total === null ? "–" : moneyText(lang, total);
              const project = key.replace(/^plan:/, "");
              return (
                <li key={key} className="grid gap-1">
                  <span className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
                    <span className="font-medium text-ink">{fill(t.commitments.orphanProject, { project, count, amount })}</span>
                    {committing.problem || !committing.may || !certain ? null : (
                      <Confirm
                        trigger={<QuietButton>{t.commitments.orphanRemove}</QuietButton>}
                        title={fill(t.commitments.orphanRemoveTitle, { project })}
                        body={fill(t.commitments.orphanRemoveBody, { amount })}
                        action={t.commitments.orphanRemove}
                        cancel={t.confirm.cancel}
                        onConfirm={() =>
                          void committing
                            .save(key, [])
                            .then((code) => setSaid(code ? errorText(t, code) : fill(t.commitments.orphansRemoved, { project })))
                        }
                      />
                    )}
                  </span>
                  {/* Removal is offered only where the project is known to be gone; otherwise why it isn't known. */}
                  {/* After a move whose second save failed, the copies are counted under the project's number now: said so,
                      rather than that they aren't counted. */}
                  {why === "renumbered" && now !== undefined && moveState(committing.projects, key, `plan:${now}`) === "copied" ? (
                    <span className="orphan-commitments-why text-ink-3">
                      {fill(count === 1 ? t.commitments.renumberedCopiedOne : t.commitments.renumberedCopied, {
                        before: project,
                        now,
                      })}
                    </span>
                  ) : why !== null ? (
                    <span className="orphan-commitments-why text-ink-3">
                      {fill(t.commitments.orphanWhy[why], { file: file ?? "", now: now ?? "" })}
                    </span>
                  ) : null}
                  {/* The project is in the list under a number written otherwise: they can be moved to it, when asked. */}
                  {why === "renumbered" && now !== undefined && !committing.problem && committing.may ? (
                    <span>
                      <RenumberedAction
                        t={t}
                        committing={committing}
                        from={key}
                        to={`plan:${now}`}
                        done={(text, ok) => {
                          setSaid(text);
                          if (ok) setMoved((n) => n + 1);
                        }}
                      />
                    </span>
                  ) : null}
                  <ul className="m-0 grid list-none gap-[2px] p-0 pl-3 text-ink-2">
                    {(committing.projects[key] ?? []).map((c) => (
                      <li key={c.id}>
                        {c.description} · {moneyText(lang, c.amount)}
                      </li>
                    ))}
                  </ul>
                </li>
              );
            })}
          </ul>
        </>
      ) : null}
      <p ref={status} role="status" className="orphan-commitments-status m-0 text-ink-2 empty:hidden">
        {said}
      </p>
    </section>
  );
}
