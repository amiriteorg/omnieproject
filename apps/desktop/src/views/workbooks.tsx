import { type DesktopUi, fill, formatAmount, formatDateTime, type Lang } from "@omnie/localization";
import { FileError, makeWorkbook, platformCompression } from "@omnie/workbook";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { capabilities } from "#transport";
import { Confirm } from "../components/confirm.tsx";
import { DropHint, useFileDrop } from "../components/file-pick.tsx";
import { LINK, PAGE_BODY, PageHead } from "../components/page.tsx";
import { Panel, QuietButton, Reading } from "../components/panel.tsx";
import { StartTile } from "../components/sheet-pictures.tsx";
import { Button } from "../components/ui/button.tsx";
import { Icon } from "../icons.tsx";
import { saveBytes } from "../lib/web/save.ts";
import { Desk, NOTHING } from "../lib/workbooks/desk.ts";
import { giveBack, type Handed, handed } from "../lib/workbooks/handoff.ts";
import {
  type ErasedBook,
  type Meeting,
  maySharedBooks,
  type SharedBooks,
  type SharedHead,
  type SharedVersion,
  saveShared,
  settled,
  sharedHere,
  toSend,
  type Working,
} from "../lib/workbooks/shared.ts";
import { browserShelf, passingShelf, type Shelf, type Shelved } from "../lib/workbooks/shelf.ts";
import { WorkbookPage } from "./workbook.tsx";
import { Asked, Clashes, Versions } from "./workbook-shared.tsx";

// Regneark (ADR-0012): any Excel workbook, opened as it is, worked in, and saved back as Excel with everything else in it
// untouched. The file and what is changed stay in the person's own browser, until they share it with the office. A shared one
// is saved as every other record is, with Gem, as a version; what isn't saved yet is kept in the browser meanwhile.

/** The most a file may weigh: far past any workbook of sums, and short of what would hold the page up. */
const MOST = 40 * 1024 * 1024;

/** The demo's shelf, and the workbook left open, so going to another place and back changes nothing. */
let demoShelf: Shelf | null = null;
interface OpenShared {
  readonly head: SharedHead;
  readonly version: number;
  readonly unsaved: boolean;
  /** The earlier version shown, until something is changed in it. */
  readonly old: number | null;
}
/** The view each was opened from, so one left and opened again can still be given back to it. In this page's memory only. */
const cameFrom = new Map<string, Handed>();
interface Open {
  /** The view it was opened from, where it was. */
  readonly from: Handed | null;
  readonly owner: string;
  readonly book: Shelved;
  readonly desk: Desk;
  /** The file it lies on. */
  readonly bytes: Uint8Array;
  /** One and the same for as long as it is open, also once it is shared. */
  readonly key: string;
  /** Where the office shares it: the version worked on from, and whether there is anything to save. */
  readonly shared: OpenShared | null;
}
let left: Open | null = null;

const today = () => new Date().toISOString();

/** What is asked over the page. */
type Asking =
  | { readonly kind: "share" }
  | { readonly kind: "discard" }
  | { readonly kind: "clash"; readonly meeting: Meeting }
  | { readonly kind: "apart"; readonly head: SharedHead }
  | { readonly kind: "versions"; readonly versions: readonly SharedVersion[] | null; readonly problem: string | null }
  | { readonly kind: "erase"; readonly head: SharedHead };
/** What is said of the one open, with what can be done about it. */
interface Said {
  readonly text: string;
  readonly alert?: boolean;
  readonly way?: { readonly label: string; readonly run: () => void };
}

