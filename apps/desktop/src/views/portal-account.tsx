import { type DesktopUi, fill } from "@omnie/localization";
import { useEffect, useId, useState } from "react";
import { Button } from "../components/ui/button.tsx";
import { errorText } from "../components.tsx";
import { api, errorCode } from "../lib/ipc.ts";
import { type PortalSession, portalSession, signOut } from "../lib/web/portal.ts";

/** Codes a clear is refused with before it touches anything (worker.ts run, scope.ts scopeOf). */
const BEFORE_CLEARING: ReadonlySet<string> = new Set(["signed-out", "network", "organization-changed", "not-in-web"]);

// Signing out of the portal (ADR-0009 §3, W3b), for Indstillinger in the web build it serves: who is signed in, and "Log ud",
// which offers to clear the person's own files in this browser first, as on a computer others use too. The files aren't
// encrypted (§3), and the page says so. The plain web build shows nothing.
export function PortalAccount({ t }: { t: DesktopUi }) {
  const [session, setSession] = useState<PortalSession | null>(null);
  const [clear, setClear] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const clearId = useId();
  useEffect(() => {
    let alive = true;
    void portalSession().then((s) => {
      if (alive) setSession(s);
    });
    return () => {
      alive = false;
    };
  }, []);
  if (!session) return null;
  return (
    <div className="portal-account grid gap-2 border-border border-t pt-4">
      <p className="m-0">{fill(t.portal.signedInTo, { org: session.orgName })}</p>
      <label htmlFor={clearId} className="flex items-start gap-2 text-[13.5px]">
        <input id={clearId} type="checkbox" className="mt-[3px]" checked={clear} onChange={(e) => setClear(e.currentTarget.checked)} />
        <span>{t.portal.clearLabel}</span>
      </label>
      <p className="m-0 text-[12.5px] text-ink-3">{t.portal.clearHint}</p>
      <Button
        type="button"
        variant="outline"
        className="justify-self-start"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          setError(null);
          // The files first, while the session still says whose they are; then the session ends, and the portal's sign-in
          // page shows. Files that couldn't be cleared stop the sign-out, so the person knows. A sign-out that fails is said
          // too, never passed over: on a computer others use, the person must know they are still signed in. (Signed out
          // already is what was wanted.)
          void (async () => {
            try {
              if (clear) await api.webClearOwn();
            } catch (e) {
              // Refused before anything was cleared (signed out meanwhile, the portal out of reach, someone else signed in):
              // those say so themselves. Anything else may have left files behind.
              const code = errorCode(e);
              // "network" has its words among the portal's own errors, not the app's.
              setError(
                code === "network" ? t.portal.errors.network : BEFORE_CLEARING.has(code) ? errorText(t, code) : t.portal.clearFailed,
              );
              setBusy(false);
              return;
            }
            try {
              await signOut();
            } catch (e) {
              if (e !== "signed-out") {
                setError(clear ? t.portal.signOutFailedCleared : t.portal.signOutFailed);
                setBusy(false);
                return;
              }
            }
            window.location.assign("/");
          })();
        }}
      >
        {t.portal.signOut}
      </Button>
      {error ? (
        <p className="banner warning m-0" role="status">
          {error}
        </p>
      ) : null}
    </div>
  );
}
