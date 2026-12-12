import type { ChangeOrderJson } from "@omnie/contracts";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { useMoveChangeOrder } from "../lib/api.ts";
import { useI18n } from "../lib/i18n.tsx";
import { useActorName, usePeriod } from "./shell.tsx";
import { Badge, Button, errorText, RationaleDialog } from "./ui.tsx";
import { Money } from "./values.tsx";

type Row = ChangeOrderJson & { project?: { id: string; number: string; name: string } };

// Decisions (approve, reject) need a rationale and are final, as the database enforces (packages/database).
const DECISIONS = new Set(["approved", "rejected"]);

export function ChangeOrderTable({ rows, projectId }: { rows: readonly Row[]; projectId?: string }) {
  const { t, f } = useI18n();
  // A decision takes effect from the month being looked at (and is refused if that month is approved).
  const period = usePeriod();
  const actorName = useActorName();
  const move = useMoveChangeOrder();
  const [pending, setPending] = useState<{ row: Row; to: string } | null>(null);
  if (rows.length === 0) return <p className="p-4 text-muted">{t.changeOrders.empty}</p>;
  const tone = (s: Row["status"]) => (s === "approved" ? "good" : s === "submitted" || s === "disputed" ? "warning" : "muted");
  const verb = (to: string) => (t.changeOrders.verbs as Record<string, string>)[to] ?? to;
  return (
    <>
      <div className="overflow-x-auto">
        <table className="grid-table">
          <thead>
            <tr>
              {projectId ? null : <th>{t.changeOrders.project}</th>}
              <th>{t.changeOrders.number}</th>
              <th>{t.changeOrders.titleCol}</th>
              <th>{t.changeOrders.kind}</th>
              <th>{t.changeOrders.status}</th>
              <th className="r">{t.changeOrders.revenue}</th>
              <th>{t.changeOrders.decision}</th>
              <th>{t.changeOrders.actions}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                {projectId || !r.project ? null : (
                  <td className="whitespace-nowrap">
                    <Link to="/projects/$projectId/change-orders" params={{ projectId: r.project.id }} className="hover:text-ember">
                      <span className="font-mono text-[12px] text-muted">{r.project.number}</span> {r.project.name}
                    </Link>
                  </td>
                )}
                <td className="num font-mono text-[12px] text-muted">{r.number}</td>
                <td className="max-w-[420px]">
                  {r.title}
                  {!r.costTracked ? <div className="text-[11px] text-muted">{t.changeOrders.costNotTracked}</div> : null}
                </td>
                <td className="whitespace-nowrap text-ink-2">
                  {r.origin === "other" ? t.changeOrders.kinds.other : t.changeOrders.kinds[r.kind]}
                </td>
                <td>
                  <Badge tone={tone(r.status)}>{t.changeOrders.statuses[r.status]}</Badge>
                </td>
                <td className="r">
                  <Money m={r.revenue} signed />
                </td>
                <td className="max-w-[260px] text-[12px] text-muted">
                  {r.decision ? (
                    <>
                      {actorName(r.decision.by)}, {f.dateTime(r.decision.at)}
                      <div className="truncate" title={r.decision.rationale}>
                        {r.decision.rationale}
                      </div>
                    </>
                  ) : null}
                </td>
                <td>
                  <div className="flex flex-wrap gap-1.5">
                    {r.transitions.map((to) => (
                      <Button
                        key={to}
                        variant={to === "approved" ? "primary" : "secondary"}
                        ariaLabel={f.fill(t.changeOrders.actionFor, { verb: verb(to), number: r.number })}
                        onClick={() => setPending({ row: r, to })}
                      >
                        {verb(to)}
                      </Button>
                    ))}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <RationaleDialog
        open={pending !== null}
        title={pending ? f.fill(t.changeOrders.decideTitle, { verb: verb(pending.to), title: pending.row.title }) : ""}
        confirm={pending ? verb(pending.to) : ""}
        required={pending ? DECISIONS.has(pending.to) : true}
        busy={move.isPending}
        error={move.error ? errorText(move.error, t.app.invalidResponse) : null}
        onClose={() => {
          setPending(null);
          move.reset();
        }}
        onConfirm={(rationale) => {
          if (!pending) return;
          const target = projectId ?? pending.row.project?.id;
          if (!target) return;
          move.mutate(
            {
              projectId: target,
              id: pending.row.id,
              to: pending.to,
              expectedVersion: pending.row.version,
              rationale: rationale || null,
              period: period ?? "",
            },
            { onSuccess: () => setPending(null) },
          );
        }}
      />
    </>
  );
}
