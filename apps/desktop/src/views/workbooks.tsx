import { type DesktopUi, fill, formatAmount, formatDateTime, type Lang } from "@omnie/localization";
import { FileError, makeWorkbook, platformCompression } from "@omnie/workbook";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { capabilities } from "#transport";
import { Confirm } from "../components/confirm.tsx";
import { LINK, PAGE_BODY, PageHead } from "../components/page.tsx";
import { Panel, QuietButton, Reading } from "../components/panel.tsx";
import { Button } from "../components/ui/button.tsx";
import { Icon } from "../icons.tsx";
import { saveBytes } from "../lib/web/save.ts";
import { Desk, NOTHING } from "../lib/workbooks/desk.ts";
import { browserShelf, passingShelf, type Shelf, type Shelved } from "../lib/workbooks/shelf.ts";
import { DropHint, useFileDrop } from "./calculation-file-actions.tsx";
import { WorkbookPage } from "./workbook.tsx";

// Regneark (ADR-0012 step 2): any Excel workbook, opened as it is, worked in, and saved back as Excel with everything else in
// it untouched. The file and what is changed stay in the person's own browser; nothing is sent.

/** The most a file may weigh: far past any workbook of sums, and short of what would hold the page up. */
const MOST = 40 * 1024 * 1024;

/** The demo's shelf, and the workbook left open, so going to another place and back changes nothing. */
let demoShelf: Shelf | null = null;
interface Open {
  readonly owner: string;
  readonly book: Shelved;
  readonly desk: Desk;
}
let left: Open | null = null;

const today = () => new Date().toISOString();

