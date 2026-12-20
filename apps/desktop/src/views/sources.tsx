import { type DesktopUi, fill, type Lang } from "@omnie/localization";
import { type ReactNode, useEffect, useId, useState } from "react";
import type { Loaded } from "../app.tsx";
import { Confirm } from "../components/confirm.tsx";
import { PageHead } from "../components/page.tsx";
import { Hook } from "../components/shell/mark.tsx";
import { Button } from "../components/ui/button.tsx";
import { Card, CardContent, CardDescription, CardHeader } from "../components/ui/card.tsx";
import { errorText } from "../components.tsx";
import { Icon } from "../icons.tsx";
import { api, errorCode, type Settings } from "../lib/ipc.ts";
import { LiveProblemBanner } from "./pairings-reset.tsx";
import { connectState, type Section, StateBadge } from "./settings.tsx";
import { OpenSheets } from "./sheet-viewer.tsx";

// Kilder: what the figures come from, at a glance. The e-conomic connections and how each stands, the Budgetark
// folder and the files that couldn't be used, how the projects are paired, and pairings that point nowhere. Setting
// any of it up is in Indstillinger, one click away from each card.

/** The file problems whose file opened: it can be shown as it is. */
const VIEWABLE: ReadonlySet<string> = new Set(["not-a-budgetark", "duplicate-number"]);

function SourceCard({ title, intro, action, children }: { title: string; intro: string; action?: ReactNode; children: ReactNode }) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId}>
      <Card className="source-card gap-4 py-5 shadow-[var(--shadow)]">
        <CardHeader className="gap-1.5 px-6 has-data-[slot=card-action]:grid-cols-[1fr_auto]">
          <h2 id={headingId} className="m-0 font-semibold text-[15px] text-ink tracking-[-0.005em]">
            {title}
          </h2>
          <CardDescription className="max-w-[68ch] text-[13px] text-ink-3">{intro}</CardDescription>
          {action ? (
            <div data-slot="card-action" className="col-start-2 row-span-2 row-start-1 self-start justify-self-end">
              {action}
            </div>
          ) : null}
        </CardHeader>
        <CardContent className="grid gap-3 px-6">{children}</CardContent>
      </Card>
    </section>
  );
}

/** A link to where this is set up: Indstillinger, on its section. */
function ToSettings({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="border-input bg-surface-2 text-ink hover:bg-hover dark:bg-surface-2"
      onClick={onClick}
    >
      <Icon name="settings" />
      {label}
    </Button>
  );
}

