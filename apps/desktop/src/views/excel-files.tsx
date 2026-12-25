import { type DesktopUi, fill, formatAgo, formatDateTime, type Lang, shortDates, TIME_ZONE } from "@omnie/localization";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import { type MoreAction, MoreMenu } from "../components/more-menu.tsx";
import { QuietButton } from "../components/panel.tsx";
import { type ChipTone, StateChip } from "../components/state-chip.tsx";
import { tint } from "../components/tile.tsx";
import { errorText } from "../components.tsx";
import { Icon, type IconName } from "../icons.tsx";
import { type BudgetFile, type Given, takeIn } from "../lib/budget-files.ts";
import { namesProject } from "../lib/file-list.ts";
import { api, type BudgetFileAt, capabilities, errorCode, type Portfolio, type WebSource } from "../lib/ipc.ts";
import { cn } from "../lib/utils.ts";
import { FILE_BYTES, isBudgetFile } from "../lib/web/layout.ts";
import { saveBytes } from "../lib/web/save.ts";
import { Pairing } from "./pairing.tsx";
import { SheetViewer } from "./sheet-viewer.tsx";

// Every Excel file in one place (the owner's request of 2026-12-25): the Budgetarks here, over the other workbooks
// (workbooks.tsx). A line is a file: the colour of its project, how it stands, when it was changed, and everything that can be
// done with it behind its three dots. A Budgetark dropped on the page finds its own project; a newer one takes the older
// one's place, with Fortryd.

/** What is said after something was done, and what can be done about it. */
export interface Told {
  readonly text: string;
  readonly alert?: boolean;
  readonly undo?: (() => Promise<void>) | undefined;
}

export interface BudgetSource {
  /** Where the Budgetarks come from, in the web build. */
  readonly source: WebSource | null;
  readonly at: readonly BudgetFileAt[];
  /** Whether a Budgetark can be added here: copies are kept, and none are read from a folder. */
  readonly takes: boolean;
  readonly reread: () => Promise<void>;
}