export function WorkbooksView({ t, lang, owner, waiting }: { t: DesktopUi; lang: Lang; owner: string | null; waiting: boolean }) {
  const w = t.workbooks;
  const shelf = useMemo<Shelf | null>(() => {
    if (capabilities.demo) {
      demoShelf ??= passingShelf();
      return demoShelf;
    }
    return owner === null ? null : browserShelf(owner);
  }, [owner]);
  const [books, setBooks] = useState<readonly Shelved[] | null>(null);
  const [open, setOpen] = useState<Open | null>(left?.owner === (owner ?? "") ? left : null);
  const [opening, setOpening] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  left = open;

  const read = useCallback(async () => {
    if (!shelf) return;
    try {
      setBooks(await shelf.list());
    } catch {
      setBooks([]);
      setProblem(w.shelfClosed);
    }
  }, [shelf, w.shelfClosed]);
  useEffect(() => {
    void read();
  }, [read]);

  const explained = (e: unknown): string =>
    e instanceof FileError ? w.problems[e.problem] : e instanceof RangeError ? w.problems["too-large"] : w.problems.damaged;
  const fromFile = async (name: string, bytesOf: () => Promise<ArrayBuffer | Uint8Array>, size: number) => {
    if (!shelf || opening !== null) return;
    setProblem(null);
    if (size > MOST) return setProblem(w.problems["too-large"]);
    setOpening(name);
    try {
      const bytes = new Uint8Array(await bytesOf());
      const desk = await Desk.open(bytes, NOTHING, lang === "en");
      const book: Shelved = {
        id: crypto.randomUUID(),
        name,
        openedAt: today(),
        changedAt: null,
        sheets: desk.sheets.filter((s) => !s.hidden).length,
        formulas: desk.proof.formulas,
        same: desk.proof.same,
      };
      // One that can't be kept can still be worked in and saved.
      await shelf.add(book, bytes).catch(() => setProblem(w.notKeptNow));
      setOpen({ owner: owner ?? "", book, desk });
    } catch (e) {
      setProblem(`${name}: ${explained(e)}`);
    } finally {
      setOpening(null);
    }
  };
  const again = async (book: Shelved) => {
    if (!shelf || opening !== null) return;
    setProblem(null);
    setOpening(book.id);
    try {
      const kept = await shelf.open(book.id);
      if (!kept) setProblem(w.gone);
      else setOpen({ owner: owner ?? "", book, desk: await Desk.open(kept.bytes, kept.kept, lang === "en") });
    } catch (e) {
      setProblem(`${book.name}: ${explained(e)}`);
    } finally {
      setOpening(null);
    }
  };
  const dropping = useFileDrop(shelf !== null && open === null, (file) => void fromFile(file.name, () => file.arrayBuffer(), file.size));

  // Kept as it is changed: at once where the page is left, else once the typing rests.
  const waitingToKeep = useRef<{ readonly timer: ReturnType<typeof setTimeout>; readonly keep: () => void } | null>(null);
  const keepNow = useCallback(() => {
    const it = waitingToKeep.current;
    if (!it) return;
    clearTimeout(it.timer);
    waitingToKeep.current = null;
    it.keep();
  }, []);
  useEffect(() => {
    window.addEventListener("pagehide", keepNow);
    return () => {
      window.removeEventListener("pagehide", keepNow);
      keepNow();
    };
  }, [keepNow]);
  const changed = useCallback(() => {
    if (!shelf || !open) return;
    if (waitingToKeep.current) clearTimeout(waitingToKeep.current.timer);
    const keep = () => void shelf.keep(open.book.id, open.desk.kept(), today()).catch(() => setProblem(w.notKeptNow));
    waitingToKeep.current = { keep, timer: setTimeout(keepNow, 250) };
  }, [shelf, open, keepNow, w.notKeptNow]);

  if (open) {
    const save = async (): Promise<string | null> => {
      try {
        const kind = /\.xlsm$/i.test(open.book.name) ? "xlsm" : "xlsx";
        const name = open.book.name.replace(/(\.xls[xm])?$/i, `.${kind}`);
        const done = await saveBytes(name, kind, await open.desk.save());
        if (done === null) return null;
        return typeof done === "string" ? fill(t.export.saved, { name: done }) : fill(t.export.downloaded, { name: done.downloaded });
      } catch {
        return w.notSaved;
      }
    };
    return (
      <div className={PAGE_BODY}>
        {problem ? (
          <p className="banner warning mt-0 mb-3" role="alert">
            {problem}
          </p>
        ) : null}
        <WorkbookPage
          key={open.book.id}
          t={t}
          lang={lang}
          name={open.book.name}
          desk={open.desk}
          lasts={shelf?.lasts ?? false}
          changed={changed}
          save={save}
          close={() => {
            keepNow();
            setOpen(null);
            setProblem(null);
            void read();
          }}
        />
      </div>
    );
  }
  const startNew = () =>
    void fromFile(
      w.newName,
      () =>
        makeWorkbook(
          [1, 2, 3].map((n) => ({ name: fill(w.newSheet, { n }), cells: {} })),
          platformCompression,
        ),
      0,
    );
  const choose = (
    <>
      <QuietButton disabled={shelf === null || opening !== null} onClick={startNew}>
        <Icon name="plus" />
        {w.create}
      </QuietButton>
      <Button size="sm" disabled={shelf === null || opening !== null} onClick={() => picker.current?.click()}>
        <Icon name="import" />
        {w.open}
      </Button>
    </>
  );
  return (
    <div className={PAGE_BODY}>
      <PageHead title={w.title} info={w.about} actions={choose} />
      <input
        ref={picker}
        type="file"
        accept=".xlsx,.xlsm"
        hidden
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void fromFile(file.name, () => file.arrayBuffer(), file.size);
        }}
      />
      {dropping ? <DropHint text={w.drop} /> : null}
      {problem ? (
        <p className="banner critical" role="alert">
          {problem}
        </p>
      ) : null}
      {opening !== null ? <Reading>{w.opening}</Reading> : null}
      {waiting || (shelf && books === null) ? (
        <Reading>{w.reading}</Reading>
      ) : books === null || books.length === 0 ? (
        <Panel className="workbooks-none grid justify-items-center gap-4 px-6 py-16 text-center">
          <Icon name="sheet" size={34} className="text-ink-3" />
          <p className="m-0 max-w-[34rem] text-[15px] text-ink-2">{w.none}</p>
          {capabilities.demo ? (
            <QuietButton
              disabled={opening !== null}
              onClick={() => void import("../lib/demo/workbook.ts").then((m) => fromFile(m.EXAMPLE_NAME, m.exampleWorkbook, 0))}
            >
              {w.example}
            </QuietButton>
          ) : null}
        </Panel>
      ) : (
        <Panel className="workbooks overflow-hidden">
          <ul className="m-0 list-none p-0">
            {books.map((b) => (
              <li key={b.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 border-border border-t px-5 py-3.5 first:border-t-0">
                <div className="min-w-0 flex-1 basis-[14rem]">
                  <button
                    type="button"
                    className={`${LINK} max-w-full truncate text-left text-[15px] text-ink`}
                    onClick={() => void again(b)}
                  >
                    {b.name}
                  </button>
                  <p className="m-0 mt-0.5 text-[12.5px] text-ink-3">
                    {fill(b.sheets === 1 ? w.oneSheet : w.manySheets, { count: b.sheets })}
                    {" · "}
                    {fill(w.formulas, { count: formatAmount(lang, String(b.formulas), 0) })}
                    {" · "}
                    {fill(b.changedAt ? w.changedAt : w.openedAt, { when: formatDateTime(lang, b.changedAt ?? b.openedAt) })}
                  </p>
                </div>
                <Confirm
                  trigger={
                    <QuietButton aria-label={fill(w.removeLabel, { name: b.name })} title={w.remove}>
                      <Icon name="remove" />
                    </QuietButton>
                  }
                  title={fill(w.removeTitle, { name: b.name })}
                  body={b.changedAt ? w.removeChanged : w.removeBody}
                  action={w.remove}
                  cancel={w.cancel}
                  onConfirm={() => void shelf?.remove(b.id).then(read, () => setProblem(w.shelfClosed))}
                />
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </div>
  );
}
