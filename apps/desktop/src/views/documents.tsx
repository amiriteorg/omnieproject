import { DOCUMENT_KINDS, DOCUMENT_LIMITS, type DocumentKind, type DocumentType, documentType, isDocumentLink } from "@omnie/finance";
import { type DesktopUi, fill, formatDateTime, type Lang, LOCALES, shortDates, TIME_ZONE } from "@omnie/localization";
import { Dialog as DialogPrimitive } from "radix-ui";
import { type FormEvent, type ReactNode, useCallback, useEffect, useId, useRef, useState } from "react";
import { Asked } from "../components/asked.tsx";
import { DropHint, useFilesDrop } from "../components/file-pick.tsx";
import { type MoreAction, MoreMenu } from "../components/more-menu.tsx";
import { FIELD, FIELD_LABEL, SELECT } from "../components/page.tsx";
import { Panel, PanelHead, QuietButton, Reading } from "../components/panel.tsx";
import { Segment, Segmented } from "../components/segmented.tsx";
import { StateChip } from "../components/state-chip.tsx";
import { tint } from "../components/tile.tsx";
import { Button } from "../components/ui/button.tsx";
import { Switch } from "../components/ui/switch.tsx";
import { Icon } from "../icons.tsx";
import {
  type DocumentFailure,
  type Documents,
  documentsHere,
  type ErasedDocument,
  fileNameOf,
  kindOf,
  linkName,
  mayDocuments,
  nameOf,
  type ProjectDocument,
  SHOWN,
  weightText,
} from "../lib/documents.ts";
import { cn } from "../lib/utils.ts";
import { mimeOf, saveBytes } from "../lib/web/save.ts";

// A project's documents (ADR-0013): its contract, its drawings and its photos, a line each, on the project's Filer tab. Files
// are dropped or picked, their kind guessed by their names and shown before anything is kept; one press shows a drawing to the
// people on the project, who find it on their own page (`CrewDocuments`). A picture opens here; any other file is saved.

/** What a document is, drawn: a signed sheet, a plan, a picture, a sheet. Kept here, not among the app's icons, which the
 * first screen carries. */
const DRAWN: Readonly<Record<DocumentKind | "link", string>> = {
  contract:
    "M6 3.500h8.500L18.500 7.500v13H6Zm8 0v4.500h4.500M9 12h6.500M9 17.500c1-2 1.800-2 2.300 0 .400 1 1.200.700 1.700-.500.500 1 1.300.900 2.500.500",
  drawing: "M3.500 5h17v14h-17Zm0 9h7V5m0 14v-2.500M14.500 14h6",
  photo: "M3.500 5.500h17v13h-17Zm0 10 5-5 4.500 4.500 2.500-2.500 5 4.500M16 9.500h.01",
  other: "M6 3.500h8.500L18.500 7.500v13H6Zm8 0v4.500h4.500M9 12.500h6.500M9 16h6.500",
  link: "M10 14a4 4 0 0 0 5.700 0l3-3A4 4 0 0 0 13 5.300l-1 1M14 10a4 4 0 0 0-5.700 0l-3 3a4 4 0 0 0 5.700 5.700l1-1",
};
function Drawn({ of }: { of: DocumentKind | "link" }) {
  return (
    <span aria-hidden="true" className="grid size-[36px] shrink-0 place-items-center rounded-[10px] bg-[var(--tint)]/14 text-[var(--tint)]">
      <svg
        width={20}
        height={20}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.75}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        focusable="false"
      >
        <path d={DRAWN[of]} />
      </svg>
    </span>
  );
}

const dayText = (lang: Lang, at: string) => {
  const then = new Date(at);
  const year = then.getUTCFullYear() !== new Date().getUTCFullYear();
  return shortDates(lang, { day: "numeric", month: "short", ...(year ? { year: "numeric" } : {}), timeZone: TIME_ZONE }).format(then);
};

const NAME =
  "max-w-full cursor-pointer border-0 bg-transparent p-0 text-left font-medium text-body text-ink underline-offset-4 [overflow-wrap:anywhere] hover:underline";

