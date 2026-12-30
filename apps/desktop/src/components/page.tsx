import { type ComponentProps, createContext, type ReactNode, type Ref, useContext, useEffect, useId, useRef } from "react";
import { AboutButton, AboutText, useAbout } from "@/components/panel.tsx";
import { Icon } from "@/icons.tsx";
import { sayInBar } from "@/lib/in-bar.ts";
import { cn } from "@/lib/utils.ts";

// The pieces every place's page is drawn with (milestone 3 of the redesign): its head (the title in the ink gradient,
// one summary line, its actions at the right), what an empty page says, a quiet text link, a count chip, and the look
// of a native field. Their old class names stay on as hooks (view-head, view-actions, subtitle, count, empty) for the
// browser checks; no rule hangs on them.

/** A page's work: a size container ("work"), so what gives way is decided by the work area's width, not the window's. */
export const PAGE_BODY = "view-body @container/work min-w-0";

/** What the way back is called to a screen reader, in the app's language (app.tsx provides it). */
export const TrailWord = createContext("");

/** A page's title, in its bar: large, as the name on a door. */
export const H1 = "m-0 min-w-0 truncate font-bold text-[22px] leading-[1.25] tracking-[-0.03em] max-[900px]:text-[28px]";

/** A record's name: smaller than a place's, beside the way back. */
const HEAD_OF_RECORD = "text-[18px] max-[900px]:text-[20px]";

/** How far down a narrow window its strip reaches (index.css's .topbar). */
const STRIP = 44;

/** The bar every page has at its top, the same height and in the same order on all of them, so its actions are where they
 * were on the page before (index.css's .page-bar): what it belongs to (`parent`) and its title, what sits beside it (a
 * status), one quiet fact, what the page is behind the ⓘ, and its actions at the right. In a narrow window, once
 * the title has scrolled away, a strip at the top says it. */
export function PageHead({
  title,
  rename,
  parent,
  headingRef,
  beside,
  summary,
  info,
  actions,
  actionsClassName,
  className,
}: {
  title: ReactNode;
  /** Where the title is the person's to write, as its own field. */
  rename?:
    | {
        readonly label: string;
        readonly value: string;
        readonly maxLength: number;
        readonly change: (value: string) => void;
        readonly ref?: Ref<HTMLInputElement>;
      }
    | undefined;
  /** What this page was opened from, as a way back: a record's list. */
  parent?: { readonly label: string; readonly go: () => void } | undefined;
  headingRef?: Ref<HTMLHeadingElement>;
  /** Beside the title, on its line: a project's status. */
  beside?: ReactNode;
  summary?: ReactNode;
  /** What the page is and where its figures come from: shown by its ⓘ. */
  info?: ReactNode;
  actions?: ReactNode;
  /** The actions' row, where a page lays it out its own way (Projekter's search grows into it on a phone). */
  actionsClassName?: string | undefined;
  className?: string;
}) {
  const about = useAbout();
  const trail = useContext(TrailWord);
  const headingId = useId();
  const head = useRef<HTMLElement>(null);
  const word = typeof title === "string" ? title : null;
  const back = useRef(parent);
  back.current = parent;
  const record = parent !== undefined;
  // Scrolled away in a narrow window, the title is said in the strip at its top, a record's with the way back.
  useEffect(() => {
    const at = head.current?.querySelector("h1");
    if (word === null || !at || typeof IntersectionObserver === "undefined") return;
    const go = () => back.current?.go();
    const watch = new IntersectionObserver(
      ([seen]) =>
        sayInBar(
          seen && !seen.isIntersecting && seen.boundingClientRect.top < STRIP
            ? { title: word, back: record ? { label: back.current?.label ?? "", go } : undefined }
            : null,
        ),
      { rootMargin: `-${STRIP}px 0px 0px 0px` },
    );
    watch.observe(at);
    return () => {
      watch.disconnect();
      sayInBar(null);
    };
  }, [word, record]);
  const heading = (
    <h1
      ref={headingRef}
      id={info ? headingId : undefined}
      tabIndex={-1}
      data-long={(word !== null && word.length > 13) || undefined}
      title={typeof title === "string" ? title : undefined}
      className={cn(
        H1,
        parent && HEAD_OF_RECORD,
        rename ? "min-w-[9ch] whitespace-pre px-2 text-transparent" : parent && "max-[600px]:line-clamp-2 max-[600px]:whitespace-normal",
      )}
    >
      {title}
    </h1>
  );
  return (
    <>
      <header ref={head} className={cn("view-head page-bar", parent && "of-record", className)}>
        <div className="view-title flex min-w-0 flex-1 items-center gap-2">
          {parent ? (
            <nav className="crumbs flex flex-none items-center gap-2" aria-label={trail}>
              <button type="button" className="crumb" onClick={parent.go}>
                <Icon name="back" size={22} className="min-[900px]:hidden" />
                <span className="max-[900px]:sr-only">{parent.label}</span>
              </button>
              <span aria-hidden="true" className="text-ink-3 max-[900px]:hidden">
                ›
              </span>
            </nav>
          ) : null}
          {rename ? (
            // The name is where it is written: the heading under it gives the field its width, and its words to a screen reader.
            <span className="page-rename -ml-2 grid min-w-0 max-[900px]:w-full [&>*]:[grid-area:1/1]">
              {heading}
              <input
                ref={rename.ref}
                type="text"
                aria-label={rename.label}
                placeholder={rename.label}
                maxLength={rename.maxLength}
                value={rename.value}
                onChange={(e) => rename.change(e.target.value)}
                className={cn(
                  H1,
                  HEAD_OF_RECORD,
                  "w-full rounded-[8px] border-0 bg-transparent px-2 text-ink hover:bg-hover focus:bg-card",
                )}
              />
            </span>
          ) : (
            heading
          )}
          {info ? <AboutButton about={about} of={headingId} /> : null}
          {beside}
          {summary ? (
            <p
              className={cn(
                "subtitle m-0 min-w-0 shrink-[9999] truncate text-ink-3 tabular-nums",
                // A record's is its version and when it was saved: some of it stays however long the name.
                // A project's is only its number (`gives-way`): it goes before a letter of the name does.
                parent && "min-w-[9rem] has-[>.gives-way]:min-w-0 max-[1180px]:has-[>.gives-way]:sr-only",
                // On a phone a place's buttons need the line: its count gives way rather than be cut to a letter or two.
                !parent && actions && "max-[600px]:sr-only",
              )}
            >
              {summary}
            </p>
          ) : null}
        </div>
        {actions ? (
          <div
            className={cn("view-actions flex max-w-full flex-wrap items-center justify-end gap-1 pointer-coarse:gap-1.5", actionsClassName)}
          >
            {actions}
          </div>
        ) : null}
      </header>
      {info ? (
        <AboutText about={about} className="mb-4 [&>*+*]:mt-1">
          {info}
        </AboutText>
      ) : null}
    </>
  );
}

