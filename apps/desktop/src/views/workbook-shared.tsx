import { type DesktopUi, fill, formatDateTime, type Lang } from "@omnie/localization";
import { cellName } from "@omnie/workbook";
import { useState } from "react";
import { Asked } from "../components/asked.tsx";
import { LINK } from "../components/page.tsx";
import { Reading } from "../components/panel.tsx";
import { Segment, Segmented } from "../components/segmented.tsx";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogFooter, AlertDialogTitle } from "../components/ui/alert-dialog.tsx";
import { Button } from "../components/ui/button.tsx";
import { cn } from "../lib/utils.ts";
import type { Desk, Place } from "../lib/workbooks/desk.ts";
import type { Meeting, SharedVersion } from "../lib/workbooks/shared.ts";

// What a workbook the office shares asks (ADR-0012 step 3): whether to share it, which version to see, what to do where two
// wrote in the same cell, and why one is deleted for everyone.

/** The cells two people both wrote in: what each says, and which of the two is to stand. */
export function Clashes({
  t,
  meeting,
  close,
  settle,
}: {
  t: DesktopUi;
  meeting: Meeting;
  close: () => void;
  /** `stay`: the cells that stay as the colleague has them. */
  settle: (stay: ReadonlySet<string>) => Promise<string | null>;
}) {
  const w = t.workbooks.shared;
  const { cells, mine, theirs, head } = meeting;
  const [stay, setStay] = useState<ReadonlySet<string>>(new Set());
  const name = head.updatedByName;
  const says = (desk: Desk, at: Place) => {
    const cell = desk.cell(at);
    return cell?.formula != null ? desk.typed(at) : desk.shows(cell) || w.empty;
  };
  return (
    <Asked
      wide
      title={cells.length === 1 ? w.clashOne : fill(w.clashMany, { count: cells.length })}
      body={fill(w.clashBody, { name })}
      cancel={t.workbooks.cancel}
      action={w.save}
      doing={w.saving}
      close={close}
      run={() => settle(stay)}
    >
      <div className="-mx-1 grid max-h-[46vh] gap-0 overflow-y-auto px-1">
        {cells.length > 1 ? (
          <div className="flex justify-end gap-4 pb-2">
            <button type="button" className={LINK} onClick={() => setStay(new Set())}>
              {w.allMine}
            </button>
            <button type="button" className={LINK} onClick={() => setStay(new Set(cells.map((c) => c.key)))}>
              {fill(w.allTheirs, { name })}
            </button>
          </div>
        ) : null}
        {cells.map((c) => {
          const place = `${mine.sheets[c.sheet]?.name ?? ""} ${cellName(c.row, c.column)}`;
          const theirsStands = stay.has(c.key);
          const choose = (leave: boolean) => {
            const next = new Set(stay);
            if (leave) next.add(c.key);
            else next.delete(c.key);
            setStay(next);
          };
          const called = mine.name(c);
          return (
            <div key={c.key} className="clash grid gap-1.5 border-border border-t py-3">
              <p className="m-0 text-note text-ink-3">
                {called === "" ? null : <span className="text-ink-2">{called} · </span>}
                {place}
              </p>
              <Segmented label={called === "" ? place : `${called}, ${place}`}>
                <Segment pressed={!theirsStands} onClick={() => choose(false)}>
                  {w.mine}: <span className="max-w-[12rem] truncate tabular-nums">{says(mine, c)}</span>
                </Segment>
                <Segment pressed={theirsStands} onClick={() => choose(true)}>
                  {name}: <span className="max-w-[12rem] truncate tabular-nums">{says(theirs, c)}</span>
                </Segment>
              </Segmented>
            </div>
          );
        })}
      </div>
    </Asked>
  );
}

/** Every version there is, the newest first; each can be looked at. */
export function Versions({
  t,
  lang,
  versions,
  problem,
  shown,
  waits,
  show,
  close,
}: {
  t: DesktopUi;
  lang: Lang;
  versions: readonly SharedVersion[] | null;
  problem: string | null;
  shown: number;
  /** There is something not saved, which another version would take the place of. */
  waits: boolean;
  show: (version: number) => void;
  close: () => void;
}) {
  const w = t.workbooks.shared;
  return (
    <AlertDialog open onOpenChange={(open) => (open ? undefined : close())}>
      <AlertDialogContent className="workbook-dialog sm:max-w-md" aria-describedby={undefined}>
        <AlertDialogTitle className="text-lead text-ink">{w.versions}</AlertDialogTitle>
        {waits ? <p className="m-0 text-body text-ink-2">{w.saveFirst}</p> : null}
        {problem ? (
          <p className="m-0 text-bad text-body" role="alert">
            {problem}
          </p>
        ) : versions === null ? (
          <Reading>{t.workbooks.reading}</Reading>
        ) : (
          <ol className="m-0 max-h-[50vh] list-none overflow-y-auto p-0">
            {versions.map((v) => (
              <li
                key={v.version}
                className="flex flex-wrap items-baseline gap-x-3 border-border border-t py-2.5 text-body first:border-t-0"
              >
                <span className="font-medium">{fill(w.version, { version: v.version })}</span>
                <span className="min-w-0 flex-1 text-ink-3">{fill(w.changedBy, { name: v.byName, when: formatDateTime(lang, v.at) })}</span>
                {waits || v.version === shown ? null : (
                  <button
                    type="button"
                    className={LINK}
                    aria-label={`${w.show}: ${fill(w.version, { version: v.version })}`}
                    onClick={() => show(v.version)}
                  >
                    {w.show}
                  </button>
                )}
              </li>
            ))}
          </ol>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel className="border-input bg-surface-2 text-ink hover:bg-hover dark:bg-surface-2">{w.close}</AlertDialogCancel>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