export function SourcesView({
  t,
  lang,
  loaded,
  toSettings,
}: {
  t: DesktopUi;
  lang: Lang;
  loaded: Loaded;
  toSettings: (section: Section) => void;
}) {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const data = loaded.data;

  useEffect(() => {
    api.settings().then(setSettings, (e: unknown) => setError(errorCode(e)));
  }, []);

  const act = async (action: () => Promise<unknown>) => {
    try {
      setError(null);
      await action();
      setSettings(await api.settings());
      await loaded.reload();
    } catch (e) {
      setError(errorCode(e));
    }
  };

  const liveProblem = data?.liveProblem ?? settings?.liveProblem ?? null;
  const folder = data?.budgetFolder ?? settings?.budgetFolder ?? null;
  const connections = data?.connections ?? [];
  const healthy = connections.length > 0 && connections.every((c) => c.problem === null);
  const fileProblems = data?.files.problems.length ?? 0;
  const state = connectState(t, loaded, settings);
  // What the page says at a glance: e-conomic, the Budgetarks, and anything that couldn't be used.
  const summary = data
    ? [
        data.readProblem
          ? t.sources.economicNotRead
          : connections.length === 0
            ? t.sources.economicNotConnected
            : healthy
              ? t.sources.economicConnected
              : t.sources.economicNeedsCare,
        folder
          ? data.files.read === 1
            ? t.sources.filesReadOne
            : fill(t.sources.filesRead, { count: data.files.read })
          : t.sources.noFolder,
        fileProblems === 1 ? t.sources.oneFileProblem : fileProblems > 1 ? fill(t.sources.manyFileProblems, { count: fileProblems }) : null,
      ]
        .filter((part) => part !== null)
        .join(" · ")
    : null;
  const paired = data?.projects.filter((p) => p.plan !== null && p.economic !== null).length ?? 0;
  const unpaired = data?.unpaired.length ?? 0;
  // The Budgetarks with no e-conomic project, by number (the QC of 2026-12-20: the summary said the e-conomic projects
  // with no Budgetark but not these, so 044 wasn't counted). Not while e-conomic isn't read: then none is known.
  const alone =
    data && !data.liveProblem
      ? data.projects
          .flatMap((p) => (p.plan && !p.economic ? [p.plan.number] : []))
          .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
      : [];

  return (
    <section className="view sources-view">
      <PageHead title={t.app.sources} summary={summary} />
      {error ? (
        <p className="banner critical" role="alert">
          {errorText(t, error)}
        </p>
      ) : null}
      <div className="grid max-w-[980px] gap-5">
        <SourceCard
          title={t.sources.connect}
          intro={t.sources.connectIntro}
          action={
            <ToSettings
              label={liveProblem === "not-configured" ? t.sources.setUpIn : t.sources.changeIn}
              onClick={() => toSettings("connect")}
            />
          }
        >
          {state ? (
            <div>
              <StateBadge tone={state.tone} icon={state.icon}>
                {state.word}
              </StateBadge>
            </div>
          ) : loaded.loading ? (
            <p role="status" className="m-0 flex items-center gap-2 text-ink-3">
              <Hook className="size-4 motion-safe:animate-spin" />
              {t.app.reading}
            </p>
          ) : null}
          {liveProblem ? <LiveProblemBanner t={t} problem={liveProblem} reload={loaded.reload} /> : null}
          {data?.readProblem ? (
            <p className="banner warning m-0" role="status">
              {t.readProblem[data.readProblem] ?? t.sources.economicNotRead}
            </p>
          ) : null}
          {data && connections.length > 0 ? (
            <div className="grid gap-1">
              <h3 className="m-0 font-normal text-[12.5px] text-ink-3">{t.sources.connections}</h3>
              <ul className="m-0 list-none divide-y divide-border p-0">
                {connections.map((c) => {
                  // Not read this time, a connection isn't said to be readable: it says what the page above says
                  // (QA, 2026-12-08).
                  const [icon, word, tone] = c.problem
                    ? (["attention", t.sources.problem[c.problem], "text-warn"] as const)
                    : data.readProblem
                      ? (["notRead", t.app.notRead, "text-warn"] as const)
                      : (["onTrack", t.sources.ok, "text-good"] as const);
                  return (
                    <li key={c.id} className="connection flex flex-wrap items-center gap-x-4 gap-y-1 py-2.5">
                      <span className="text-ink">{c.name}</span>
                      <span className={`status ml-auto inline-flex items-center gap-1.5 font-medium text-[13px] ${tone}`}>
                        <Icon name={icon} size={15} />
                        {word}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : data && !liveProblem ? (
            <p className="m-0 text-ink-3">{t.sources.noConnection}</p>
          ) : null}
        </SourceCard>

        <SourceCard
          title={t.sources.folder}
          intro={t.sources.folderIntro}
          action={<ToSettings label={folder ? t.sources.changeIn : t.sources.setUpIn} onClick={() => toSettings("budgetark")} />}
        >
          {folder ? (
            <p className="m-0 break-all font-mono text-[12.5px] text-ink-2">{folder}</p>
          ) : (
            <p className="m-0 text-ink-3">{t.sources.noFolder}</p>
          )}
          {data && folder ? (
            <p className="m-0 text-ink">
              {data.files.read === 1 ? t.sources.filesReadOne : fill(t.sources.filesRead, { count: data.files.read })}
            </p>
          ) : null}
          {data && data.files.problems.length > 0 ? (
            <div className="grid gap-1">
              <h3 className="m-0 font-normal text-[12.5px] text-ink-3">{t.sources.fileProblems}</h3>
              <ul className="m-0 list-none divide-y divide-border p-0">
                {data.files.problems.map((p) => (
                  <li key={p.file} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5">
                    <Icon name="noBudgetark" size={15} className="text-warn" />
                    <span className="font-mono text-[12.5px] text-ink">{p.file}</span>
                    <span className="text-ink-2">{t.sources.fileProblem[p.code]}</span>
                    {/* A file that opened but isn't used can be looked at as it is: why it isn't a Budgetark, or which
                        of two with the same number to keep. */}
                    {VIEWABLE.has(p.code) ? <OpenSheets t={t} lang={lang} file={p.file} label={t.sheet.open} className="ml-auto" /> : null}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </SourceCard>

        {data ? (
          <SourceCard
            title={t.sources.pairings}
            intro={t.sources.pairingsIntro}
            action={alone.length > 0 ? <ToSettings label={t.sources.pairIn} onClick={() => toSettings("budgetark")} /> : undefined}
          >
            <p className="m-0 flex items-center gap-2 text-ink">
              <Icon name="onTrack" size={15} className="text-ink-3" />
              {paired === 0 ? t.sources.pairedNone : paired === 1 ? t.sources.pairedOne : fill(t.sources.pairedMany, { count: paired })}
            </p>
            {unpaired > 0 ? (
              <p className="m-0 flex items-center gap-2 text-ink">
                <Icon name="noBudgetark" size={15} className="text-ink-3" />
                {unpaired === 1 ? t.sources.unpairedOne : fill(t.sources.unpairedMany, { count: unpaired })}
              </p>
            ) : null}
            {alone.length > 0 ? (
              <p className="budgetark-alone m-0 flex flex-wrap items-center gap-x-2 gap-y-1 text-ink">
                <Icon name="unpaired" size={15} className="text-warn" />
                {alone.length === 1 ? t.sources.aloneOne : fill(t.sources.aloneMany, { count: alone.length })}
                <span className="font-mono text-[12.5px] text-ink-2">{alone.join(", ")}</span>
              </p>
            ) : null}
          </SourceCard>
        ) : null}

        {data && data.stale.length > 0 ? (
          <SourceCard title={t.sources.stale} intro={t.sources.staleIntro}>
            <ul className="m-0 list-none divide-y divide-border p-0">
              {data.stale.map((s) => (
                <li key={s.projectNumber} className="stale flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5">
                  <Icon name="unpaired" size={15} className="text-warn" />
                  <span className="font-mono text-[12.5px] text-ink">{s.projectNumber}</span>
                  <span className="text-ink-2">{t.sources.staleReason[s.reason]}</span>
                  {/* Asked once more before it goes (QA, 2026-12-08). */}
                  <Confirm
                    trigger={
                      <Button
                        type="button"
                        variant="link"
                        size="sm"
                        className="ml-auto h-auto p-0 text-ink-2 hover:text-ink"
                        aria-label={`${t.sources.remove} ${s.projectNumber}`}
                      >
                        {t.sources.remove}
                      </Button>
                    }
                    title={t.confirm.staleTitle}
                    body={fill(t.confirm.staleBody, { project: s.projectNumber })}
                    action={t.sources.remove}
                    cancel={t.confirm.cancel}
                    onConfirm={() => void act(() => api.unpair(s.projectNumber, s.reason === "project-not-loaded"))}
                  />
                </li>
              ))}
            </ul>
          </SourceCard>
        ) : null}
      </div>
    </section>
  );
}