/** A page's one answer: the sentence that stands first, the same size, in the same place and with the same room under it
 * on every page (`flush` where a row or a grid around it gives the room). Said to a screen reader as it changes where
 * it is `live`: it follows something the person takes hold of. */
export function Answer({ live = false, flush = false, className, ...props }: ComponentProps<"p"> & { live?: boolean; flush?: boolean }) {
  return (
    <p
      aria-live={live ? "polite" : undefined}
      className={cn(
        "answer m-0 font-semibold text-figure text-ink leading-[1.3] tracking-[-0.018em] tabular-nums",
        !flush && ANSWER_ROOM,
        className,
      )}
      {...props}
    />
  );
}

/** The room under the answer: 21px to what follows, in a grid that already gives 14px of it, too. */
export const ANSWER_ROOM = "mb-6 [.grid.gap-4>&]:mb-2";

/** The answer with what filters the page beside it, under it where there is no room. */
export const ANSWER_ROW = cn(
  // The controls are taller than the words: they reach out of the row, so the answer stands where it does on every page.
  "answer-row flex min-w-0 flex-wrap items-center justify-between gap-x-6 gap-y-6 [&>:not(.answer)]:-my-[9px]",
  ANSWER_ROOM,
);

/** A part of a section, under its h2: 13px semibold in ink. */
export const H3 = "m-0 font-semibold text-body text-ink";

/** A list's column head and its cell, the same on every page's table. */
export const TH =
  "whitespace-normal bg-card px-3 py-2.5 text-left align-bottom font-medium text-note text-ink-3 shadow-[inset_0_-1px_0_var(--line)]";
export const TD = "px-3 py-3 align-top [overflow-wrap:anywhere]";

/** What a page with nothing to show says, centred in Ink 3. */
export const EMPTY = "empty m-0 px-6 py-14 text-center text-ink-3";

/** A quiet text link (a button that reads as one): Ink 2, 500, underlined in a strong hairline that turns ink on hover. */
export const LINK =
  "cursor-pointer print:hidden rounded-[4px] border-0 bg-transparent p-0 font-medium text-ink-2 underline decoration-line-strong underline-offset-[3px] hover:text-ink hover:decoration-current pointer-coarse:-my-[11px] pointer-coarse:py-[11px]";

/** A row's name, which opens it: ink, underlined only when pointed at, as in any list of files. */
export const ROW_LINK =
  "row-link cursor-pointer rounded-[4px] border-0 bg-transparent p-0 text-left font-medium text-ink underline-offset-[3px] hover:underline";

/** A count beside a word: the sidebar's 6px chip. */
export const CHIP = "count inline-block min-w-6 px-1 text-center font-normal text-note text-ink-3 tabular-nums leading-[18px]";

/** A native field (a select, a textarea, a number) drawn as shadcn/ui's Input: 36px on Field, a strong hairline, 9px,
 * the focus ink ring. Native, so the system's own list and keys stay. */