/** The files of the Budgetark source, read as the page opens and again whenever the figures are (`data`). */
export function useBudgetSource(data: Portfolio | null): BudgetSource {
  const [source, setSource] = useState<WebSource | null>(null);
  const [at, setAt] = useState<readonly BudgetFileAt[]>([]);
  const reread = useCallback(async () => {
    const [where, files] = await Promise.all([
      capabilities.browserStorage ? api.webSource().catch(() => null) : null,
      api.budgetFiles().catch(() => []),
    ]);
    setSource(where);
    setAt(Array.isArray(files) ? files : []);
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: read again as the figures are
  useEffect(() => {
    void reread();
  }, [data, reread]);
  return { source, at, takes: capabilities.addFiles && source?.mode !== "folder", reread };
}

/** The Budgetarks among the files a person gave, and the rest. */
export async function sortOut(
  files: readonly File[],
): Promise<{ readonly budgetarks: readonly Given[]; readonly others: readonly File[] }> {
  if (!capabilities.addFiles) return { budgetarks: [], others: files };
  const budgetarks: Given[] = [];
  const others: File[] = [];
  for (const file of files) {
    const known =
      isBudgetFile(file.name) && file.size <= FILE_BYTES
        ? await file
            .arrayBuffer()
            .then((bytes) => api.identifyBudgetBytes(file.name, new Uint8Array(bytes)))
            .catch(() => null)
        : null;
    if (known) budgetarks.push({ file, ...known });
    else others.push(file);
  }
  return { budgetarks, others };
}

/** Adds the Budgetarks given, and says what came of it. */
export async function addBudgetarks(
  t: DesktopUi,
  given: readonly Given[],
  data: Portfolio | null,
  { source }: BudgetSource,
  reload: () => Promise<void>,
): Promise<Told> {
  const w = t.workbooks.files;
  if (source?.mode === "folder")
    return { text: fill(w.inFolder, { names: given.map((g) => g.file.name).join(", "), folder: source.name ?? "" }), alert: true };
  try {
    const taken = await takeIn(api, given, data);
    await reload();
    const said = [
      ...taken.updated
        .slice(0, 1)
        .map((name) => (taken.updated.length === 1 ? fill(w.updatedOne, { name }) : fill(w.updated, { count: taken.updated.length }))),
      ...taken.added
        .slice(0, 1)
        .map((name) => (taken.added.length === 1 ? fill(w.addedOne, { name }) : fill(w.added, { count: taken.added.length }))),
      ...taken.refused.map((r) => `${r.file}: ${t.web.refusedWhy[r.code]}`),
    ];
    return {
      text: said.join(" "),
      alert: taken.refused.length > 0,
      undo:
        taken.added.length + taken.updated.length > 0
          ? async () => {
              await taken.undo();
              await reload();
            }
          : undefined,
    };
  } catch (e) {
    return { text: errorText(t, errorCode(e)), alert: true };
  }
}

/** A file's place in the list: its icon in its project's colour, what it is called, and what is said of it in columns, which
 * on a phone come under the name. */
export function FileRow({
  icon,
  colour,
  name,
  project,
  state,
  when,
  menu,
  children,
  ...rest
}: {
  icon: IconName;
  colour?: number | undefined;
  name: ReactNode;
  project?: ReactNode;
  state: ReactNode;
  when: ReactNode;
  menu: ReactNode;
  /** What is opened under it. */
  children?: ReactNode;
  "data-file"?: string;
}) {
  return (
    <li className="file-row border-border border-t px-4 py-1.5 first:border-t-0 hover:bg-hover min-[900px]:px-5" {...rest}>
      <div className="flex min-h-[40px] items-center gap-3 pointer-coarse:min-h-[48px]">
        <span
          aria-hidden="true"
          style={tint(colour)}
          className={cn(
            "grid size-[34px] shrink-0 place-items-center rounded-[10px]",
            colour === undefined ? "bg-surface-2 text-ink-2" : "bg-[var(--tint)]/14 text-[var(--tint)]",
          )}
        >
          <Icon name={icon} size={18} />
        </span>
        <div className="grid min-w-0 flex-1 items-center gap-x-4 gap-y-1 @min-[760px]/work:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_130px_76px]">
          <div className="min-w-0">{name}</div>
          <div className={cn("min-w-0 empty:hidden @min-[760px]/work:block!", !project && "@max-[760px]/work:hidden")}>{project}</div>
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            {state}
            <span className="text-note text-ink-3 @min-[760px]/work:hidden">{when}</span>
          </div>
          <span className="truncate text-right text-note text-ink-3 tabular-nums @max-[760px]/work:hidden">{when}</span>
        </div>
        {menu}
      </div>
      {children}
    </li>
  );
}

const DAY = 86_400_000;
/** When a file was last changed, in short: how long ago today, else its day; in full where the pointer rests. */
export function When({ lang, at }: { lang: Lang; at: string }) {
  const now = new Date();
  const then = new Date(at);
  const near = now.getTime() - then.getTime() < DAY;
  const year = then.getUTCFullYear() !== now.getUTCFullYear();
  return (
    <time dateTime={at} title={formatDateTime(lang, at)}>
      {near
        ? formatAgo(lang, at, now)
        : shortDates(lang, { day: "numeric", month: "short", ...(year ? { year: "numeric" } : {}), timeZone: TIME_ZONE }).format(then)}
    </time>
  );
}

const QUIET_LINK = "cursor-pointer border-0 bg-transparent p-0 text-left underline-offset-4 hover:underline";
/** A finger high, on a line no taller for it. */
const FINGER = "pointer-coarse:-my-2 pointer-coarse:inline-flex pointer-coarse:min-h-[44px] pointer-coarse:items-center";
const NAME = `${QUIET_LINK} ${FINGER} max-w-full font-medium text-body text-ink [overflow-wrap:anywhere]`;
export const FileName = ({ open, children }: { open: (() => void) | null; children: string }) =>
  open ? (
    <button type="button" className={NAME} onClick={open}>
      {children}
    </button>
  ) : (
    <span className="font-medium text-body text-ink [overflow-wrap:anywhere]">{children}</span>
  );

/** The files that open though they aren't used. */
const OPENS: ReadonlySet<string> = new Set(["not-a-budgetark", "duplicate-number"]);

/** The Budgetarks, a line each. */
export function BudgetRows({
  t,
  lang,
  files,
  colours,
  data,
  source,
  reload,
  ways,
  tell,
}: {
  t: DesktopUi;
  lang: Lang;
  files: readonly BudgetFile[];
  colours: ReadonlyMap<string, number>;
  data: Portfolio;
  source: BudgetSource;
  reload: () => Promise<void>;
  ways: {
    readonly toProject: (key: string) => void;
    readonly toFix: () => void;
    /** Opens a copy to work in, in Regneark; null where there is no place for one. */
    readonly work: ((name: string, bytes: Uint8Array) => Promise<void>) | null;
    /** Picks a file to add. */
    readonly pick: () => void;
  };
  tell: (told: Told | null) => void;
}) {
  const w = t.workbooks.files;
  const [viewing, setViewing] = useState<string | null>(null);
  const [pairing, setPairing] = useState<string | null>(null);
  const kept = capabilities.browserStorage;
  const attempt = async (work: () => Promise<void>) => {
    tell(null);
    try {
      await work();
    } catch (e) {
      tell({ text: errorText(t, errorCode(e)), alert: true });
    }
  };
  /** Omnie's copy only, and read first, so it can be put back. */
  const remove = (file: string) =>
    attempt(async () => {
      const bytes = await api.budgetFileBytes(file);
      await api.removeBudgetFile(file);
      await reload();
      tell({
        text: fill(w.removed, { name: file }),
        undo: async () => {
          await api.addBudgetFiles([new File([bytes as BlobPart], file)]);
          await reload();
        },
      });
    });
  const save = (file: string, kind: "xlsx" | "xlsm") =>
    attempt(async () => {
      const done = await saveBytes(file, kind, await api.budgetFileBytes(file));
      if (done !== null)
        tell({
          text: typeof done === "string" ? fill(t.export.saved, { name: done }) : fill(t.export.downloaded, { name: done.downloaded }),
        });
    });
  const focusBack = (file: string) =>
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-file="${CSS.escape(file)}"] button`)?.focus());
  return (
    <>
      <ul className="budget-files m-0 list-none p-0">
        {files.map((f) => {
          const { file, row } = f;
          const colour = row ? colours.get(row.number) : undefined;
          const opens = row !== null || (f.code !== null && OPENS.has(f.code));
          const view = opens ? () => setViewing(file) : null;
          const kind = /\.(xls[xm])$/i.exec(file)?.[1]?.toLowerCase() as "xlsx" | "xlsm" | undefined;
          const mayPair = row !== null && !data.liveProblem;
          const [tone, icon, word]: [ChipTone, IconName, string] =
            f.code !== null
              ? ["bad", "noBudgetark", t.sources.fileProblem[f.code]]
              : f.faults > 0
                ? ["warn", "attention", f.faults === 1 ? w.faultsOne : fill(w.faults, { count: f.faults })]
                : f.unpaired
                  ? ["warn", "unpaired", w.unpaired]
                  : ["good", "check", w.ready];
          const actions: (MoreAction | false)[] = [
            view !== null && { icon: "sheet", label: w.open, run: view },
            row !== null && { icon: "tiles", label: w.toProject, run: () => ways.toProject(row.key) },
            f.faults > 0 && { icon: "attention", label: w.toFix, run: ways.toFix },
            mayPair && { icon: "sources", label: row.economic ? w.pairing : w.pair, run: () => setPairing(file) },
            kept &&
              kind !== undefined &&
              ways.work !== null && {
                icon: "copy",
                label: w.copy,
                run: () => void attempt(async () => ways.work?.(file, await api.budgetFileBytes(file))),
                apart: true,
              },
            kept && kind !== undefined && { icon: "export", label: w.save, run: () => void save(file, kind) },
            source.takes && row !== null && { icon: "import", label: w.newer, run: ways.pick, apart: true },
            kept && source.source?.mode === "files" && { icon: "remove", label: w.remove, run: () => void remove(file), apart: true },
          ];
          return (
            <FileRow
              key={file}
              data-file={file}
              icon="sheet"
              colour={colour}
              name={<FileName open={view}>{file}</FileName>}
              project={
                row ? (
                  <span className="flex min-w-0 items-center gap-1.5 text-body text-ink-2 @max-[760px]/work:hidden">
                    {namesProject(file, row.number, row.name) ? null : (
                      <button type="button" className={`${QUIET_LINK} ${FINGER} truncate`} onClick={() => ways.toProject(row.key)}>
                        {`${row.number} ${row.name}`}
                      </button>
                    )}
                    {row.economic ? (
                      <span
                        className="flex shrink-0 items-center gap-1.5 text-note text-ink-3"
                        title={`e-conomic ${row.economic.number} ${row.economic.name}`}
                      >
                        <Icon name="sources" size={14} />
                        {fill(t.files.economic, { number: row.economic.number })}
                      </span>
                    ) : null}
                  </span>
                ) : null
              }
              state={
                f.unpaired && f.faults === 0 && mayPair ? (
                  <button
                    type="button"
                    aria-expanded={pairing === file}
                    className={`cursor-pointer rounded-full border-0 bg-transparent p-0 ${FINGER}`}
                    onClick={() => setPairing((was) => (was === file ? null : file))}
                  >
                    <StateChip tone={tone} icon={icon}>
                      {word}
                    </StateChip>
                    <span className="sr-only">, {file}</span>
                  </button>
                ) : (
                  <StateChip tone={tone} icon={icon} wrap>
                    {word}
                  </StateChip>
                )
              }
              when={f.modified ? <When lang={lang} at={f.modified} /> : null}
              menu={<MoreMenu label={fill(w.more, { name: file })} actions={actions} />}
            >
              {pairing === file && row ? (
                <div className="grid justify-items-start gap-2 pb-3 pl-[46px]">
                  <Pairing t={t} row={row} data={data} reload={reload} />
                  <QuietButton onClick={() => setPairing(null)}>{w.pairDone}</QuietButton>
                </div>
              ) : null}
            </FileRow>
          );
        })}
      </ul>
      {viewing ? (
        <SheetViewer
          t={t}
          lang={lang}
          file={viewing}
          onClose={() => {
            setViewing(null);
            focusBack(viewing);
          }}
        />
      ) : null}
    </>
  );
}
