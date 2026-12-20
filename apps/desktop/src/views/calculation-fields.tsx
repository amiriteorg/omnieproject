import { type DesktopUi, fill, type Lang } from "@omnie/localization";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { FIELD } from "../components/page.tsx";
import type { AmountProblem } from "../lib/adjust.ts";
import { type Field, forInput, forReading, paragraphs, parseFieldExpression, plain } from "../lib/calculation.ts";
import { cn } from "../lib/utils.ts";

// The fields of a sales calculation (module 1) and its offer (module 2): a number typed in the language's way, a line of
// text, and running text with paragraphs.

export const NARROW = "h-8 text-[13.5px]";

/** A number typed in the language's way, or a sum of them ("2,4*3,1"), worked out exactly as it is typed, the result
 * beside it: kept once it reads, said why where it doesn't. A value changed from elsewhere (Undo, another rule) shows as
 * it is now; leaving the field shows what is kept. With a `range`, a number outside it is said and not kept. */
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
  const [text, setText] = useState(() => forInput(value, lang));
  const [problem, setProblem] = useState<AmountProblem | "range" | null>(null);
  const [computed, setComputed] = useState(false);
  const [shown, setShown] = useState(`${lang}:${value}`);
  if (shown !== `${lang}:${value}`) {
    setShown(`${lang}:${value}`);
    setText(forInput(value, lang));
    setProblem(null);
    setComputed(false);
  }
  const id = useId();
  // Grouped by thousands while it isn't being typed in ("2.547.200"), as typed while it is ("2547200"); a field reached
  // by Tab has all of it selected, so typing replaces it, as before (the QC of 2026-12-20).
  const [typing, setTyping] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const selectAll = useRef(false);
  useLayoutEffect(() => {
    if (typing && selectAll.current) input.current?.select();
    selectAll.current = false;
  }, [typing]);
  return (
    <span className="relative grid min-w-0 gap-1">
      <input
        ref={input}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        aria-label={label}
        aria-invalid={problem ? true : undefined}
        aria-describedby={problem || computed ? id : undefined}
        disabled={disabled}
        className={cn(FIELD, NARROW, "text-right tabular-nums", className)}
        value={typing || problem !== null ? text : forReading(value, lang)}
        onFocus={(e) => {
          const el = e.currentTarget;
          selectAll.current = el.value.length > 0 && el.selectionStart === 0 && el.selectionEnd === el.value.length;
          setTyping(true);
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
          setText(forInput(value, lang));
          setComputed(false);
        }}
      />
      {problem ? (
        <span id={id} className="text-[12px] text-bad leading-tight">
          {problem === "range" && range
            ? fill(t.calculation.problems.range, { min: forInput(range.min, lang), max: forInput(range.max, lang) })
            : t.calculation.problems[problem]}
        </span>
      ) : computed ? (
        <span id={id} className="text-right text-[12px] text-ink-3 tabular-nums leading-tight">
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
      className={cn(FIELD, "h-auto resize-y py-1.5 text-[13.5px] leading-snug [field-sizing:content]", className)}
      value={value}
      placeholder={placeholder}
      onChange={(e) => onValue(paragraphs(e.target.value, max))}
    />
  );
}
