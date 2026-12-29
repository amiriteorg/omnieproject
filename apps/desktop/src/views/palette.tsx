import { type FirstUi, fill } from "@omnie/localization";
import { type KeyboardEvent, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { DIALOG } from "../components/page.tsx";
import { Kbd } from "../components/ui/kbd.tsx";
import { STATUS_ICON, STATUS_TONE } from "../components.tsx";
import { Icon, type IconName } from "../icons.tsx";
import { capabilities, type ProjectRow } from "../lib/ipc.ts";
import { findPlaces, findProjects, findRecords, type PaletteRecord } from "../lib/palette.ts";
import { hint, SETTINGS_HINT } from "../lib/platform.ts";
import { cn } from "../lib/utils.ts";

/** What the chosen row shows quietly: Ink 2 there, as Ink 3 on the selection's tint is under 4.5:1. */
const QUIET_ON_CHOSEN = "text-ink-3 [[aria-selected=true]_&]:text-ink-2";

// "Gå til" (⌘K, Ctrl K): a project by part of its number or name, or one of the places, without leaving the
// keyboard. A modal dialog: the page behind it can't be reached until it closes, Escape or a press outside closes
// it, and the focus goes back where it was.

export type PalettePlace =
  | "today"
  | "projects"
  | "timeline"
  | "keyFigures"
  | "toFix"
  | "crew"
  | "changeOrders"
  | "workbooks"
  | "quotes"
  | "calculations"
  | "budgets"
  | "paymentPlans"
  | "stade"
  | "hours"
  | "subcontracts"
  | "history"
  | "sources"
  | "settings";

const RECORD_ICON = {
  calculation: "calculation",
  customer: "quote",
  firm: "subcontract",
  person: "crew",
  invoice: "quote",
} as const satisfies Record<PaletteRecord["kind"], IconName>;

/** The most projects listed at once: more than fit, few enough to stay quick. */
const SHOWN = 50;

type Choice =
  /** `key` is the place's shortcut, or null for one without (Kalkulationer, which came after the numbers were given). */
  | { readonly kind: "place"; readonly place: PalettePlace; readonly label: string; readonly icon: IconName; readonly key: string | null }
  | { readonly kind: "closeMonth"; readonly label: string }
  | { readonly kind: "newCalculation"; readonly label: string }
  | { readonly kind: "newChangeOrder"; readonly label: string }
  | { readonly kind: "refresh"; readonly label: string }
  | { readonly kind: "record"; readonly of: PaletteRecord }
  | { readonly kind: "project"; readonly row: ProjectRow };

export function Palette({
  t,
  open,
  projects,
  reading = false,
  onClose,
  onPlace,
  onProject,
  onCloseMonth,
  onNewCalculation,
  onNewChangeOrder,
  onRefresh,
  readRecords,
  onRecord,
  calculations = false,
  tasks = false,
  hours = false,
  crew = true,
  history = false,
}: {
  t: FirstUi;
  open: boolean;
  projects: readonly ProjectRow[];
  /** The projects are still being read: what isn't found may only not be in yet. */
  reading?: boolean;
  onClose: () => void;
  onPlace: (place: PalettePlace) => void;
  onProject: (key: string) => void;
  /** Afslut måned, where Projekter offers it now; without it, Gå til doesn't (the QA run of 2026-12-18 looked for it here). */
  onCloseMonth?: (() => void) | undefined;
  /** Ny kalkulation, for who may make one. */
  onNewCalculation?: (() => void) | undefined;
  /** Ny aftaleseddel, for who may make one; and Hent nyeste, which every page of figures has. */
  onNewChangeOrder?: (() => void) | undefined;
  onRefresh?: (() => void) | undefined;
  /** The organization's calculations, subcontractors, their invoices and its people, found by name as the projects are (the
   * audit of 2026-12-22, U6: Gå til found none of them). Read as it opens. */
  readRecords?: (() => Promise<readonly PaletteRecord[]>) | undefined;
  onRecord?: (record: PaletteRecord) => void;
  /** Kalkulationer is offered, where the sidebar offers it. */
  calculations?: boolean;
  /** Whether I dag is offered, as in the menu. */
  tasks?: boolean;
  /** Timer is offered, where the sidebar offers it (module 7). */
  hours?: boolean;
  /** False where the sidebar leaves Bemanding out. */
  crew?: boolean;
  /** Historik is offered, where the sidebar offers it. */
  history?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const listId = useId();
  const optionId = (i: number) => `${listId}-${i}`;

  // Layout effect so a modal dialog closes (releasing top-layer inertness on <main>) before the next view's useEffect
  // moves keyboard focus onto its heading.
  useLayoutEffect(() => {
    const d = dialog.current;
    if (!d) return;
    if (open && !d.open) {
      d.showModal();
      // Scrolled where it was left, the first choice could be out of sight: it opens at the top.
      if (list.current) list.current.scrollTop = 0;
    } else if (!open && d.open) {
      d.close();
    }
  }, [open]);
  // Emptied as it closes, so it opens afresh with nothing typed: emptied as it opened, the first keys typed straight
  // after ⌘K could be wiped.
  useEffect(() => {
    if (!open) {
      setQuery("");
      setActive(0);
    }
  }, [open]);

  const [records, setRecords] = useState<readonly PaletteRecord[]>([]);
  // Read once, or not to be read: until then, what isn't found may only not be in yet.
  const [recordsIn, setRecordsIn] = useState(false);
  const recordsNow = useRef(readRecords);
  recordsNow.current = readRecords;
  useEffect(() => {
    if (!open || !recordsNow.current) return;
    let gone = false;
    // Not to be read this time: the places and the projects are found as before.
    void recordsNow.current().then(
      (read) => {
        if (gone) return;
        setRecords(read);
        setRecordsIn(true);
      },
      () => {
        if (!gone) setRecordsIn(true);
      },
    );
    return () => {
      gone = true;
    };
  }, [open]);

  const places: readonly Choice[] = [
    ...(tasks ? [{ kind: "place", place: "today", label: t.app.today, icon: "today", key: null } as const] : []),
    ...(calculations ? [{ kind: "place", place: "workbooks", label: t.app.workbooks, icon: "sheet", key: null } as const] : []),
    ...(calculations ? [{ kind: "place", place: "quotes", label: t.app.quotes, icon: "quote", key: null } as const] : []),
    ...(calculations ? [{ kind: "place", place: "calculations", label: t.app.calculations, icon: "calculation", key: null } as const] : []),
    { kind: "place", place: "projects", label: t.app.projects, icon: "projects", key: hint(1) },
    { kind: "place", place: "timeline", label: t.app.timeline, icon: "timeline", key: hint(2) },
    ...(capabilities.editing && crew ? [{ kind: "place", place: "crew", label: t.app.crew, icon: "crew", key: hint(4) } as const] : []),
    {
      kind: "place",
      place: "changeOrders",
      label: t.app.changeOrders,
      icon: "signature",
      key: hint(capabilities.editing ? 5 : 4),
    },
    ...(calculations ? [{ kind: "place", place: "stade", label: t.app.stade, icon: "stade", key: null } as const] : []),
    ...(calculations && hours ? [{ kind: "place", place: "hours", label: t.app.hours, icon: "hours", key: null } as const] : []),
    ...(calculations ? [{ kind: "place", place: "subcontracts", label: t.app.subcontracts, icon: "subcontract", key: null } as const] : []),
    { kind: "place", place: "keyFigures", label: t.app.keyFigures, icon: "keyFigures", key: null },
    ...(calculations ? [{ kind: "place", place: "budgets", label: t.app.budgets, icon: "budget", key: null } as const] : []),
    ...(calculations ? [{ kind: "place", place: "paymentPlans", label: t.app.paymentPlans, icon: "paymentPlan", key: null } as const] : []),
    { kind: "place", place: "toFix", label: t.app.toFix, icon: "attention", key: hint(3) },
    { kind: "place", place: "sources", label: t.app.sources, icon: "sources", key: hint(capabilities.editing ? 6 : 5) },
    ...(history ? [{ kind: "place", place: "history", label: t.app.history, icon: "history", key: null } as const] : []),
    { kind: "place", place: "settings", label: t.app.settings, icon: "settings", key: SETTINGS_HINT },
    ...(onNewCalculation ? [{ kind: "newCalculation", label: t.calculation.newEstimate } as const] : []),
    ...(onNewChangeOrder ? [{ kind: "newChangeOrder", label: t.palette.newChangeOrder } as const] : []),
    ...(onRefresh ? [{ kind: "refresh", label: t.app.refresh } as const] : []),
    ...(onCloseMonth ? [{ kind: "closeMonth", label: t.closes.close } as const] : []),
  ];
  const found = useMemo(() => findProjects(projects, query), [projects, query]);
  // The places that fit, the best first, then in the sidebar's order: by a word they are also known by too.
  const placesFound = findPlaces(
    places.flatMap((c) =>
      c.kind === "project" || c.kind === "record"
        ? []
        : [{ c, label: c.label, also: c.kind === "place" ? t.palette.also[c.place] : t.palette.also[c.kind] }],
    ),
    query,
  );
  // The rest only once something is typed: opened, it is the places and the projects.
  const written = useMemo(() => (query.trim() === "" ? [] : findRecords(records, query)), [records, query]);
  const choices: readonly Choice[] = [
    ...placesFound.map((x) => x.c),
    ...found.slice(0, SHOWN).map((row): Choice => ({ kind: "project", row })),
    ...written.slice(0, SHOWN).map((of): Choice => ({ kind: "record", of })),
  ];
  const rest = Math.max(0, found.length - SHOWN) + Math.max(0, written.length - SHOWN);
  const at = Math.min(active, choices.length - 1);
  // "Intet passer" only when everything has been looked through.
  const waiting = reading || (choices.length === 0 && readRecords !== undefined && !recordsIn);

  // A press on the backdrop is a press on the dialog itself: pressed and let go there, it closes, as Escape does. A
  // drag that only starts or only ends there doesn't (its click goes to the dialog too, as their common ancestor, so
  // where the press and the release were is kept). A press anywhere in it but the field keeps the focus in the
  // field, so the keys still work the list.
  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    let pressed = false;
    let released = false;
    const down = (e: MouseEvent) => {
      pressed = e.target === d;
      if (e.target !== field.current) e.preventDefault();
    };
    const up = (e: MouseEvent) => {
      released = e.target === d;
    };
    const away = (e: MouseEvent) => {
      if (pressed && released && e.target === d) onClose();
      pressed = false;
      released = false;
    };
    d.addEventListener("mousedown", down);
    d.addEventListener("mouseup", up);
    d.addEventListener("click", away);
    return () => {
      d.removeEventListener("mousedown", down);
      d.removeEventListener("mouseup", up);
      d.removeEventListener("click", away);
    };
  }, [onClose]);

  // The active choice stays in view as the arrows move it.
  useEffect(() => {
    document.getElementById(`${listId}-${at}`)?.scrollIntoView({ block: "nearest" });
  }, [at, listId]);

  const choose = (choice: Choice | undefined) => {
    if (!choice) return;
    onClose();
    if (choice.kind === "place") onPlace(choice.place);
    else if (choice.kind === "closeMonth") onCloseMonth?.();
    else if (choice.kind === "newCalculation") onNewCalculation?.();
    else if (choice.kind === "newChangeOrder") onNewChangeOrder?.();
    else if (choice.kind === "refresh") onRefresh?.();
    else if (choice.kind === "record") onRecord?.(choice.of);
    else onProject(choice.row.key);
  };
  const keys = (e: KeyboardEvent) => {
    const last = choices.length - 1;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (last < 0) return;
      setActive(e.key === "ArrowDown" ? (at >= last ? 0 : at + 1) : at <= 0 ? last : at - 1);
    } else if (e.key === "Enter") {
      // Enter that ends an input method's composition (a Japanese or Chinese word) isn't a choice.
      if (e.nativeEvent.isComposing || e.keyCode === 229) return;
      e.preventDefault();
      choose(choices[at]);
    }
  };

  return (
    // Escape cancels the dialog at once, and its close event follows a moment later: closed is said on the cancel,
    // so a ⌘K in between opens it again rather than toggling a state that is behind. A late close event after ⌘K
    // opened it again is about the time before, and mustn't close it.
    <dialog
      ref={dialog}
      // 560px, 12vh from the top, the shared dialog look; its field the dialog's top, the list scrolling under it.
      className={cn(
        DIALOG,
        "palette m-auto mt-[12vh] max-h-[min(520px,calc(100vh-120px))] w-[min(560px,calc(100vw-48px))] overflow-hidden p-0 open:flex open:flex-col",
      )}
      aria-label={t.palette.label}
      onCancel={onClose}
      onClose={() => {
        if (!dialog.current?.open) onClose();
      }}
    >
      {/* The field is the dialog's top: its focus shows as a 2px focus-ink line along its foot. */}
      <div className="flex items-center gap-[10px] border-border border-b px-4 py-3 text-ink-3 focus-within:shadow-[inset_0_-2px_0_var(--accent)]">
        <Icon name="search" size={16} />
        <input
          ref={field}
          className="min-w-0 flex-1 rounded-none border-0 bg-transparent p-0 text-title text-ink focus-visible:outline-hidden placeholder:text-ink-3"
          type="text"
          role="combobox"
          aria-expanded="true"
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={choices.length > 0 ? optionId(at) : undefined}
          aria-label={readRecords ? t.palette.placeholderAll : t.palette.placeholder}
          placeholder={readRecords ? t.palette.placeholderAll : t.palette.placeholder}
          autoComplete="off"
          spellCheck={false}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
          onKeyDown={keys}
        />
      </div>
      <div ref={list} id={listId} role="listbox" aria-label={t.palette.choices} className="palette-list overflow-y-auto p-[6px]">
        {choices.map((choice, i) => (
          // The focus stays in the field, whose keys work the list (aria-activedescendant): the arrows and the
          // pointer choose, Enter or a click opens. An option can take the focus, but isn't a tab stop.
          // biome-ignore lint/a11y/useKeyWithClickEvents: the field's keys work the list
          <div
            key={
              choice.kind === "place"
                ? choice.place
                : choice.kind === "project"
                  ? choice.row.key
                  : choice.kind === "record"
                    ? `${choice.of.kind}:${choice.of.id}`
                    : choice.kind
            }
            id={optionId(i)}
            role="option"
            tabIndex={-1}
            aria-selected={i === at}
            // The row the arrows or the pointer are on: the selection's tint and an inset ring of focus ink, as the
            // field keeps the focus and Enter takes this row (lesson (c): an indicator of 3:1 or more); under forced
            // colours, where fills and shadows vanish, outlined instead.
            className="flex cursor-pointer items-center gap-[10px] rounded-[8px] px-[10px] py-2 text-ink-2 aria-selected:bg-highlight aria-selected:text-ink aria-selected:shadow-[inset_0_0_0_1px_var(--accent)] forced-colors:aria-selected:-outline-offset-2 forced-colors:aria-selected:outline-2 forced-colors:aria-selected:outline-[CanvasText] forced-colors:aria-selected:outline-solid"
            onPointerMove={() => setActive(i)}
            onClick={() => choose(choice)}
          >
            {choice.kind === "place" ? (
              <>
                <Icon name={choice.icon} size={16} />
                <span className="option-name min-w-0 truncate">{choice.label}</span>
                {/* Its shortcut, where "Sted" stood on every place (the UI/UX critique of 2026-12-08): the way there
                    without Gå til next time; the same chip as the sidebar's ⌘K. */}
                {choice.key === null ? null : (
                  <Kbd className={cn("option-side option-key ml-auto border border-input bg-transparent", QUIET_ON_CHOSEN)}>
                    {choice.key}
                  </Kbd>
                )}
              </>
            ) : choice.kind === "closeMonth" ||
              choice.kind === "newCalculation" ||
              choice.kind === "newChangeOrder" ||
              choice.kind === "refresh" ? (
              <>
                <Icon name={choice.kind === "closeMonth" ? "check" : choice.kind === "refresh" ? "refresh" : "plus"} size={16} />
                <span className="option-name min-w-0 truncate">{choice.label}</span>
              </>
            ) : choice.kind === "record" ? (
              <>
                <Icon name={RECORD_ICON[choice.of.kind]} size={16} />
                <span className="option-name min-w-0 truncate">{choice.of.name}</span>
                {/* A firm has a contract on each of its projects: the number tells them apart. */}
                <span className={cn("option-side ml-auto flex-none text-note", QUIET_ON_CHOSEN)}>
                  {t.palette.record[choice.of.kind]}
                  {choice.of.kind === "firm" && choice.of.number ? ` · ${choice.of.number}` : ""}
                  {choice.of.of ? ` · ${choice.of.of}` : ""}
                  {choice.of.offer ? ` · ${choice.of.offer}` : ""}
                </span>
              </>
            ) : (
              <>
                <span className={cn("option-number min-w-[3.5ch] flex-none whitespace-nowrap tabular-nums", QUIET_ON_CHOSEN)}>
                  {choice.row.number}
                </span>
                <span className="option-name min-w-0 truncate">{choice.row.name}</span>
                {/* Its status as the list and Tidslinje draw it: the icon in the status's colour, then the word (the
                    review of 2026-12-21 found the word alone, in grey). */}
                <span className={cn("option-side ml-auto flex flex-none items-center gap-1.5 text-note", QUIET_ON_CHOSEN)}>
                  <span className={cn("option-status inline-flex", STATUS_TONE[choice.row.status])} aria-hidden="true">
                    <Icon name={STATUS_ICON[choice.row.status]} size={14} />
                  </span>
                  {t.status[choice.row.status]}
                </span>
              </>
            )}
          </div>
        ))}
      </div>
      {/* What was found, said as it changes: how many choices to a screen reader, nothing or more than shown to all. */}
      <div role="status" className="[&>p]:m-0 [&>p]:border-border [&>p]:border-t [&>p]:px-4 [&>p]:py-[10px] [&>p]:text-ink-3">
        {waiting ? <p>{t.app.loading}</p> : null}
        {choices.length === 0 ? (
          waiting ? null : (
            <p>{t.palette.none}</p>
          )
        ) : (
          <span className="sr-only">{choices.length === 1 ? t.palette.foundOne : fill(t.palette.found, { count: choices.length })}</span>
        )}
        {rest > 0 ? <p>{rest === 1 ? t.palette.moreOne : fill(t.palette.more, { count: rest })}</p> : null}
      </div>
    </dialog>
  );
}
