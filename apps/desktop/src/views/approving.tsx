import { type Dec, parseDecimal } from "@omnie/finance";
import { type DesktopUi, fill, formatMoney, formatPercent, type Lang } from "@omnie/localization";
import { useEffect, useRef, useState } from "react";
import { QuietButton } from "../components/panel.tsx";
import { Icon } from "../icons.tsx";
import type { Records } from "../lib/records.ts";
import type { Decision } from "../lib/subcontracts.ts";
import { cn } from "../lib/utils.ts";
import { failureText } from "./record-words.tsx";

// Done in one press, with a few seconds to take it back (the owner's decision 12 of 2026-12-21), shared by the places that
// offer it: Underentreprenører and I dag.

/** A percent as said: whole where it is, else to one decimal. */
export const pct = (lang: Lang, d: Dec | string) => {
  const v = typeof d === "string" ? parseDecimal(d) : d;
  return formatPercent(lang, v.toFixed(), v.isInteger() ? 0 : 1);
};
/** The øre only where there are some, as the lists have it. */
export const kr = (lang: Lang, d: Dec | string) =>
  formatMoney(lang, typeof d === "string" ? d : d.toDecimalPlaces(2).toFixed(), "DKK").replace(/[,.]00(?!\d)/, "");

/** An invoice approved here: what for, and how far it has come. `going`: with its Fortryd; `freezing`: being kept now;
 * `frozen`: kept, and still in its place in the list until the page is left. */
export type Going = { readonly d: Decision; readonly given: Dec; readonly state: "going" | "freezing" | "frozen" };
/** How long Fortryd stands, in ms. */
export const TAKE_BACK = 7000;

/** What was done, where its button was, and Fortryd with a line under it that runs out as its time does. `busy`: past
 * taking back, being kept now. */
export function TakeBack({
  did,
  undo,
  label,
  busy = null,
  done = false,
  onUndo,
  className,
}: {
  did: string;
  undo: string;
  /** Fortryd's full name, for a screen reader: what it takes back. */
  label: string;
  busy?: string | null;
  /** Kept for good: what was done, and nothing to take back. */
  done?: boolean;
  onUndo: () => void;
  className?: string;
}) {
  return (
    <div className={cn("flex items-center justify-end gap-2", className)}>
      <span className="flex h-8 items-center gap-1.5 whitespace-nowrap font-medium text-body text-good tabular-nums">
        <Icon name="check" size={16} />
        {did}
      </span>
      {done ? null : busy !== null ? (
        <span className="text-note text-ink-3">{busy}</span>
      ) : (
        <QuietButton className="relative overflow-clip" aria-label={label} onClick={onUndo}>
          {undo}
          <span
            aria-hidden="true"
            className="absolute inset-x-0 bottom-0 h-[3px] origin-left bg-good motion-safe:animate-run-out motion-reduce:hidden"
            style={{ animationDuration: `${TAKE_BACK}ms` }}
          />
        </QuietButton>
      )}
    </div>
  );
}

/** For a button that approves: a key held down, which presses it again and again, approves once. Holding Enter for a second
 * approved four invoices, one after another (the review of 2026-12-22). */
export const onceAPress = (e: { readonly key: string; readonly repeat: boolean; preventDefault: () => void }): void => {
  if (e.repeat && (e.key === "Enter" || e.key === " ")) e.preventDefault();
};

