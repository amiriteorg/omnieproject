import { type DesktopUi, fill, type Lang } from "@omnie/localization";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "../components/ui/button.tsx";
import { askFirst } from "../lib/ask-first.ts";
import { decideRecovery, type PortalSession, portalSession, signOut, type WaitingRecovery, waitingRecoveries } from "../lib/web/portal.ts";

// Recoveries waiting for this organization's consent (ADR-0009 W3c, docs/plans/w3c-recovery-consent.md), for Indstillinger in the
// web build the portal serves: another organization has started a recovery for one of this organization's members, and it
// completes only once this organization's administrator consents. Shown only to an organization administrator, and only while one
// waits (or a decision was just made); the portal checks the role, a recent sign-in and everything else again on every request.

const SIGN_IN: ReadonlySet<string> = new Set(["reauthentication-required", "signed-out"]);

export function PortalConsents({ t, lang }: { t: DesktopUi; lang: Lang }) {
  const [session, setSession] = useState<PortalSession | null>(null);
  const [list, setList] = useState<WaitingRecovery[]>([]);
  const [said, setSaid] = useState<{ readonly ok: boolean; readonly text: string } | null>(null);
  const [signInAgain, setSignInAgain] = useState(false);
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  // Only the newest load counts: an older one answering later is dropped.
  const round = useRef(0);
  const status = useRef<HTMLParagraphElement>(null);

  const words = useCallback(
    (code: string) => {
      const known: Readonly<Record<string, string>> = t.portal.errors;
      return Object.hasOwn(known, code) ? (known[code] ?? t.portal.errors.unexpected) : t.portal.errors.unexpected;
    },
    [t],
  );
  /** Reads the list again. A failed read keeps what was shown, and says so. */
  const load = useCallback(
    async (s: PortalSession) => {
      const mine = ++round.current;
      try {
        const found = await waitingRecoveries(s.orgId);
        if (alive.current && mine === round.current) setList(found);
      } catch (e) {
        if (alive.current && mine === round.current) setSaid({ ok: false, text: words(typeof e === "string" ? e : "unexpected") });
      }
    },
    [words],
  );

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
  const decide = async (r: WaitingRecovery, decision: "consent" | "refuse") => {
    // Both decisions are asked first: a consent lets the recovery take the person's passkeys, a refusal stops it for good.
    const ask = decision === "consent" ? t.portal.consentGiveConfirm : t.portal.consentRefuseConfirm;
    if (
      !(await askFirst({
        text: fill(ask, { name: r.person }),
        action: decision === "consent" ? t.portal.consentGive : t.portal.consentRefuse,
        cancel: t.portal.cancel,
      }))
    )
      return;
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
        // The pressed button may be gone with its row: the outcome takes the focus instead.
        status.current?.focus();
        void load(session);
      });
  };

  return (
    <section className="portal-consents grid gap-2 border-border border-t pt-4" aria-labelledby="portal-consents-title">
      <h3 id="portal-consents-title" className="m-0 font-medium text-[length:inherit]">
        {t.portal.consentsTitle}
      </h3>
      {list.length > 0 ? (
        <>
          <p className="m-0 text-note text-ink-3">{t.portal.consentsLead}</p>
          <ul className="m-0 grid list-none gap-2 p-0">
            {list.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-3">
                <span className="min-w-0 flex-1">
                  {fill(t.portal.consentFor, { name: r.person, started: date(r.startedAt), expires: date(r.expiresAt) })}
                </span>
                <Button
                  type="button"
                  size="sm"
                  disabled={busy}
                  aria-label={fill(t.portal.consentGiveFor, { name: r.person })}
                  onClick={() => void decide(r, "consent")}
                >
                  {t.portal.consentGive}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  aria-label={fill(t.portal.consentRefuseFor, { name: r.person })}
                  onClick={() => void decide(r, "refuse")}
                >
                  {t.portal.consentRefuse}
                </Button>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {/* Always there, so a screen reader hears what is put in it. */}
      <p ref={status} tabIndex={-1} className={said ? `banner m-0 ${said.ok ? "ok" : "warning"}` : "m-0"} role="status">
        {said?.text ?? ""}
      </p>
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
    </section>
  );
}
