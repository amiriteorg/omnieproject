import { Link } from "@tanstack/react-router";

import { LiveSection } from "../components/live.tsx";
import { Badge, Failed, Loading, PageTitle, Section } from "../components/ui.tsx";
import { Unknown } from "../components/values.tsx";
import { useInfo, useIntegrations } from "../lib/api.ts";
import { useI18n } from "../lib/i18n.tsx";

export function IntegrationsPage() {
  const { t, f } = useI18n();
  const q = useIntegrations();
  const info = useInfo();
  // Decided once the workspace says where its figures come from: nothing stand-in-specific is shown before.
  const standIn = info.data?.actuals === "economic";
  if (q.isPending) return <Loading />;
  if (q.isError) return <Failed error={q.error} retry={() => q.refetch()} />;
  const d = q.data;
  return (
    <div className="fade-in space-y-6">
      <PageTitle title={t.integrations.title} />
      <LiveSection />
      {/* The demo's stand-in for Omnie Connect, its source projects and cost type mapping exist only in the
          demo; an organization's booked figures come from its Budgetarks for now, and the page says so. */}
      {standIn ? (
        <>
          <Section title={t.integrations.connection}>
            {!d.connections.known ? (
              <Unknown reason={d.connections.reason} />
            ) : (
              <div className="space-y-4">
                {d.connections.value.map((c) => (
                  <dl key={c.id} className="grid gap-x-8 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
                    <div>
                      <dt className="label">{t.integrations.provider}</dt>
                      <dd className="mt-1 font-medium">
                        {c.provider} · {c.displayName}
                      </dd>
                    </div>
                    <div>
                      <dt className="label">{t.integrations.status}</dt>
                      <dd className="mt-1">
                        <Badge tone={c.status === "active" ? "good" : "warning"}>
                          {(t.integrations.statuses as Record<string, string>)[c.status] ?? c.status}
                        </Badge>
                      </dd>
                    </div>
                    <div>
                      <dt className="label">{t.integrations.connectedAt}</dt>
                      <dd className="mt-1 text-ink-2">{f.dateTime(c.connectedAt)}</dd>
                    </div>
                    <div>
                      <dt className="label">{t.integrations.lastRead}</dt>
                      <dd className="mt-1 text-ink-2">{c.lastSuccessfulReadAt ? f.ago(c.lastSuccessfulReadAt) : t.integrations.never}</dd>
                    </div>
                    <div className="sm:col-span-2 lg:col-span-4">
                      <dt className="label">{t.integrations.capabilities}</dt>
                      <dd className="mt-1.5 flex flex-wrap gap-1.5">
                        {c.capabilities.map((cap) => (
                          <Badge key={cap} tone="muted">
                            {cap}
                          </Badge>
                        ))}
                      </dd>
                    </div>
                  </dl>
                ))}
                <p className="max-w-3xl text-[12px] text-muted">{t.integrations.standIn}</p>
              </div>
            )}
          </Section>

          <div className="grid gap-6 xl:grid-cols-2">
            <Section title={t.integrations.mappings} className="[&>div]:p-0">
              <p className="border-b border-line px-4 py-2.5 text-[12px] text-muted">{t.integrations.mappingsIntro}</p>
              <table className="grid-table">
                <thead>
                  <tr>
                    <th>{t.integrations.costType}</th>
                    <th>{t.integrations.names}</th>
                    <th className="r">{t.integrations.usedBy}</th>
                  </tr>
                </thead>
                <tbody>
                  {d.mappings.map((m) => (
                    <tr key={m.costTypeNumber ?? "none"}>
                      <td className="num font-mono text-[12px]">{m.costTypeNumber ?? t.integrations.noCostType}</td>
                      <td>
                        {m.names.join(" · ")}
                        {m.names.length > 1 ? <div className="text-[11px] text-warning">⚠ {t.integrations.namesDiffer}</div> : null}
                      </td>
                      <td className="r num">{m.projects}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Section>
            <Section title={t.integrations.sourceProjects} className="[&>div]:p-0">
              {!d.sourceProjects.known ? (
                <p className="p-4">
                  <Unknown reason={d.sourceProjects.reason} />
                </p>
              ) : (
                <div className="max-h-[480px] overflow-auto">
                  <table className="grid-table">
                    <thead>
                      <tr>
                        <th>{t.projects.number}</th>
                        <th>{t.projects.name}</th>
                        <th>{t.integrations.linked}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {d.sourceProjects.value.map((s) => (
                        <tr key={s.sourceProjectId}>
                          <td className="num font-mono text-[12px] text-muted">{s.number}</td>
                          <td>{s.name}</td>
                          <td>
                            {s.linkedProjectId ? (
                              <Link
                                to="/projects/$projectId"
                                params={{ projectId: s.linkedProjectId }}
                                className="text-ember hover:underline"
                              >
                                {s.linkedProjectId}
                              </Link>
                            ) : (
                              <span className="text-muted">{t.integrations.notLinked}</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Section>
          </div>
        </>
      ) : info.data?.actuals === "workbooks" ? (
        <Section title={t.live.actualsTitle}>
          <p className="max-w-3xl text-[13px] text-ink-2">{t.live.actualsNote}</p>
        </Section>
      ) : null}

      <Section title={t.integrations.imports}>
        <p className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[13px] text-ink-2">
          <span>{f.fill(t.integrations.importsLink, { n: d.imports.length })}</span>
          <Link to="/imports" className="text-ember underline-offset-4 hover:underline">
            {t.integrations.importsOpen}
          </Link>
        </p>
      </Section>
    </div>
  );
}
