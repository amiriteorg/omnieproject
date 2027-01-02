import { type DesktopUi, fill, type Lang } from "@omnie/localization";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Button, buttonVariants } from "../components/ui/button.tsx";
import { Input } from "../components/ui/input.tsx";
import { Label } from "../components/ui/label.tsx";
import { askFirst } from "../lib/ask-first.ts";
import {
  type Connecting,
  connectingStatus,
  follower,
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

/** The token's state as the page knows it: still asking, couldn't tell, or what the portal said. */
type Known = { readonly kind: "loading" } | { readonly kind: "unknown" } | ({ readonly kind: "known" } & TokenState);

/** Codes after which the person has to sign in again before anything else works. */
const SIGN_IN: ReadonlySet<string> = new Set(["reauthentication-required", "signed-out"]);

export function PortalEconomic({
  t,
  lang,
  linked,
  reload,
}: {
  t: DesktopUi;
  lang: Lang;
  /** Whether the list was read through an e-conomic connection: the stored key alone isn't one. Null where it isn't known. */
  linked: boolean | null;
  reload: () => Promise<void>;
}) {
  const [session, setSession] = useState<PortalSession | null>(null);
  const [token, setToken] = useState<Known>({ kind: "loading" });
  // Whether the token field holds anything: the token itself stays in the field only, never in the page's state.
  const [typed, setTyped] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const [said, setSaid] = useState<{ readonly ok: boolean; readonly text: string } | null>(null);
  const [signInAgain, setSignInAgain] = useState(false);
  const [link, setLink] = useState<{ readonly id: string; readonly url: string } | null>(null);
  const [status, setStatus] = useState<Connecting | null>(null);
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  const tokenId = useId();

  const words = useCallback(
    (code: string) => {
      const known: Readonly<Record<string, string>> = t.portal.errors;
      return Object.hasOwn(known, code) ? (known[code] ?? t.portal.errors.unexpected) : t.portal.errors.unexpected;
    },
    [t],
  );
  const fail = useCallback(
    (code: unknown) => {
      const c = typeof code === "string" ? code : "unexpected";
      setSignInAgain(SIGN_IN.has(c));
      setSaid({ ok: false, text: words(c) });
    },
    [words],
  );

  const refresh = useCallback(async (s: PortalSession) => {
    const state = await tokenState(s.orgId).catch(() => null);
    if (alive.current) setToken(state ? { kind: "known", ...state } : { kind: "unknown" });
  }, []);

  // Following a connect session: until the portal decides it; an answer from before a newer start, or after a stop, is
  // dropped (portal.ts follower).
  const follow = useMemo(
    () =>
      follower({
        status: (id) => (session ? connectingStatus(id, session.orgId) : Promise.reject("unexpected")),
        schedule: (work, ms) => {
          const timer = setTimeout(work, ms);
          return () => clearTimeout(timer);
        },
        onStatus: (s) => {
          if (!alive.current) return;
          setStatus(s);
          if (s.status === "pending") return;
          setLink(null);
          if (s.status === "connected") void reload();
        },
        onError: (code) => {
          if (!alive.current) return;
          setLink(null);
          fail(code);
        },
      }),
    [session, reload, fail],
  );

  useEffect(() => {
    alive.current = true;
    void portalSession().then((s) => {
      if (!alive.current) return;
      setSession(s);
      if (s) void refresh(s);
    });
    return () => {
      alive.current = false;
    };
  }, [refresh]);
  // A follower made for an earlier session or page is stopped; so is the last one when the page closes.
  useEffect(() => () => follow.stop(), [follow]);
  // The token never outlives the page in its field.
  useEffect(() => {
    const input = field.current;
    return () => {
      if (input) input.value = "";
    };
  }, []);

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
  const connected = token.kind === "known" && token.connected;
  const connect = async () => {
    const started = await startConnecting(session.orgId);
    setLink(started);
    setStatus(null);
    follow.start(started.id);
  };
  const since =
    token.kind === "known" && token.since
      ? new Intl.DateTimeFormat(lang === "da" ? "da-DK" : "en-GB", { dateStyle: "long" }).format(new Date(token.since))
      : "";

  return (
    <div className="portal-economic grid gap-3">
      <p className="m-0" role="status">
        {token.kind === "loading"
          ? t.portal.reading
          : token.kind === "unknown"
            ? t.portal.unknown
            : connected
              ? fill(linked === false ? t.portal.keyOnly : t.portal.connectedSince, { org, date: since })
              : fill(t.portal.notConnected, { org })}
      </p>
      {!session.admin ? (
        <p className="m-0 text-ink-3">{t.portal.askAdmin}</p>
      ) : (
        <>
          <form
            className="grid max-w-md gap-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              const value = field.current?.value ?? "";
              void run(async () => {
                try {
                  await saveToken(session.orgId, value);
                } finally {
                  // Saved or not, the token leaves the field: it is pasted again rather than kept on the page.
                  if (field.current) field.current.value = "";
                  setTyped(false);
                }
                setSaid({ ok: true, text: t.portal.tokenSaved });
                await refresh(session);
                // The key is only the way to e-conomic: with none connected yet, the link to it comes at once.
                if (linked === false || !connected) await connect();
                await reload();
              });
            }}
          >
            <Label htmlFor={tokenId}>{t.portal.tokenLabel}</Label>
            <Input
              ref={field}
              id={tokenId}
              type="password"
              defaultValue=""
              autoComplete="off"
              spellCheck={false}
              placeholder="omnie-pt-…"
              onChange={(e) => setTyped(e.currentTarget.value.trim() !== "")}
            />
            <p className="m-0 text-note text-ink-3">{t.portal.tokenHint}</p>
            <Button
              type="submit"
              variant={connected || link ? "outline" : "default"}
              className="justify-self-start"
              disabled={busy || !typed}
            >
              {t.portal.tokenSave}
            </Button>
          </form>
          {connected ? (
            <div className="flex flex-wrap items-center gap-3">
              <Button
                type="button"
                disabled={busy || link !== null}
                variant={link ? "outline" : "default"}
                onClick={() => void run(connect)}
              >
                {t.portal.connect}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={async () => {
                  if (
                    !(await askFirst({
                      text: fill(t.portal.disconnectConfirm, { org }),
                      action: t.portal.disconnect,
                      cancel: t.portal.cancel,
                    }))
                  )
                    return;
                  // A link being followed is let go: without the token it can't connect anything.
                  follow.stop();
                  setLink(null);
                  setStatus(null);
                  void run(async () => {
                    await removeToken(session.orgId);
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
              <a className={`${buttonVariants()} justify-self-start`} href={link.url} target="_blank" rel="noopener noreferrer">
                {t.portal.openLink}
              </a>
              <span className="text-note text-ink-3">{t.portal.openHint}</span>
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
