import { type ReactNode, type Ref, useId } from "react";
import { AboutButton, AboutText, useAbout } from "@/components/panel.tsx";
import { cn } from "@/lib/utils.ts";

// The pieces every place's page is drawn with (milestone 3 of the redesign): its head (the title in the ink gradient,
// one summary line, its actions at the right), what an empty page says, a quiet text link, a count chip, and the look
// of a native field. Their old class names stay on as hooks (view-head, view-actions, subtitle, count, empty) for the
// browser checks; no rule hangs on them.

/** A page's work: a size container ("work"), so what gives way is decided by the work area's width, not the window's. */
export const PAGE_BODY = "view-body @container/work min-w-0";

/** A page's title: Headline, 30/650, in the ink gradient (index.css, `.view-title h1`). */
export const H1 = "m-0 font-[650] text-[30px] leading-[1.15] tracking-[-0.025em]";

/** The head of a place's page: its title (with what sits beside it, such as a status), one summary line in Ink 3, what
 * the page is behind the ⓘ beside its title, and its actions at the right, wrapping rather than running off a narrow
 * window. */
export function PageHead({
  title,
  headingRef,
  beside,
  summary,
  info,
  actions,
  actionsClassName,
  className,
}: {
  title: ReactNode;
  headingRef?: Ref<HTMLHeadingElement>;
  /** Beside the title, on its line: a project's status. */
  beside?: ReactNode;
  summary?: ReactNode;
  /** What the page is and where its figures come from: shown by its ⓘ. */
  info?: ReactNode;
  actions?: ReactNode;
  /** The actions' row, where a page lays it out its own way (Projekter's search grows into it on a phone). */
  actionsClassName?: string;
  className?: string;
}) {
  const about = useAbout();
  const headingId = useId();
  const h1 = (
    <h1 ref={headingRef} id={info ? headingId : undefined} tabIndex={-1} className={H1}>
      {title}
    </h1>
  );
  const titled = info ? (
    <div className="flex items-center gap-2">
      {h1}
      <AboutButton about={about} of={headingId} />
    </div>
  ) : (
    h1
  );
  return (
    <header className={cn("view-head relative mb-[22px] flex flex-wrap items-start justify-between gap-x-[18px] gap-y-3", className)}>
      <div className="view-title min-w-0">
        {beside ? (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            {titled}
            {beside}
          </div>
        ) : (
          titled
        )}
        {summary ? <p className="subtitle mt-[7px] mb-0 text-ink-3 tabular-nums">{summary}</p> : null}
        {info ? (
          <AboutText about={about} className="mt-[7px] [&>*+*]:mt-1">
            {info}
          </AboutText>
        ) : null}
      </div>
      {actions ? (
        <div className={cn("view-actions flex max-w-full flex-wrap items-center justify-end gap-2", actionsClassName)}>{actions}</div>
      ) : null}
    </header>
  );
}

/** What a page with nothing to show says, centred in Ink 3. */
export const EMPTY = "empty m-0 px-6 py-14 text-center text-ink-3";

/** A quiet text link (a button that reads as one): Ink 2, 500, underlined in a strong hairline that turns ink on hover. */
export const LINK =
  "cursor-pointer rounded-[4px] border-0 bg-transparent p-0 font-medium text-ink-2 underline decoration-line-strong underline-offset-[3px] hover:text-ink hover:decoration-current pointer-coarse:-my-[11px] pointer-coarse:py-[11px]";

/** A count beside a word: the sidebar's 6px chip. */
export const CHIP =
  "count inline-block min-w-6 rounded-[6px] border border-border bg-surface px-1.5 text-center font-medium text-[11.5px] text-ink-2 tabular-nums leading-[18px]";

/** A native field (a select, a textarea, a number) drawn as shadcn/ui's Input: 36px on Field, a strong hairline, 9px,
 * the focus ink ring. Native, so the system's own list and keys stay. */
export const FIELD =
  "h-9 w-full min-w-0 rounded-md border border-input bg-field px-3 py-0 text-ink shadow-none focus-visible:outline-hidden transition-[color,box-shadow] placeholder:text-ink-3 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50";

/** A native select, as FIELD, with the drawn chevron the other selects have; a long option is cut in the field. */
export const SELECT = `${FIELD} cursor-pointer appearance-none text-ellipsis bg-[image:var(--chevron)] bg-[position:right_11px_center] bg-no-repeat pr-[34px]`;

/** A dialog over a dimmed page (a native modal dialog, so the browser keeps the focus in it and Escape cancels it):
 * liquid glass (index.css's .liquid, its rim and its tinted page too), 14px. */
export const DIALOG = "liquid rounded-xl border text-ink";

/** Machine text: the request's body and the figures sent to a model, an agent's setup: mono on Field, scrolling inside its
 * box. */
export const PAYLOAD =
  "payload m-0 mt-2 mb-3 max-h-[320px] overflow-auto whitespace-pre-wrap break-words rounded-md border border-border bg-field px-[14px] py-3 font-mono text-[12px] leading-[1.5]";

/** A field's label above it: 12.5px Ink 2. */
export const FIELD_LABEL = "text-[12.5px] text-ink-2";

/** On a record's editor (a calculation, a budget, a payment plan, a change order): a field that can't be changed, as on
 * an approved or signed record, reads as text, in ink at full strength, a select without its chevron; not a grey box at
 * half opacity (the QC of 2026-12-20: about 3.2:1). Checkboxes and buttons keep their own disabled look. */
export const LOCKED_FIELDS =
  "[&_:is(input:not([type=checkbox]):not([type=radio]),select,textarea):disabled]:cursor-default [&_:is(input:not([type=checkbox]):not([type=radio]),select,textarea):disabled]:border-transparent [&_:is(input:not([type=checkbox]):not([type=radio]),select,textarea):disabled]:bg-transparent [&_:is(input:not([type=checkbox]):not([type=radio]),select,textarea):disabled]:bg-none [&_:is(input:not([type=checkbox]):not([type=radio]),select,textarea):disabled]:text-ink [&_:is(input:not([type=checkbox]):not([type=radio]),select,textarea):disabled]:opacity-100";
