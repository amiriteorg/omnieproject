import { type DesktopUi, fill } from "@omnie/localization";
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "../components/ui/button.tsx";
import { errorText } from "../components.tsx";
import { api, errorCode } from "../lib/ipc.ts";
import { addPasskey, type PortalSession, portalSession, signOut, signOutEverywhere } from "../lib/web/portal.ts";

/** Codes a clear is refused with before it touches anything (worker.ts run, scope.ts scopeOf). */
const BEFORE_CLEARING: ReadonlySet<string> = new Set(["signed-out", "network", "organization-changed", "not-in-web"]);
/** Refusals that a new sign-in answers: the portal wants one in the last five minutes, or the session is gone. */
const SIGN_IN: ReadonlySet<string> = new Set(["reauthentication-required", "signed-out"]);

interface Said {
  readonly ok: boolean;
  readonly text: string;
}

// The signed-in person's own account in the portal (ADR-0009 §3, W3b), for Indstillinger in the web build it serves: who is signed
// in; another passkey, so a lost device doesn't lock them out; "Log ud", and "Log ud på alle enheder" for a lost or shared device.
// Both sign-outs offer to clear the person's own files in this browser first, as on a computer others use too. The files aren't
// encrypted (§3), and the page says so. The plain web build shows nothing.
export function PortalAccount({ t }: { t: DesktopUi }) {
  const [session, setSession] = useState<PortalSession | null>(null);
  const [clear, setClear] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [said, setSaid] = useState<Said | null>(null);
  /** Which part a new sign-in answers, so its button sits under that part's message. */
  const [signInAgain, setSignInAgain] = useState<"passkey" | "everywhere" | null>(null);
  const alive = useRef(true);
  const ids = { clear: useId(), passkeys: useId(), everywhere: useId() };
  useEffect(() => {
    alive.current = true;
    void portalSession().then((s) => {
      if (alive.current) setSession(s);
    });
    return () => {
      alive.current = false;
    };
  }, []);
  if (!session) return null;

  const portalWords = (code: string): string => {
    const known: Readonly<Record<string, string>> = t.portal.errors;
    return Object.hasOwn(known, code) ? (known[code] ?? t.portal.errors.unexpected) : t.portal.errors.unexpected;
  };

  const add = async () => {
    setAdding(true);
    setSaid(null);
    setSignInAgain(null);
    try {
      await addPasskey();
      if (alive.current) setSaid({ ok: true, text: t.portal.passkeyAdded });
    } catch (e) {
      const code = typeof e === "string" ? e : "unexpected";
      if (alive.current) {
        setSignInAgain(SIGN_IN.has(code) ? "passkey" : null);
        setSaid({ ok: false, text: portalWords(code) });
      }
    } finally {
      if (alive.current) setAdding(false);
    }
  };

  /** "Log ud", or everywhere: the files first, while the session still says whose they are; then the session (or every session) ends,
   * and the portal's sign-in page shows. Files that couldn't be cleared stop the sign-out, so the person knows. A sign-out that fails is
   * said too, never passed over: on a computer others use, the person must know they are still signed in. */
  const leave = async (everywhere: boolean) => {
    if (everywhere && !window.confirm(t.portal.signOutEverywhereConfirm)) return;
    setBusy(true);
    setError(null);
    setSignInAgain(null);
    try {
      if (clear) await api.webClearOwn();
    } catch (e) {
      // Refused before anything was cleared (signed out meanwhile, the portal out of reach, someone else signed in): those say so
      // themselves. Anything else may have left files behind.
      const code = errorCode(e);
      // "network" has its words among the portal's own errors, not the app's.
      setError(code === "network" ? t.portal.errors.network : BEFORE_CLEARING.has(code) ? errorText(t, code) : t.portal.clearFailed);
      setBusy(false);
      return;
    }
    try {
      await (everywhere ? signOutEverywhere() : signOut());
    } catch (e) {
      // Signed out already is what "Log ud" wanted. For "everywhere" it means this browser's session was gone, so nothing ended the
      // others: the person signs in again and asks again.
      if (e === "signed-out" && everywhere) {
        setError(t.portal.signOutEverywhereSignedOut);
        setSignInAgain("everywhere");
        setBusy(false);
        return;
      }
      if (e !== "signed-out") {
        setError(clear ? t.portal.signOutFailedCleared : t.portal.signOutFailed);
        setBusy(false);
        return;
      }
    }
    window.location.assign("/");
  };

  const signInButton = (
    <Button
      type="button"
      variant="outline"
      className="justify-self-start"
      onClick={() => {
        // Signed out, the portal shows its sign-in page, which asks for the passkey again.
        void signOut()
          .catch(() => undefined)
          .then(() => window.location.assign("/"));
      }}
    >
      {t.portal.signInAgain}
    </Button>
  );

  return (
    <div className="portal-account grid gap-4 border-border border-t pt-4">
      <p className="m-0">{fill(t.portal.signedInTo, { org: session.orgName })}</p>

      <section className="grid gap-2" aria-labelledby={ids.passkeys}>
        <h4 id={ids.passkeys} className="m-0 font-medium text-[length:inherit]">
          {t.portal.passkeysTitle}
        </h4>
        <p className="m-0 text-[12.5px] text-ink-3">{t.portal.passkeysLead}</p>
        <Button type="button" variant="outline" className="justify-self-start" disabled={adding} onClick={() => void add()}>
          {t.portal.passkeyAdd}
        </Button>
        {/* Always there, so a screen reader hears what is put in it. */}
        <p className={said ? `banner m-0 ${said.ok ? "ok" : "warning"}` : "m-0"} role="status">
          {said?.text ?? ""}
        </p>
        {signInAgain === "passkey" ? signInButton : null}
      </section>

      <section className="grid gap-2">
        <label htmlFor={ids.clear} className="flex items-start gap-2 text-[13.5px]">
          <input id={ids.clear} type="checkbox" className="mt-[3px]" checked={clear} onChange={(e) => setClear(e.currentTarget.checked)} />
          <span>{t.portal.clearLabel}</span>
        </label>
        <p className="m-0 text-[12.5px] text-ink-3">{t.portal.clearHint}</p>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={() => void leave(false)}>
            {t.portal.signOut}
          </Button>
          <Button type="button" variant="outline" disabled={busy} aria-describedby={ids.everywhere} onClick={() => void leave(true)}>
            {t.portal.signOutEverywhere}
          </Button>
        </div>
        <p id={ids.everywhere} className="m-0 text-[12.5px] text-ink-3">
          {t.portal.signOutEverywhereHint}
        </p>
        {error ? (
          <p className="banner warning m-0" role="status">
            {error}
          </p>
        ) : null}
        {signInAgain === "everywhere" ? signInButton : null}
      </section>
    </div>
  );
}
