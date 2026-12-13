import { type DesktopUi, fill } from "@omnie/localization";
import { useEffect, useRef, useState } from "react";
import { LINK } from "./page.tsx";

// Recoveries waiting for this organization's consent (ADR-0009 W3c), said on every place of the web build the portal serves, so an
// organization administrator learns of them without opening Indstillinger: a recovery waits 72 hours at most, and until email comes
// (COMP-001) nothing else tells them. Decided in Indstillinger → Generelt (views/portal-consents.tsx), where this isn't shown.
// Read when the app starts, when Indstillinger is left (a decision there changes it), and when the page is shown again after five
// minutes. A read that fails says nothing here: the panel in Indstillinger says it. The portal's client is loaded only when asked
// for, so the first screen carries none of it.

const AGAIN_MS = 5 * 60 * 1000;
/** A read that failed for one of these keeps what was shown: it says nothing of the recoveries. Any other answer (signed out, the role
 * gone) means none is this person's to decide. */
const PASSING: ReadonlySet<unknown> = new Set(["network", "rate-limited", "unexpected"]);

export function ConsentNotice({ t, inSettings, open }: { t: DesktopUi; inSettings: boolean; open: () => void }) {
  const [count, setCount] = useState(0);
  // Only the newest read counts: an older one answering later is dropped.
  const round = useRef(0);

  useEffect(() => {
    // In Indstillinger the panel shows them; on leaving, what was shown may have been decided there, so nothing is shown until
    // the read answers.
    if (inSettings) {
      round.current += 1;
      setCount(0);
      return;
    }
    let alive = true;
    let last = 0;
    const read = async () => {
      last = Date.now();
      const mine = ++round.current;
      try {
        const portal = await import("../lib/web/portal.ts");
        const session = await portal.portalSession();
        const found = session?.role === "organization-admin" ? (await portal.waitingRecoveries(session.orgId)).length : 0;
        if (alive && mine === round.current) setCount(found);
      } catch (error) {
        // The panel in Indstillinger says what went wrong.
        if (alive && mine === round.current && !PASSING.has(error)) setCount(0);
      }
    };
    void read();
    const shown = () => {
      if (document.visibilityState === "visible" && Date.now() - last >= AGAIN_MS) void read();
    };
    document.addEventListener("visibilitychange", shown);
    return () => {
      alive = false;
      document.removeEventListener("visibilitychange", shown);
    };
  }, [inSettings]);

  if (inSettings || count === 0) return null;
  return (
    <p className="banner warning consent-notice" role="status">
      {count === 1 ? t.portal.consentsWaitingOne : fill(t.portal.consentsWaiting, { count })}{" "}
      <button type="button" className={LINK} onClick={open}>
        {t.portal.consentsWaitingOpen}
      </button>
    </p>
  );
}
