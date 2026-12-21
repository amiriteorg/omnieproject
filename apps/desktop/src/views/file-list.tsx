import { type DesktopUi, fill } from "@omnie/localization";
import { useEffect, useId, useState } from "react";
import { Confirm } from "../components/confirm.tsx";
import { QuietButton } from "../components/panel.tsx";
import { errorText } from "../components.tsx";
import { Icon } from "../icons.tsx";
import { fileLines, namesProject, sameName } from "../lib/file-list.ts";
import { api, capabilities, errorCode, type Portfolio, type WebSource } from "../lib/ipc.ts";
import { Pairing } from "./pairing.tsx";

// Indstillinger → Budgetark's list of files: each Budgetark, the project it is read as and the e-conomic project it is
// paired with, changed in place, and the files that aren't used and why. A file added in this browser can be removed:
// Omnie's copy only. A chosen folder's files are the person's own, and are never deleted by Omnie.

export function FileList({
  t,
  data,
  version,
  reload,
}: {
  t: DesktopUi;
  data: Portfolio;
  /** Changes when something was read or changed, so where the files come from is read again. */
  version: unknown;
  reload: () => Promise<void>;
}) {
  const [source, setSource] = useState<WebSource | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const titleId = useId();
  // `version` is what makes this read again: not a value used in the effect.
  // biome-ignore lint/correctness/useExhaustiveDependencies: version is the trigger
  useEffect(() => {
    if (!capabilities.browserStorage) return;
    api.webSource().then(setSource, () => setSource(null));
  }, [version]);

  const lines = fileLines(data);
  // Only the browser's own copies: a chosen folder's files leave Omnie by being moved out of the folder.
  const removable = capabilities.browserStorage && source?.mode === "files";
  const remove = async (file: string) => {
    try {
      setError(null);
      setSaid(null);
      await api.removeBudgetFile(file);
      setOpen((o) => (o === file ? null : o));
      await reload();
      setSaid(fill(t.files.removed, { file }));
    } catch (e) {
      setError(errorCode(e));
    }
  };

  return (
    <section className="file-list grid gap-2" aria-labelledby={titleId} data-testid="file-list">
      <div className="grid gap-0.5">
        <h3 id={titleId} className="m-0 font-[600] text-[14px] text-ink">
          {t.files.title}
        </h3>
        <p className="m-0 text-[13px] text-ink-3">{t.files.intro}</p>
      </div>
      {lines.length === 0 ? (
        <p className="m-0 text-[13px] text-ink-3">{t.files.none}</p>
      ) : (
        <ul className="m-0 grid list-none divide-y divide-border rounded-lg border border-border p-0">
          {lines.map((line) => {
            const row = line.kind === "read" ? data.projects.find((p) => p.key === line.key) : undefined;
            const pairing = open === line.file && row !== undefined;
            return (
              <li key={`${line.kind}:${line.file}`} className="grid gap-1 px-3.5 py-2.5 text-[13px]" data-file={line.file}>
                {/* One line a file: its name, then its e-conomic project in short. The project it is read as, and the
                    e-conomic project's name, only where the file's name doesn't already say them (the QC of 2026-12-20:
                    each file said its project three times). */}
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                  <div className="grid min-w-0 flex-1 basis-[240px] gap-0.5">
                    <span className="break-all font-medium text-ink">{line.file}</span>
                    {line.kind === "read" ? (
                      namesProject(line.file, line.number, line.name) ? null : (
                        <span className="text-ink-2">{fill(t.files.project, { number: line.number, name: line.name })}</span>
                      )
                    ) : (
                      <span className="flex items-center gap-1.5 text-warn">
                        <Icon name="noBudgetark" size={13} />
                        {fill(t.files.notUsed, { reason: t.sources.fileProblem[line.code] })}
                      </span>
                    )}
                  </div>
                  {line.kind === "read" ? (
                    line.economic ? (
                      <span
                        className="paired inline-flex min-w-0 items-center gap-1.5 text-[12.5px] text-ink-2"
                        title={fill(t.files.paired, { number: line.economic.number, name: line.economic.name })}
                      >
                        <Icon name="sources" size={14} className="shrink-0 text-ink-3" />
                        <span className="whitespace-nowrap">{fill(t.files.economic, { number: line.economic.number })}</span>
                        {sameName(line.economic.name, line.name) ? null : <span className="text-ink-3">· {line.economic.name}</span>}
                      </span>
                    ) : (
                      <span
                        className="not-paired inline-flex items-center gap-1.5 whitespace-nowrap text-[12.5px] text-warn"
                        title={t.files.notPaired}
                      >
                        <Icon name="unpaired" size={14} />
                        {t.files.unpaired}
                      </span>
                    )
                  ) : null}
                  <div className="flex flex-wrap items-center gap-2">
                    {line.kind === "read" && row && !data.liveProblem ? (
                      <QuietButton type="button" aria-expanded={pairing} onClick={() => setOpen(pairing ? null : line.file)}>
                        {pairing ? t.files.done : line.economic ? t.files.change : t.files.choose}
                        {/* Said with the file, as the visible word starts it: many rows have the same button. */}
                        <span className="sr-only">{line.file}</span>
                      </QuietButton>
                    ) : null}
                    {removable ? (
                      <Confirm
                        trigger={
                          <QuietButton type="button">
                            {t.files.remove}
                            <span className="sr-only">{line.file}</span>
                          </QuietButton>
                        }
                        title={fill(t.files.removeTitle, { file: line.file })}
                        body={t.files.removeBody}
                        action={t.files.remove}
                        cancel={t.confirm.cancel}
                        onConfirm={() => void remove(line.file)}
                      />
                    ) : null}
                  </div>
                </div>
                {pairing && row ? <Pairing t={t} row={row} data={data} reload={reload} /> : null}
              </li>
            );
          })}
        </ul>
      )}
      {data.liveProblem && lines.some((l) => l.kind === "read") ? <p className="m-0 text-[13px] text-ink-3">{t.files.noEconomic}</p> : null}
      {!removable && lines.length > 0 && data.budgetFolder ? <p className="m-0 text-[13px] text-ink-3">{t.files.folderNote}</p> : null}
      <p className="m-0 text-[13px] text-ink-2 empty:sr-only" role="status">
        {said}
      </p>
      {error ? (
        <p className="banner critical m-0" role="alert">
          {errorText(t, error)}
        </p>
      ) : null}
    </section>
  );
}