/** While `on`, leaving the page altogether asks first, as it does for anything not saved. */
export function useAskBeforeLeaving(on: boolean): void {
  useEffect(() => {
    if (!on) return;
    const ask = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [on]);
}

/** Invoices approved for what the work justifies, in one press each: said at once, frozen after a few seconds unless
 * taken back, several on their way at a time. */
export function useApprovals({
  t,
  lang,
  records,
  reread,
  failed,
}: {
  t: DesktopUi;
  lang: Lang;
  records: Records | null;
  /** Reads the invoices again once one is frozen, or couldn't be. */
  reread: () => Promise<void>;
  failed: (text: string) => void;
}) {
  const u = t.subcontracts;
  const [going, setGoing] = useState<ReadonlyMap<string, Going>>(new Map());
  const clocks = useRef(new Map<string, { readonly timer: number; readonly freeze: () => void }>());
  /** What a screen reader hears: in no line over the list, so nothing moves under the next press. */
  const [heard, setHeard] = useState("");
  const latest = useRef({ reread, failed });
  latest.current = { reread, failed };

  // Another place chosen while Fortryd stands: it was approved, so it is frozen now rather than lost.
  useEffect(() => {
    const running = clocks.current;
    return () => {
      for (const { timer, freeze } of [...running.values()]) {
        clearTimeout(timer);
        freeze();
      }
    };
  }, []);
  useAskBeforeLeaving([...going.values()].some((g) => g.state !== "frozen"));

  const without = (id: string) => (all: ReadonlyMap<string, Going>) => new Map([...all].filter(([key]) => key !== id));
  /** Whether it was approved: for what the work justifies, or `other`; not where nothing says for how much, or it is on
   * its way already. */
  const approve = (d: Decision, other?: { readonly given: Dec; readonly note: string }): boolean => {
    const id = d.bill.head.id;
    const amount = other?.given ?? d.figures.may;
    if (!records || amount === null || clocks.current.has(id) || going.has(id)) return false;
    const given = amount.toDecimalPlaces(2);
    const note = other?.note ?? approvalNote(u, lang, d, given);
    let begun = false;
    const freeze = async () => {
      if (begun) return;
      begun = true;
      setGoing((all) => new Map(all).set(id, { d, given, state: "freezing" }));
      const got = await approveInvoice(records, d, given, note);
      // Marked before the list is read again, so its line is never gone in between.
      if (got.ok) {
        setGoing((all) => new Map(all).set(id, { d, given, state: "frozen" }));
        // Said again, as it is now: "fryses om 7 sekunder" stood after it was (the audit of 2026-12-26).
        setHeard(
          fill(u.said.approved, { number: d.bill.body.number, firm: d.row.firm.body.name, amount: kr(lang, given) }).replace("..", "."),
        );
      } else latest.current.failed(failureText(t, got.failure, "subcontract-invoice"));
      await latest.current.reread();
      clocks.current.delete(id);
      if (!got.ok) setGoing(without(id));
    };
    clocks.current.set(id, { timer: window.setTimeout(() => void freeze(), TAKE_BACK), freeze: () => void freeze() });
    setGoing((all) => new Map(all).set(id, { d, given, state: "going" }));
    // The amount ends in "kr.", so its sentence has its stop already.
    setHeard(
      fill(u.said.approvedSoon, {
        number: d.bill.body.number,
        firm: d.row.firm.body.name,
        amount: kr(lang, given),
        seconds: TAKE_BACK / 1000,
      }).replace("..", "."),
    );
    return true;
  };
  /** Whether it was taken back: not once it is being frozen. */
  const takeBack = (d: Decision): boolean => {
    const id = d.bill.head.id;
    const clock = clocks.current.get(id);
    if (!clock || going.get(id)?.state !== "going") return false;
    clearTimeout(clock.timer);
    clocks.current.delete(id);
    setGoing(without(id));
    setHeard(fill(u.said.takenBack, { number: d.bill.body.number, firm: d.row.firm.body.name }));
    return true;
  };
  return { going, heard, approve, takeBack };
}

/** What an approval says for `given` approved (what the work justifies, where none is given): of the invoice, by the
 * progress, and beyond what the work justifies. */
export function approvalNote(u: DesktopUi["subcontracts"], lang: Lang, d: Decision, given: Dec | null): string {
  const a = u.approveDialog;
  const p = d.figures.progress;
  if (!p) return a.notePlain;
  const percent = pct(lang, p.percent);
  const whole = parseDecimal(d.bill.body.amount);
  const may = d.figures.may ?? whole;
  const approved = given ?? may;
  if (approved.gt(may))
    return fill(a.noteBeyond, { approved: kr(lang, approved), amount: kr(lang, whole), percent, over: kr(lang, approved.minus(may)) });
  if (approved.lt(may)) return fill(a.noteLess, { approved: kr(lang, approved), amount: kr(lang, whole), percent });
  if (may.lt(whole)) return fill(a.notePart, { may: kr(lang, may), amount: kr(lang, whole), percent, beyond: kr(lang, whole.minus(may)) });
  return fill(p.from === "stade" ? a.noteStade : a.noteOffice, { percent });
}

/** Keeps the amount approved on the invoice, then approves it: from then on it is frozen. */
export async function approveInvoice(records: Records, d: Decision, given: Dec, note: string) {
  const saved = await records.save("subcontract-invoice", d.bill.head.id, d.bill.head.version, {
    title: d.bill.head.title,
    project: d.bill.head.project,
    body: { ...d.bill.body, approved: given.toDecimalPlaces(2).toFixed(), hold: "" },
    note: null,
  });
  return saved.ok ? records.approve("subcontract-invoice", d.bill.head.id, saved.value.record.version, note) : saved;
}
