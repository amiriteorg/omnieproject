import { type DesktopUi, fill, type Lang } from "@omnie/localization";
import { useId, useState } from "react";
import { FIELD } from "../components/page.tsx";
import type { AmountProblem } from "../lib/adjust.ts";
import { type Field, forInput, forReading, GROUP_MARK, paragraphs, parseFieldExpression, plain } from "../lib/calculation.ts";
import { cn } from "../lib/utils.ts";

// The fields of a sales calculation (module 1) and its offer (module 2): a number typed in the language's way, a line of
// text, and running text with paragraphs.

export const NARROW = "h-8 text-body";

/** A number field showing a problem (typed, not taken), the first on the page, given the focus; its label, or null when
 * there is none. Such a field still holds the last value that parsed, so a save now would keep what isn't shown (the
 * audit of 2026-12-21: Stade's "120" in a 0–100 field saved 12 %). Every editor's save asks this first. */
export function fieldInError(): string | null {
  const field = document.querySelector<HTMLInputElement>("input[data-field-problem]");
  if (!field) return null;
  field.focus();
  return field.getAttribute("aria-label") ?? "";
}

/** A number typed in the language's way, or a sum of them ("2,4*3,1"), worked out exactly as it is typed, the result
 * beside it: kept once it reads, said why where it doesn't. A value changed from elsewhere (Undo, another rule) shows as
 * it is now; leaving the field shows what is kept. With a `range`, a number outside it is said and not kept. */
const IN_COLUMNS: ReadonlySet<Field> = new Set<Field>(["amount", "budgetCost", "unitCost", "percent"]);

export function NumberField({
  t,
  lang,
  field,
  value,
  label,
  disabled,
  onValue,
  className,
  range,
}: {
  t: DesktopUi;
  lang: Lang;
  field: Field;
  value: string;
  label: string;
  disabled: boolean;
  onValue: (value: string) => void;
  className?: string;
  /** The smallest and largest it may be, as decimals ("1", "365"). */
  range?: { readonly min: string; readonly max: string };
}) {
  // Grouped by thousands while it isn't being typed in ("2.547.200"), as typed while it is ("2547200") (the QC of
  // 2026-12-20).
  const [typing, setTyping] = useState(false);
  // Kroner and shares stand in columns: "97.533,80" as its neighbours, never "97.533,8". A quantity is as it was written.
  const read = (v: string) => forReading(IN_COLUMNS.has(field) ? v.replace(/\.(\d)$/, ".$10") : v, lang);
  const [text, setText] = useState(() => read(value));
  const [problem, setProblem] = useState<AmountProblem | "range" | null>(null);
  const [computed, setComputed] = useState(false);
  const [shown, setShown] = useState(`${lang}:${value}`);
  if (shown !== `${lang}:${value}`) {
    setShown(`${lang}:${value}`);
    setText(typing ? forInput(value, lang) : read(value));
    setProblem(null);
    setComputed(false);
  }
  const id = useId();
  return (
    <span className="relative grid min-w-0 gap-1">
      <input
        type="text"
        inputMode="decimal"
        autoComplete="off"
        aria-label={label}
        aria-invalid={problem ? true : undefined}
        aria-describedby={problem || computed ? id : undefined}
        data-field-problem={problem ? "" : undefined}
        disabled={disabled}
        className={cn(FIELD, NARROW, "text-right tabular-nums", className)}
        value={text}
        // A press that brings the field the focus selects the whole number, as a spreadsheet's cell does: what is typed
        // next replaces it, where a caret put between "18.500"'s digits made "198500" of a 9 (the audit of 2026-12-21,
        // sales 4). A press in the field once it has the focus puts the caret, to change one digit.
        onMouseDown={(e) => {
          const el = e.currentTarget;
          if (e.button !== 0 || document.activeElement === el) return;
          e.preventDefault();
          el.focus();
          el.select();
        }}
        onFocus={(e) => {
          setTyping(true);
          if (problem !== null) return;
          // The marks taken out once the browser has placed the caret or selection for the focus (a focus given by a
          // script has its selection put back only after the focus event), kept on the same digits: all of it selected
          // stays all of it, so what is typed next replaces it.
          const el = e.currentTarget;
          const typed = forInput(value, lang);
          queueMicrotask(() => {
            if (document.activeElement !== el || el.value === typed) return;
            const on = (at: number | null) =>
              at === null ? typed.length : at - (el.value.slice(0, at).split(GROUP_MARK[lang]).length - 1);
            const [from, to] = [on(el.selectionStart), on(el.selectionEnd)];
            el.value = typed;
            el.setSelectionRange(from, to);
            setText(typed);
          });
        }}
        onChange={(e) => {
          const typed = e.target.value;
          setText(typed);
          const parsed = parseFieldExpression(field, typed, lang);
          if (!parsed.ok) {
            setProblem(parsed.problem);
            setComputed(false);
            return;
          }
          if (range && (Number(parsed.amount) < Number(range.min) || Number(parsed.amount) > Number(range.max))) {
            setProblem("range");
            setComputed(false);
            return;
          }
          setProblem(null);
          setComputed(parsed.computed === true);
          setShown(`${lang}:${parsed.amount}`);
          onValue(parsed.amount);
        }}
        onBlur={() => {
          setTyping(false);
          if (problem !== null) return;
          setText(read(value));
          setComputed(false);
        }}
      />
      {problem ? (
        <span id={id} className="text-note text-bad leading-tight">
          {problem === "range" && range
            ? fill(t.calculation.problems.range, { min: forInput(range.min, lang), max: forInput(range.max, lang) })
            : t.calculation.problems[problem]}
        </span>
      ) : computed ? (
        <span id={id} className="text-right text-note text-ink-3 tabular-nums leading-tight">
          {fill(t.calculation.computed, { value: forInput(value, lang) })}
        </span>
      ) : null}
    </span>
  );
}

