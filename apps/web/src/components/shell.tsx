import { isLang, LANGS } from "@omnie/localization";
import { Link, Outlet, useNavigate, useSearch } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { setApiLang, useDemoReset, useDemoSource, useInfo } from "../lib/api.ts";
import { useI18n } from "../lib/i18n.tsx";
import { applyTheme, readPref, type Theme, writePref } from "../lib/prefs.ts";
import { errorText, Failed, Loading, Segmented } from "./ui.tsx";

// The effective reporting period: the URL's, or the workspace's default.
export function usePeriod(): string | undefined {
  const search = useSearch({ strict: false }) as { period?: string };
  const info = useInfo();
  const list = info.data?.periods;
  if (search.period && list?.includes(search.period)) return search.period;
  return info.data?.defaultPeriod;
}

export function useActorName() {
  const { t } = useI18n();
  return (id: string) => (id === "demo-user" ? t.app.you : id === "user" ? t.app.youPlain : id === "import" ? t.app.importActor : id);
}

function Nav({ onNavigate }: { onNavigate?: () => void }) {
  const { t } = useI18n();
  const info = useInfo();
  const items = [
    { to: "/", label: t.nav.overview, exact: true },
    { to: "/projects", label: t.nav.projects, exact: false },
    { to: "/change-orders", label: t.nav.changeOrders, exact: false },
    { to: "/close", label: t.nav.close, exact: false },
    { to: "/analysis", label: t.nav.analysis, exact: false },
    // Importing is offered where the server takes uploads (the demo, and an organization run on this machine).
    ...(info.data?.imports ? [{ to: "/imports", label: t.nav.imports, exact: false } as const] : []),
    { to: "/integrations", label: t.nav.integrations, exact: false },
  ] as const;
  return (
    <nav aria-label={t.app.menu}>
      <ul className="space-y-px">
        {items.map((i) => (
          <li key={i.to}>
            <Link
              to={i.to}
              onClick={onNavigate}
              activeOptions={{ exact: i.exact, includeSearch: false }}
              className="block border-l-2 border-transparent px-4 py-2 text-[13px] text-ink-2 transition-colors hover:text-ink data-[status=active]:border-ember data-[status=active]:font-medium data-[status=active]:text-ink"
            >
              {i.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

function Controls() {
  const { t, f, lang, setLang } = useI18n();
  const info = useInfo();
  const period = usePeriod();
  const navigate = useNavigate();
  const [theme, setTheme] = useState<Theme>(() => {
    const s = readPref("theme");
    return s === "light" || s === "dark" ? s : "system";
  });
  return (
    <div className="flex flex-wrap items-center gap-3">
      {info.data ? (
        <label className="flex items-center gap-2" title={t.app.periodHint}>
          <span className="label">{t.app.period}</span>
          <select
            value={period}
            onChange={(e) => navigate({ to: ".", search: (prev: Record<string, unknown>) => ({ ...prev, period: e.target.value }) })}
            className="!py-1 text-[13px]"
          >
            {[...info.data.periods].reverse().map((p) => (
              <option key={p} value={p}>
                {f.month(p)}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <Segmented
        label={t.app.language}
        value={lang}
        options={LANGS.map((l) => ({ value: l, label: l.toUpperCase() }))}
        onChange={(l) => {
          if (isLang(l)) setLang(l);
        }}
      />
      <Segmented
        label={t.app.theme}
        value={theme}
        options={(["system", "light", "dark"] as const).map((v) => ({ value: v, label: t.app.themes[v] }))}
        onChange={(v) => {
          setTheme(v);
          writePref("theme", v);
          applyTheme(v);
        }}
      />
    </div>
  );
}

// An organization run keeps forecasts, approvals and imports in memory only until a database exists (DB-001);
// with the demo panel gone, this says so.
function OrganizationPanel() {
  const { t } = useI18n();
  const info = useInfo();
  if (info.data?.actuals !== "workbooks") return null;
  return (
    <div className="border-t border-line px-4 py-4 text-[12px]">
      <div className="label">{t.app.memoryTitle}</div>
      <p className="mt-1 text-ink-2">{t.app.memoryNote}</p>
    </div>
  );
}

function DemoPanel() {
  const { t } = useI18n();
  const info = useInfo();
  const source = useDemoSource();
  const reset = useDemoReset();
  if (!info.data?.demo.enabled) return null;
  const online = info.data.demo.sourceOnline;
  const own = info.data.source.kind === "workbooks";
  return (
    <div className="space-y-3 border-t border-line px-4 py-4 text-[12px]">
      <div>
        <div className="label">{t.app.demo}</div>
        <div className="mt-1 text-ink-2">{own ? t.app.workbooks : t.app.synthetic}</div>
      </div>
      <div className="flex items-center gap-2 text-ink-2">
        <span aria-hidden className={`h-1.5 w-1.5 ${online ? "bg-good" : "bg-critical"}`} />
        {online ? t.app.sourceOnline : t.app.sourceOffline}
      </div>
      <div className="flex flex-col items-start gap-1.5">
        <button
          type="button"
          className="text-ember underline-offset-4 hover:underline"
          onClick={() => source.mutate(!online)}
          disabled={source.isPending}
        >
          {online ? t.app.simulateOutage : t.app.endOutage}
        </button>
        {source.error || reset.error ? (
          <span role="alert" className="text-neg">
            {errorText(source.error ?? reset.error, t.app.invalidResponse)}
          </span>
        ) : null}
        <button
          type="button"
          className="text-muted underline-offset-4 hover:text-ink hover:underline"
          onClick={() => {
            if (window.confirm(t.app.resetConfirm)) reset.mutate();
          }}
          disabled={reset.isPending}
        >
          {t.app.reset}
        </button>
      </div>
    </div>
  );
}

export function Shell() {
  const { t, lang } = useI18n();
  const info = useInfo();
  const [menuOpen, setMenuOpen] = useState(false);
  useEffect(() => setApiLang(lang), [lang]);
  return (
    <div className="min-h-screen md:grid md:grid-cols-[224px_minmax(0,1fr)]">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:bg-surface focus:p-2">
        {t.app.skip}
      </a>
      <aside className="border-b border-line bg-surface md:sticky md:top-0 md:flex md:h-screen md:flex-col md:border-b-0 md:border-r">
        <div className="flex items-center justify-between gap-3 px-4 py-4">
          <Link to="/" className="flex items-baseline gap-2.5">
            <span className="display text-[17px] tracking-[-0.04em]">OMNIE</span>
            <span className="label !text-ember">{t.app.product}</span>
          </Link>
          <button type="button" className="label md:hidden" aria-expanded={menuOpen} onClick={() => setMenuOpen((o) => !o)}>
            {t.app.menu}
          </button>
        </div>
        {info.data ? <div className="truncate px-4 pb-3 text-[12px] text-muted">{info.data.organization.name}</div> : null}
        <div className={`${menuOpen ? "block" : "hidden"} md:block md:flex-1`}>
          <Nav onNavigate={() => setMenuOpen(false)} />
        </div>
        <div className={`${menuOpen ? "block" : "hidden"} md:block`}>
          <DemoPanel />
          <OrganizationPanel />
        </div>
      </aside>
      <div className="min-w-0">
        <header className="sticky top-0 z-20 flex flex-wrap items-center justify-end gap-3 border-b border-line bg-bg/95 px-4 py-2.5 backdrop-blur md:px-8">
          <Controls />
        </header>
        <main id="main" className="px-4 py-6 md:px-8 md:py-8">
          {info.isPending ? <Loading /> : info.isError ? <Failed error={info.error} retry={() => info.refetch()} /> : <Outlet />}
        </main>
      </div>
    </div>
  );
}
