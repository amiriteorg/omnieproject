import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { PhaseBadge } from "../components/project-table.tsx";
import { useActorName, usePeriod } from "../components/shell.tsx";
import { Badge, Button, errorText, Failed, IssueList, Loading, PageTitle, RationaleDialog, Section } from "../components/ui.tsx";
import { MoneyFig } from "../components/values.tsx";
import { useApproveClose, useClose, useSignOff } from "../lib/api.ts";
import { useI18n } from "../lib/i18n.tsx";

export function ClosePage() {
  const { t, f } = useI18n();
  const period = usePeriod();
  const q = useClose(period);
  const sign = useSignOff();
  const approve = useApproveClose();
  const actorName = useActorName();
  const [approving, setApproving] = useState(false);
  if (q.isPending || !period) return <Loading />;
  if (q.isError) return <Failed error={q.error} retry={() => q.refetch()} />;
  const c = q.data;
  const locked = c.approval !== null;
  // A sign-off confirms an approved forecast, so it opens once there is one and nothing is in error.
  const signCell = (p: (typeof c.projects)[number], role: "pm" | "finance", s: { by: string; at: string } | null) =>
    s ? (
      <span className="text-[12px] text-ink-2">
        <Badge tone="good">✓</Badge> {f.fill(t.close.signedBy, { by: actorName(s.by), at: f.dateTime(s.at) })}
      </span>
    ) : (
      <Button
        disabled={locked || sign.isPending || p.forecastStatus !== "approved" || p.checks.some((i) => i.severity === "error")}
        title={p.forecastStatus !== "approved" ? t.close.needsForecast : undefined}
        ariaLabel={f.fill(t.close.signOffFor, { project: `${p.number} ${p.name}`, role: role === "pm" ? t.close.pm : t.close.finance })}
        onClick={() => sign.mutate({ period, projectId: p.id, role })}
      >
        {t.close.signOff}
      </Button>
    );
  return (
    <div className="fade-in space-y-5">
      <PageTitle
        title={f.fill(t.close.title, { period: f.month(c.period) })}
        sub={t.close.intro}
        aside={
          locked && c.approval ? (
            <Badge tone="good">{f.fill(t.close.approved, { by: actorName(c.approval.by), at: f.dateTime(c.approval.at) })}</Badge>
          ) : (
            <Button variant="primary" disabled={!c.ready} title={c.ready ? undefined : t.close.notReady} onClick={() => setApproving(true)}>
              {t.close.approve}
            </Button>
          )
        }
      />
      {!c.ready && !locked ? <p className="text-[12px] text-muted">{t.close.notReady}</p> : null}
      {sign.error ? (
        <p role="alert" className="text-[13px] text-neg">
          {errorText(sign.error, t.app.invalidResponse)}
        </p>
      ) : null}
      <Section className="[&>div]:p-0">
        {c.projects.length === 0 ? (
          <p className="p-4 text-muted">{t.close.empty}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="grid-table">
              <thead>
                <tr>
                  <th>{t.projects.name}</th>
                  <th>{t.projects.phase}</th>
                  <th>{t.project.tabs.forecast}</th>
                  <th className="r">{t.figures.eac}</th>
                  <th className="r">{t.figures.forecastDb}</th>
                  <th>{t.close.checks}</th>
                  <th>{t.close.pm}</th>
                  <th>{t.close.finance}</th>
                </tr>
              </thead>
              <tbody>
                {c.projects.map((p) => (
                  <tr key={p.id}>
                    <td className="max-w-[240px]">
                      <Link to="/projects/$projectId/forecast" params={{ projectId: p.id }} className="font-medium hover:text-ember">
                        <span className="font-mono text-[12px] text-muted">{p.number}</span> {p.name}
                      </Link>
                    </td>
                    <td>
                      <PhaseBadge phase={p.phase} />
                    </td>
                    <td>
                      <Badge tone={p.forecastStatus === "approved" ? "good" : "warning"}>{t.forecastStatus[p.forecastStatus]}</Badge>
                    </td>
                    <td className="r">
                      <MoneyFig f={p.eac} />
                    </td>
                    <td className="r">
                      <MoneyFig f={p.forecastDb} />
                    </td>
                    <td className="min-w-[260px] text-[12px]">
                      <IssueList issues={p.checks} empty="—" />
                    </td>
                    <td>{signCell(p, "pm", p.pm)}</td>
                    <td>{signCell(p, "finance", p.finance)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>
      <RationaleDialog
        open={approving}
        title={f.fill(t.close.approveTitle, { period: f.month(c.period) })}
        hint={t.forecast.rationaleHint}
        confirm={t.close.approve}
        busy={approve.isPending}
        error={approve.error ? errorText(approve.error, t.app.invalidResponse) : null}
        onClose={() => setApproving(false)}
        onConfirm={(r) => approve.mutate({ period, rationale: r }, { onSuccess: () => setApproving(false) })}
      />
    </div>
  );
}
