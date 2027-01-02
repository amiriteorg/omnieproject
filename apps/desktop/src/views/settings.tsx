import { type DesktopUi, fill, type Lang } from "@omnie/localization";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import type { Loaded } from "../app.tsx";
import { PageHead } from "../components/page.tsx";
import { Reading } from "../components/panel.tsx";
import { Segment, Segmented } from "../components/segmented.tsx";
import { Row } from "../components/setting-row.tsx";
import { Ring } from "../components/shell/mark.tsx";
import type { Theme } from "../components/shell/sidebar.tsx";
import { Badge } from "../components/ui/badge.tsx";
import { Button } from "../components/ui/button.tsx";
import { Card, CardContent, CardDescription, CardHeader } from "../components/ui/card.tsx";
import { Switch } from "../components/ui/switch.tsx";
import type { Updater } from "../components/update.tsx";
import { UpdatePanel } from "../components/update-panel.tsx";
import { errorText } from "../components.tsx";
import { Icon, type IconName } from "../icons.tsx";
import { install, useInstall } from "../lib/install.ts";
import { type AddedFiles, api, capabilities, errorCode, type Settings } from "../lib/ipc.ts";
import { type Records, recordsHere } from "../lib/records.ts";
import { cn } from "../lib/utils.ts";
import { AiSettingsBody, useAi } from "./ai-settings.tsx";
import type { BudgetEditing } from "./budget-edit.tsx";
import { OrphanEdits } from "./budget-edit-form.tsx";
import type { Committing } from "./commitments.tsx";
import { OrphanCommitments } from "./commitments-panel.tsx";
import { ConnectEconomic, SetupCode } from "./connect.tsx";
import { FileList } from "./file-list.tsx";
import { LiveProblemBanner } from "./pairings-reset.tsx";
import { PortalAccount } from "./portal-account.tsx";
import { PortalAgentsSettings } from "./portal-agents.tsx";
import { PortalClients } from "./portal-clients.tsx";
import { PortalConsents } from "./portal-consents.tsx";
import { PortalEconomic } from "./portal-economic.tsx";
import { PortalPeople } from "./portal-people.tsx";
import { AddFilesButton, WebSourceNotes } from "./web-source.tsx";
import { WORKFLOW_PLACE, Workflow } from "./workflow.tsx";

// Indstillinger: everything that sets Omnie up on this computer, on one page in up to nine sections. Generelt (language,
// theme and the automatic check for updates), Brugere (on the portal, for its administrators: the organization's people),
// Arbejdsgang (where the organization's records are had: how it works, for everyone in it), Kunder (the platform's
// operators), e-conomic (Omnie Connect's setup code and connecting e-conomic), Budgetark (the folder), AI (providers, keys,
// consent and the agents' MCP setup), Agenter (on the portal: the agents allowed to read along there) and Om Omnie (the version and its updates, and where what is kept is kept). Kilder shows what
// these give; this is where they are set.

export const SECTIONS = ["general", "people", "workflow", "clients", "connect", "budgetark", "ai", "agents", "about"] as const;
export type Section = (typeof SECTIONS)[number];

const sectionId = (s: Section) => `settings-${s}`;

/** A fact the page states, not one to set: Om Omnie's. */
function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-1 py-3.5 first:pt-0 last:pb-0 @2xl:grid-cols-[200px_minmax(0,1fr)] @2xl:gap-8">
      <dt className="text-body text-ink-3">{label}</dt>
      <dd className="m-0 min-w-0 text-ink">{children}</dd>
    </div>
  );
}

function SettingsSection({
  section,
  title,
  intro,
  headingRef,
  children,
}: {
  section: Section;
  title: string;
  /** What the section is, where its title alone doesn't say (none where it would only restate it). */
  intro?: string;
  headingRef?: (el: HTMLHeadingElement | null) => void;
  children: ReactNode;
}) {
  const headingId = useId();
  return (
    <section id={sectionId(section)} aria-labelledby={headingId} className="scroll-mt-6">
      <Card className="rounded-[20px] border-t-0 bg-card p-5 @max-[600px]/work:p-4">
        <CardHeader className="gap-1.5">
          <h2
            id={headingId}
            ref={headingRef}
            tabIndex={-1}
            className="m-0 font-semibold text-title text-ink tracking-[-0.005em] outline-none"
          >
            {title}
          </h2>
          {intro ? <CardDescription className="max-w-[68ch] text-body text-ink-3">{intro}</CardDescription> : null}
        </CardHeader>
        <CardContent>{children}</CardContent>
      </Card>
    </section>
  );
}

