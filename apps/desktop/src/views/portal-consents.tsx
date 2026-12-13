import { type DesktopUi, fill, type Lang } from "@omnie/localization";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "../components/ui/button.tsx";
import { decideRecovery, type PortalSession, portalSession, signOut, type WaitingRecovery, waitingRecoveries } from "../lib/web/portal.ts";

// Recoveries waiting for this organization's consent (ADR-0009 W3c, docs/plans/w3c-recovery-consent.md), for Indstillinger in the
// web build the portal serves: another organization has started a recovery for one of this organization's members, and it
// completes only once this organization's administrator consents. Shown only to an organization administrator, and only while one
// waits; the portal checks the role, a recent sign-in and everything else again on every request.

const SIGN_IN: ReadonlySet<string> = new Set(["reauthentication-required", "signed-out"]);

export function PortalConsents({ t, lang }: { t: DesktopUi; lang: Lang }) {
  const [session, setSession] = useState<PortalSession | null>(null);
  const [list, setList] = useState<WaitingRecovery[]>([]);
  const [said, setSaid] = useState<{ readonly ok: boolean; readonly text: string } | null>(null);
  const [signInAgain, setSignInAgain] = useState(false);
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);

  const words = useCallback(
    (code: string) => {
      const known: Readonly<Record<string, string>> = t.portal.errors;
      return Object.hasOwn(known, code) ? (known[code] ?? t.portal.errors.unexpected) : t.portal.errors.unexpected;
    },
    [t],
  );
  const load = useCallback(async (s: PortalSession) => {
    const found = await waitingRecoveries(s.orgId).catch(() => []);
    if (alive.current) setList(found);
  }, []);

  useEffect(() => {
    alive.current = true;
    void portalSession().then((s) => {
      if (!alive.current || !s || s.role !== "organization-admin") return;
      setSession(s);
      void load(s);
    });
    return () => {
      alive.current = false;
    };
  }, [load]);

  if (!session || (list.length === 0 && !said)) return null;
  const date = (iso: string) =>
    new Intl.DateTimeFormat(lang === "da" ? "da-DK" : "en-GB", { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));
  const decide = (r: WaitingRecovery, decision: "consent" | "refuse") => {
    if (decision === "refuse" && !window.confirm(fill(t.portal.consentRefuseConfirm, { name: r.person }))) return;
    setBusy(true);
    setSaid(null);
    setSignInAgain(false);
    void decideRecovery(session.orgId, r.id, decision)
      .then(
        () => setSaid({ ok: true, text: decision === "consent" ? t.portal.consentGiven : t.portal.consentRefused }),
        (e: unknown) => {
          const code = typeof e === "string" ? e : "unexpected";
          setSignInAgain(SIGN_IN.has(code));
          setSaid({ ok: false, text: words(code) });
        },
      )
      .finally(() => {
        if (!alive.current) return;
        setBusy(false);
        void load(session);
      });
  };

  return (
    <div className="portal-consents grid gap-2 border-border border-t pt-4">
      <p className="m-0 font-medium">{t.portal.consentsTitle}</p>
      <p className="m-0 text-[12.5px] text-ink-3">{t.portal.consentsLead}</p>
      {list.length > 0 ? (
        <ul className="m-0 grid list-none gap-2 p-0">
          {list.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-3">
              <span className="min-w-0 flex-1">
                {fill(t.portal.consentFor, { name: r.person, started: date(r.startedAt), expires: date(r.expiresAt) })}
              </span>
              <Button type="button" size="sm" disabled={busy} onClick={() => decide(r, "consent")}>
                {t.portal.consentGive}
              </Button>
              <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => decide(r, "refuse")}>
                {t.portal.consentRefuse}
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      {said ? (
        <p className={`banner m-0 ${said.ok ? "ok" : "warning"}`} role="status">
          {said.text}
        </p>
      ) : null}
      {signInAgain ? (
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
      ) : null}
    </div>
  );
}
