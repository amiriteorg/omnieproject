import { type DesktopUi, fill, type Lang } from "@omnie/localization";
import { type FormEvent, useCallback, useEffect, useId, useRef, useState } from "react";
import { Button } from "../components/ui/button.tsx";
import { Input } from "../components/ui/input.tsx";
import { Switch } from "../components/ui/switch.tsx";
import {
  type ClientOrganization,
  clientOrganizations,
  inviteClientAdministrator,
  onboardClient,
  portalSession,
  signOut,
  switchOrganization,
} from "../lib/web/portal.ts";

// Kunder (the platform operator's page, in the web build the portal serves): a new client set up in one step, and every organization on
// the portal with counts only. The portal makes the organization, has Omnie Connect name it and issue its key (which it stores, never
// shown), and mails the first administrator's invitation; the client connects their own e-conomic from there. Shown only to an operator;
// the portal checks that, and a sign-in in the last five minutes for anything it makes, on every request.

const SIGN_IN: ReadonlySet<string> = new Set(["reauthentication-required", "signed-out"]);

interface Said {
  readonly ok: boolean;
  readonly text: string;
  readonly link?: string;
}

export function PortalClients({ t, lang }: { t: DesktopUi; lang: Lang }) {
  const [operator, setOperator] = useState(false);
  const [list, setList] = useState<ClientOrganization[] | null>(null);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [addMe, setAddMe] = useState(true);
  const [inviting, setInviting] = useState<string | null>(null);
  const [inviteEmail, setInviteEmail] = useState("");
  const [said, setSaid] = useState<Said | null>(null);
  const [signInAgain, setSignInAgain] = useState(false);
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  const round = useRef(0);
  const status = useRef<HTMLParagraphElement>(null);
  const ids = { name: useId(), email: useId(), emailHint: useId(), addMe: useId(), list: useId(), invite: useId() };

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
  const load = useCallback(async () => {
    const mine = ++round.current;
    try {
      const found = await clientOrganizations();
      if (alive.current && mine === round.current) setList(found);
    } catch (e) {
      if (alive.current && mine === round.current) failed(e);
    }
  }, [failed]);

  useEffect(() => {
    alive.current = true;
    void portalSession().then((s) => {
      if (!alive.current || !s?.operator) return;
      setOperator(true);
      void load();
    });
    return () => {
      alive.current = false;
    };
  }, [load]);

  if (!operator) return null;

  const act = (run: () => Promise<Said>) => {
    setBusy(true);
    setSaid(null);
    setSignInAgain(false);
    void run()
      .then((s) => {
        if (alive.current) setSaid(s);
      }, failed)
      .finally(() => {
        if (!alive.current) return;
        setBusy(false);
        status.current?.focus();
        void load();
      });
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const company = name.trim();
    const to = email.trim().toLowerCase();
    if (company === "" || (to === "" && !addMe)) {
      setSaid({ ok: false, text: words("invalid-organization") });
      status.current?.focus();
      return;
    }
    act(async () => {
      const done = await onboardClient({ name: company, adminEmail: to, addMe });
      setName("");
      setEmail("");
      const named = { name: done.name, email: to };
      const also = done.member && to !== "" ? ` ${t.clients.alsoMember}` : "";
      if (done.invitation === "sent") return { ok: true, text: fill(t.clients.createdMailed, named) + also };
      if (done.invitation === "failed") return { ok: false, text: fill(t.clients.createdMailFailed, named) + also };
      if (typeof done.invitation === "object") return { ok: true, text: fill(t.clients.createdLink, named), link: done.invitation.link };
      return { ok: true, text: `${fill(t.clients.createdForMe, named)} ${t.clients.alsoMember}` };
    });
  };

  const sendInvite = (event: FormEvent, org: ClientOrganization) => {
    event.preventDefault();
    const to = inviteEmail.trim().toLowerCase();
    if (to === "") return;
    act(async () => {
      const sent = await inviteClientAdministrator(org.id, to);
      setInviting(null);
      setInviteEmail("");
      return sent.mailed
        ? { ok: true, text: fill(t.clients.invitedMailed, { email: to, name: org.name }) }
        : { ok: true, text: fill(t.clients.invitedLink, { email: to }), link: sent.link };
    });
  };

  const open = (org: ClientOrganization) => {
    setBusy(true);
    void switchOrganization(org.id)
      // Everything on the page is the active organization's: it is loaded again for the new one.
      .then(() => window.location.assign("/"), failed)
      .finally(() => {
        if (alive.current) setBusy(false);
      });
  };

  const date = (iso: string) => new Intl.DateTimeFormat(lang === "da" ? "da-DK" : "en-GB", { dateStyle: "medium" }).format(new Date(iso));

  return (
    // Inside Indstillinger → Kunder, whose heading names it.
    <div className="portal-clients grid gap-4">
      <p className="m-0 text-ink-2">{t.clients.lead}</p>
      <form className="grid gap-3 rounded-[10px] border border-border p-4 max-[520px]:p-3" onSubmit={submit}>
        <div className="flex flex-wrap items-end gap-3">
          <label className="grid min-w-[14rem] flex-1 gap-1 text-[12.5px]" htmlFor={ids.name}>
            {t.clients.name}
            <Input
              id={ids.name}
              autoComplete="organization"
              required
              maxLength={100}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <label className="grid min-w-[14rem] flex-1 gap-1 text-[12.5px]" htmlFor={ids.email}>
            {t.clients.adminEmail}
            <Input
              id={ids.email}
              type="email"
              autoComplete="off"
              spellCheck={false}
              maxLength={320}
              aria-describedby={ids.emailHint}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </label>
        </div>
        <p id={ids.emailHint} className="m-0 text-[12.5px] text-ink-3">
          {t.clients.adminEmailHint}
        </p>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <label className="flex items-center gap-2 text-[13px]" htmlFor={ids.addMe}>
            <Switch id={ids.addMe} checked={addMe} onCheckedChange={setAddMe} />
            {t.clients.addMe}
          </label>
          <Button type="submit" disabled={busy}>
            {t.clients.create}
          </Button>
        </div>
        <p className="m-0 text-[12.5px] text-ink-3">{t.clients.keyNote}</p>
      </form>
      {/* Always there, so a screen reader hears what is put in it. */}
      <p ref={status} tabIndex={-1} className={said ? `banner m-0 ${said.ok ? "ok" : "warning"}` : "m-0"} role="status">
        {said?.text ?? ""}
      </p>
      {said?.link ? <Input readOnly aria-label={t.clients.adminEmail} value={said.link} onFocus={(e) => e.currentTarget.select()} /> : null}
      {signInAgain ? (
        <Button
          type="button"
          variant="outline"
          className="justify-self-start"
          onClick={() => {
            void signOut()
              .catch(() => undefined)
              .then(() => window.location.assign("/"));
          }}
        >
          {t.portal.signInAgain}
        </Button>
      ) : null}
      <h4 id={ids.list} className="m-0 font-medium text-[length:inherit]">
        {t.clients.listTitle}
      </h4>
      {list && list.length === 0 ? <p className="m-0 text-ink-3">{t.clients.none}</p> : null}
      {list && list.length > 0 ? (
        <ul className="m-0 grid list-none divide-y divide-border p-0" aria-labelledby={ids.list}>
          {list.map((org) => (
            <li key={org.id} className="client grid gap-2 py-3">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <span className="grid min-w-0 flex-1">
                  <span className="truncate font-medium">{org.name}</span>
                  <span className="text-[12.5px] text-ink-3">
                    {fill(t.clients.line, {
                      date: date(org.createdAt),
                      members: String(org.members),
                      admins: String(org.admins),
                      invitations: String(org.invitations),
                    })}
                  </span>
                  <span className="text-[12.5px] text-ink-3">
                    <span className={org.connect ? "text-ink-2" : "text-warn"}>
                      {org.connect ? t.clients.connectReady : t.clients.connectMissing}
                    </span>
                    {org.member ? ` · ${t.clients.member}` : ""}
                  </span>
                </span>
                {org.member ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    aria-label={fill(t.clients.openFor, { name: org.name })}
                    onClick={() => open(org)}
                  >
                    {t.clients.open}
                  </Button>
                ) : null}
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  aria-expanded={inviting === org.id}
                  aria-label={fill(t.clients.inviteAdminFor, { name: org.name })}
                  onClick={() => {
                    setInviting(inviting === org.id ? null : org.id);
                    setInviteEmail("");
                  }}
                >
                  {t.clients.inviteAdmin}
                </Button>
              </div>
              {inviting === org.id ? (
                <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => sendInvite(e, org)}>
                  <label className="grid min-w-[14rem] flex-1 gap-1 text-[12.5px]" htmlFor={ids.invite}>
                    {t.clients.adminEmail}
                    <Input
                      id={ids.invite}
                      type="email"
                      autoComplete="off"
                      spellCheck={false}
                      required
                      maxLength={320}
                      value={inviteEmail}
                      onChange={(e) => setInviteEmail(e.target.value)}
                    />
                  </label>
                  <Button type="submit" size="sm" disabled={busy}>
                    {t.clients.inviteSend}
                  </Button>
                  <Button type="button" size="sm" variant="ghost" onClick={() => setInviting(null)}>
                    {t.clients.inviteCancel}
                  </Button>
                </form>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
