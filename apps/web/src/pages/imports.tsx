import type { ImportPreviewJson, ImportsJson, IssueJson } from "@omnie/contracts";
import { Link } from "@tanstack/react-router";
import { type DragEvent, useId, useMemo, useRef, useState } from "react";
import { Badge, Button, errorText, Failed, IssueList, Loading, PageTitle, Section, Segmented, SeverityIcon } from "../components/ui.tsx";
import { Money, type MoneyJ, Pct } from "../components/values.tsx";
import {
  ApiError,
  IMPORT_EXAMPLE_URL,
  uploadImport,
  useCommitImport,
  useDiscardImport,
  useImportPreview,
  useImportPreviews,
  useImports,
} from "../lib/api.ts";
import { useI18n } from "../lib/i18n.tsx";

// Importing Budgetark workbooks (IMP-002): drop files, see what was read from each and what importing it
// would change, then import or discard. Nothing changes before a person confirms a preview.

type Preview = ImportPreviewJson;

interface Item {
  readonly key: string;
  readonly name: string;
  readonly state: { kind: "reading" } | { kind: "failed"; message: string } | { kind: "ready"; preview: Preview } | { kind: "discarded" };
}

const mb = (bytes: number) => `${Math.round(bytes / 1024 / 1024)} MB`;

export function ImportsPage() {
  const { t, f } = useI18n();
  const q = useImports();
  const [items, setItems] = useState<Item[]>([]);
  const commit = useCommitImport();
  const [bulk, setBulk] = useState<string | null>(null);
  const [bulkRunning, setBulkRunning] = useState(false);
  // Drops queue up behind each other: one file is read at a time, however fast files are dropped.
  const queue = useRef<Promise<void>>(Promise.resolve());
  if (q.isPending) return <Loading />;
  if (q.isError) return <Failed error={q.error} retry={() => q.refetch()} />;
  const maxBytes = q.data.maxBytes;

  const update = (key: string, state: Item["state"]) => setItems((all) => all.map((i) => (i.key === key ? { ...i, state } : i)));

  // One file at a time, so the server holds one workbook in memory at once.
  const read = (files: readonly File[]) => {
    const queued: Item[] = files.map((file, n) => ({
      key: `${Date.now()}-${n}-${file.name}`,
      name: file.name,
      state: { kind: "reading" },
    }));
    setItems((all) => [...queued, ...all]);
    queue.current = queue.current.then(() => readQueued(files, queued));
  };
  const readQueued = async (files: readonly File[], queued: readonly Item[]) => {
    for (const [n, file] of files.entries()) {
      const key = queued[n]?.key ?? "";
      if (!/\.xlsx$/i.test(file.name)) {
        update(key, { kind: "failed", message: f.fill(t.imports.onlyXlsx, { file: file.name }) });
        continue;
      }
      if (file.size > maxBytes) {
        update(key, { kind: "failed", message: f.fill(t.imports.tooLarge, { file: file.name, size: mb(maxBytes) }) });
        continue;
      }
      try {
        update(key, { kind: "ready", preview: await uploadImport(file) });
      } catch (err) {
        update(key, { kind: "failed", message: errorText(err, t.app.invalidResponse) });
      }
    }
    void q.refetch();
  };

  const ready = items.flatMap((i) => (i.state.kind === "ready" ? [i.state.preview] : []));
  const importAllNew = async (fresh: readonly Preview[]) => {
    if (bulkRunning) return;
    setBulk(null);
    setBulkRunning(true);
    try {
      for (const p of fresh) {
        try {
          // The status is checked again on the server: a project another file just added is refused, not doubled.
          await commit.mutateAsync({ id: p.id, expected: "new" });
        } catch (err) {
          if (!(err instanceof ApiError && err.status === 409)) setBulk(errorText(err, t.app.invalidResponse));
        }
      }
    } finally {
      setBulkRunning(false);
    }
  };

  return (
    <div className="fade-in space-y-6">
      <PageTitle
        title={t.imports.title}
        sub={t.imports.intro}
        aside={
          q.data.enabled ? (
            <a
              href={IMPORT_EXAMPLE_URL}
              download
              className="text-[13px] text-ember underline-offset-4 hover:underline"
              title={t.imports.exampleHint}
            >
              {t.imports.example}
            </a>
          ) : null
        }
      />
      {!q.data.enabled ? (
        <p className="text-muted">{t.imports.disabled}</p>
      ) : (
        <>
          <DropZone maxBytes={maxBytes} onFiles={read} />
          {items.length > 0 ? (
            <div className="space-y-4">
              <BulkBar previews={ready} onImportAll={importAllNew} busy={bulkRunning} error={bulk} />
              {items.map((i) => (
                <ItemCard
                  key={i.key}
                  item={i}
                  busy={bulkRunning}
                  onRemove={() => setItems((all) => all.filter((x) => x.key !== i.key))}
                  onDiscarded={() => update(i.key, { kind: "discarded" })}
                />
              ))}
            </div>
          ) : null}
        </>
      )}
      <FilesTable data={q.data} />
    </div>
  );
}