type Tone = "good" | "warn" | "bad" | "neutral";
const TONE: Readonly<Record<Tone, string>> = {
  good: "border-good/35 bg-good/10 text-good",
  warn: "border-warn/35 bg-warn/10 text-warn",
  bad: "border-bad/35 bg-bad/10 text-bad",
  neutral: "border-input text-ink-2",
};

/** A state in a word, with its icon beside it; its colour only ever says the same again. */
export function StateBadge({ tone, icon, children }: { tone: Tone; icon: IconName; children: string }) {
  return (
    <Badge variant="outline" className={cn("h-6 gap-1.5 px-2.5 text-note", TONE[tone])}>
      <Icon name={icon} size={13} />
      {children}
    </Badge>
  );
}

/** How Omnie Connect and e-conomic stand, from the last read and the settings, as a word with its icon. */
export function connectState(
  t: DesktopUi,
  loaded: Loaded,
  settings: Settings | null,
): { readonly tone: Tone; readonly icon: IconName; readonly word: string } | null {
  const data = loaded.data;
  const live = data?.liveProblem ?? settings?.liveProblem ?? null;
  if (live === "not-configured") return { tone: "warn", icon: "attention", word: t.settings.notSetUp };
  // A firm with no e-conomic is not a fault: it is said, and nothing asks for it.
  if (live === "not-connected") return { tone: "neutral", icon: "unpaired", word: t.sources.economicNotConnected };
  if (live) return { tone: "bad", icon: "over", word: t.settings.cantUse };
  if (!data) return null;
  if (data.readProblem) return { tone: "warn", icon: "notRead", word: t.sources.economicNotRead };
  if (data.connections.length === 0) return { tone: "neutral", icon: "unpaired", word: t.sources.economicNotConnected };
  if (data.connections.some((c) => c.problem !== null)) return { tone: "warn", icon: "attention", word: t.sources.economicNeedsCare };
  return { tone: "good", icon: "onTrack", word: t.sources.economicConnected };
}

// Om Omnie has the ⓘ every page's "about" has: the bare hook read as a broken corner (the QC of 2026-12-20).
const NAV: ReadonlyArray<readonly [Section, IconName]> = [
  ["general", "settings"],
  ["people", "people"],
  ["workflow", "workflow"],
  ["clients", "internet"],
  ["connect", "sources"],
  ["budgetark", "folder"],
  ...(capabilities.ai ? ([["ai", "ask"]] as const) : []),
  // The web build's agents (module 10a) are the desktop's AI section's, reached through the portal: the same mark.
  ["agents", "ask"],
  ["about", "info"],
];

