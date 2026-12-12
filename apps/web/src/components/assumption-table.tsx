import type { ProjectWorkspaceJson } from "@omnie/contracts";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { useDecideAssumption } from "../lib/api.ts";
import { useI18n } from "../lib/i18n.tsx";
import { usePeriod } from "./shell.tsx";
import { Badge, Button, errorText, RationaleDialog } from "./ui.tsx";
import { Money } from "./values.tsx";

type Row = ProjectWorkspaceJson["assumptions"][number] & { project?: { id: string; number: string; name: string } };
type Decision = "approved" | "rejected";

// Revenue the forecast counts on top of the approved contract (plan §2.2): the regulation in the sheets.
// A line the sheet marks unsigned is proposed until someone approves it into the forecast or rejects it.
export function AssumptionTable({
  rows,
  projectId,
  showProject = false,
}: {
  rows: readonly Row[];
  projectId?: string;
  showProject?: boolean;
}) {
  const { t, f } = useI18n();
  // A decision takes effect from the month being looked at (and is refused if that month is approved).
  const period = usePeriod();
  const decide = useDecideAssumption();
  const [pending, setPending] = useState<{ row: Row; to: Decision } | null>(null);
  if (rows.length === 0) return <p className="p-4 text-muted">{t.changeOrders.noAssumptions}</p>;
  const verb = (to: Decision) => t.changeOrders.verbs[to];
  return (
    <>
      <div className="overflow-x-auto">
        <table className="grid-table">
          <thead>
            <tr>
              {showProject ? <th>{t.changeOrders.project}</th> : null}
              <th>{t.changeOrders.titleCol}</th>
              <th>{t.changeOrders.status}</th>
              <th className="r">{t.changeOrders.revenue}</th>
              <th>{t.changeOrders.actions}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((a) => (
              <tr key={a.id}>
                {showProject && a.project ? (
                  <td className="whitespace-nowrap">
                    <Link to="/projects/$projectId/change-orders" params={{ projectId: a.project.id }} className="hover:text-ember">
                      <span className="font-mono text-[12px] text-muted">{a.project.number}</span> {a.project.name}
                    </Link>
                  </td>
                ) : null}
                <td className="max-w-[460px]">
                  {a.label}
                  {a.provenance ? <div className="text-[11px] text-muted">{a.provenance}</div> : null}
                </td>
                <td>
                  <Badge tone={a.status === "approved" ? "neutral" : a.status === "proposed" ? "warning" : "muted"}>
                    {t.changeOrders.assumptionStatuses[a.status]}
                  </Badge>
                </td>
                <td className="r">
                  <Money m={a.revenue} signed />
                </td>
                <td>
                  {a.status === "proposed" ? (
                    <div className="flex flex-wrap gap-1.5">
                      {(["approved", "rejected"] as const).map((to) => (
                        <Button
                          key={to}
                          variant={to === "approved" ? "primary" : "secondary"}
                          ariaLabel={`${verb(to)}: ${a.label}`}
                          onClick={() => setPending({ row: a, to })}
                        >
                          {verb(to)}
                        </Button>
                      ))}
                    </div>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <RationaleDialog
        open={pending !== null}
        title={pending ? f.fill(t.changeOrders.decideTitle, { verb: verb(pending.to), title: pending.row.label }) : ""}
        confirm={pending ? verb(pending.to) : ""}
        busy={decide.isPending}
        error={decide.error ? errorText(decide.error, t.app.invalidResponse) : null}
        onClose={() => {
          setPending(null);
          decide.reset();
        }}
        onConfirm={(rationale) => {
          const target = projectId ?? pending?.row.project?.id;
          if (!pending || !target) return;
          decide.mutate(
            {
              projectId: target,
              id: pending.row.id,
              to: pending.to,
              expectedVersion: pending.row.version,
              rationale,
              period: period ?? "",
            },
            { onSuccess: () => setPending(null) },
          );
        }}
      />
    </>
  );
}
