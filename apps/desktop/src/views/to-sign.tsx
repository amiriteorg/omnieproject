import { type DesktopUi, fill, type Lang } from "@omnie/localization";
import { Panel, PanelHead } from "../components/panel.tsx";
import { Money } from "../components.tsx";
import { Icon } from "../icons.tsx";
import type { Plan } from "../lib/ipc.ts";
import { moreText } from "../lib/to-fix.ts";

// Til underskrift on a project's page: each change the Budgetark marks unsigned, by its own words, with its figure in
// Budget PROJEKT and its cell, so the person can chase each signature. Solgt leaves them out (FIN-007); the note under
// it says how much. Shown to the person only: never sent to an AI model.
export function ToSign({ t, lang, plan }: { t: DesktopUi; lang: Lang; plan: Plan | null }) {
  const unsigned = plan?.unsigned;
  const changes = unsigned?.changes ?? [];
  if (!unsigned || changes.length === 0) return null;
  const more = unsigned.count - changes.length;
  return (
    <Panel className="to-sign mt-4 pb-4" aria-labelledby="to-sign">
      <PanelHead
        id="to-sign"
        title={t.project.toSign}
        info={t.project.toSignIs}
        says={unsigned.revenue === null ? unsigned.count : <Money lang={lang} amount={unsigned.revenue} />}
      />
      {/* One grid for the list, each line a subgrid of it, so amounts and cells line up down the list whatever their
          width; kept to a reading width, so a label and its figure stay one line to the eye on a wide window. The pen
          in Ink 2, as it isn't a status. */}
      <ul className="m-0 mt-[10px] grid max-w-[900px] list-none grid-cols-[16px_minmax(0,1fr)_auto_auto] gap-x-[10px] gap-y-2 px-5">
        {changes.map((change) => (
          <li key={change.cell} className="col-span-full grid grid-cols-subgrid items-baseline">
            <Icon name="signature" size={16} className="mt-[2px] self-start text-ink-2" />
            <span className="to-sign-label [overflow-wrap:anywhere]">{change.label}</span>
            <span className="to-sign-amount whitespace-nowrap text-right tabular-nums">
              {change.revenue === null ? (
                <span className="missing text-ink-3" title={t.finances.error}>
                  <span aria-hidden="true">?</span>
                  <span className="sr-only">{t.finances.error}</span>
                </span>
              ) : (
                <Money lang={lang} amount={change.revenue} />
              )}
            </span>
            <span className="to-sign-cell whitespace-nowrap text-right text-note text-ink-3 tabular-nums">
              {fill(t.project.cell, { cell: change.cell })}
            </span>
          </li>
        ))}
      </ul>
      {more > 0 ? <p className="m-0 mt-[10px] px-5 text-body text-ink-3">{moreText(t, changes.length, more)}</p> : null}
    </Panel>
  );
}