export function SettingsView({
  t,
  loaded,
  lang,
  setLang,
  theme,
  setTheme,
  section,
  toSources,
  editing,
  committing,
  updater,
  people = false,
  clients = false,
  agents = false,
  workflow = null,
  shared = false,
}: {
  t: DesktopUi;
  loaded: Loaded;
  /** Budget edits: those for projects not found now are listed under Budgetark, to be removed. */
  editing: BudgetEditing;
  /** Commitments: those for projects not in the list now are listed under Budgetark, to be removed. */
  committing: Committing;
  lang: Lang;
  setLang: (lang: Lang) => void;
  theme: Theme;
  setTheme: (theme: Theme) => void;
  /** The section to open on, when a link led here; otherwise the page's top. */
  section?: Section | undefined;
  toSources: () => void;
  updater: Updater;
  /** An organization administrator on the portal (the web build): the page has Brugere, where people are invited. */
  people?: boolean;
  /** The platform operator on the portal: the page has Kunder, where clients are set up. */
  clients?: boolean;
  /** Signed in on the portal: the page has Agenter, where the organization's consent and the agents allowed in it are. */
  agents?: boolean;
  /** Where the organization's records can be had (the demo, or the portal for the office): the page has Arbejdsgang, how
   * the organization works, read from its store as the signed-in role (`role`). */
  workflow?: { readonly orgId: string | null; readonly role: string | null } | null;
  /** The organization keeps records together (the portal once signed in, or the demo's own store): the crew plan and the rest the
   * office shares aren't on this computer, and Om Omnie says so. */
  shared?: boolean;
}) {
  // A change in AI or connecting e-conomic saves the settings too: what the page says of them is read again after it.
  const ai = useAi(() => reread());
  const [settings, setSettings] = useState<Settings | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The web build: how many files the last adding refused, and a count that makes its notes read again.
  const [refused, setRefused] = useState<AddedFiles["refused"]>([]);
  const [webVersion, setWebVersion] = useState(0);
  // Said here, not in the form: once set up, the form it was used in closes, and the word that it is set up stays a
  // few seconds, until the setup is opened again or the page is left (QA, 2026-12-08).
  const [setUp, setSetUp] = useState(false);
  const [again, setAgain] = useState(false);
  useEffect(() => {
    if (!setUp) return;
    const done = setTimeout(() => setSetUp(false), 6000);
    return () => clearTimeout(done);
  }, [setUp]);
  const setupDone = async () => {
    setAgain(false);
    setSetUp(true);
    await refresh();
  };
  const installs = useInstall();
  const [at, setAt] = useState<Section>(section ?? "general");
  // Arbejdsgang's records: the organization's store, once had.
  const [records, setRecords] = useState<Records | null>(null);
  const orgId = workflow?.orgId ?? null;
  const offered = workflow !== null;
  useEffect(() => {
    if (!offered) return;
    let alive = true;
    void recordsHere(orgId).then((got) => {
      if (alive) setRecords(got);
    });
    return () => {
      alive = false;
    };
  }, [offered, orgId]);
  const headings = useRef(new Map<Section, HTMLHeadingElement>());
  const ids = { updates: useId() };
  const data = loaded.data;

  useEffect(() => {
    api.settings().then(setSettings, (e: unknown) => setError(errorCode(e)));
  }, []);

  // Led here to a section: the page opens on it, and the keyboard starts on its heading.
  useEffect(() => {
    if (!section) return;
    const heading = headings.current.get(section);
    heading?.scrollIntoView({ block: "start" });
    heading?.focus({ preventScroll: true });
    setAt(section);
  }, [section]);

  const go = (to: Section) => {
    const heading = headings.current.get(to);
    heading?.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    heading?.focus({ preventScroll: true });
    setAt(to);
  };

  const reread = () => {
    api.settings().then(setSettings, () => {});
  };
  const refresh = async () => {
    setSettings(await api.settings());
    await loaded.reload();
    setWebVersion((v) => v + 1);
  };
  const act = async (action: () => Promise<unknown>) => {
    try {
      setError(null);
      await action();
      await refresh();
    } catch (e) {
      setError(errorCode(e));
    }
  };

  const live = data?.liveProblem ?? settings?.liveProblem ?? null;
  const folder = data?.budgetFolder ?? settings?.budgetFolder ?? null;
  const connections = data?.connections ?? [];
  const healthy = connections.length > 0 && connections.every((c) => c.problem === null);
  const state = connectState(t, loaded, settings);
  const fileProblems = data?.files.problems.length ?? 0;
  const keep = (s: Section) => (el: HTMLHeadingElement | null) => {
    if (el) headings.current.set(s, el);
    else headings.current.delete(s);
  };
  const title: Readonly<Record<Section, string>> = {
    general: t.settings.general,
    people: t.app.people,
    workflow: t.workflow.title,
    clients: t.app.clients,
    connect: t.settings.economic,
    budgetark: t.settings.budgetark,
    ai: t.settings.ai,
    agents: t.portalAgents.title,
    about: t.settings.about,
  };

  return (
    <section className="view settings-view">
      {/* Without AI (the web builds), the page doesn't promise a section it hasn't (the QA run of 2026-12-18). */}
      {/* No subtitle: the sections' tabs say what is here (the audit of 2026-12-21, shell 7). */}
      <PageHead title={t.app.settings} />
      {error ? (
        <p className="banner critical" role="alert">
          {errorText(t, error)}
        </p>
      ) : null}
      {settings?.unreadableSettings ? (
        <p className="banner warning" role="status">
          {settings.unreadableSettings.keptAs === null
            ? t.settings.unreadableSettings
            : fill(t.settings.unreadableSettingsKept, { file: settings.unreadableSettings.keptAs })}
        </p>
      ) : null}
      <div className="grid items-start gap-6 @3xl:grid-cols-[176px_minmax(0,1fr)] print:block">
        <nav aria-label={t.settings.sections} className="min-w-0 @3xl:sticky @3xl:top-[calc(var(--bar)+16px)]">
          <ul className="m-0 -mx-3.5 flex list-none gap-1 overflow-x-auto px-3.5 py-1 [scrollbar-width:none] @3xl:mx-0 @3xl:grid @3xl:px-0 @3xl:overflow-visible">
            {NAV.filter(
              ([s]) =>
                (s !== "people" || people) && (s !== "clients" || clients) && (s !== "workflow" || offered) && (s !== "agents" || agents),
            ).map(([s, icon]) => (
              <li key={s} className="flex-none">
                <Button
                  type="button"
                  variant="ghost"
                  aria-current={at === s ? "location" : undefined}
                  onClick={() => go(s)}
                  className={cn(
                    "group/sec relative h-8 w-full justify-start gap-2.5 px-2.5 font-normal text-ink-2 hover:bg-hover hover:text-ink dark:hover:bg-hover",
                    "aria-[current=location]:bg-surface-2 aria-[current=location]:font-medium aria-[current=location]:text-ink aria-[current=location]:shadow-[inset_0_0_0_1px_var(--line-strong)] [[data-theme=light]_&]:aria-[current=location]:bg-surface",
                    "forced-colors:aria-[current=location]:not-focus-visible:-outline-offset-1 forced-colors:aria-[current=location]:not-focus-visible:outline-1 forced-colors:aria-[current=location]:not-focus-visible:outline-[CanvasText] forced-colors:aria-[current=location]:not-focus-visible:outline-solid",
                  )}
                >
                  <Icon name={icon} />
                  {title[s]}
                </Button>
              </li>
            ))}
          </ul>
        </nav>

        <div className="grid min-w-0 max-w-[860px] gap-5">
          <SettingsSection section="general" title={title.general} headingRef={keep("general")}>
            <div className="divide-y divide-border">
              {/* The sidebar's controls, so the same choice looks and works the same in both places (the audit of
                  2026-12-21, shell 10): one press, both choices in sight, here with their whole names. */}
              <Row label={t.app.language}>
                <Segmented label={t.app.language}>
                  {(["da", "en"] as const).map((l) => (
                    <Segment key={l} lang={l} pressed={lang === l} onClick={() => setLang(l)}>
                      {t.settings.languages[l]}
                    </Segment>
                  ))}
                </Segmented>
              </Row>
              <Row label={t.app.appearance}>
                <Segmented label={t.app.appearance}>
                  {(
                    [
                      ["dark", "moon", t.app.dark],
                      ["light", "sun", t.app.light],
                    ] as const
                  ).map(([th, icon, word]) => (
                    <Segment key={th} pressed={theme === th} onClick={() => setTheme(th)}>
                      <Icon name={icon} size={14} />
                      {word}
                    </Segment>
                  ))}
                </Segmented>
              </Row>
              {installs ? (
                <Row label={t.install.title} hint={installs === "by-hand" ? t.install.byHand : undefined}>
                  {installs === "ask" ? (
                    <Button size="sm" variant="outline" className="install-app" onClick={install}>
                      <Icon name="export" />
                      {t.install.install}
                    </Button>
                  ) : null}
                </Row>
              ) : null}
              {capabilities.update ? (
                <Row label={t.update.auto} hint={t.update.autoHint} htmlFor={ids.updates}>
                  <Switch id={ids.updates} checked={updater.auto} onCheckedChange={updater.setAuto} />
                </Row>
              ) : null}
              {/* The web build served by the portal: who is signed in, and signing out (W3b); otherwise nothing. */}
              {capabilities.browserStorage ? <PortalAccount t={t} lang={lang} /> : null}
            </div>
          </SettingsSection>

          {/* Brugere (W7): the organization's people, and the recoveries waiting for its consent (W3c), for its administrators. */}
          {people ? (
            <SettingsSection section="people" title={title.people} headingRef={keep("people")}>
              <div className="grid gap-5">
                <PortalPeople t={t} lang={lang} />
                {capabilities.demo ? null : <PortalConsents t={t} lang={lang} />}
              </div>
            </SettingsSection>
          ) : null}

          {/* Arbejdsgang: how the organization works, for everyone in it (2026-12-21). */}
          {offered ? (
            <SettingsSection section="workflow" title={title.workflow} headingRef={keep("workflow")}>
              {records ? (
                <Workflow t={t} lang={lang} records={records} role={workflow?.role ?? null} />
              ) : (
                <Reading className={WORKFLOW_PLACE}>{t.workflow.reading}</Reading>
              )}
            </SettingsSection>
          ) : null}

          {/* Kunder: the platform operator sets up a client in one step, and sees every organization on the portal. */}
          {clients ? (
            <SettingsSection section="clients" title={title.clients} intro={t.settings.clientsIntro} headingRef={keep("clients")}>
              <PortalClients t={t} lang={lang} />
            </SettingsSection>
          ) : null}

          <SettingsSection section="connect" title={title.connect} intro={t.sources.connectIntro} headingRef={keep("connect")}>
            <div className="grid gap-5">
              <Row label={t.settings.status}>
                {state ? (
                  <StateBadge tone={state.tone} icon={state.icon}>
                    {state.word}
                  </StateBadge>
                ) : null}
              </Row>
              {live ? <LiveProblemBanner t={t} problem={live} reload={loaded.reload} /> : null}
              {setUp ? (
                <p className="banner ok m-0" role="status">
                  {t.sources.setupDone}
                </p>
              ) : null}
              {/* Setting up Connect and connecting e-conomic are the desktop's until the web version has them (ADR-0009 W5). */}
              {capabilities.connect ? (
                <>
                  {/* Not set up yet: the code is the way in, right here. Set up: a new code waits behind its button. */}
                  {live === "not-configured" ? (
                    <SetupCode t={t} done={setupDone} />
                  ) : settings ? (
                    <details
                      className="more m-0"
                      open={again}
                      onToggle={(e) => {
                        const open = e.currentTarget.open;
                        setAgain(open);
                        if (open) setSetUp(false);
                      }}
                    >
                      <summary>{t.sources.setupAgain}</summary>
                      <div className="pt-3">
                        <SetupCode t={t} done={setupDone} />
                      </div>
                    </details>
                  ) : null}
                  <div className="border-border border-t pt-5">
                    {/* Until the list has been read, whether e-conomic is connected isn't known: connecting isn't offered as
                    the thing to do before it is (QA, 2026-12-08). */}
                    {!data ? (
                      loaded.loading ? (
                        <p role="status" className="m-0 flex items-center gap-2 text-ink-3">
                          <Ring className="size-4 motion-safe:animate-spin" />
                          {t.app.reading}
                        </p>
                      ) : (
                        // The read failed: still unknown, but connecting stays possible, as it was in Kilder (review of
                        // #100). Not the main action, as it may well be connected already.
                        <div className="grid gap-3">
                          <p className="m-0 text-ink-3">{t.settings.unknownUntilRead}</p>
                          <ConnectEconomic
                            t={t}
                            disabled={live !== null}
                            connected
                            savedName={settings?.organizationName ?? null}
                            reload={loaded.reload}
                            saved={reread}
                          />
                        </div>
                      )
                    ) : healthy ? (
                      <details className="more m-0">
                        <summary>{t.sources.connectAnother}</summary>
                        <div className="pt-3">
                          <ConnectEconomic
                            t={t}
                            disabled={live !== null}
                            connected
                            savedName={settings?.organizationName ?? null}
                            reload={loaded.reload}
                            saved={reread}
                          />
                        </div>
                      </details>
                    ) : (
                      <ConnectEconomic
                        t={t}
                        disabled={live !== null}
                        // Connected but not read this time: connecting again isn't the answer, so it isn't the main action.
                        connected={Boolean(data?.readProblem)}
                        savedName={settings?.organizationName ?? null}
                        reload={loaded.reload}
                        saved={reread}
                      />
                    )}
                  </div>
                </>
              ) : capabilities.browserStorage ? (
                // The web build: served by the portal, e-conomic is connected through it (W5b); otherwise this shows nothing.
                <PortalEconomic
                  t={t}
                  lang={lang}
                  linked={data && !data.liveProblem && !data.readProblem ? data.connections.length > 0 : null}
                  reload={loaded.reload}
                />
              ) : null}
              {data?.readProblem ? (
                <p className="banner warning m-0" role="status">
                  {t.readProblem[data.readProblem] ?? t.sources.economicNotRead}
                </p>
              ) : null}
            </div>
          </SettingsSection>

          <SettingsSection section="budgetark" title={title.budgetark} intro={t.sources.folderIntro} headingRef={keep("budgetark")}>
            <div className="grid gap-4">
              <Row
                label={t.settings.folderNow}
                hint={
                  data && folder
                    ? data.files.read === 1
                      ? t.sources.filesReadOne
                      : fill(t.sources.filesRead, { count: data.files.read })
                    : undefined
                }
              >
                <div className="flex flex-wrap items-center gap-3 @2xl:justify-end">
                  {folder ? (
                    <span className="break-all text-body text-ink-2">{folder}</span>
                  ) : (
                    <span className="text-ink-3">{t.sources.noFolder}</span>
                  )}
                  {capabilities.folderPicker ? (
                    <Button type="button" variant={folder ? "outline" : "default"} onClick={() => void act(api.chooseBudgetFolder)}>
                      <Icon name="folder" />
                      {folder ? t.sources.changeFolder : t.sources.chooseFolder}
                    </Button>
                  ) : null}
                  <AddFilesButton
                    label={folder ? t.web.addMore : t.web.addFiles}
                    variant={folder || capabilities.folderPicker ? "outline" : "default"}
                    onFiles={(files) =>
                      void act(async () => {
                        setRefused((await api.addBudgetFiles(files)).refused);
                      })
                    }
                  />
                </div>
              </Row>
              <WebSourceNotes t={t} version={webVersion} refused={refused} onAllow={() => void act(api.allowBudgetFolder)} />
              {data ? <FileList t={t} data={data} version={webVersion} reload={refresh} /> : null}
              <OrphanEdits t={t} lang={lang} portfolio={data ?? null} editing={editing} />
              <OrphanCommitments t={t} lang={lang} portfolio={data ?? null} committing={committing} />
              {fileProblems > 0 ? (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-border bg-surface-2/50 px-3.5 py-2.5 text-body">
                  <Icon name="noBudgetark" size={15} className="text-warn" />
                  <span className="text-ink">
                    {fileProblems === 1 ? t.sources.oneFileProblem : fill(t.sources.manyFileProblems, { count: fileProblems })}
                  </span>
                  <span className="text-ink-3">{t.settings.filesProblem}</span>
                  <Button
                    type="button"
                    variant="link"
                    size="sm"
                    className="ml-auto h-auto p-0 has-[>svg]:px-0 text-ink-2 hover:text-ink"
                    onClick={toSources}
                  >
                    {t.settings.toSources}
                    <Icon name="forward" />
                  </Button>
                </div>
              ) : null}
            </div>
          </SettingsSection>

          {capabilities.ai ? (
            <SettingsSection section="ai" title={title.ai} intro={t.ai.intro} headingRef={keep("ai")}>
              <AiSettingsBody t={t} ai={ai} />
            </SettingsSection>
          ) : null}

          {/* Agenter (module 10a, ADR-0011): AI agents that read along through the portal, for everyone signed in to it. */}
          {agents ? (
            <SettingsSection section="agents" title={title.agents} intro={t.portalAgents.intro} headingRef={keep("agents")}>
              <PortalAgentsSettings t={t} lang={lang} />
            </SettingsSection>
          ) : null}

          <SettingsSection section="about" title={title.about} headingRef={keep("about")}>
            <dl className="m-0 divide-y divide-border">
              <Fact label={t.settings.version}>{fill(t.settings.versionValue, { version: __OMNIE_VERSION__ })}</Fact>
              {capabilities.update ? (
                <Fact label={t.update.title}>
                  <UpdatePanel t={t} lang={lang} updater={updater} />
                </Fact>
              ) : null}
              {/* A browser has no such folder: the portal keeps the Connect key itself, and says so under e-conomic. */}
              {settings?.connectDir === "" ? null : (
                <Fact label={t.sources.settingsFolder}>
                  {settings ? <span className="break-all text-body text-ink-2">{settings.connectDir}</span> : t.app.reading}
                  <p className="mt-1 mb-0 text-note text-ink-3">{t.settings.connectFolderHint}</p>
                </Fact>
              )}
              <Fact label={t.settings.appData}>
                {capabilities.demo
                  ? t.settings.appDataValueDemo
                  : shared
                    ? t.settings.appDataValueShared
                    : capabilities.ai
                      ? t.settings.appDataValue
                      : t.settings.appDataValueNoAi}
              </Fact>
              <Fact label={t.settings.crewPlan}>{shared ? t.settings.crewPlanShared : t.settings.crewPlanValue}</Fact>
              <Fact label={t.settings.economicData}>{t.settings.economicDataValue}</Fact>
            </dl>
          </SettingsSection>
        </div>
      </div>
    </section>
  );
}