function DropZone({ maxBytes, onFiles }: { maxBytes: number; onFiles: (files: File[]) => void }) {
  const { t, f } = useI18n();
  const [over, setOver] = useState(false);
  const id = useId();
  const drop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    const files = [...e.dataTransfer.files];
    if (files.length) onFiles(files);
  };
  return (
    <section
      aria-labelledby={`${id}-label`}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={drop}
      className={`border border-dashed px-6 py-8 text-center transition-colors ${over ? "border-ember bg-ember/5" : "border-line-strong bg-surface"}`}
    >
      <p id={`${id}-label`} className="text-[14px]">
        {over ? (
          t.imports.dropActive
        ) : (
          <>
            {t.imports.drop}{" "}
            <label className="cursor-pointer text-ember underline-offset-4 focus-within:outline focus-within:outline-2 focus-within:outline-ember hover:underline">
              {t.imports.choose}
              <input
                type="file"
                multiple
                accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                className="sr-only"
                onChange={(e) => {
                  const files = [...(e.target.files ?? [])];
                  e.target.value = "";
                  if (files.length) onFiles(files);
                }}
              />
            </label>
          </>
        )}
      </p>
      <p className="mx-auto mt-2 max-w-2xl text-[12px] text-muted">{f.fill(t.imports.dropHint, { size: mb(maxBytes) })}</p>
    </section>
  );
}

function BulkBar({
  previews,
  onImportAll,
  busy,
  error,
}: {
  previews: readonly Preview[];
  onImportAll: (fresh: readonly Preview[]) => void;
  busy: boolean;
  error: string | null;
}) {
  const { t, f } = useI18n();
  // The previews as they are now: an import since may have changed what another file would do. Only new
  // projects go in one click; replacing a project is decided one file at a time.
  const current = useImportPreviews(previews);
  const newOnes = current.flatMap((q) => (q.data && q.data.status.kind === "new" && !q.isError ? [q.data] : []));
  const fresh = newOnes.length;
  if (fresh < 2) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border border-line bg-surface px-4 py-2.5">
      <span className="text-[13px]">{f.fill(t.imports.readyAll, { n: fresh })}</span>
      <span className="flex items-center gap-3">
        {error ? (
          <span role="alert" className="text-[12px] text-neg">
            {error}
          </span>
        ) : null}
        <Button variant="primary" onClick={() => onImportAll(newOnes)} disabled={busy}>
          {t.imports.importAll}
        </Button>
      </span>
    </div>
  );
}

function ItemCard({ item, busy, onRemove, onDiscarded }: { item: Item; busy: boolean; onRemove: () => void; onDiscarded: () => void }) {
  const { t } = useI18n();
  const s = item.state;
  if (s.kind === "ready") return <PreviewCard initial={s.preview} busy={busy} onRemove={onRemove} onDiscarded={onDiscarded} />;
  return (
    <section className="flex flex-wrap items-center justify-between gap-3 border border-line bg-surface px-4 py-3">
      <span className="min-w-0 truncate font-mono text-[12px]" title={item.name}>
        {item.name}
      </span>
      {s.kind === "reading" ? (
        <span role="status" className="text-[13px] text-muted">
          {t.imports.reading}
        </span>
      ) : (
        <span className="flex items-center gap-3">
          {s.kind === "failed" ? (
            <span role="alert" className="text-[13px] text-neg">
              {s.message}
            </span>
          ) : (
            <Badge tone="muted">{t.imports.discarded}</Badge>
          )}
          <Button variant="ghost" onClick={onRemove}>
            {t.imports.remove}
          </Button>
        </span>
      )}
    </section>
  );
}