/** A document's place in a list: what it is, its name, which opens it, and what more there is to say and do. */
function DocumentRow({
  t,
  of,
  open,
  busy,
  about,
  children,
}: {
  t: DesktopUi;
  of: ProjectDocument;
  open: () => void;
  busy: boolean;
  about: ReactNode;
  children?: ReactNode;
}) {
  return (
    <li data-document={of.id} className="document border-border border-t px-5 py-1.5 first:border-t-0 hover:bg-hover">
      <div className="flex min-h-[48px] items-center gap-3">
        <Drawn of={of.link === null ? of.kind : "link"} />
        <div className="grid min-w-0 flex-1 gap-0.5">
          {of.link === null ? (
            <button type="button" className={cn(NAME, "pointer-coarse:min-h-[44px]")} aria-busy={busy} onClick={open}>
              {of.name}
            </button>
          ) : (
            // Elsewhere, and in a page of its own: Omnie never follows it.
            <a
              href={of.link}
              target="_blank"
              rel="noopener noreferrer"
              className={cn(NAME, "no-underline pointer-coarse:inline-flex pointer-coarse:min-h-[44px] pointer-coarse:items-center")}
            >
              {of.name}
            </a>
          )}
          <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-note text-ink-3 tabular-nums">
            {busy ? fill(t.documents.opening, { name: of.name }) : about}
          </span>
        </div>
        {children}
      </div>
    </li>
  );
}

interface Picture {
  readonly document: ProjectDocument;
  readonly bytes: Uint8Array;
  /** The picture itself in its address (`data:`), which is all the page's policy lets an image come from. */
  readonly src: string;
}
const pictureOf = (bytes: Uint8Array, type: DocumentType): Promise<string> =>
  new Promise((done, failed) => {
    const reader = new FileReader();
    reader.onload = () => done(String(reader.result));
    reader.onerror = () => failed(reader.error);
    reader.readAsDataURL(new Blob([bytes as BlobPart], { type: mimeOf(type) }));
  });

/** Opening and saving documents, for a list of them: which is being fetched, the picture shown, and what went wrong. */
function useOpening(t: DesktopUi, documents: Documents | null | undefined, tell: (said: Said) => void) {
  const [busy, setBusy] = useState<string | null>(null);
  const [picture, setPicture] = useState<Picture | null>(null);
  const keep = async (document: ProjectDocument, bytes: Uint8Array) => {
    if (document.type === null) return;
    try {
      const done = await saveBytes(fileNameOf(document.name, document.type), document.type, bytes);
      if (done !== null)
        tell({
          text: typeof done === "string" ? fill(t.export.saved, { name: done }) : fill(t.export.downloaded, { name: done.downloaded }),
        });
    } catch {
      tell({ text: t.documents.failure.unexpected, alert: true });
    }
  };
  /** `show`: a picture is shown; else, and any other file, it is saved. */
  const fetched = async (document: ProjectDocument, show: boolean) => {
    if (!documents || busy !== null) return;
    setBusy(document.id);
    const got = await documents.file(document.id);
    if (!got.ok) tell({ text: t.documents.failure[got.why], alert: true });
    else if (show && document.type !== null && SHOWN.has(document.type)) {
      const src = await pictureOf(got.value, document.type).catch(() => null);
      if (src) setPicture({ document, bytes: got.value, src });
      else await keep(document, got.value);
    } else await keep(document, got.value);
    setBusy(null);
  };
  const shown = picture ? (
    <PictureView t={t} picture={picture} save={() => void keep(picture.document, picture.bytes)} close={() => setPicture(null)} />
  ) : null;
  return { busy, fetched, shown };
}

