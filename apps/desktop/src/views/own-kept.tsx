import { type DesktopUi, fill, type Lang } from "@omnie/localization";
import { useEffect, useState } from "react";
import { LINK } from "../components/page.tsx";
import { QuietButton } from "../components/panel.tsx";
import { errorText } from "../components.tsx";
import { recallPlacing } from "../lib/cost-types.ts";
import { errorCode } from "../lib/ipc.ts";
import { HERE, type Kept } from "../lib/kept.ts";
import { type Missing, missingFrom, type Whole } from "../lib/own-kept.ts";

// What this browser kept for itself before the office shared it, offered to the office once: its commitments, phases and
// monthly closes, the budgets it revised, and the lines of its cost types. Its files are left as they are. Said no to, or put in, it isn't offered
// again until there is more of it.

const ANSWERED = "omnie.shared.own";

/** As much of it as can be read: what can't is left out, and said where it always was. */
async function wholeOf(kept: Kept): Promise<Whole> {
  const [orders, phases, closes, edits] = await Promise.all([kept.commitments(), kept.phases(), kept.closes(), kept.edits()]);
  return {
    orders: orders?.projects ?? {},
    phases: phases?.changes ?? [],
    closes: closes.closes,
    months: closes.months,
    placing: kept.placing ? await kept.placing.read() : recallPlacing(),
    edits: edits?.edits ?? [],
  };
}

/** Which of it was answered: how much there is, never what. The budgets, shared after the rest, only where there are any, so an
 * answer given before them stands. */
const markOf = (own: Whole) =>
  [
    Object.values(own.orders).reduce((n, l) => n + l.length, 0),
    own.phases.length,
    own.closes.length,
    ...(own.edits.length > 0 ? [own.edits.length] : []),
  ].join("/");

function answeredBefore(): string | null {
  try {
    return localStorage.getItem(ANSWERED);
  } catch {
    return null;
  }
}

async function bring(kept: Kept, office: Whole, missing: Missing): Promise<void> {
  for (const [key, list] of Object.entries(missing.orders)) await kept.commitmentsSave(key, [...(office.orders[key] ?? []), ...list], 0);
  for (const c of missing.phases) await kept.phaseSet(c.project, c.projectName, c.phase, c.from);
  if (missing.closes.length > 0) {
    // Their fingerprints were made under this computer's key: the office takes it, unless it has one.
    const key = await HERE.closesKey().catch(() => null);
    if (key) await kept.closesKeyCreate(key);
  }
  for (const { madeAt: _, madeBy: __, ...close } of missing.closes) await kept.closesSave({ ...close, restates: null }, 0);
  for (const { project, projectName, file, line, amount, note, sheet, at } of missing.edits) {
    await kept.editSet({ project, projectName, file }, line, amount, note, sheet, at);
  }
  for (const [type, line] of missing.placing) await kept.placing?.place(type, line);
}

export function OwnKept({ t, kept, brought }: { t: DesktopUi; lang: Lang; kept: Kept; brought: () => Promise<void> }) {
  const [found, setFound] = useState<{ readonly office: Whole; readonly missing: Missing; readonly mark: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  // Looked for again after a failure: some of it may be there now.
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let live = true;
    void tries;
    void (async () => {
      const own = await wholeOf(HERE);
      const mark = markOf(own);
      if (mark === "0/0/0" || mark === answeredBefore()) return;
      const office = await wholeOf(kept);
      const missing = missingFrom(office, own, {
        orders: kept.may("orders"),
        phases: kept.may("phases"),
        closes: kept.may("month-close"),
        placing: kept.may("cost-types"),
        edits: kept.may("budget-edits"),
      });
      const { orders, phases, closes, edits } = missing.count;
      if (live && orders + phases + closes + edits > 0) setFound({ office, missing, mark });
      // Not to be read now, here or there: offered another time.
    })().catch(() => undefined);
    return () => {
      live = false;
    };
  }, [kept, tries]);
  if (!found) return null;
  const answered = () => {
    try {
      localStorage.setItem(ANSWERED, found.mark);
    } catch {
      // Offered again next time.
    }
    setFound(null);
  };
  const o = t.shared.own;
  const { orders, phases, closes, edits } = found.missing.count;
  const said = (n: number, one: string, many: string) => (n === 0 ? [] : [n === 1 ? one : fill(many, { count: n })]);
  const what = [
    ...said(orders, o.order, o.orders),
    ...said(phases, o.phase, o.phases),
    ...said(closes, o.close, o.closes),
    ...said(edits, o.edit, o.edits),
  ].join(", ");
  return (
    <div className="banner note own-kept flex flex-wrap items-center gap-x-3 gap-y-2" role="status">
      <span className="min-w-0 flex-1 basis-[22em]">{failed ? errorText(t, failed) : fill(o.offer, { what })}</span>
      <QuietButton
        disabled={busy}
        onClick={() => {
          setBusy(true);
          setFailed(null);
          bring(kept, found.office, found.missing)
            .then(answered, (e: unknown) => {
              setFailed(errorCode(e));
              setTries((n) => n + 1);
            })
            .finally(() => {
              setBusy(false);
              void brought();
            });
        }}
      >
        {failed ? t.app.tryAgain : o.bring}
      </QuietButton>
      <button type="button" className={LINK} onClick={answered}>
        {o.leave}
      </button>
    </div>
  );
}