export const FIELD =
  "h-9 w-full min-w-0 rounded-md border border-input bg-field px-3 py-0 text-ink shadow-none focus-visible:outline-hidden transition-[color,box-shadow] placeholder:text-ink-3 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50";

/** A native select, as FIELD, with the drawn chevron the other selects have; a long option is cut in the field. */
export const SELECT = `${FIELD} cursor-pointer appearance-none text-ellipsis bg-[image:var(--chevron)] bg-[position:right_11px_center] bg-no-repeat pr-[34px]`;

/** A select that narrows what a page shows: the pill the find line's own filters are (find-bar.tsx), so every filter looks alike. */
export const SELECT_PILL =
  "h-8 w-auto min-w-0 max-w-[230px] field-sizing-content flex-none cursor-pointer appearance-none text-ellipsis rounded-full border border-line bg-[image:var(--chevron)] bg-[position:right_11px_center] bg-surface bg-no-repeat py-0 pr-[30px] pl-3 text-body text-ink-2 hover:border-line-strong hover:text-ink focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-11 pointer-coarse:pl-4";

/** A field that is the text it holds until it is taken hold of: no box at rest, a tint under the pointer, its edge and the
 * focus ring while it is typed in (a line of a quote, a property beside it). An empty one, and any on a touch screen, keeps
 * a tint, so it is seen to be a field. */
export const QUIET_FIELD =
  "border-transparent bg-transparent pl-2 [&:not(select)]:pr-2 [&:is(select)]:bg-[position:right_8px_center] [&:is(select)]:pr-[26px] hover:bg-hover focus:bg-field focus:border-ring placeholder-shown:bg-surface-2 pointer-coarse:bg-surface-2 dark:bg-transparent";

/** A dialog over a dimmed page (a native modal dialog, so the browser keeps the focus in it and Escape cancels it):
 * liquid glass (index.css's .liquid, its rim and its tinted page too), 14px. */
export const DIALOG = "liquid rounded-xl border text-ink";

/** Machine text: the request's body and the figures sent to a model, an agent's setup: mono on Field, scrolling inside its
 * box. */
export const PAYLOAD =
  "payload m-0 mt-2 mb-3 max-h-[320px] overflow-auto whitespace-pre-wrap break-words rounded-md border border-border bg-field px-[14px] py-3 font-mono text-note leading-[1.5]";

/** A field's label above it: 12.5px Ink 2. */
export const FIELD_LABEL = "text-note text-ink-2";

/** The cells of an editor's table as a sheet's: the text itself, no box round each until it is pointed at or typed in; an
 * empty one, and any on a touch screen, keeps a tint, so it is seen to be a field (as QUIET_FIELD, for a whole table). */
export const QUIET_CELLS =
  "[&_td_:is(input,select,textarea):not([type=checkbox])]:-mx-2 [&_td_:is(input,select,textarea):not([type=checkbox])]:w-[calc(100%+var(--spacing)*4)] [&_td_:is(input,textarea):not([type=checkbox])]:px-2 [&_td_select]:pl-2 [&_td_:is(input,select,textarea):not([type=checkbox]):enabled:not(:focus)]:border-transparent [&_td_:is(input,select,textarea):not([type=checkbox]):enabled:not(:focus)]:bg-transparent [&_td_:is(input,select,textarea):not([type=checkbox]):enabled:not(:focus):hover]:bg-hover [&_td_:is(input,textarea):not([type=checkbox]):enabled:not(:focus):placeholder-shown]:bg-surface-2 pointer-coarse:[&_td_:is(input,select,textarea):not([type=checkbox]):enabled:not(:focus)]:bg-surface-2 pointer-coarse:[&_td_:is(input,select,textarea):not([type=checkbox])]:-mx-1 pointer-coarse:[&_td_:is(input,select,textarea):not([type=checkbox])]:w-[calc(100%+var(--spacing)*2)]";

/** On a record's editor (a calculation, a budget, a payment plan, a change order): a field that can't be changed, as on
 * an approved or signed record, reads as text, in ink at full strength, a select without its chevron; not a grey box at
 * half opacity (the QC of 2026-12-20: about 3.2:1). Checkboxes and buttons keep their own disabled look. */
export const LOCKED_FIELDS =
  "[&_:is(input:not([type=checkbox]):not([type=radio]),select,textarea):disabled]:cursor-default [&_:is(input:not([type=checkbox]):not([type=radio]),select,textarea):disabled]:border-transparent [&_:is(input:not([type=checkbox]):not([type=radio]),select,textarea):disabled]:bg-transparent [&_:is(input:not([type=checkbox]):not([type=radio]),select,textarea):disabled]:bg-none [&_:is(input:not([type=checkbox]):not([type=radio]),select,textarea):disabled]:text-ink [&_:is(input:not([type=checkbox]):not([type=radio]),select,textarea):disabled]:opacity-100";