function statusTone(kind: Preview["status"]["kind"]) {
  return kind === "new" || kind === "imported" ? "good" : kind === "replace" ? "accent" : kind === "unchanged" ? "muted" : "critical";
}

// `busy` while "import all" runs: one import at a time from this page.
function PreviewCard({
  initial,
  busy,
  onRemove,
  onDiscarded,
}: {
  initial: Preview;
  busy: boolean;
  onRemove: () => void;
  onDiscarded: () => void;
}) {
  const { t, f } = useI18n();
  const q = useImportPreview(initial);
  const commit = useCommitImport();
  const discard = useDiscardImport();
  const expired = q.error instanceof ApiError && q.error.status === 404;
  const p = q.data;
  const status = p.status;
  const explanation = useExplanation(p);
  const canImport = status.kind === "new" || status.kind === "replace";
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className="border border-line bg-surface">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-2.5">
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          <h2 id={titleId} className="min-w-0 truncate font-mono text-[12px]" title={p.file}>
            {p.file}
          </h2>
          <Badge tone={expired ? "muted" : statusTone(status.kind)}>
            {expired ? t.imports.status.expired : t.imports.status[status.kind]}
          </Badge>
          {p.layout ? <span className="text-[12px] text-muted">{`${t.imports.sheet}: ${p.layout.sheet}`}</span> : null}
        </div>
        <div className="flex items-center gap-2">
          {status.kind === "imported" ? (
            <Link to="/projects/$projectId" params={{ projectId: status.project.id }} className="text-[13px] text-ember hover:underline">
              {f.fill(t.imports.openProject, { number: status.project.number })}
            </Link>
          ) : null}
          {canImport && !expired ? (
            <Button
              variant="primary"
              disabled={commit.isPending || busy}
              onClick={() => commit.mutate({ id: p.id, expected: status.kind === "replace" ? "replace" : "new" })}
            >
              {status.kind === "replace" ? t.imports.replace : t.imports.import}
            </Button>
          ) : null}
          {status.kind !== "imported" && !expired ? (
            <Button variant="ghost" disabled={discard.isPending} onClick={() => discard.mutate(p.id, { onSuccess: onDiscarded })}>
              {t.imports.discard}
            </Button>
          ) : (
            <Button variant="ghost" onClick={onRemove}>
              {t.imports.remove}
            </Button>
          )}
        </div>
      </header>
      <div className="space-y-5 p-4">
        <p className={`text-[13px] ${status.kind === "rejected" || status.kind === "blocked" ? "text-ink" : "text-ink-2"}`}>
          {expired ? t.imports.expired : explanation}
        </p>
        {commit.error || (q.error && !expired) ? (
          <p role="alert" className="text-[13px] text-neg">
            {errorText(commit.error ?? q.error, t.app.invalidResponse)}
          </p>
        ) : null}
        {p.project ? (
          <div className="grid gap-6 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
            <ReadTable p={p} />
            <Checks p={p} />
          </div>
        ) : null}
        {p.diff ? <Diff diff={p.diff} /> : null}
        <Notes issues={p.issues} />
        <Details p={p} />
      </div>
    </section>
  );
}

function useExplanation(p: Preview): string {
  const { t, f } = useI18n();
  const s = p.status;
  const project = p.project;
  switch (s.kind) {
    case "new":
      return f.fill(t.imports.explain.new, { number: project?.number ?? "", name: project?.name ?? "" });
    case "replace":
      return f.fill(
        s.decisions === 0
          ? t.imports.explain.replace
          : s.decisions === 1
            ? t.imports.explain.replaceDecision
            : t.imports.explain.replaceDecisions,
        {
          number: s.project.number,
          name: s.project.name,
          n: s.decisions,
        },
      );
    case "unchanged":
      return f.fill(t.imports.explain.unchanged, { number: s.project.number, name: s.project.name });
    case "blocked":
      return f.fill(s.reason === "closed" ? t.imports.explain.blockedClosed : t.imports.explain.blockedForecast, {
        number: s.project.number,
        name: s.project.name,
      });
    case "imported":
      return f.fill(s.replaced ? t.imports.explain.reimported : t.imports.explain.imported, {
        number: s.project.number,
        name: s.project.name,
      });
    case "rejected": {
      const why = t.imports.explain[s.reason];
      return p.problem ? `${why} ${f.fill(t.imports.problem[p.problem.code], p.problem.params)}` : why;
    }
  }
}