export function TextField({
  value,
  label,
  max,
  disabled,
  onValue,
  className,
  list,
  placeholder,
  describedBy,
}: {
  value: string;
  label: string;
  max: number;
  disabled: boolean;
  onValue: (value: string) => void;
  className?: string;
  /** A datalist of what has been typed before, offered as the person types. */
  list?: string | undefined;
  placeholder?: string | undefined;
  /** The id of what is said about the value, read with it (a row's invoice: whether it is paid). */
  describedBy?: string | undefined;
}) {
  return (
    <input
      type="text"
      autoComplete="off"
      aria-label={label}
      aria-describedby={describedBy}
      maxLength={max}
      disabled={disabled}
      className={cn(FIELD, NARROW, className)}
      value={value}
      list={list}
      placeholder={placeholder}
      onChange={(e) => onValue(plain(e.target.value, max))}
    />
  );
}

/** A line's name, read whole on as many lines as it needs, in a field of one line: only such a field offers what has been typed
 * before (a datalist). The words laid over it give the row its height; while the field is written in, its own are seen. */
export function LineName(props: Parameters<typeof TextField>[0]) {
  return (
    <span className="line-name grid min-w-0 *:[grid-area:1/1]">
      <TextField {...props} className={cn(props.className, "h-auto min-h-8 pointer-coarse:min-h-11")} />
      <span
        aria-hidden="true"
        className="pointer-events-none invisible self-center whitespace-pre-wrap border border-transparent px-2 py-[5px] text-body leading-[20px] pointer-coarse:text-[16px] pointer-coarse:leading-[22px] [overflow-wrap:anywhere]"
      >
        {props.value}
      </span>
    </span>
  );
}

/** A name in a narrow cell, a line's on a phone: one line of text, as TextField's, but where the cell is narrower than the name it
 * takes another line rather than cut it (the audit of 2026-12-26, V20). Enter adds none. */
export function NameField({
  value,
  label,
  max,
  disabled,
  onValue,
  className,
}: {
  value: string;
  label: string;
  max: number;
  disabled: boolean;
  onValue: (value: string) => void;
  className?: string;
}) {
  return (
    <textarea
      aria-label={label}
      maxLength={max}
      disabled={disabled}
      rows={1}
      className={cn(
        FIELD,
        NARROW,
        "block h-auto min-h-8 resize-none overflow-hidden py-[5px] leading-[20px] pointer-coarse:min-h-11 pointer-coarse:py-[10px] pointer-coarse:leading-[22px] [field-sizing:content] [overflow-wrap:anywhere]",
        className,
      )}
      value={value}
      onKeyDown={(e) => {
        if (e.key === "Enter" && !e.nativeEvent.isComposing) e.preventDefault();
      }}
      onChange={(e) => onValue(plain(e.target.value, max))}
    />
  );
}

/** Running text: Enter starts a new line, which is kept (a paragraph in the offer); the field grows with what it holds. */
export function TextArea({
  value,
  label,
  max,
  disabled,
  onValue,
  className,
  placeholder,
  rows = 2,
  describedBy,
}: {
  value: string;
  label: string;
  max: number;
  disabled: boolean;
  onValue: (value: string) => void;
  className?: string;
  placeholder?: string | undefined;
  rows?: number;
  describedBy?: string | undefined;
}) {
  return (
    <textarea
      aria-label={label}
      aria-describedby={describedBy}
      maxLength={max}
      disabled={disabled}
      rows={rows}
      className={cn(FIELD, "h-auto resize-y py-1.5 text-body leading-snug [field-sizing:content]", className)}
      value={value}
      placeholder={placeholder}
      onChange={(e) => onValue(paragraphs(e.target.value, max))}
    />
  );
}