function PictureView({ t, picture, save, close }: { t: DesktopUi; picture: Picture; save: () => void; close: () => void }) {
  const d = t.documents;
  const [broken, setBroken] = useState(false);
  const opener = useRef(document.activeElement);
  return (
    <DialogPrimitive.Root open onOpenChange={(open) => (open ? null : close())}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="liquid-scrim fixed inset-0 z-50" />
        <DialogPrimitive.Content
          className="picture-view liquid fixed inset-0 z-[52] flex min-h-0 flex-col overflow-hidden border-border sm:inset-4 sm:rounded-xl sm:border lg:inset-8"
          aria-describedby={undefined}
          onCloseAutoFocus={(e) => {
            if (!(opener.current instanceof HTMLElement) || !opener.current.isConnected) return;
            e.preventDefault();
            opener.current.focus({ preventScroll: true });
          }}
        >
          <header className="flex items-center gap-2 border-border border-b px-4 py-2.5 pt-[max(10px,env(safe-area-inset-top))] sm:px-5">
            <DialogPrimitive.Title className="m-0 min-w-0 flex-1 truncate font-semibold text-title text-ink">
              {picture.document.name}
            </DialogPrimitive.Title>
            <QuietButton onClick={save}>
              <Icon name="export" size={15} />
              {d.save}
            </QuietButton>
            <DialogPrimitive.Close asChild>
              <Button type="button" variant="ghost" size="icon" aria-label={d.close} className="shrink-0 text-ink-2">
                <Icon name="close" />
              </Button>
            </DialogPrimitive.Close>
          </header>
          <div className="grid min-h-0 flex-1 place-items-center overflow-auto p-3">
            {broken ? (
              <p className="m-0 text-ink-2">{d.noPicture}</p>
            ) : (
              <img
                src={picture.src}
                alt={picture.document.name}
                onError={() => setBroken(true)}
                className="max-h-full min-h-0 max-w-full rounded-md object-contain"
              />
            )}
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

interface Said {
  readonly text: string;
  readonly alert?: boolean;
}
const Told = ({ said }: { said: Said | null }) => (
  <p
    role={said?.alert ? "alert" : "status"}
    className={cn("documents-said m-0 px-5 text-body empty:hidden", said?.alert ? "pb-3 text-bad" : "pb-3 text-ink-2")}
  >
    {said?.text}
  </p>
);

/** A file or a link picked and not yet kept: what it will be called, what it is, and who is to see it. */
interface Draft {
  readonly key: number;
  readonly name: string;
  readonly kind: DocumentKind;
  readonly crew: boolean;
  /** Null of a link. */
  readonly bytes: Uint8Array | null;
  readonly link: string;
  readonly problem: string | null;
}

const failureText = (t: DesktopUi, why: DocumentFailure): string => t.documents.failure[why];

type Loaded =
  | { readonly state: "loading" }
  | { readonly state: "failed"; readonly why: DocumentFailure }
  | { readonly state: "ready"; readonly documents: readonly ProjectDocument[]; readonly erased: readonly ErasedDocument[] };

/** As many as are read at a glance; past them the kinds can be told apart. */
const GLANCE = 6;

export function ProjectDocumentsPanel({
  t,
  lang,
  project,
  colour,
  orgId,
  on,
  waiting,
  role,
  looked,
}: {
  t: DesktopUi;
  lang: Lang;
  /** The project's number. */
  project: string;
  colour: number | undefined;
  orgId: string | null;
  /** Whether the portal keeps documents at all. */
  on: boolean;
  /** Who is signed in isn't known yet. */
  waiting: boolean;
  role: string | null;
  /** Whether the panel is on the page now: only then is a file dropped on the page one of its. */
  looked: boolean;
}) {
  const d = t.documents;
  const reads = mayDocuments(role, "read");
  const writes = mayDocuments(role, "write");
  const erases = mayDocuments(role, "erase");
  const [documents, setDocuments] = useState<Documents | null | undefined>(undefined);
  const [loaded, setLoaded] = useState<Loaded>({ state: "loading" });
  const [drafts, setDrafts] = useState<readonly Draft[]>([]);
  const [saving, setSaving] = useState<number | null>(null);
  const [said, setSaid] = useState<Said | null>(null);
  const [erasing, setErasing] = useState<ProjectDocument | null>(null);
  const [only, setOnly] = useState<DocumentKind | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const waits = useRef<HTMLFormElement>(null);
  const nextKey = useRef(0);
  const opening = useOpening(t, documents, setSaid);

  useEffect(() => {
    if (waiting) return;
    let alive = true;
    void documentsHere(orgId, on).then((got) => {
      if (alive) setDocuments(got);
    });
    return () => {
      alive = false;
    };
  }, [orgId, on, waiting]);
  const read = useCallback(async () => {
    if (!documents || !(reads || erases)) return;
    const got = await documents.list(project);
    setLoaded(got.ok ? { state: "ready", ...got.value } : { state: "failed", why: got.why });
  }, [documents, project, reads, erases]);
  useEffect(() => {
    void read();
  }, [read]);

  const wait = (more: readonly Omit<Draft, "key">[]) => {
    if (more.length === 0) return;
    setSaid(null);
    setDrafts((was) => [
      ...was,
      ...more.map((draft) => {
        nextKey.current += 1;
        return { ...draft, key: nextKey.current };
      }),
    ]);
  };
  const take = async (files: readonly File[]) => {
    const read = await Promise.all(
      files.map(async (file): Promise<Omit<Draft, "key">> => {
        const draft = { name: nameOf(file.name), kind: kindOf(file.name), crew: false, link: "" };
        if (file.size > DOCUMENT_LIMITS.file) return { ...draft, bytes: new Uint8Array(0), problem: failureText(t, "too-large") };
        const bytes = new Uint8Array(await file.arrayBuffer().catch(() => new ArrayBuffer(0)));
        return { ...draft, bytes, problem: documentType(bytes) === null ? failureText(t, "type") : null };
      }),
    );
    wait(read);
  };
  const over = useFilesDrop(looked && writes && !!documents && saving === null, (files) => void take(files));
  const change = (key: number, more: Partial<Draft>) => setDrafts((was) => was.map((x) => (x.key === key ? { ...x, ...more } : x)));
  // Something picked: the keyboard goes on from the first of them that isn't filled in, else from the button that keeps them.
  const count = drafts.length;
  const had = useRef(0);
  useEffect(() => {
    if (count > had.current)
      (
        waits.current?.querySelector<HTMLElement>('input[data-empty="true"]') ?? waits.current?.querySelector<HTMLElement>("[type=submit]")
      )?.focus();
    had.current = count;
  }, [count]);

  const keep = async (e: FormEvent) => {
    e.preventDefault();
    if (!documents || saving !== null) return;
    // What can be seen to be wrong is said before anything is sent, and only what can be kept is.
    const checked = drafts.map((x) => {
      if (x.bytes !== null) return x.problem === null && x.name.trim() === "" ? { ...x, problem: d.waits.noName } : x;
      const link = x.link.trim();
      return isDocumentLink(link)
        ? { ...x, link, name: x.name.trim() || linkName(link), problem: null }
        : { ...x, problem: d.waits.badAddress };
    });
    setDrafts(checked);
    if (checked.some((x) => x.problem !== null)) return;
    const added: string[] = [];
    let left = checked;
    for (const [i, x] of checked.entries()) {
      setSaving(i + 1);
      const about = { name: x.name.trim(), project, kind: x.kind, crew: x.crew, link: x.bytes === null ? x.link : null };
      const got = await documents.add(about, x.bytes);
      if (got.ok) {
        added.push(x.name);
        left = left.filter((y) => y.key !== x.key);
      } else left = left.map((y) => (y.key === x.key ? { ...y, problem: failureText(t, got.why) } : y));
    }
    setSaving(null);
    setDrafts(left);
    if (added.length > 0)
      setSaid({ text: added.length === 1 ? fill(d.added, { name: added[0] ?? "" }) : fill(d.addedMany, { count: added.length }) });
    await read();
  };
  const share = async (document: ProjectDocument) => {
    if (!documents) return;
    const got = await documents.share(document.id, !document.crew);
    if (!got.ok) setSaid({ text: failureText(t, got.why), alert: true });
    else {
      setLoaded((was) =>
        was.state === "ready" ? { ...was, documents: was.documents.map((x) => (x.id === document.id ? got.value : x)) } : was,
      );
      setSaid({ text: fill(got.value.crew ? d.shared : d.unshared, { name: document.name }) });
    }
  };

  if (documents === null || !(reads || erases)) return null;
  const all = loaded.state === "ready" ? loaded.documents : [];
  const kinds = DOCUMENT_KINDS.filter((k) => all.some((x) => x.kind === k));
  const filtered = only !== null && kinds.includes(only) ? all.filter((x) => x.kind === only) : all;
  const pick = (
    <>
      <Button type="button" size="sm" onClick={() => input.current?.click()} disabled={saving !== null}>
        <Icon name="plus" />
        {d.addFile}
      </Button>
      <QuietButton
        disabled={saving !== null}
        onClick={() => wait([{ name: "", kind: "other", crew: false, bytes: null, link: "", problem: null }])}
      >
        {d.addLink}
      </QuietButton>
    </>
  );
  return (
    <Panel aria-labelledby="documents-title" className="documents" style={tint(colour)}>
      <PanelHead
        id="documents-title"
        title={d.title}
        says={loaded.state === "ready" ? String(all.length) : undefined}
        actions={writes && loaded.state === "ready" ? pick : undefined}
      />
      {writes ? (
        <input
          ref={input}
          type="file"
          multiple
          hidden
          tabIndex={-1}
          aria-hidden="true"
          accept=".pdf,.png,.jpg,.jpeg,.webp,.heic,.dwg,.docx,.xlsx"
          onChange={(e) => {
            const files = [...(e.target.files ?? [])];
            e.target.value = "";
            void take(files);
          }}
        />
      ) : null}
      {over ? <DropHint text={d.drop} /> : null}
      {drafts.length > 0 ? (
        <form
          ref={waits}
          noValidate
          onSubmit={(e) => void keep(e)}
          aria-label={d.waits.heading}
          className="documents-waits mx-4 mt-3 mb-3 grid gap-3 rounded-xl bg-surface-2 p-3 min-[900px]:mx-5"
        >
          <ul className="m-0 grid list-none gap-3 p-0">
            {drafts.map((x) => (
              <DraftRow
                key={x.key}
                t={t}
                lang={lang}
                draft={x}
                busy={saving !== null}
                change={(more) => change(x.key, more)}
                remove={() => setDrafts((was) => was.filter((y) => y.key !== x.key))}
              />
            ))}
          </ul>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" size="sm" disabled={saving !== null}>
              {saving !== null
                ? fill(d.waits.adding, { n: saving, count: drafts.length })
                : drafts.length === 1
                  ? d.waits.add
                  : fill(d.waits.addMany, { count: drafts.length })}
            </Button>
            <QuietButton disabled={saving !== null} onClick={() => setDrafts([])}>
              {d.waits.cancel}
            </QuietButton>
          </div>
        </form>
      ) : null}
      <Told said={said} />
      {documents === undefined || loaded.state === "loading" ? (
        <div className="px-5 pb-4">
          <Reading>{d.reading}</Reading>
        </div>
      ) : loaded.state === "failed" ? (
        <p className="m-0 px-5 pb-4 text-ink-2" role="alert">
          {failureText(t, loaded.why)}{" "}
          <QuietButton onClick={() => void read()}>
            <Icon name="refresh" size={14} />
            {t.app.tryAgain}
          </QuietButton>
        </p>
      ) : all.length === 0 ? (
        drafts.length > 0 ? null : (
          <p className="m-0 px-5 pb-4 text-ink-3">{d.none}</p>
        )
      ) : (
        <>
          {all.length > GLANCE && kinds.length > 1 ? (
            <div className="px-5 pt-2 pb-1">
              <Segmented label={d.waits.kind}>
                {kinds.map((k) => (
                  <Segment key={k} pressed={only === k} onClick={() => setOnly((was) => (was === k ? null : k))}>
                    {d.kinds[k]} {all.filter((x) => x.kind === k).length}
                  </Segment>
                ))}
              </Segmented>
            </div>
          ) : null}
          <ul className="m-0 list-none p-0 pb-2">
            {filtered.map((x) => {
              const actions: (MoreAction | false)[] = [
                reads && x.link === null && { icon: "export", label: d.save, run: () => void opening.fetched(x, false) },
                writes && { icon: x.crew ? "hide" : "crew", label: x.crew ? d.unshare : d.share, run: () => void share(x) },
                (erases || (writes && x.mine)) && { icon: "remove", label: d.erase, run: () => setErasing(x), apart: true },
              ];
              return (
                <DocumentRow
                  key={x.id}
                  t={t}
                  of={x}
                  busy={opening.busy === x.id}
                  open={() => void opening.fetched(x, true)}
                  about={
                    <>
                      <span>{x.link === null ? d.kinds[x.kind] : d.link}</span>
                      {x.size === null ? null : <span className="max-[600px]:hidden">· {weightText(LOCALES[lang], x.size)}</span>}
                      <span title={formatDateTime(lang, x.createdAt)}>
                        · {fill(d.by, { name: x.createdByName, when: dayText(lang, x.createdAt) })}
                      </span>
                    </>
                  }
                >
                  {x.crew ? (
                    <StateChip tone="good" icon="crew" className="shrink-0">
                      <span className="max-[600px]:sr-only">{d.crew}</span>
                      <span aria-hidden="true" className="min-[601px]:hidden">
                        {d.crewShort}
                      </span>
                    </StateChip>
                  ) : null}
                  {actions.some(Boolean) ? <MoreMenu label={fill(d.more, { name: x.name })} actions={actions} /> : null}
                </DocumentRow>
              );
            })}
          </ul>
        </>
      )}
      {loaded.state === "ready" && loaded.erased.some((e) => e.project === project) ? (
        <details className="px-5 pb-4 text-note text-ink-3">
          <summary className="cursor-pointer">
            {d.erased} ({loaded.erased.filter((e) => e.project === project).length})
          </summary>
          <ul className="m-0 mt-2 grid list-none gap-1 p-0">
            {loaded.erased
              .filter((e) => e.project === project)
              .map((e) => (
                <li key={e.id}>
                  {fill(d.by, { name: e.byName, when: formatDateTime(lang, e.at) })}: {e.note}
                </li>
              ))}
          </ul>
        </details>
      ) : null}
      {opening.shown}
      {erasing ? (
        <Asked
          title={fill(d.eraseTitle, { name: erasing.name })}
          body={d.eraseBody}
          cancel={d.waits.cancel}
          action={d.eraseNow}
          doing={d.erasing}
          close={() => setErasing(null)}
          why={{ label: d.eraseNote, needed: d.eraseNeedsNote }}
          run={async (why) => {
            const got = await documents?.erase(erasing.id, why);
            if (!got?.ok) return failureText(t, got?.why ?? "unavailable");
            setSaid({ text: fill(d.erasedNow, { name: erasing.name }) });
            await read();
            return null;
          }}
        />
      ) : null}
    </Panel>
  );
}

function DraftRow({
  t,
  lang,
  draft,
  busy,
  change,
  remove,
}: {
  t: DesktopUi;
  lang: Lang;
  draft: Draft;
  busy: boolean;
  change: (more: Partial<Draft>) => void;
  remove: () => void;
}) {
  const w = t.documents.waits;
  const id = useId();
  const called = draft.name || (draft.bytes === null ? t.documents.link : w.name);
  const link = draft.bytes === null;
  return (
    <li className="grid gap-2 border-border border-b pb-3 last:border-b-0 last:pb-0">
      <div className="grid items-end gap-x-3 gap-y-2 max-[600px]:grid-cols-[minmax(0,1fr)_auto] max-[600px]:[&>:nth-child(-n+2)]:col-span-2 @min-[760px]/work:grid-cols-[minmax(0,1fr)_150px_auto_auto]">
        <div className={cn("grid min-w-0 gap-2", link && "@min-[760px]/work:grid-cols-2")}>
          {link ? (
            <label className="grid min-w-0 gap-1" htmlFor={`${id}-link`}>
              <span className={FIELD_LABEL}>{w.address}</span>
              <input
                id={`${id}-link`}
                type="url"
                inputMode="url"
                autoComplete="off"
                data-empty={draft.link === ""}
                className={FIELD}
                placeholder={w.addressHint}
                maxLength={DOCUMENT_LIMITS.link}
                value={draft.link}
                disabled={busy}
                aria-invalid={draft.problem !== null || undefined}
                aria-describedby={draft.problem ? `${id}-wrong` : undefined}
                onChange={(e) => change({ link: e.target.value, problem: null })}
              />
            </label>
          ) : null}
          <label className="grid min-w-0 gap-1" htmlFor={`${id}-name`}>
            <span className={FIELD_LABEL}>
              {w.name}
              {draft.bytes && draft.bytes.length > 0 ? ` · ${weightText(LOCALES[lang], draft.bytes.length)}` : ""}
            </span>
            <input
              id={`${id}-name`}
              className={FIELD}
              autoComplete="off"
              maxLength={DOCUMENT_LIMITS.name}
              // A link is called what its address ends in, unless something else is written.
              placeholder={link && isDocumentLink(draft.link.trim()) ? linkName(draft.link.trim()) : undefined}
              value={draft.name}
              disabled={busy}
              aria-invalid={(!link && draft.problem !== null) || undefined}
              aria-describedby={draft.problem ? `${id}-wrong` : undefined}
              onChange={(e) => change({ name: e.target.value, ...(draft.problem === w.noName ? { problem: null } : {}) })}
            />
          </label>
        </div>
        <label className="grid gap-1" htmlFor={`${id}-kind`}>
          <span className={FIELD_LABEL}>{w.kind}</span>
          <select
            id={`${id}-kind`}
            className={SELECT}
            value={draft.kind}
            disabled={busy}
            onChange={(e) => change({ kind: e.target.value as DocumentKind })}
          >
            {DOCUMENT_KINDS.map((k) => (
              <option key={k} value={k}>
                {t.documents.kinds[k]}
              </option>
            ))}
          </select>
        </label>
        <div className="flex h-9 items-center gap-2 pointer-coarse:h-[44px]">
          <Switch
            id={`${id}-crew`}
            checked={draft.crew}
            disabled={busy}
            aria-label={fill(w.crew, { name: called })}
            onCheckedChange={(crew) => change({ crew })}
          />
          <label htmlFor={`${id}-crew`} className="flex h-full cursor-pointer items-center text-body text-ink-2">
            {t.documents.share}
          </label>
        </div>
        <QuietButton
          size="icon"
          disabled={busy}
          aria-label={fill(w.remove, { name: called })}
          className="max-[900px]:justify-self-start"
          onClick={remove}
        >
          <Icon name="close" size={15} />
        </QuietButton>
      </div>
      {draft.problem ? (
        <p id={`${id}-wrong`} role="alert" className="m-0 text-bad text-body">
          {draft.problem}
        </p>
      ) : null}
    </li>
  );
}

/** On a fitter's own page: the drawings and photos shared with the crews they are on, by project; nothing where there are none. */
export function CrewDocuments({
  t,
  lang,
  orgId,
  on,
  projects,
}: {
  t: DesktopUi;
  lang: Lang;
  orgId: string | null;
  on: boolean;
  /** The projects they are on now or are to be, each with its name and its colour on the page. */
  projects: readonly { readonly project: string; readonly name: string; readonly swatch: string }[];
}) {
  const d = t.documents;
  const [documents, setDocuments] = useState<Documents | null>(null);
  const [list, setList] = useState<readonly ProjectDocument[]>([]);
  const [said, setSaid] = useState<Said | null>(null);
  const opening = useOpening(t, documents, setSaid);
  useEffect(() => {
    let alive = true;
    void (async () => {
      const got = await documentsHere(orgId, on);
      const listed = await got?.list();
      if (!alive) return;
      setDocuments(got);
      if (listed?.ok) setList(listed.value.documents);
      else if (listed) setSaid({ text: failureText(t, listed.why), alert: true });
    })();
    return () => {
      alive = false;
    };
  }, [orgId, on, t]);
  // The portal answers with no others; the demo, which is the office's too, is held to the same.
  const seen = projects
    .map((p) => ({ ...p, documents: list.filter((x) => x.crew && x.project === p.project) }))
    .filter((p) => p.documents.length > 0);
  if (seen.length === 0 && !said) return null;
  return (
    <Panel aria-labelledby="crew-documents" className="crew-documents pb-1">
      <PanelHead id="crew-documents" title={d.mine} />
      <Told said={said} />
      {seen.map((p) => (
        <section key={p.project} aria-label={p.name} className="pt-2" style={{ ["--tint" as string]: "var(--ink-2)" }}>
          <h3 className="m-0 flex items-center gap-2 px-5 pb-1 font-semibold text-body text-ink">
            <span aria-hidden="true" className={cn("size-2.5 shrink-0 rounded-full", p.swatch)} />
            <span className="min-w-0 truncate">{p.name}</span>
          </h3>
          <ul className="m-0 list-none p-0">
            {p.documents.map((x) => (
              <DocumentRow
                key={x.id}
                t={t}
                of={x}
                busy={opening.busy === x.id}
                open={() => void opening.fetched(x, true)}
                about={
                  <span>
                    {x.link === null ? d.kinds[x.kind] : d.link} · {dayText(lang, x.createdAt)}
                  </span>
                }
              />
            ))}
          </ul>
        </section>
      ))}
      {opening.shown}
    </Panel>
  );
}
