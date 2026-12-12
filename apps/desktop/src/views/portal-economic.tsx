import { type DesktopUi, fill, type Lang } from "@omnie/localization";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Button } from "../components/ui/button.tsx";
import { Input } from "../components/ui/input.tsx";
import { Label } from "../components/ui/label.tsx";
import {
  type Connecting,
  connectingStatus,
  type PortalSession,
  portalSession,
  removeToken,
  saveToken,
  signOut,
  startConnecting,
  type TokenState,
  tokenState,
} from "../lib/web/portal.ts";

// e-conomic in the web build served by the portal (ADR-0009 W5b, slice 3), for Indstillinger: whether the organization
// is connected, and for an integration or organization administrator, the organization's Connect token (pasted once,
// never shown again), connecting e-conomic (Connect's page, opened by the person's own click on a link) and disconnecting.
// The portal checks the role and a recent sign-in again on every request; what is shown here only follows it. Shown only
// where the portal serves the page: the plain web build shows nothing.

const WAIT_MS = 3000;
/** How many times a pending link is asked about: about 20 minutes, longer than Connect keeps one open (15). The portal says
 * when it has expired; this page's clock is never asked, as it may be ahead of the portal's. */
const MAX_ASKS = 400;

export function PortalEconomic({ t, lang, reload }: { t: DesktopUi; lang: Lang; reload: () => Promise<void> }) {
  const [session, setSession] = useState<PortalSession | null>(null);
  const [token, setToken] = useState<TokenState | null>(null);
  const [value, setValue] = useState("");
  const [said, setSaid] = useState<{ readonly ok: boolean; readonly text: string } | null>(null);
  const [signInAgain, setSignInAgain] = useState(false);
  const [link, setLink] = useState<{ readonly id: string; readonly url: string } | null>(null);
  const [status, setStatus] = useState<Connecting | null>(null);
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tokenId = useId();

  const refresh = useCallback(async (s: PortalSession) => {
    const state = await tokenState(s.orgId).catch(() => null);
    if (alive.current) setToken(state);
  }, []);

  useEffect(() => {
    alive.current = true;
    void portalSession().then((s) => {
      if (!alive.current) return;
      setSession(s);
      if (s) void refresh(s);
    });
    return () => {
      alive.current = false;
      if (timer.current) clearTimeout(timer.current);
    };
  }, [refresh]);

  const fail = useCallback(
    (code: unknown) => {
      const c = typeof code === "string" ? code : "unexpected";
      const words: Readonly<Record<string, string>> = t.portal.errors;
      setSignInAgain(c === "reauthentication-required" || c === "signed-out");
      setSaid({ ok: false, text: Object.hasOwn(words, c) ? (words[c] ?? t.portal.errors.unexpected) : t.portal.errors.unexpected });
    },
    [t],
  );

  // Asks whether the person has approved, every few seconds, until the portal says it is decided or expired. Asked for
  // longer than a link lives, it is said to have expired, never left without a word.
  const follow = useCallback(
    (id: string, left: number = MAX_ASKS) => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        connectingStatus(id).then(
          (s) => {
            if (!alive.current) return;
            if (s.status === "pending" && left > 1) {
              setStatus(s);
              follow(id, left - 1);
              return;
            }
            setStatus(s.status === "pending" ? { ...s, status: "expired" } : s);
            setLink(null);
            if (s.status === "connected") void reload();
          },
          (e: unknown) => {
            if (alive.current) fail(e);
          },
        );
      }, WAIT_MS);
    },
    [reload, fail],
  );

  if (!session) return null;
  const org = session.orgName;
  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setSaid(null);
    setSignInAgain(false);
    try {
      await work();
    } catch (e) {
      fail(e);
    } finally {
      if (alive.current) setBusy(false);
    }
  };
  const since = token?.since
    ? new Intl.DateTimeFormat(lang === "da" ? "da-DK" : "en-GB", { dateStyle: "long" }).format(new Date(token.since))
    : "";

  return (
    <div className="portal-economic grid gap-3">
      <p className="m-0" role="status">
        {token?.connected ? fill(t.portal.connectedSince, { org, date: since }) : fill(t.portal.notConnected, { org })}
      </p>
      {!session.admin ? (
        <p className="m-0 text-ink-3">{t.portal.askAdmin}</p>
      ) : (
        <>
          <form
            className="grid max-w-md gap-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                await saveToken(session.orgId, value);
                setValue("");
                setSaid({ ok: true, text: t.portal.tokenSaved });
                await refresh(session);
              });
            }}
          >
            <Label htmlFor={tokenId}>{t.portal.tokenLabel}</Label>
            <Input
              id={tokenId}
              type="password"
              value={value}
              autoComplete="off"
              spellCheck={false}
              placeholder="omnie-pt-…"
              onChange={(e) => setValue(e.target.value)}
            />
            <p className="m-0 text-[12.5px] text-ink-3">{t.portal.tokenHint}</p>
            <Button
              type="submit"
              variant={token?.connected ? "outline" : "default"}
              className="justify-self-start"
              disabled={busy || !value.trim()}
            >
              {t.portal.tokenSave}
            </Button>
          </form>
          {token?.connected ? (
            <div className="flex flex-wrap items-center gap-3">
              <Button
                type="button"
                disabled={busy || link !== null}
                onClick={() =>
                  void run(async () => {
                    const started = await startConnecting();
                    setLink(started);
                    setStatus(null);
                    follow(started.id);
                  })
                }
              >
                {t.portal.connect}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => {
                  if (!window.confirm(fill(t.portal.disconnectConfirm, { org }))) return;
                  void run(async () => {
                    await removeToken(session.orgId);
                    setLink(null);
                    setSaid({ ok: true, text: t.portal.disconnected });
                    await refresh(session);
                    await reload();
                  });
                }}
              >
                {t.portal.disconnect}
              </Button>
            </div>
          ) : null}
          {link ? (
            <p className="m-0 grid gap-1">
              {/* The person's own click opens Connect's page: never a pop-up, and the link is kept nowhere but here. */}
              <a className="font-medium underline" href={link.url} target="_blank" rel="noopener noreferrer">
                {t.portal.openLink}
              </a>
              <span className="text-[12.5px] text-ink-3">{t.portal.openHint}</span>
            </p>
          ) : null}
          {status && status.status !== "pending" ? (
            <p className={`banner m-0 ${status.status === "connected" ? "ok" : "warning"}`} role="status">
              {t.portal[status.status]}
            </p>
          ) : link ? (
            <p className="m-0 text-ink-3" role="status">
              {t.portal.pending}
            </p>
          ) : null}
        </>
      )}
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
