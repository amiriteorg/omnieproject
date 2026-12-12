import { type DesktopUi, fill } from "@omnie/localization";
import { useEffect, useRef, useState } from "react";
import { Button } from "../components/ui/button.tsx";
import { Icon } from "../icons.tsx";
import { type AddedFiles, api, capabilities, type WebSource, type WebStorage } from "../lib/ipc.ts";

// The web build's part of Indstillinger → Budgetark (ADR-0009 decision 3): adding files where a browser can't read a
// folder in place, the button that lets the browser read a kept folder again, and what the browser keeps. Each shows
// only where the transport says it can (`capabilities`), never by the browser's name; the desktop shows none of them.

/** The formats a Budgetark can be kept in, for the file picker (the reader decides by content; this only narrows the list). */
const ACCEPT = ".xlsx,.xlsm,.xlsb,.xls,.ods";

/** "Tilføj filer…": a button that opens the browser's file picker, and gives the chosen files to `onFiles`. */
export function AddFilesButton({
  label,
  variant,
  onFiles,
}: {
  label: string;
  variant: "default" | "outline";
  onFiles: (files: File[]) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  if (!capabilities.addFiles) return null;
  return (
    <>
      <input
        ref={input}
        type="file"
        multiple
        accept={ACCEPT}
        hidden
        data-testid="add-files"
        onChange={(event) => {
          const files = Array.from(event.currentTarget.files ?? []);
          // The same files can be added again: the input is emptied so choosing them once more still changes it.
          event.currentTarget.value = "";
          if (files.length > 0) onFiles(files);
        }}
      />
      <Button type="button" variant={variant} onClick={() => input.current?.click()}>
        <Icon name="folder" />
        {label}
      </Button>
    </>
  );
}

function megabytes(bytes: number | null, unknown: string): string {
  return bytes === null ? unknown : `${Math.max(1, Math.round(bytes / (1024 * 1024)))} MB`;
}

/** Under the folder row: which of the two ways the Budgetarks come in, the button that gives a kept folder its permission
 * back (never asked on load: a click is the only way), what couldn't be added, and what the browser keeps. */
export function WebSourceNotes({
  t,
  version,
  refused,
  onAllow,
}: {
  t: DesktopUi;
  /** Changes when something was read or changed, so these are read again. */
  version: unknown;
  /** How many files the last adding refused. */
  refused: AddedFiles["refused"];
  onAllow: () => void;
}) {
  const [source, setSource] = useState<WebSource | null>(null);
  const [storage, setStorage] = useState<WebStorage | null>(null);
  // `version` is what makes this read again: not a value used in the effect.
  // biome-ignore lint/correctness/useExhaustiveDependencies: version is the trigger
  useEffect(() => {
    if (!capabilities.browserStorage) return;
    api.webSource().then(setSource, () => setSource(null));
    api.webStorage().then(setStorage, () => setStorage(null));
  }, [version]);
  if (!capabilities.browserStorage) return null;
  return (
    <div className="grid gap-2 text-[13px] text-ink-3" data-testid="web-source">
      {source?.mode === "folder" && source.permission !== "granted" && source.name ? (
        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" variant="default" onClick={onAllow}>
            {fill(t.web.allowAccess, { folder: source.name })}
          </Button>
          <span>{t.web.allowNote}</span>
        </div>
      ) : null}
      {source?.mode === "files" ? <p className="m-0">{fill(t.web.copiedCount, { count: source.copied })}</p> : null}
      {capabilities.folderPicker ? <p className="m-0">{t.web.folderAlso}</p> : <p className="m-0">{t.web.filesNote}</p>}
      {refused.length > 0 ? (
        <div className="grid gap-1 text-warn" role="status" data-testid="refused-files">
          <p className="m-0">{refused.length === 1 ? t.web.refusedOne : fill(t.web.refused, { count: refused.length })}</p>
          <ul className="m-0 grid list-none gap-0.5 p-0">
            {refused.map((r) => (
              <li key={`${r.file}:${r.code}`}>
                <span className="break-all font-medium">{r.file}</span>: {t.web.refusedWhy[r.code]}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {storage ? (
        <p className="m-0" data-testid="web-storage">
          <strong className="font-medium text-ink-2">{t.web.storage}.</strong>{" "}
          {fill(storage.persistent ? t.web.persistent : t.web.notPersistent, {
            used: megabytes(storage.usage, t.web.sizeUnknown),
            quota: megabytes(storage.quota, t.web.sizeUnknown),
          })}
        </p>
      ) : null}
    </div>
  );
}
