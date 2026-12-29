import { type DesktopUi, fill, type Lang } from "@omnie/localization";
import { Dialog as DialogPrimitive } from "radix-ui";
import { type KeyboardEvent, type MouseEvent, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { AboutButton, AboutText, useAbout } from "../components/panel.tsx";
import { FADE_RIGHT, useScrollEdges } from "../components/scroll-x.tsx";
import { Ring } from "../components/shell/mark.tsx";
import { Button } from "../components/ui/button.tsx";
import { Switch } from "../components/ui/switch.tsx";
import { errorText } from "../components.tsx";
import { Icon } from "../icons.tsx";
import { api, errorCode, type WorkbookView } from "../lib/ipc.ts";
import {
  cellText,
  columnName,
  formulaPieces,
  inside,
  leftOut,
  type Place,
  type Reference,
  type RowPart,
  refName,
  rowParts,
} from "../lib/sheet-view.ts";
import { cn } from "../lib/utils.ts";

// The sheet view: any workbook of the Budgetark source, opened as it is, a sheet at a time. Its values, its formulas
// (read, never run) in a formula bar, and the cells a formula uses marked on the sheet, so a person can check how a
// figure is made without leaving Omnie. Nothing is changed, kept or sent: the file is read where the rest is read
// (the desktop's reading process, the web build's worker), and the answer lives only while the dialog is open.

/** Rows drawn at first, and added each time more are asked for: a long sheet stays quick on a phone. */
const PAGE = 200;

/** How each row of a bare sheet is drawn, so the eye finds its heads and totals: nothing of the file is changed. */
const PART: Readonly<Record<RowPart, string>> = {
  // Runs over the empty cells beside it, as in Excel, and makes its column no wider.
  title: "relative z-[1] overflow-visible! font-semibold text-title [&>span]:block [&>span]:w-0",
  // Stays under the letters while its rows go by.
  head: "sticky top-[27px] z-[9] border-b-line-strong bg-surface-2 font-semibold text-ink-2",
  part: "pt-2.5 font-semibold",
  total: "border-t border-t-line-strong bg-surface-2 font-semibold",
  line: "",
};

type Sheet = NonNullable<WorkbookView["sheet"]>;

function errorWords(t: DesktopUi, code: string): string {
  if (Object.hasOwn(t.sheet.error, code)) return t.sheet.error[code as keyof DesktopUi["sheet"]["error"]];
  if (Object.hasOwn(t.sources.fileProblem, code)) return t.sources.fileProblem[code as keyof DesktopUi["sources"]["fileProblem"]];
  return errorText(t, code);
}

/** A button that opens the sheet view of one file; the view is read only once it is opened. */
export function OpenSheets({
  t,
  lang,
  file,
  label,
  className,
}: {
  t: DesktopUi;
  lang: Lang;
  file: string;
  label: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <>
      <Button
        ref={button}
        type="button"
        variant="outline"
        size="sm"
        className={cn("border-input bg-surface-2 text-ink hover:bg-hover dark:bg-surface-2", className)}
        onClick={() => setOpen(true)}
      >
        <Icon name="sheet" />
        {label}
        {/* Which file, for a screen reader: the visible words come first in the name, as they must. */}
        <span className="sr-only">{file}</span>
      </Button>
      {open ? (
        <SheetViewer
          t={t}
          lang={lang}
          file={file}
          onClose={() => {
            setOpen(false);
            // Back to where the person was: the button, whatever was clicked inside meanwhile.
            requestAnimationFrame(() => button.current?.focus());
          }}
        />
      ) : null}
    </>
  );
}

export function SheetViewer({ t, lang, file, onClose }: { t: DesktopUi; lang: Lang; file: string; onClose: () => void }) {
  const [view, setView] = useState<WorkbookView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<Place | null>(null);
  const [formulasShown, setFormulasShown] = useState(false);
  const [shownRows, setShownRows] = useState(PAGE);
  const [notice, setNotice] = useState<string | null>(null);
  const grid = useRef<HTMLElement>(null);
  // On a phone the sheet's money columns lay out of sight with no hint (the audit of 2026-12-21): while there is more to
  // the right, its right edge fades, as every table that scrolls sideways does.
  const { watch, more } = useScrollEdges(grid);
  // What the viewer shows, and what it doesn't, in a few words; the whole of it behind the ⓘ (the audit of 2026-12-21).
  const about = useAbout();
  const asked = useRef(0);
  const formulasId = useId();

  const load = useCallback(
    (sheet: number | null, then: Place | null = null) => {
      asked.current += 1;
      const mine = asked.current;
      setLoading(true);
      setError(null);
      setNotice(null);
      api.viewWorkbook(file, sheet ?? undefined).then(
        (answer) => {
          if (mine !== asked.current) return;
          setView(answer);
          setSelected(then);
          setShownRows(Math.max(PAGE, then ? Math.ceil((then.r + 1) / PAGE) * PAGE : PAGE));
          setLoading(false);
        },
        (e: unknown) => {
          if (mine !== asked.current) return;
          setError(errorCode(e));
          setLoading(false);
        },
      );
    },
    [file],
  );

  useEffect(() => load(null), [load]);

  const sheet = view?.sheet ?? null;
  const sheetName = sheet ? (view?.sheets[sheet.index]?.name ?? "") : "";
  const formulas = useMemo(() => new Map((sheet?.formulas ?? []).map(([r, c, f]) => [`${r}:${c}`, f])), [sheet]);
  const formula = selected ? (formulas.get(`${selected.r}:${selected.c}`) ?? null) : null;
  const pieces = useMemo(() => (formula === null ? [] : formulaPieces(formula)), [formula]);
  // The cells the chosen formula uses on this sheet: marked, so the figure can be checked against them.
  const used = useMemo(
    () => pieces.flatMap((p) => (p.ref && (p.ref.sheet === null || p.ref.sheet.toLowerCase() === sheetName.toLowerCase()) ? [p.ref] : [])),
    [pieces, sheetName],
  );
  const parts = useMemo(() => rowParts(sheet?.rows ?? []), [sheet]);
  // A head stands over its column: to the right where figures do.
  const figured = useMemo(() => {
    const at = new Set<number>();
    for (const row of sheet?.rows ?? [])
      for (const [c, cell] of row.entries()) if (typeof cell === "object" && cell !== null && "n" in cell) at.add(c);
    return at;
  }, [sheet]);
  const columns = sheet?.rows[0]?.length ?? 0;
  const rows = sheet?.rows.length ?? 0;

  // The chosen cell is kept in sight as the keys move it.
  useEffect(() => {
    if (!selected) return;
    grid.current
      ?.querySelector(`[data-r="${selected.r}"][data-c="${selected.c}"]`)
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [selected]);

  const choose = (place: Place) => {
    if (place.r >= shownRows) setShownRows(Math.ceil((place.r + 1) / PAGE) * PAGE);
    setSelected(place);
  };

  const follow = (ref: Reference) => {
    setNotice(null);
    if (ref.sheet === null || ref.sheet.toLowerCase() === sheetName.toLowerCase()) {
      if (ref.from.r < rows && ref.from.c < columns) choose(ref.from);
      return;
    }
    const index = view?.sheets.findIndex((s) => s.name.toLowerCase() === ref.sheet?.toLowerCase()) ?? -1;
    if (index < 0) setNotice(fill(t.sheet.notOnSheet, { sheet: ref.sheet }));
    else load(index, ref.from);
  };

  const onKey = (event: KeyboardEvent<HTMLElement>) => {
    if (!sheet || rows === 0) return;
    const at = selected ?? { r: 0, c: 0 };
    const move: Record<string, Place> = {
      ArrowUp: { r: Math.max(0, at.r - 1), c: at.c },
      ArrowDown: { r: Math.min(rows - 1, at.r + 1), c: at.c },
      ArrowLeft: { r: at.r, c: Math.max(0, at.c - 1) },
      ArrowRight: { r: at.r, c: Math.min(columns - 1, at.c + 1) },
      Home: { r: at.r, c: 0 },
      End: { r: at.r, c: columns - 1 },
    };
    const next = move[event.key];
    if (!next) return;
    event.preventDefault();
    choose(selected ? next : at);
  };

  const onCell = (event: MouseEvent<HTMLTableSectionElement>) => {
    const cell = (event.target as HTMLElement).closest<HTMLElement>("[data-r]");
    if (!cell) return;
    choose({ r: Number(cell.dataset.r), c: Number(cell.dataset.c) });
    grid.current?.focus({ preventScroll: true });
  };

  const cut = sheet ? leftOut(sheet) : { rows: null, columns: null };
  const format = view ? t.sheet.format[view.format] : null;

  return (
    <DialogPrimitive.Root open onOpenChange={(open) => (open ? null : onClose())}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="liquid-scrim fixed inset-0 z-50" />
        <DialogPrimitive.Content
          className="sheet-viewer liquid fixed inset-0 z-[52] flex min-h-0 flex-col overflow-hidden border-border sm:inset-4 sm:rounded-xl sm:border lg:inset-8"
          aria-describedby={undefined}
        >
          <header className="flex items-start gap-3 border-border border-b px-4 pt-3 pb-2.5 sm:px-5">
            <div className="grid min-w-0 flex-1 gap-0.5">
              <DialogPrimitive.Title className="m-0 truncate font-semibold text-title text-ink">{file}</DialogPrimitive.Title>
              <p className="sheet-lead m-0 flex items-center gap-1 text-note text-ink-3">
                <span className="min-w-0">{format ? `${format} · ${t.sheet.leadShort}` : t.sheet.leadShort}</span>
                <AboutButton about={about} />
              </p>
              <AboutText about={about} className="text-note">
                {t.sheet.lead}
              </AboutText>
            </div>
            <DialogPrimitive.Close asChild>
              <Button type="button" variant="ghost" size="icon" aria-label={t.sheet.close} className="shrink-0 text-ink-2">
                <Icon name="close" />
              </Button>
            </DialogPrimitive.Close>
          </header>

          {view && view.sheets.length > 1 ? (
            <nav aria-label={t.sheet.sheets} className="sheet-tabs flex gap-1 overflow-x-auto border-border border-b px-3 py-1.5 sm:px-4">
              {view.sheets.map((s, i) => (
                <button
                  // biome-ignore lint/suspicious/noArrayIndexKey: a workbook's sheets are listed in their order, and two may share a name.
                  key={i}
                  type="button"
                  aria-current={sheet?.index === i ? "page" : undefined}
                  onClick={() => (sheet?.index === i ? null : load(i))}
                  className={cn(
                    "shrink-0 whitespace-nowrap rounded-md px-2.5 py-1 text-body text-ink-2 hover:bg-hover",
                    sheet?.index === i && "bg-surface-2 font-medium text-ink shadow-[inset_0_0_0_1px_var(--border)]",
                    s.hidden && "italic",
                  )}
                >
                  {s.hidden ? `${s.name} (${t.sheet.hidden})` : s.name}
                </button>
              ))}
            </nav>
          ) : null}

          {sheet ? (
            <div className="formula-bar flex flex-wrap items-center gap-x-3 gap-y-1.5 border-border border-b px-4 py-2 sm:px-5">
              <output
                aria-label={t.sheet.cell}
                className="min-w-[4.5rem] rounded-md border border-border bg-surface-2 px-2 py-0.5 text-center font-mono text-note text-ink"
              >
                {selected ? refName(selected) : "–"}
              </output>
              <div role="status" aria-label={t.sheet.formulaBar} className="min-w-0 flex-1 basis-[16rem] font-mono text-note text-ink">
                {selected === null ? (
                  <span className="font-sans text-ink-3">{t.sheet.pickCell}</span>
                ) : formula !== null ? (
                  <span className="break-all">
                    <span className="text-ink-3">=</span>
                    {pieces.map((p, i) =>
                      p.ref ? (
                        <button
                          // biome-ignore lint/suspicious/noArrayIndexKey: a formula's pieces are in its order, and a reference may repeat.
                          key={i}
                          type="button"
                          className="rounded-sm text-primary underline decoration-dotted underline-offset-2 hover:bg-hover"
                          aria-label={
                            p.ref.sheet
                              ? fill(t.sheet.goToSheet, { ref: refName(p.ref.from), sheet: p.ref.sheet })
                              : fill(t.sheet.goTo, { ref: refName(p.ref.from) })
                          }
                          onClick={() => p.ref && follow(p.ref)}
                        >
                          {p.text}
                        </button>
                      ) : (
                        // biome-ignore lint/suspicious/noArrayIndexKey: as above.
                        <span key={i}>{p.text}</span>
                      ),
                    )}
                  </span>
                ) : (
                  <span>
                    <SelectedValue t={t} lang={lang} sheet={sheet} at={selected} />{" "}
                    <span className="ml-2 font-sans text-note text-ink-3">{t.sheet.noFormula}</span>
                  </span>
                )}
              </div>
              <label htmlFor={formulasId} className="ml-auto flex shrink-0 items-center gap-2 text-body text-ink-2">
                <Switch id={formulasId} checked={formulasShown} onCheckedChange={setFormulasShown} />
                {t.sheet.showFormulas}
              </label>
            </div>
          ) : null}

          <div className="relative min-h-0 flex-1">
            {loading ? (
              <p role="status" className="m-0 flex items-center gap-2 px-5 py-4 text-ink-3">
                <Ring className="size-4 motion-safe:animate-spin" />
                {t.sheet.reading}
              </p>
            ) : error ? (
              <p role="alert" className="banner critical m-4">
                {errorWords(t, error)}
              </p>
            ) : view?.problem ? (
              <p role="alert" className="banner warning m-4">
                {t.sheet.problem[view.problem]}
              </p>
            ) : sheet && rows === 0 ? (
              <p className="m-0 px-5 py-4 text-ink-3">{t.sheet.empty}</p>
            ) : sheet ? (
              <section
                ref={watch}
                aria-label={fill(t.sheet.table, { sheet: sheetName })}
                aria-describedby={`${formulasId}-keys`}
                // biome-ignore lint/a11y/noNoninteractiveTabindex: the sheet scrolls (a scrolling region is reached by Tab), and its cells are chosen with the arrow keys.
                tabIndex={0}
                onKeyDown={onKey}
                className={cn(
                  "sheet-grid absolute inset-0 overflow-auto overscroll-contain focus-visible:outline-2 focus-visible:outline-ring focus-visible:-outline-offset-2",
                  more && cn("more", FADE_RIGHT),
                )}
              >
                <table className="border-separate border-spacing-0 text-note tabular-nums">
                  <caption className="sr-only">{fill(t.sheet.table, { sheet: sheetName })}</caption>
                  <thead>
                    <tr>
                      <th
                        scope="col"
                        className="sticky top-0 left-0 z-30 min-w-10 border-border border-r border-b bg-surface-2 px-1.5 font-normal text-note text-ink-3"
                      >
                        <span className="sr-only">{t.sheet.row}</span>
                      </th>
                      {Array.from({ length: columns }, (_, c) => (
                        <th
                          // biome-ignore lint/suspicious/noArrayIndexKey: a column is its place.
                          key={c}
                          scope="col"
                          className={cn(
                            "sticky top-0 z-20 border-border border-r border-b bg-surface-2 px-2 py-1 font-normal text-note text-ink-3",
                            selected?.c === c && "bg-hover text-ink",
                          )}
                        >
                          {columnName(c)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  {/* biome-ignore lint/a11y/useKeyWithClickEvents: the sheet's arrow keys choose a cell, as a click does */}
                  <tbody onClick={onCell}>
                    {sheet.rows.slice(0, shownRows).map((row, r) => (
                      // biome-ignore lint/suspicious/noArrayIndexKey: a row is its place.
                      <tr key={r}>
                        <th
                          scope="row"
                          className={cn(
                            "sticky left-0 z-10 border-border border-r border-b bg-surface-2 px-1.5 text-right font-normal text-note text-ink-3",
                            selected?.r === r && "bg-hover text-ink",
                            parts[r] === "head" && "top-[27px] z-[11]",
                          )}
                        >
                          {r + 1}
                        </th>
                        {row.map((cell, c) => {
                          const f = formulas.get(`${r}:${c}`);
                          const shown = cellText(lang, cell);
                          const isSelected = selected?.r === r && selected.c === c;
                          const isUsed = used.some((u) => inside(u, { r, c }));
                          const part = parts[r] ?? "line";
                          return (
                            <td
                              // biome-ignore lint/suspicious/noArrayIndexKey: a cell is its place.
                              key={c}
                              data-r={r}
                              data-c={c}
                              title={f === undefined ? undefined : `=${f}`}
                              className={cn(
                                "max-w-[22rem] max-sm:max-w-[10.5rem] cursor-cell truncate whitespace-nowrap border-border border-r border-b bg-card px-2 py-[3px] text-ink",
                                (shown.kind === "number" || shown.kind === "bool") && !(formulasShown && f) && "text-right",
                                (part !== "title" || shown.kind !== "empty") && PART[part],
                                part === "head" && figured.has(c) && c > 0 && "text-right",
                                shown.kind === "number" && shown.text.startsWith("−") && "text-bad",
                                shown.kind === "error" && "text-warn",
                                f !== undefined && "bg-[linear-gradient(135deg,var(--ink-3)_0_3.5px,transparent_3.5px)] bg-no-repeat",
                                isUsed && "bg-primary/10",
                                isSelected && cn(part !== "head" && "relative", "outline-2 outline-primary -outline-offset-2"),
                              )}
                            >
                              {formulasShown && f !== undefined ? (
                                <span className="font-mono text-note text-ink-2">={f}</span>
                              ) : (
                                <span>
                                  <ShownCell t={t} shown={shown} />
                                </span>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
            ) : null}
          </div>

          {sheet && rows > 0 ? (
            <footer className="grid gap-1 border-border border-t px-4 py-2 text-note text-ink-3 sm:px-5">
              <p className="m-0 flex flex-wrap items-center gap-x-4 gap-y-1">
                <span className="inline-flex items-center gap-1.5">
                  <span
                    aria-hidden="true"
                    className="inline-block size-3 border border-border bg-[linear-gradient(135deg,var(--ink-3)_0_3.5px,transparent_3.5px)]"
                  />
                  {t.sheet.calculated}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span aria-hidden="true" className="inline-block size-3 border border-border bg-card" />
                  {t.sheet.typed}
                </span>
                <span id={`${formulasId}-keys`} className="hidden sm:inline">
                  {t.sheet.keys}
                </span>
              </p>
              {shownRows < rows ? (
                <p className="m-0 flex flex-wrap items-center gap-3">
                  {fill(t.sheet.shown, { rows: shownRows, total: rows })}
                  <Button type="button" variant="outline" size="sm" onClick={() => setShownRows((n) => n + PAGE)}>
                    {fill(t.sheet.more, { count: Math.min(PAGE, rows - shownRows) })}
                  </Button>
                </p>
              ) : null}
              {cut.rows !== null ? <p className="m-0">{fill(t.sheet.cutRows, { rows, totalRows: cut.rows })}</p> : null}
              {cut.columns !== null ? <p className="m-0">{fill(t.sheet.cutColumns, { columns, totalColumns: cut.columns })}</p> : null}
              {sheet.formulasLeftOut ? <p className="m-0">{t.sheet.formulasLeftOut}</p> : null}
              {notice ? (
                <p role="status" className="m-0 text-warn">
                  {notice}
                </p>
              ) : null}
            </footer>
          ) : null}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

function ShownCell({ t, shown }: { t: DesktopUi; shown: ReturnType<typeof cellText> }) {
  switch (shown.kind) {
    case "empty":
      return null;
    case "bool":
      return <>{shown.value ? t.sheet.yes : t.sheet.no}</>;
    default:
      return <>{shown.text}</>;
  }
}

function SelectedValue({ t, lang, sheet, at }: { t: DesktopUi; lang: Lang; sheet: Sheet; at: Place }) {
  const shown = cellText(lang, sheet.rows[at.r]?.[at.c] ?? null);
  return shown.kind === "empty" ? null : <ShownCell t={t} shown={shown} />;
}
