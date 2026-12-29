import { type DesktopUi, fill, type Lang } from "@omnie/localization";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Row } from "../components/setting-row.tsx";
import { Button } from "../components/ui/button.tsx";
import { Switch } from "../components/ui/switch.tsx";
import { askFirst } from "../lib/ask-first.ts";
import { type PortalAgent, type PortalAgents, portalAgents, removeAgent, setAgentConsent, signOut } from "../lib/web/portal.ts";

// Indstillinger › Agenter (module 10a, ADR-0011), in the web build the portal serves: the organization's consent to agents, which an
// administrator turns on and off (off ends every agent in it); the address an agent is given; and the agents the person has allowed
// (an administrator: every one in the organization), each with when it was allowed and last used, and Fjern. An agent's name is what
// it calls itself, shown as written and never as verified. The portal checks the role, a recent sign-in and the rest on every request.

const SIGN_IN: ReadonlySet<string> = new Set(["reauthentication-required", "signed-out"]);

export function PortalAgentsSettings({ t, lang }: { t: DesktopUi; lang: Lang }) {
  const a = t.portalAgents;
  const [data, setData] = useState<PortalAgents | null>(null);
  const [said, setSaid] = useState<{ readonly ok: boolean; readonly text: string } | null>(null);
  const [signInAgain, setSignInAgain] = useState(false);
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  const status = useRef<HTMLParagraphElement>(null);
  const ids = { consent: useId(), list: useId(), address: useId() };
  const address = `${window.location.origin}/mcp`;

  const words = useCallback(
    (code: string) => {
      const known: Readonly<Record<string, string>> = t.portal.errors;
      return Object.hasOwn(known, code) ? (known[code] ?? t.portal.errors.unexpected) : t.portal.errors.unexpected;
    },
    [t],
  );
  const failed = useCallback(
    (e: unknown) => {
      const code = typeof e === "string" ? e : "unexpected";
      setSignInAgain(SIGN_IN.has(code));
      setSaid({ ok: false, text: words(code) });
    },
    [words],
  );
  const load = useCallback(() => {
    void portalAgents().then(
      (d) => {
        if (alive.current) setData(d);
      },
      (e: unknown) => {
        if (alive.current) failed(e);
      },
    );
  }, [failed]);

  useEffect(() => {
    alive.current = true;
    load();
    return () => {
      alive.current = false;
    };
  }, [load]);

  /** One change at a time; the outcome is said, and takes the focus (the pressed button may be gone with its row). */
  const act = (run: () => Promise<PortalAgents>, ok: string) => {
    setBusy(true);
    setSaid(null);
    setSignInAgain(false);
    void run()
      .then(
        (d) => {
          if (!alive.current) return;
          setData(d);
          setSaid({ ok: true, text: ok });
        },
        (e: unknown) => {
          if (!alive.current) return;
          failed(e);
          // One gone already: the list is read again, as the words say.
          if (e === "agent-gone") load();
        },
      )
      .finally(() => {
        if (!alive.current) return;
        setBusy(false);
        status.current?.focus();
      });
  };

  const date = (iso: string) =>
    new Intl.DateTimeFormat(lang === "da" ? "da-DK" : "en-GB", { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));
  const turn = async (on: boolean) => {
    if (!on && !(await askFirst({ text: a.offConfirm, action: a.turnOff, cancel: t.portal.cancel }))) return;
    act(() => setAgentConsent(on), on ? a.turnedOn : a.turnedOff);
  };
  const remove = async (agent: PortalAgent) => {
    if (!(await askFirst({ text: fill(a.removeConfirm, { name: agent.name }), action: a.remove, cancel: t.portal.cancel }))) return;
    act(() => removeAgent(agent.id), fill(a.removed, { name: agent.name }));
  };
  const copy = () => {
    void navigator.clipboard.writeText(address).then(
      () => setSaid({ ok: true, text: a.copied }),
      () => setSaid({ ok: false, text: t.portal.errors.unexpected }),
    );
  };

  const consent = data?.consent ?? null;
  const consentHint = consent
    ? consent.by
      ? fill(a.onBy, { name: consent.by, date: date(consent.at) })
      : fill(a.onAt, { date: date(consent.at) })
    : a.offHint;

  return (
    <div className="portal-agents grid">
      {data === null ? null : data.administrator ? (
        <Row label={a.organization} hint={consentHint} htmlFor={ids.consent}>
          <Switch id={ids.consent} checked={consent !== null} disabled={busy} onCheckedChange={turn} />
        </Row>
      ) : (
        <Row label={a.organization}>
          <span className="text-body text-ink-2">{consent ? a.on : a.offAsk}</span>
        </Row>
      )}
      {consent ? (
        <Row label={a.address} hint={a.addressHint}>
          <span className="flex items-center gap-2">
            <code
              id={ids.address}
              className="min-w-0 rounded-[8px] [overflow-wrap:anywhere] border border-border px-2 py-1 font-mono text-note text-ink"
            >
              {address}
            </code>
            {/* Where the browser has no clipboard (an insecure context), the address is there to select. */}
            {typeof navigator.clipboard?.writeText === "function" ? (
              <Button type="button" variant="outline" size="sm" aria-describedby={ids.address} onClick={copy}>
                {a.copy}
              </Button>
            ) : null}
          </span>
        </Row>
      ) : null}
      {data === null ? null : (
        <section className="grid gap-2 border-border border-t pt-4" aria-labelledby={ids.list}>
          <h3 id={ids.list} className="m-0 font-medium text-[length:inherit]">
            {data.administrator ? a.all : a.mine}
          </h3>
          {data.agents.length === 0 ? (
            <p className="m-0 text-body text-ink-3">{a.none}</p>
          ) : (
            <ul className="agents m-0 grid list-none gap-2 p-0">
              {data.agents.map((agent) => (
                <li key={agent.id} className="agent flex flex-wrap items-center justify-between gap-2">
                  <span className="grid min-w-0">
                    <span className="[overflow-wrap:anywhere]">{agent.name}</span>
                    <span className="text-note text-ink-3">
                      {[
                        ...(agent.mine ? [] : [fill(a.givenBy, { person: agent.person.name })]),
                        fill(a.allowed, { date: date(agent.createdAt) }),
                        // The portal marks a grant used when it is made (the agent fetched its tokens then): the same moment
                        // again would say nothing new.
                        ...(agent.lastUsedAt === null
                          ? [a.unused]
                          : agent.lastUsedAt === agent.createdAt
                            ? []
                            : [fill(a.used, { date: date(agent.lastUsedAt) })]),
                      ].join(" · ")}
                    </span>
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={busy}
                    aria-label={fill(a.removeFor, { name: agent.name })}
                    onClick={() => void remove(agent)}
                  >
                    {a.remove}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      {/* Always there, so a screen reader hears what is put in it. */}
      <p ref={status} tabIndex={-1} className={said ? `banner mt-3 mb-0 ${said.ok ? "ok" : "warning"}` : "m-0"} role="status">
        {said?.text ?? ""}
      </p>
      {signInAgain ? (
        <Button
          type="button"
          variant="outline"
          className="mt-2 justify-self-start"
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