function ReadTable({ p }: { p: Preview }) {
  const { t, f } = useI18n();
  const project = p.project;
  if (!project) return null;
  const cols = ["sold", "project", "revised", "toDate"] as const;
  const cell = (m: MoneyJ | null) => (m ? <Money m={m} /> : <span className="text-muted">·</span>);
  const months = project.months;
  return (
    <div className="min-w-0">
      <h3 className="label">{t.imports.read}</h3>
      <p className="mt-1 text-[12px] text-muted">{t.imports.readIntro}</p>
      <div className="mt-2 overflow-x-auto">
        <table className="grid-table">
          <thead>
            <tr>
              <th />
              {cols.map((c) => (
                <th key={c} className="r">
                  {t.imports.columns[c]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>{t.imports.rows.revenue}</td>
              {cols.map((c) => (
                <td key={c} className="r">
                  {cell(project.columns[c].revenue)}
                </td>
              ))}
            </tr>
            <tr>
              <td>{t.imports.rows.cost}</td>
              {cols.map((c) => (
                <td key={c} className="r">
                  {cell(project.columns[c].cost)}
                </td>
              ))}
            </tr>
            <tr>
              <td>{t.imports.rows.db}</td>
              {cols.map((c) => (
                <td key={c} className="r font-medium">
                  {cell(project.columns[c].db)}
                </td>
              ))}
            </tr>
            <tr>
              <td>{t.imports.rows.dg}</td>
              {cols.map((c) => (
                <td key={c} className="r">
                  {project.columns[c].dg.known ? <Pct f={project.columns[c].dg} /> : <span className="text-muted">·</span>}
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
      <dl className="mt-3 grid gap-x-6 gap-y-1 text-[12px] sm:grid-cols-[auto_1fr]">
        <dt className="text-muted">{t.imports.months}</dt>
        <dd>
          {months.first && months.last
            ? f.fill(t.imports.monthsSpan, { first: f.month(months.first, "short"), last: f.month(months.last, "short"), n: months.count })
            : t.imports.noMonths}
        </dd>
        <dt className="text-muted">{project.number}</dt>
        <dd>
          {[project.name, project.description].filter(Boolean).join(" · ")}
          {" — "}
          {f.fill(t.imports.lines, { categories: project.categories, changes: project.changes })}
          {project.unsignedChanges > 0 ? ` (${f.fill(t.imports.unsigned, { n: project.unsignedChanges })})` : ""}
          {project.hasSales ? "" : ` · ${t.imports.noSales}`}
        </dd>
      </dl>
    </div>
  );
}

function Checks({ p }: { p: Preview }) {
  const { t, f } = useI18n();
  const c = p.checks;
  if (!c) return null;
  const ok = c.totals.filter((x) => x.ok).length;
  const whatOf = (what: string) => (what === "revenue" || what === "costs" ? t.imports.what[what] : what);
  return (
    <div className="min-w-0">
      <h3 className="label">{t.imports.checks}</h3>
      <p className="mt-1 text-[12px] text-muted">{f.fill(t.imports.checksSummary, { ok, n: c.totals.length })}</p>
      <ul className="mt-2 space-y-1.5 text-[12px]">
        {c.totals.map((x) => (
          <li key={`${x.what}|${x.field}|${x.cell}`} className="flex gap-2">
            <CheckMark ok={x.ok} />
            <span className="min-w-0">
              {f.fill(t.imports.checkTotal, { what: whatOf(x.what), field: t.imports.fields[x.field], parts: x.parts })}
              {x.ok ? null : (
                <span className="block text-ink">
                  {x.parts === 0
                    ? f.fill(t.imports.checkNoLines, { total: f.amount(x.total.amount), cell: x.cell })
                    : f.fill(t.imports.checkMismatch, { sum: f.amount(x.sum.amount), total: f.amount(x.total.amount), cell: x.cell })}
                </span>
              )}
            </span>
          </li>
        ))}
        <li className="flex gap-2">
          <CheckMark ok={c.months.mismatched === 0} />
          <span>{f.fill(t.imports.checkMonths, { ok: c.months.lines - c.months.mismatched, n: c.months.lines })}</span>
        </li>
      </ul>
    </div>
  );
}

function CheckMark({ ok }: { ok: boolean }) {
  const { t } = useI18n();
  return ok ? (
    <>
      <span
        aria-hidden
        className="inline-flex h-4 w-4 shrink-0 items-center justify-center border border-line-strong font-mono text-[10px] text-pos"
      >
        ✓
      </span>
      <span className="sr-only">{t.imports.checkOk}</span>
    </>
  ) : (
    <>
      <SeverityIcon severity="warning" />
      <span className="sr-only">{t.app.severity.warning}</span>
    </>
  );
}

function Diff({ diff }: { diff: NonNullable<Preview["diff"]> }) {
  const { t, f } = useI18n();
  const rows = [
    ...diff.totals.map((x) => ({
      key: `t|${x.field}|${x.column}`,
      label: `${x.field === "revenue" ? t.imports.rows.revenue : t.imports.rows.cost} · ${t.imports.columns[x.column]}`,
      before: x.before,
      after: x.after,
      difference: x.difference,
    })),
    ...diff.lines.map((x) => ({
      key: `l|${x.label}|${x.column}`,
      label: `${x.label} · ${t.imports.columns[x.column]}`,
      before: x.before,
      after: x.after,
      difference: x.difference,
    })),
  ];
  const cell = (m: MoneyJ | null) => (m ? <Money m={m} /> : <span className="text-muted">·</span>);
  return (
    <div>
      <h3 className="label">{t.imports.changes}</h3>
      {rows.length === 0 && !diff.months ? (
        <p className="mt-1 text-[12px] text-muted">{t.imports.changesNone}</p>
      ) : (
        <div className="mt-2 overflow-x-auto">
          <table className="grid-table">
            <thead>
              <tr>
                <th>{t.imports.change}</th>
                <th className="r">{t.imports.before}</th>
                <th className="r">{t.imports.after}</th>
                <th className="r">{t.imports.difference}</th>
              </tr>
            </thead>
            <tbody>
              {diff.months ? (
                <tr>
                  <td>{t.imports.months}</td>
                  <td className="r">{span(diff.months.before, f, t.imports.noMonths)}</td>
                  <td className="r">{span(diff.months.after, f, t.imports.noMonths)}</td>
                  <td />
                </tr>
              ) : null}
              {rows.map((r) => (
                <tr key={r.key}>
                  <td className="max-w-[360px]">{r.label}</td>
                  <td className="r">{cell(r.before)}</td>
                  <td className="r">{cell(r.after)}</td>
                  <td className="r">
                    <Money m={r.difference} signed />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {diff.moreLines > 0 ? (
            <p className="mt-1.5 text-[12px] text-muted">{f.fill(t.imports.moreLines, { n: diff.moreLines })}</p>
          ) : null}
        </div>
      )}
    </div>
  );
}

function span(s: { first: string | null; last: string | null; count: number }, f: ReturnType<typeof useI18n>["f"], none: string) {
  return s.first && s.last ? `${f.month(s.first, "short")} – ${f.month(s.last, "short")} (${s.count})` : none;
}

const SEVERITIES = ["error", "warning", "info"] as const;

function Notes({ issues }: { issues: readonly IssueJson[] }) {
  const { t } = useI18n();
  // Errors and warnings first; notes that need nothing done are there, a click away.
  const [showInfo, setShowInfo] = useState(false);
  const counts = SEVERITIES.map((s) => [s, issues.filter((i) => i.severity === s).length] as const);
  const shown = issues
    .filter((i) => showInfo || i.severity !== "info")
    .sort((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity));
  const info = counts.find(([s]) => s === "info")?.[1] ?? 0;
  return (
    <div>
      <div className="flex flex-wrap items-center gap-3">
        <h3 className="label">{t.imports.issues}</h3>
        {counts.map(([s, n]) =>
          n > 0 ? (
            <span key={s} className="inline-flex items-center gap-1.5 text-[12px] text-ink-2">
              <SeverityIcon severity={s} />
              <span className="num">{n}</span>
              <span className="sr-only">{t.app.severity[s]}</span>
            </span>
          ) : null,
        )}
        {info > 0 ? (
          <button
            type="button"
            className="text-[12px] text-ember underline-offset-4 hover:underline"
            onClick={() => setShowInfo((v) => !v)}
          >
            {showInfo ? t.app.hideNotes : t.app.showNotes}
          </button>
        ) : null}
      </div>
      <div className="mt-2 text-[13px]">
        <IssueList issues={shown} empty={t.imports.issuesNone} />
      </div>
    </div>
  );
}

function Details({ p }: { p: Preview }) {
  const { t, f } = useI18n();
  const l = p.layout;
  return (
    <details className="group border-t border-line pt-3">
      <summary className="cursor-pointer text-[12px] text-ink-2 hover:text-ink">{t.imports.details}</summary>
      <div className="mt-3 space-y-4 text-[12px]">
        <p className="text-muted">{t.imports.detailsIntro}</p>
        {l ? (
          <>
            <p>{f.fill(t.imports.headerRow, { row: l.headerRow, col: l.labelColumn })}</p>
            <div className="overflow-x-auto">
              <table className="grid-table">
                <thead>
                  <tr>
                    <th>{t.imports.column}</th>
                    <th>{t.imports.cell}</th>
                    <th>{t.imports.header}</th>
                  </tr>
                </thead>
                <tbody>
                  {l.columns.map((c) => (
                    <tr key={c.role}>
                      <td>{t.imports.columns[c.role]}</td>
                      <td className="font-mono">{c.cell}</td>
                      <td>
                        {c.header}
                        {c.variant ? (
                          <span className="ml-2">
                            <Badge tone="warning">{t.imports.variant}</Badge>
                          </span>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                  {l.missing.map((role) => (
                    <tr key={role}>
                      <td>{t.imports.columns[role]}</td>
                      <td className="text-muted">·</td>
                      <td className="text-muted">{t.imports.missingColumn}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {l.months.length > 0 ? (
              <div>
                <h4 className="label">{t.imports.months}</h4>
                <ul className="mt-1.5 flex flex-wrap gap-1.5">
                  {l.months.map((m) => (
                    <li key={m.cell} className="border border-line px-1.5 py-0.5" title={`${m.cell}: ${m.header}`}>
                      <span className="font-mono text-muted">{m.cell}</span> {m.month ? f.month(m.month, "short") : m.header}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {l.ignored.length > 0 ? (
              <p className="text-muted">{f.fill(t.imports.ignored, { cells: l.ignored.map((x) => `${x.cell} ${x.header}`).join(", ") })}</p>
            ) : null}
          </>
        ) : null}
        {p.sheets.length > 0 ? (
          <div>
            <h4 className="label">{t.imports.sheets}</h4>
            <ul className="mt-1.5 space-y-1">
              {p.sheets.map((s) => (
                <li key={s.name}>
                  <span className="font-medium">{s.name}</span>
                  <span className="text-muted">
                    {" — "}
                    {[
                      s.used
                        ? t.imports.sheetUsed
                        : s.unreadable
                          ? t.imports.sheetUnreadable
                          : s.problem
                            ? t.imports.sheetNot
                            : t.imports.sheetNotUsed,
                      s.hidden ? t.imports.sheetHidden : null,
                      s.problem ? f.fill(t.imports.problem[s.problem.code], s.problem.params) : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        <p className="font-mono text-[11px] text-muted">
          {mb(p.bytes) === "0 MB" ? `${Math.max(1, Math.round(p.bytes / 1024))} kB` : mb(p.bytes)} · SHA-256 {p.sha256.slice(0, 16)}…
        </p>
      </div>
    </details>
  );
}

type FileRow = ImportsJson["files"][number];
type FileFilter = "all" | "used" | "skipped" | "notes";

function FilesTable({ data }: { data: ImportsJson }) {
  const { t, f } = useI18n();
  const [filter, setFilter] = useState<FileFilter>("all");
  const [search, setSearch] = useState("");
  const needle = search.trim().toLowerCase();
  const rows = useMemo(
    () =>
      data.files.filter((r) => {
        const notes = r.issues.some((i) => i.severity !== "info");
        const keep =
          filter === "all" ||
          (filter === "used" && r.skipped === null) ||
          (filter === "skipped" && r.skipped !== null) ||
          (filter === "notes" && notes);
        return keep && (!needle || `${r.file} ${r.projectNumber ?? ""} ${r.project?.name ?? ""}`.toLowerCase().includes(needle));
      }),
    [data.files, filter, needle],
  );
  if (data.files.length === 0) return null;
  return (
    <Section
      className="[&>div]:p-0"
      title={
        <span className="flex flex-wrap items-center gap-3">
          <h2 className="label !text-ink-2">{t.imports.files}</h2>
          <span className="text-[12px] text-muted">{f.fill(t.imports.showing, { n: rows.length, total: data.files.length })}</span>
        </span>
      }
      aside={
        <span className="flex flex-wrap items-center gap-3">
          <input
            type="search"
            placeholder={t.imports.search}
            aria-label={t.imports.search}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-56 !py-1"
          />
          <Segmented
            label={t.imports.files}
            value={filter}
            onChange={setFilter}
            options={(["all", "used", "skipped", "notes"] as const).map((v) => ({ value: v, label: t.imports.filter[v] }))}
          />
        </span>
      }
    >
      <p className="border-b border-line px-4 py-2.5 text-[12px] text-muted">{t.imports.filesIntro}</p>
      {rows.length === 0 ? (
        <p className="p-4 text-muted">{t.imports.noFiles}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="grid-table">
            <thead>
              <tr>
                <th>{t.integrations.file}</th>
                <th>{t.integrations.project}</th>
                <th>{t.integrations.result}</th>
                <th>{t.imports.issues}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <FileLine key={`${r.origin}|${r.file}|${r.at ?? ""}|${r.projectNumber ?? ""}`} r={r} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  );
}

function FileLine({ r }: { r: FileRow }) {
  const { t, f } = useI18n();
  const worst = r.issues.some((i) => i.severity === "error") ? "error" : r.issues.some((i) => i.severity === "warning") ? "warning" : null;
  const counts = SEVERITIES.map((s) => [s, r.issues.filter((i) => i.severity === s).length] as const).filter(([, n]) => n > 0);
  return (
    <tr>
      <td className="max-w-[300px]">
        <div className="truncate font-mono text-[12px]" title={r.file}>
          {r.file}
        </div>
        <div className="text-[11px] text-muted">
          {t.imports.origin[r.origin]}
          {r.at ? ` · ${f.ago(r.at)}` : ""}
          {r.sheet ? ` · ${t.imports.sheet}: ${r.sheet}` : ""}
        </div>
      </td>
      <td className="whitespace-nowrap">
        {r.project ? (
          <Link to="/projects/$projectId" params={{ projectId: r.project.id }} className="hover:text-ember">
            <span className="font-mono text-[12px] text-muted">{r.project.number}</span> {r.project.name}
          </Link>
        ) : (
          <span className="num font-mono text-[12px] text-muted">{r.projectNumber ?? "—"}</span>
        )}
      </td>
      <td>
        {r.skipped ? (
          <Badge tone="warning" title={r.problem ? f.fill(t.imports.problem[r.problem.code], r.problem.params) : undefined}>
            {t.integrations.skipped[r.skipped]}
          </Badge>
        ) : r.project ? (
          <Badge tone="good">{r.replaced ? t.imports.usedReplacing : t.imports.used}</Badge>
        ) : (
          <Badge tone="muted">{t.imports.superseded}</Badge>
        )}
      </td>
      <td className="min-w-[320px] text-[12px]">
        {r.issues.length === 0 ? (
          <span className="text-muted">—</span>
        ) : (
          <details open={worst === "error"}>
            <summary className="inline-flex cursor-pointer items-center gap-3">
              {counts.map(([s, n]) => (
                <span key={s} className="inline-flex items-center gap-1.5">
                  <SeverityIcon severity={s} />
                  <span className="num">{n}</span>
                  <span className="sr-only">{t.app.severity[s]}</span>
                </span>
              ))}
            </summary>
            <div className="mt-2">
              <IssueList issues={r.issues} />
            </div>
          </details>
        )}
      </td>
    </tr>
  );
}
