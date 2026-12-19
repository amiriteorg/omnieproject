import { type DesktopUi, fill } from "@omnie/localization";
import { useId, useState } from "react";
import { Confirm } from "../components/confirm.tsx";
import { LINK, SELECT } from "../components/page.tsx";
import { QuietButton } from "../components/panel.tsx";
import { Button } from "../components/ui/button.tsx";
import { errorText } from "../components.tsx";
import { numberKey } from "../lib/commitments.ts";
import { api, errorCode, type Portfolio, type ProjectRow } from "../lib/ipc.ts";
import { cn } from "../lib/utils.ts";

export function Pairing({ t, row, data, reload }: { t: DesktopUi; row: ProjectRow; data: Portfolio; reload: () => Promise<void> }) {
  const [choice, setChoice] = useState("");
  // Unique: the file list shows a pairing for several projects on one page.
  const otherNumberId = useId();
  const [taken, setTaken] = useState<{ holder: string | null; connectionId: string; sourceProjectId: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const plan = row.plan;
  if (!plan) return null;
  if (data.liveProblem) return <p className="m-0 text-ink-3">{t.project.liveOff}</p>;

  const run = async (action: () => Promise<unknown>) => {
    try {
      setError(null);
      await action();
      await reload();
    } catch (e) {
      setError(errorCode(e));
    }
  };
  const chosen = data.unpaired.find((u) => `${u.connectionId}\u0000${u.sourceProjectId}` === choice);
  const otherNumber = chosen !== undefined && numberKey(chosen.number) !== numberKey(plan.number);
  const pair = (connectionId: string, sourceProjectId: string, replaces: string | null) =>
    run(async () => {
      const outcome = await api.pair(plan.number, connectionId, sourceProjectId, replaces);
      // The holder comes from the pairings themselves, so it is known even when its Budgetark isn't loaded.
      if (outcome.outcome === "taken") setTaken({ holder: outcome.holder, connectionId, sourceProjectId });
      else setTaken(null);
    });

  return (
    <div className="pairing mt-3 grid justify-items-start gap-3">
      {row.economic ? (
        // Asked once more: one click shouldn't take a project's e-conomic figures away (QA, 2026-12-08).
        <Confirm
          trigger={<QuietButton>{t.project.unpair}</QuietButton>}
          title={t.confirm.unpairTitle}
          body={fill(t.confirm.unpairBody, {
            project: `${plan.number} ${plan.name}`,
            economic: `${row.economic.number} ${row.economic.name}`,
          })}
          action={t.project.unpair}
          cancel={t.confirm.cancel}
          onConfirm={() => void run(() => api.unpair(plan.number, false))}
        />
      ) : (
        <form
          className="pair-form flex flex-wrap gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const [connectionId = "", sourceProjectId = ""] = choice.split("\u0000");
            if (connectionId && sourceProjectId) void pair(connectionId, sourceProjectId, null);
          }}
        >
          <label>
            <span className="sr-only">{t.project.pairWith}</span>
            <select className={cn(SELECT, "w-auto min-w-[240px] max-w-full")} value={choice} onChange={(e) => setChoice(e.target.value)}>
              <option value="">{t.project.choose}</option>
              {data.unpaired.map((u) => (
                <option key={`${u.connectionId}/${u.sourceProjectId}`} value={`${u.connectionId}\u0000${u.sourceProjectId}`}>
                  {u.number} · {u.name}
                </option>
              ))}
            </select>
          </label>
          <Button type="submit" className="h-9" disabled={!choice} aria-describedby={chosen && otherNumber ? otherNumberId : undefined}>
            {t.project.pair}
          </Button>
        </form>
      )}
      {/* Paired by hand, the numbers needn't match: it is said before the pairing, not refused (the QA run of 2026-12-18
          found a mismatch accepted silently). */}
      {!row.economic && chosen && otherNumber ? (
        <p id={otherNumberId} className="banner warning m-0" role="status">
          {fill(t.project.otherNumber, { project: plan.number, economic: chosen.number })}
        </p>
      ) : null}
      {taken?.holder ? (
        <p className="banner warning m-0" role="status">
          {fill(t.project.taken, { number: taken.holder })}{" "}
          <button type="button" className={LINK} onClick={() => void pair(taken.connectionId, taken.sourceProjectId, taken.holder)}>
            {t.project.move}
          </button>
        </p>
      ) : taken ? (
        <p className="banner warning m-0" role="status">
          {t.project.takenElsewhere}
        </p>
      ) : null}
      {error ? (
        <p className="banner critical m-0" role="alert">
          {errorText(t, error)}
        </p>
      ) : null}
    </div>
  );
}
