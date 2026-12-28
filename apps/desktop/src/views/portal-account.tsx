import { type DesktopUi, fill, type Lang } from "@omnie/localization";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { AboutButton, AboutText, useAbout } from "../components/panel.tsx";
import { Button } from "../components/ui/button.tsx";
import { errorText } from "../components.tsx";
import { askFirst } from "../lib/ask-first.ts";
import { api, errorCode } from "../lib/ipc.ts";
import {
  addPasskey,
  type Passkey,
  type PortalSession,
  passkeys,
  portalSession,
  removePasskey,
  signOut,
  signOutEverywhere,
} from "../lib/web/portal.ts";

/** Codes a clear is refused with before it touches anything (worker.ts run, scope.ts scopeOf). */
const BEFORE_CLEARING: ReadonlySet<string> = new Set(["signed-out", "network", "organization-changed", "not-in-web"]);
/** Refusals that a new sign-in answers: the portal wants one in the last five minutes, or the session is gone. */
const SIGN_IN: ReadonlySet<string> = new Set(["reauthentication-required", "signed-out"]);

interface Said {
  readonly ok: boolean;
  readonly text: string;
}

// The signed-in person's own account in the portal (ADR-0009 §3, W3b), for Indstillinger in the web build it serves: who is signed
// in; their passkeys, another one so a lost device doesn't lock them out, and removing one of a lost device; "Log ud", and "Log ud på
// alle enheder" for a lost or shared device.
// Both sign-outs offer to clear the person's own files in this browser first, as on a computer others use too. The files aren't
// encrypted (§3), and the page says so. The plain web build shows nothing.
export function PortalAccount({ t, lang }: { t: DesktopUi; lang: Lang }) {
  const [session, setSession] = useState<PortalSession | null>(null);
  const [clear, setClear] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [said, setSaid] = useState<Said | null>(null);
  /** Which part a new sign-in answers, so its button sits under that part's message. */
  const [signInAgain, setSignInAgain] = useState<"passkey" | "everywhere" | null>(null);
  /** The person's passkeys as last read; null until read, or when the read failed (`unread`). */
  const [keys, setKeys] = useState<readonly Passkey[] | null>(null);
  const [unread, setUnread] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [aboutKeys, aboutLeaving] = [useAbout(), useAbout()];
  const alive = useRef(true);
  const round = useRef(0);
  const status = useRef<HTMLParagraphElement>(null);
  const ids = { clear: useId(), clearing: useId(), passkeys: useId(), list: useId(), everywhere: useId() };
  /** Reads the passkeys again; only the newest read counts. A failed read keeps what was shown, and says so. */
  const load = useCallback(async () => {
    const mine = ++round.current;
    try {
      const found = await passkeys();
      if (alive.current && mine === round.current) {
        setKeys(found);
        setUnread(false);
      }
    } catch {
      if (alive.current && mine === round.current) setUnread(true);
    }
  }, []);
  useEffect(() => {
    alive.current = true;
    void portalSession().then((s) => {
      if (!alive.current) return;
      setSession(s);
      if (s) void load();
    });
    return () => {
      alive.current = false;
    };
  }, [load]);
  if (!session) return null;

  const date = (iso: string): string =>
    new Intl.DateTimeFormat(lang === "da" ? "da-DK" : "en-GB", { dateStyle: "medium" }).format(new Date(iso));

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
      void load();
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

  /** Removes one, after asking: the portal ends the person's other sessions with it, and this one stays. The list is read again either
   * way, so a passkey removed elsewhere meanwhile goes from it too. */
  const remove = async (key: Passkey, n: number) => {
    const named = { n: String(n), date: date(key.createdAt) };
    if (!(await askFirst({ text: fill(t.portal.passkeyRemoveConfirm, named), action: t.portal.passkeyRemove, cancel: t.portal.cancel })))
      return;
    setRemoving(true);
    setSaid(null);
    setSignInAgain(null);
    try {
      await removePasskey(key.id);
      if (alive.current) setSaid({ ok: true, text: t.portal.passkeyRemoved });
    } catch (e) {
      const code = typeof e === "string" ? e : "unexpected";
      if (alive.current) {
        setSignInAgain(SIGN_IN.has(code) ? "passkey" : null);
        setSaid({ ok: false, text: portalWords(code) });
      }
    } finally {
      if (alive.current) setRemoving(false);
      await load();
      // The button pressed may be gone with its row: the focus goes to what was said.
      status.current?.focus();
    }
  };

  /** "Log ud", or everywhere: the files first, while the session still says whose they are; then the session (or every session) ends,
   * and the portal's sign-in page shows. Files that couldn't be cleared stop the sign-out, so the person knows. A sign-out that fails is
   * said too, never passed over: on a computer others use, the person must know they are still signed in. */
  const leave = async (everywhere: boolean) => {
    if (
      everywhere &&
      !(await askFirst({ text: t.portal.signOutEverywhereConfirm, action: t.portal.signOutEverywhere, cancel: t.portal.cancel }))
    )
      return;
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
        <div className="flex items-center gap-1">
          <h4 id={ids.passkeys} className="m-0 font-medium text-[length:inherit]">
            {t.portal.passkeysTitle}
          </h4>
          <AboutButton about={aboutKeys} of={ids.passkeys} />
        </div>
        <AboutText about={aboutKeys}>
          <p>{t.portal.passkeysLead}</p>
        </AboutText>
        {keys && keys.length > 0 ? (
          <ul id={ids.list} className="passkeys m-0 grid list-none gap-2 p-0" aria-label={t.portal.passkeysList}>
            {keys.map((key, i) => {
              const named = { n: String(i + 1), date: date(key.createdAt) };
              return (
                <li key={key.id} className="passkey flex flex-wrap items-center justify-between gap-2">
                  <span className="grid">
                    <span>{fill(t.portal.passkeyName, named)}</span>
                    <span className="text-note text-ink-3">
                      {[
                        fill(t.portal.passkeyCreated, named),
                        key.lastUsedAt ? fill(t.portal.passkeyUsed, { date: date(key.lastUsedAt) }) : t.portal.passkeyUnused,
                        key.synced ? t.portal.passkeySynced : t.portal.passkeyOneDevice,
                      ].join(" · ")}
                    </span>
                  </span>
                  {keys.length > 1 ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={removing}
                      aria-label={fill(t.portal.passkeyRemoveFor, named)}
                      onClick={() => void remove(key, i + 1)}
                    >
                      {t.portal.passkeyRemove}
                    </Button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        ) : null}
        {keys && keys.length === 1 ? <p className="m-0 text-note text-warn">{t.portal.passkeyOnlyOne}</p> : null}
        {unread ? <p className="banner warning m-0">{t.portal.passkeysUnread}</p> : null}
        <Button type="button" variant="outline" className="justify-self-start" disabled={adding} onClick={() => void add()}>
          {t.portal.passkeyAdd}
        </Button>
        {/* Always there, so a screen reader hears what is put in it. */}
        <p ref={status} tabIndex={-1} className={said ? `banner m-0 ${said.ok ? "ok" : "warning"}` : "m-0"} role="status">
          {said?.text ?? ""}
        </p>
        {signInAgain === "passkey" ? signInButton : null}
      </section>

      <section className="grid gap-2">
        <div className="flex items-center gap-1">
          <label htmlFor={ids.clear} className="flex items-start gap-2 text-body">
            <input
              id={ids.clear}
              type="checkbox"
              className="mt-[3px]"
              checked={clear}
              onChange={(e) => setClear(e.currentTarget.checked)}
            />
            <span id={ids.clearing}>{t.portal.clearLabel}</span>
          </label>
          <AboutButton about={aboutLeaving} of={ids.clearing} />
        </div>
        {/* What is deleted is said as it is chosen. */}
        {clear ? <p className="m-0 text-note text-ink-2">{t.portal.clearHint}</p> : null}
        <AboutText about={aboutLeaving}>
          <p id={ids.everywhere}>{t.portal.signOutEverywhereHint}</p>
        </AboutText>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={() => void leave(false)}>
            {t.portal.signOut}
          </Button>
          <Button type="button" variant="outline" disabled={busy} aria-describedby={ids.everywhere} onClick={() => void leave(true)}>
            {t.portal.signOutEverywhere}
          </Button>
        </div>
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