export function WorkbooksView({
  t,
  lang,
  owner,
  waiting,
  orgId,
  role,
}: {
  t: DesktopUi;
  lang: Lang;
  owner: string | null;
  waiting: boolean;
  orgId: string | null;
  role: string | null;
}) {
  const w = t.workbooks;
  const english = lang === "en";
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
  /** The office's; null where there are none for this person, undefined until that is known. */
  const [office, setOffice] = useState<SharedBooks | null | undefined>(undefined);
  const [theirs, setTheirs] = useState<{ readonly books: readonly SharedHead[]; readonly erased: readonly ErasedBook[] } | null>(null);
  const [asking, setAsking] = useState<Asking | null>(null);
  const [said, setSaid] = useState<Said | null>(null);
  const [saving, setSaving] = useState(false);
  left = open;
  /** As it is now, for what comes back after a wait. */
  const now = useRef(open);
  now.current = open;

  useEffect(() => {
    if (waiting) return;
    let gone = false;
    void sharedHere(orgId, role).then((it) => {
      if (!gone) setOffice(it);
    });
    return () => {
      gone = true;
    };
  }, [orgId, role, waiting]);
  const read = useCallback(async () => {
    if (!shelf || office === undefined) return;
    const [own, shared] = await Promise.all([shelf.list().catch(() => null), office?.list() ?? null]);
    setBooks(own ?? []);
    setTheirs(shared?.ok ? shared.value : null);
    if (own === null) setProblem(w.shelfClosed);
    else if (shared && !shared.ok) setProblem(w.shared.failure[shared.why]);
  }, [shelf, office, w.shelfClosed, w.shared.failure]);
  useEffect(() => {
    void read();
  }, [read]);

  const explained = (e: unknown): string =>
    e instanceof FileError ? w.problems[e.problem] : e instanceof RangeError ? w.problems["too-large"] : w.problems.damaged;
  /** Opens it, with nothing said of the one before. */
  const show = (it: Open) => {
    setSaid(null);
    setAsking(null);
    setOpen(it);
  };
  const fromFile = async (name: string, bytesOf: () => Promise<ArrayBuffer | Uint8Array>, size: number) => {
    if (!shelf || opening !== null) return;
    setProblem(null);
    if (size > MOST) return setProblem(w.problems["too-large"]);
    setOpening(name);
    try {
      const bytes = new Uint8Array(await bytesOf());
      const desk = await Desk.open(bytes, NOTHING, english);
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
      show({ from: null, owner: owner ?? "", book, desk, bytes, key: book.id, shared: null });
    } catch (e) {
      setProblem(`${name}: ${explained(e)}`);
    } finally {
      setOpening(null);
    }
  };
  /** A view opened as the spreadsheet it is. Not on the shelf until something is changed in it. */
  const fromView = async (it: Handed) => {
    setProblem(null);
    setOpening(it.name);
    try {
      const desk = await Desk.open(it.bytes, NOTHING, english);
      const sheets = desk.sheets.filter((s) => !s.hidden).length;
      const { formulas, same } = desk.proof;
      passing.current = it.bytes;
      const book: Shelved = { id: crypto.randomUUID(), name: it.name, openedAt: today(), changedAt: null, sheets, formulas, same };
      cameFrom.set(book.id, it);
      show({ from: it, owner: owner ?? "", desk, book, bytes: it.bytes, key: book.id, shared: null });
    } catch (e) {
      setProblem(`${it.name}: ${explained(e)}`);
    } finally {
      setOpening(null);
    }
  };
  /** Its bytes, until it is on the shelf. */
  const passing = useRef<Uint8Array | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: as the place is opened.
  useEffect(() => {
    const it = handed();
    if (it) void fromView(it);
  }, []);
  /** One from the browser's own shelf; `head` where it holds changes to one the office shares. */
  const again = async (book: Shelved, head: SharedHead | null = null) => {
    if (!shelf || opening !== null) return;
    setProblem(null);
    setOpening(book.id);
    try {
      const kept = await shelf.open(book.id);
      if (!kept) setProblem(w.gone);
      else {
        const desk = await Desk.open(kept.bytes, kept.kept, english);
        const shared = head && book.of ? { head, version: book.of.version, unsaved: true, old: null } : null;
        show({ from: cameFrom.get(book.id) ?? null, owner: owner ?? "", book, desk, bytes: kept.bytes, key: book.id, shared });
      }
    } catch (e) {
      setProblem(`${book.name}: ${explained(e)}`);
    } finally {
      setOpening(null);
    }
  };
  const writes = maySharedBooks(role, "write");
  /** A shared one as it was last saved, or as an earlier version was, to be saved again as the newest. */
  const fromOffice = async (id: string, version?: number): Promise<string | null> => {
    if (!office) return w.shared.failure.unavailable;
    setProblem(null);
    setOpening(id);
    try {
      const got = await office.open(id, version);
      if (!got.ok) return w.shared.failure[got.why];
      const { head, shown, bytes, kept } = got.value;
      const desk = await Desk.open(bytes, kept, english);
      const { sheets, formulas, same } = head;
      const book: Shelved = { id, name: head.name, openedAt: shown.at, changedAt: null, sheets, formulas, same };
      const old = shown.version !== head.version;
      passing.current = bytes;
      show({
        ...{ from: null, owner: owner ?? "", book, desk, bytes, key: `${id}/${shown.version}/${crypto.randomUUID()}` },
        shared: { head, version: head.version, unsaved: old && writes, old: old ? shown.version : null },
      });
      if (old)
        setSaid({
          text: fill(w.shared.old, { version: shown.version, when: formatDateTime(lang, shown.at) }),
          way: { label: w.shared.toNewest, run: () => void reopened(id) },
        });
      return null;
    } catch (e) {
      return `${explained(e)}`;
    } finally {
      setOpening(null);
    }
  };
  /** The open one again as it was last saved, without what was changed in it since. */
  const reopened = async (id: string): Promise<string | null> => {
    letGo();
    await shelf?.remove(id).catch(() => undefined);
    const wrong = await fromOffice(id);
    if (wrong) setSaid({ text: wrong, alert: true });
    return wrong;
  };
  const dropping = useFileDrop(shelf !== null && open === null, (file) => void fromFile(file.name, () => file.arrayBuffer(), file.size));

  // Kept as it is changed: at once where the page is left, else once the typing rests.
  const waitingToKeep = useRef<{ readonly timer: ReturnType<typeof setTimeout>; readonly keep: () => void } | null>(null);
  /** What waits to be kept is not to be. */
  const letGo = () => {
    if (waitingToKeep.current) clearTimeout(waitingToKeep.current.timer);
    waitingToKeep.current = null;
  };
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
  const changed = useCallback(
    (looked = false) => {
      if (!shelf || !open) return;
      // One they only read is changed for themselves, while it is open; so is which rows are in sight in one others have too.
      if (open.shared && (!writes || (looked && !open.shared.unsaved))) return;
      if (waitingToKeep.current) clearTimeout(waitingToKeep.current.timer);
      const first = passing.current;
      passing.current = null;
      const book = open.shared ? { ...open.book, of: { version: open.shared.version } } : open.book;
      const keep = () =>
        void (first ? shelf.add(book, first) : Promise.resolve())
          .then(() => shelf.keep(book.id, open.desk.kept(), today()))
          .catch(() => setProblem(w.notKeptNow));
      waitingToKeep.current = { keep, timer: setTimeout(keepNow, 250) };
      if (open.shared && (!open.shared.unsaved || open.shared.old !== null))
        setOpen({ ...open, shared: { ...open.shared, unsaved: true, old: null } });
      setSaid((s) => (s?.way || s?.alert ? s : null));
    },
    [shelf, open, writes, keepNow, w.notKeptNow],
  );

  // ── The office's ──────────────────────────────────────────────────────────────────────────────────────────────────

  /** What was changed while it was sent is kept in the browser, as made from `version`. */
  const keepOf = async (book: Shelved, bytes: Uint8Array, desk: Desk, version: number) => {
    passing.current = null;
    await shelf
      ?.add({ ...book, of: { version } }, bytes)
      .then(() => shelf.keep(book.id, desk.kept(), today()))
      .catch(() => setProblem(w.notKeptNow));
  };
  /** Shares the one open, under `name`; from then on it is the office's, and no longer in this browser alone. */
  const share = async (name?: string): Promise<string | null> => {
    const it = now.current;
    if (!it || !office) return w.shared.failure.unavailable;
    const sent = await toSend(it.desk, { name: name ?? it.book.name, project: null }, it.bytes, null);
    if (!sent) return w.shared.failure["too-large"];
    const version = it.desk.version;
    const got = await office.add(sent);
    if (!got.ok) return w.shared.failure[got.why];
    letGo();
    await shelf?.remove(it.book.id).catch(() => undefined);
    const { head } = got.value;
    // Sent with a file of its own, or with changes beside the one it came by: it lies on that from here.
    passing.current = sent.bytes;
    const book = { ...it.book, id: head.id, name: head.name };
    const more = it.desk.version !== version;
    if (more) await keepOf(book, sent.bytes, it.desk, head.version);
    setOpen({ ...it, book, bytes: sent.bytes, shared: { head, version: head.version, unsaved: more, old: null } });
    setSaid(null);
    return null;
  };
  /** Saves what is changed as a version. Where a colleague saved since, the two are put together, or the person is asked. */
  const saveOffice = async (from: Omit<Working, "id" | "name" | "project"> | null = null): Promise<string | null> => {
    const it = now.current;
    if (!it?.shared || !office || saving) return null;
    setSaving(true);
    keepNow();
    const { desk, bytes, version } = from ?? { desk: it.desk, bytes: it.bytes, version: it.shared.version };
    const at = it.desk.version;
    const { id, name } = it.book;
    const got = await saveShared(office, { id, name, project: it.shared.head.project, desk, bytes, version }, english).catch(
      () => ({ kind: "failed", why: "unexpected" }) as const,
    );
    setSaving(false);
    const open = now.current;
    // Gone from it meanwhile: what wasn't saved is still in the browser.
    if (open?.key !== it.key || !open.shared) {
      if (got.kind === "saved") await shelf?.remove(id).catch(() => undefined);
      return null;
    }
    if (got.kind === "failed") {
      const text = w.shared.failure[got.why];
      if (got.why !== "gone") {
        setSaid({ text, alert: true });
        return text;
      }
      // Deleted for everyone meanwhile: what the person has is theirs alone from here.
      letGo();
      await shelf?.remove(id).catch(() => undefined);
      const book: Shelved = { ...open.book, id: crypto.randomUUID(), changedAt: today() };
      await shelf
        ?.add(book, open.bytes)
        .then(() => shelf.keep(book.id, open.desk.kept(), today()))
        .catch(() => setProblem(w.notKeptNow));
      setOpen({ ...open, book, shared: null });
      setSaid({ text: w.shared.mineOnly, alert: true });
      return null;
    }
    if (got.kind === "clash") {
      setAsking({ kind: "clash", meeting: got.clash });
      return null;
    }
    if (got.kind === "apart") {
      setAsking({ kind: "apart", head: got.head });
      return null;
    }
    const { head } = got;
    const more = open.desk.version !== at;
    if (more && got.desk !== open.desk) {
      // Written in while it was saved, and what was saved is another opening: gone on in this one, from the version it was
      // made from. The next save puts it on top, as any other's.
      setSaid(null);
      return null;
    }
    letGo();
    await shelf?.remove(id).catch(() => undefined);
    passing.current = got.bytes;
    const book = { ...open.book, name: head.name };
    if (more) await keepOf(book, got.bytes, open.desk, head.version);
    setOpen({ ...open, desk: got.desk, bytes: got.bytes, book, shared: { head, version: head.version, unsaved: more, old: null } });
    setSaid({ text: got.with === null ? w.shared.saved : fill(w.shared.savedWith, { name: got.with }) });
    return null;
  };
  const versions = async (id: string) => {
    setAsking({ kind: "versions", versions: null, problem: null });
    const got = await office?.history(id);
    setAsking((a) =>
      a?.kind !== "versions" ? a : got?.ok ? { ...a, versions: got.value } : { ...a, problem: w.shared.failure[got?.why ?? "unavailable"] },
    );
  };
  // Back at the page: has a colleague saved meanwhile?
  useEffect(() => {
    if (!office || !open?.shared) return;
    const { id } = open.book;
    const look = async () => {
      if (document.visibilityState !== "visible") return;
      const got = await office.list();
      const it = now.current;
      const head = got.ok ? got.value.books.find((b) => b.id === id) : undefined;
      if (!head || it?.book.id !== id || !it.shared || head.version <= it.shared.version) return;
      const name = head.updatedByName;
      setSaid(
        it.shared.unsaved
          ? { text: fill(w.shared.newerMine, { name }) }
          : { text: fill(w.shared.newer, { name }), way: { label: w.shared.showNewer, run: () => void reopened(id) } },
      );
    };
    const seen = () => void look();
    document.addEventListener("visibilitychange", seen);
    window.addEventListener("focus", seen);
    return () => {
      document.removeEventListener("visibilitychange", seen);
      window.removeEventListener("focus", seen);
    };
  });
  /** Closes what is asked, but not what was asked meanwhile. */
  const close = () => setAsking((a) => (a === asking ? null : a));
  const asked =
    asking === null ? null : asking.kind === "share" && open ? (
      <Asked
        title={fill(w.shared.shareTitle, { name: open.book.name })}
        body={w.shared.shareBody}
        cancel={w.cancel}
        action={w.shared.share}
        doing={w.shared.sharing}
        close={close}
        run={() => share()}
      />
    ) : asking.kind === "discard" && open ? (
      <Asked
        title={w.shared.discardTitle}
        body={fill(w.shared.discardBody, { name: open.book.name })}
        cancel={w.cancel}
        action={w.shared.discard}
        doing={w.shared.discard}
        close={close}
        run={() => reopened(open.book.id)}
      />
    ) : asking.kind === "clash" ? (
      <Clashes
        key={asking.meeting.head.version}
        t={t}
        meeting={asking.meeting}
        close={close}
        settle={async (stay) => {
          const wrong = await saveOffice(settled(asking.meeting, stay));
          return wrong;
        }}
      />
    ) : asking.kind === "apart" && open ? (
      <Asked
        title={fill(w.shared.apartTitle, { name: asking.head.updatedByName })}
        body={w.shared.apartBody}
        cancel={w.cancel}
        action={w.shared.apartCopy}
        doing={w.shared.sharing}
        close={close}
        run={() => share(copyName(open.book.name))}
      />
    ) : asking.kind === "versions" && open?.shared ? (
      <Versions
        t={t}
        lang={lang}
        versions={asking.versions}
        problem={asking.problem}
        shown={open.shared.old ?? open.shared.version}
        waits={open.shared.unsaved && open.shared.old === null}
        show={(version) => void fromOffice(open.book.id, version).then((wrong) => wrong && setAsking({ ...asking, problem: wrong }))}
        close={close}
      />
    ) : asking.kind === "erase" ? (
      <Asked
        title={fill(w.shared.eraseTitle, { name: asking.head.name })}
        body={w.shared.eraseBody}
        cancel={w.cancel}
        action={w.shared.erase}
        doing={w.shared.erasing}
        close={close}
        why={{ label: w.shared.eraseNote, needed: w.shared.eraseNeedsNote }}
        run={async (why) => {
          const got = await office?.erase(asking.head.id, why);
          if (!got?.ok) return w.shared.failure[got?.why ?? "unavailable"];
          await shelf?.remove(asking.head.id).catch(() => undefined);
          await read();
          return null;
        }}
      />
    ) : null;
  /** "Tilbud (kopi).xlsx". */
  const copyName = (name: string) => {
    const [, stem = name, kind = ""] = /^(.*?)(\.xls[xm])?$/i.exec(name) ?? [];
    return `${fill(w.shared.copyName, { name: stem })}${kind}`;
  };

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
    const give = async (to: Handed) => {
      const bytes = await open.desk.save();
      // Omnie has it from here: the spreadsheet it came by isn't kept beside it.
      letGo();
      cameFrom.delete(open.book.id);
      await shelf?.remove(open.book.id).catch(() => undefined);
      setOpen(null);
      left = null;
      giveBack(to, bytes);
    };
    return (
      <div className={PAGE_BODY}>
        {problem ? (
          <p className="banner warning mt-0 mb-3" role="alert">
            {problem}
          </p>
        ) : null}
        <WorkbookPage
          key={open.key}
          t={t}
          lang={lang}
          name={open.book.name}
          desk={open.desk}
          lasts={shelf?.lasts ?? false}
          from={
            open.from
              ? {
                  title: open.from.from.title,
                  back: () => {
                    keepNow();
                    const { address } = open.from?.from ?? { address: "" };
                    setOpen(null);
                    left = null;
                    location.hash = address;
                  },
                  give: open.from.returns === null ? null : () => void give(open.from as Handed),
                  changed: open.book.changedAt !== null,
                }
              : null
          }
          changed={changed}
          save={save}
          share={office && writes && !open.from && !open.shared ? () => setAsking({ kind: "share" }) : null}
          shared={
            open.shared && {
              stands: [
                fill(w.shared.stands, {
                  version: open.shared.version,
                  name: open.shared.head.updatedByName,
                  when: formatDateTime(lang, open.shared.head.updatedAt),
                }),
                writes ? (open.shared.unsaved ? w.shared.notYet : "") : w.shared.readOnly,
              ]
                .join(" ")
                .trim(),
              save: writes ? { run: () => void saveOffice(), unsaved: open.shared.unsaved, busy: saving } : null,
              more: [
                { icon: "pending", label: w.shared.versions, run: () => void versions(open.book.id), disabled: saving },
                writes &&
                  open.shared.unsaved && {
                    icon: "undo",
                    label: w.shared.discard,
                    run: () => setAsking({ kind: "discard" }),
                    disabled: saving,
                    apart: true,
                  },
              ],
            }
          }
          notice={
            said ? (
              <p className={`banner ${said.alert ? "warning" : "note"} m-0 w-full`} role={said.alert ? "alert" : "status"}>
                {said.text}
                {said.way ? (
                  <>
                    {" "}
                    <button type="button" className={LINK} onClick={said.way.run}>
                      {said.way.label}
                    </button>
                  </>
                ) : null}
              </p>
            ) : null
          }
          close={() => {
            keepNow();
            setOpen(null);
            setProblem(null);
            setSaid(null);
            void read();
          }}
        />
        {asked}
      </div>
    );
  }
  const openOffice = (id: string) => fromOffice(id).then((wrong) => wrong && setProblem(wrong));
  // The office's and this browser's own in one list, the newest first; one with changes not saved yet is there once.
  const mine = new Map((books ?? []).map((b) => [b.id, b]));
  const heads = theirs?.books ?? [];
  const shared = new Set(heads.map((h) => h.id));
  const whenOf = (r: { readonly head: SharedHead | null; readonly own: Shelved | null }) =>
    r.own?.changedAt ?? r.head?.updatedAt ?? r.own?.openedAt ?? "";
  const rows = [
    ...heads.map((head) => ({ head, own: mine.get(head.id) ?? null })),
    ...(books ?? []).filter((b) => !shared.has(b.id)).map((own) => ({ head: null, own })),
  ].sort((a, b) => whenOf(b).localeCompare(whenOf(a)));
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
  // With none yet the page itself is the ways to begin, so the bar has none.
  const empty = !waiting && !(shelf && books === null) && rows.length === 0;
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
      <PageHead title={w.title} info={w.about} actions={empty ? null : choose} />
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
      ) : rows.length === 0 ? (
        <div className="workbooks-none grid gap-4">
          <div className="grid gap-2.5 @min-[620px]/work:grid-cols-3 @min-[860px]/work:gap-4">
            <StartTile
              of="open"
              name={w.open}
              icon={<Icon name="import" />}
              disabled={shelf === null || opening !== null}
              go={() => picker.current?.click()}
              strong
            />
            <StartTile of="new" name={w.create} icon={<Icon name="plus" />} disabled={shelf === null || opening !== null} go={startNew} />
            {capabilities.demo ? (
              <StartTile
                of="example"
                name={w.example}
                icon={<Icon name="sheet" />}
                disabled={opening !== null}
                go={() => void import("../lib/demo/workbook.ts").then((m) => fromFile(m.EXAMPLE_NAME, m.exampleWorkbook, 0))}
              />
            ) : null}
          </div>
          <p className="m-0 px-1 text-ink-3">
            {/* A finger has no file to drag. */}
            <span className="pointer-coarse:hidden">{w.none}</span>
            <span className="hidden pointer-coarse:inline">{w.noneTouch}</span>
          </p>
        </div>
      ) : (
        <Panel className="workbooks overflow-hidden">
          <ul className="m-0 list-none p-0">
            {rows.map(({ head, own }) => {
              const it = head ?? own;
              if (!it) return null;
              // Changes not saved yet are this browser's: opened as they were left.
              const opens = own ? () => void again(own, head) : maySharedBooks(role, "read") ? () => void openOffice(it.id) : null;
              const when = head
                ? fill(w.shared.changedBy, { name: head.updatedByName, when: formatDateTime(lang, head.updatedAt) })
                : fill(own?.changedAt ? w.changedAt : w.openedAt, { when: formatDateTime(lang, own?.changedAt ?? own?.openedAt ?? "") });
              return (
                <li key={it.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 border-border border-t px-5 py-3.5 first:border-t-0">
                  <span className="text-ink-3" title={head ? w.shared.shared : undefined}>
                    <Icon name={head ? "crew" : "sheet"} />
                    {head ? <span className="sr-only">{w.shared.shared}</span> : null}
                  </span>
                  <div className="min-w-0 flex-1 basis-[14rem]">
                    {opens ? (
                      <button type="button" className={`${LINK} max-w-full truncate text-left text-title text-ink`} onClick={opens}>
                        {it.name}
                      </button>
                    ) : (
                      <span className="block max-w-full truncate text-title text-ink">{it.name}</span>
                    )}
                    <p className="m-0 mt-0.5 text-note text-ink-3">
                      {fill(it.sheets === 1 ? w.oneSheet : w.manySheets, { count: it.sheets })}
                      {" · "}
                      {fill(w.formulas, { count: formatAmount(lang, String(it.formulas), 0) })}
                      {" · "}
                      {when}
                      {head && own ? <span className="text-warn"> · {w.shared.unsaved}</span> : null}
                    </p>
                  </div>
                  {head ? (
                    maySharedBooks(role, "erase") ? (
                      <QuietButton
                        aria-label={fill(w.shared.eraseLabel, { name: head.name })}
                        title={w.shared.erase}
                        onClick={() => setAsking({ kind: "erase", head })}
                      >
                        <Icon name="remove" />
                      </QuietButton>
                    ) : null
                  ) : own ? (
                    <Confirm
                      trigger={
                        <QuietButton aria-label={fill(w.removeLabel, { name: own.name })} title={w.remove}>
                          <Icon name="remove" />
                        </QuietButton>
                      }
                      title={fill(w.removeTitle, { name: own.name })}
                      body={own.changedAt ? w.removeChanged : w.removeBody}
                      action={w.remove}
                      cancel={w.cancel}
                      onConfirm={() => void shelf?.remove(own.id).then(read, () => setProblem(w.shelfClosed))}
                    />
                  ) : null}
                </li>
              );
            })}
          </ul>
        </Panel>
      )}
      {theirs && theirs.erased.length > 0 ? (
        <details className="mt-4 text-note text-ink-3">
          <summary className="cursor-pointer">
            {w.shared.erased} ({theirs.erased.length})
          </summary>
          <ul className="m-0 mt-2 grid list-none gap-1 p-0">
            {theirs.erased.map((e) => (
              <li key={e.id}>
                {fill(w.shared.changedBy, { name: e.byName, when: formatDateTime(lang, e.at) })}: {e.note}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      {asked}
    </div>
  );
}
