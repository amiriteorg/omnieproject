import { type DesktopUi, fill, type Lang } from "@omnie/localization";
import { type ReactNode, useId, useMemo } from "react";
import type { Loaded } from "../app.tsx";
import { EMPTY, LINK, PAGE_BODY, PageHead } from "../components/page.tsx";
import { PANEL_FOOT, Panel, QuietButton } from "../components/panel.tsx";
import { Ring } from "../components/shell/mark.tsx";
import { ExportButton } from "../components.tsx";
import { Icon } from "../icons.tsx";
import { toFixReport } from "../lib/export.ts";
import { countFixes, moreText, type SheetFixes, sheetsToFix } from "../lib/to-fix.ts";
import { cn } from "../lib/utils.ts";

// Til rettelse: every Budgetark's problems in one place, so the sheets can be fixed in one go. A project's name
// opens its page. Read from the sheets only.

/** A section title, as every panel's. */
export const FIX_HEADING = "m-0 font-semibold text-title text-ink tracking-[-0.005em]";

/** A Budgetark's things to fix: each on its own line with the amber attention icon, how many more the sheet holds, and
 * the file. On Til rettelse under its project, and on a project's page above its key figures. */
export function FixPanel({
  heading,
  labelledBy,
  fixes,
  more,
  file,
  fileName,
  reread,
}: {
  heading: ReactNode;
  labelledBy: string;
  fixes: readonly string[];
  more: string | null;
  /** "Fil: ", before the file's name. */
  file: string;
  fileName: string | null;
  /** Reads the sheets again, once the person has fixed this one: beside its file. "Læser…" while it reads. */
  reread?: { readonly label: string; readonly reading: string; readonly busy: boolean; readonly run: () => void };
}) {
  return (
    <Panel className="to-fix mb-4 grid gap-2.5 px-5 pt-4 pb-[18px]" aria-labelledby={labelledBy}>
      {heading}
      {fixes.length > 0 ? (
        <ul className="m-0 grid list-none gap-1.5 p-0">
          {fixes.map((fix) => (
            <li key={fix} className="flex items-start gap-[9px]">
              <Icon name="attention" size={16} className="mt-0.5 text-warn" />
              <span>{fix}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {more ? <p className="m-0 text-ink-3">{more}</p> : null}
      {fileName || reread ? (
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          {fileName ? (
            <p className="m-0 min-w-0 text-ink-3 [overflow-wrap:anywhere]">
              {file}
              <span className="font-mono text-note">{fileName}</span>
            </p>
          ) : null}
          {/* Fixed in the sheet, it is read again from here: the one thing to do next. */}
          {reread ? (
            <QuietButton className="ml-auto" aria-disabled={reread.busy} onClick={() => (reread.busy ? undefined : reread.run())}>
              {reread.busy ? <Ring className="size-[15px] motion-safe:animate-spin" /> : <Icon name="refresh" size={15} />}
              {reread.busy ? reread.reading : reread.label}
            </QuietButton>
          ) : null}
        </div>
      ) : null}
    </Panel>
  );
}

function Sheet({ t, sheet, open, loaded }: { t: DesktopUi; sheet: SheetFixes; open: (key: string) => void; loaded: Loaded }) {
  const id = useId();
  const { row, fixes, more } = sheet;
  return (
    <FixPanel
      // A sheet's heading is its project, which it opens: a heading's weight, underlined on hover as a link is, the
      // number in Tertiary Ink, as in the list.
      heading={
        <h2 id={id} className={cn("sheet-title", FIX_HEADING)}>
          <button
            type="button"
            className="row-link cursor-pointer border-0 bg-transparent p-0 text-left font-semibold text-inherit decoration-[var(--line-strong)] underline-offset-[3px] hover:underline"
            onClick={() => open(row.key)}
          >
            <span className="number mr-1 text-ink-3">{row.number}</span> {row.name}
          </button>
        </h2>
      }
      labelledBy={id}
      fixes={fixes.map((fix) => fix.shown)}
      more={more > 0 ? moreText(t, fixes.length, more) : null}
      file={`${t.project.file}: `}
      fileName={row.plan?.file ?? null}
      reread={{ label: t.app.refresh, reading: t.app.reading, busy: loaded.loading, run: () => void loaded.reload() }}
    />
  );
}

/** A note under the sheets; one ending "Se Kilder." takes the person there, where the files that couldn't be used are
 * listed. The file keeps the words as they are. */
export function Note({ t, note, toSources }: { t: DesktopUi; note: string; toSources: () => void }) {
  const link = `${t.toFix.seeSources}.`;
  if (!note.endsWith(link)) return <p className="m-0 text-ink-3">{note}</p>;
  return (
    <p className="m-0 text-ink-3">
      {note.slice(0, -link.length)}
      <button type="button" className={LINK} onClick={toSources}>
        {t.toFix.seeSources}
      </button>
      .
    </p>
  );
}

export function ToFixView({
  t,
  lang,
  loaded,
  open,
  toSources,
}: {
  t: DesktopUi;
  lang: Lang;
  loaded: Loaded;
  open: (key: string) => void;
  /** Goes to Kilder, from the note on the files that couldn't be used. */
  toSources: () => void;
}) {
  const projects = loaded.data?.projects;
  const sheets = useMemo(() => sheetsToFix(t, lang, projects ?? []), [t, lang, projects]);
  const count = countFixes(sheets);
  const files = loaded.data?.files.problems.length ?? 0;
  const anySheet = (projects ?? []).some((p) => p.plan !== null);
  // What the page says under the sheets: files that couldn't be read as a Budgetark, and where all this is from.
  const notes = [...(files === 0 ? [] : [files === 1 ? t.toFix.filesOne : fill(t.toFix.files, { count: files })]), t.toFix.note];
  const summary =
    count === 1
      ? t.toFix.summaryOne
      : sheets.length === 1
        ? fill(t.toFix.summaryOneSheet, { count })
        : fill(t.toFix.summary, { count, sheets: sheets.length });

  return (
    <section className="view">
      <div className={PAGE_BODY}>
        <PageHead
          title={t.app.toFix}
          actions={
            sheets.length > 0 ? (
              <ExportButton below t={t} lang={lang} words={() => [t.export.fixes]} report={() => toFixReport(t, sheets, notes)} />
            ) : null
          }
        />
        {!loaded.data ? null : sheets.length === 0 ? (
          <p className={EMPTY}>{anySheet ? t.toFix.nothing : t.toFix.noSheets}</p>
        ) : (
          <>
            {/* The page's one answer, over the sheets, as the other pages' is. */}
            <p className="to-fix-says m-0 mb-1 font-semibold text-figure text-ink leading-[1.3] tracking-[-0.018em] tabular-nums">
              {summary}
            </p>
            {sheets.map((sheet) => (
              <Sheet key={sheet.row.key} t={t} sheet={sheet} open={open} loaded={loaded} />
            ))}
          </>
        )}
        {loaded.data ? (
          <footer className={PANEL_FOOT}>
            {notes.map((note) => (
              <Note key={note} t={t} note={note} toSources={toSources} />
            ))}
          </footer>
        ) : null}
      </div>
    </section>
  );
}
