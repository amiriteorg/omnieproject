import { type KeyboardEvent, type Ref, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { FIELD, SELECT } from "@/components/page.tsx";
import { openAndClosed } from "@/lib/project-order.ts";
import { cn } from "@/lib/utils.ts";
import type { DesktopUi } from "../../../../packages/localization/src/index.ts";

/** What the list's last choice is: no project's number, as a number has no line break. */
const OTHER = "\n";
/** As long as a project's number may be on the portal. */
const NUMBER_MAX = 40;

/** Chooses the project something is for: one the page has read, or a new number. A job is often sold before e-conomic has
 * it, and nothing could be made for one then (the usability test of 2026-12-22). A number not read yet says how it is
 * joined up; one typed that is on the list is that project. */
export function ProjectField({
  t,
  id,
  projects,
  value,
  none,
  disabled,
  onChange,
  onNew,
  field,
  className,
}: {
  t: DesktopUi;
  /** The label's `htmlFor`. */
  id: string;
  projects: readonly { readonly number: string; readonly name: string; readonly economic?: { readonly closed?: boolean } | null }[];
  value: string | null;
  /** What the list says while none is chosen. */
  none: string;
  disabled?: boolean;
  onChange: (project: string | null) => void;
  /** A new number was asked for (true), or given or given up (false): asked for and never written, it isn't chosen. */
  onNew?: (asked: boolean) => void;
  field?: Ref<HTMLSelectElement>;
  /** The look it takes where it stands (page.tsx's QUIET_FIELD). */
  className?: string;
}) {
  const w = t.projectField;
  const [typing, setTyping] = useState(false);
  const [text, setText] = useState("");
  // The focus follows the field it turns into, where it was taken or left from the keyboard.
  const follow = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: as the field turns, not as its id does.
  useEffect(() => {
    if (follow.current) document.getElementById(id)?.focus();
    follow.current = false;
  }, [typing]);
  const { open, closed } = openAndClosed(projects);
  const options = (list: typeof projects) =>
    list.map((p) => (
      <option key={p.number} value={p.number}>
        {`${p.number} ${p.name}`.trim()}
      </option>
    ));
  const unknown = value !== null && projects.length > 0 && !projects.some((p) => p.number === value);
  /** Taken once it is typed, not letter by letter: on the way to 0512 it isn't for 051. */
  const back = (keys: boolean) => {
    follow.current = keys;
    setTyping(false);
    setText("");
  };
  const take = (keys: boolean) => {
    const number = text.trim();
    if (number !== "" && number !== value) onChange(number);
    if (number !== "") onNew?.(false);
    back(keys);
  };
  if (typing) {
    return (
      <input
        id={id}
        data-fix="project"
        type="text"
        className={cn(FIELD, className)}
        maxLength={NUMBER_MAX}
        autoComplete="off"
        placeholder={w.number}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => take(false)}
        onKeyDown={(e: KeyboardEvent) => {
          if (e.key === "Enter") {
            // Enter takes the number; it doesn't send the form round it before that is seen.
            e.preventDefault();
            take(true);
          } else if (e.key === "Escape") {
            // Only out of the field, not out of the dialog or form it is in.
            e.preventDefault();
            e.stopPropagation();
            onNew?.(false);
            back(true);
          } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
            // Taken before the page's own ⌘S is reached: in Firefox the page saved without it.
            flushSync(() => take(true));
          }
        }}
      />
    );
  }
  return (
    <div className="grid gap-1">
      <select
        ref={field}
        id={id}
        data-fix="project"
        className={cn(SELECT, className)}
        disabled={disabled}
        aria-describedby={unknown ? `${id}-hint` : undefined}
        value={value ?? ""}
        onChange={(e) => {
          if (e.target.value === OTHER) {
            follow.current = true;
            setTyping(true);
            onNew?.(true);
          } else {
            onNew?.(false);
            onChange(e.target.value === "" ? null : e.target.value);
          }
        }}
      >
        <option value="">{none}</option>
        {/* First: at the end of every project the firm has had, no one found it. */}
        <option value={OTHER}>{w.other}</option>
        {options(open)}
        {value !== null && !projects.some((p) => p.number === value) ? <option value={value}>{value}</option> : null}
        {closed.length > 0 ? <optgroup label={w.closed}>{options(closed)}</optgroup> : null}
      </select>
      {unknown ? (
        <span id={`${id}-hint`} className="project-unknown text-note text-ink-3">
          {w.unknown}
        </span>
      ) : null}
    </div>
  );
}
