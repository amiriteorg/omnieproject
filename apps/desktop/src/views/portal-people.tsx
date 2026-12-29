import { type DesktopUi, fill, type Lang } from "@omnie/localization";
import { type FormEvent, useCallback, useEffect, useId, useRef, useState } from "react";
import { MoreMenu } from "../components/more-menu.tsx";
import { Button } from "../components/ui/button.tsx";
import { Input } from "../components/ui/input.tsx";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../components/ui/select.tsx";
import { askFirst } from "../lib/ask-first.ts";
import { ownRoleAsked } from "../lib/guide.ts";
import { heldRole } from "../lib/held.ts";
import { capabilities } from "../lib/ipc.ts";
import {
  changeRole,
  HELD_ROLES,
  type HeldRole,
  invite,
  type Member,
  members,
  type PendingInvitation,
  type PortalRole,
  type PortalSession,
  pendingInvitations,
  portalSession,
  ROLES,
  recover,
  removeMember,
  resendInvitation,
  type Sent,
  signOut,
  suspendMember,
  withdrawInvitation,
} from "../lib/web/portal.ts";

// The organization's people (ADR-0009 W7), for Indstillinger → Brugere in the web build the portal serves: inviting by email, the members, a
// role changed, a suspension (and lifting it), a new passkey for one who lost theirs, and removing one. Shown only to an organization
// administrator. The portal checks the role, a recent sign-in (inviting, recovering and changing a role need one in the last five
// minutes), the two-administrator rule and everything else again on every request, and mails the links itself: the page never sees
// one, unless the portal is a local one without mail.

const SIGN_IN: ReadonlySet<string> = new Set(["reauthentication-required", "signed-out"]);

/** The portal, or in the demo its own answers (lib/demo/portal.ts), which send nothing. */
const portal: typeof fetch = capabilities.demo
  ? async (input, init) => (await import("../lib/demo/portal.ts")).demoFetch(String(input), init ?? {})
  : (input, init) => fetch(input, init);

/** The addresses in the field: pasted from a list in Excel or a mail, they come apart by lines, tabs, commas or semicolons. */
const addresses = (text: string): string[] => [
  ...new Map(
    text
      .split(/[\s,;]+/)
      .filter(Boolean)
      .map((a) => [a.toLowerCase(), a]),
  ).values(),
];

interface Said {
  readonly ok: boolean;
  readonly text: string;
  /** A link to pass on by hand, on a local portal without mail. */
  readonly link?: string;
}

export function PortalPeople({ t, lang }: { t: DesktopUi; lang: Lang }) {
  const [session, setSession] = useState<PortalSession | null>(null);
  const [list, setList] = useState<Member[]>([]);
  const [pending, setPending] = useState<PendingInvitation[]>([]);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<PortalRole>("project-manager");
  const [said, setSaid] = useState<Said | null>(null);
  const [signInAgain, setSignInAgain] = useState(false);
  const [busy, setBusy] = useState(false);
  /** One's own role, opened for who came here to choose it (Kom i gang, and a page their role can't open). */
  const [ownOpen, setOwnOpen] = useState(false);
  const sent = useRef(false);
  const alive = useRef(true);
  const round = useRef(0);
  const status = useRef<HTMLParagraphElement>(null);
  const ids = { email: useId(), role: useId(), members: useId(), pending: useId() };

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
  /** Reads the members and the open invitations again; only the newest read counts. A failed read keeps what was shown, and says so. */
  const load = useCallback(
    async (s: PortalSession) => {
      const mine = ++round.current;
      try {
        const [found, open] = await Promise.all([members(s.orgId, portal), pendingInvitations(s.orgId, portal)]);
        if (alive.current && mine === round.current) {
          setList(found);
          if (ownRoleAsked()) {
            sent.current = true;
            setOwnOpen(true);
          }
          setPending(open);
        }
      } catch (e) {
        if (alive.current && mine === round.current) failed(e);
      }
    },
    [failed],
  );

  useEffect(() => {
    alive.current = true;
    void portalSession(portal).then((s) => {
      if (!alive.current || !s || s.role !== "organization-admin") return;
      setSession(s);
      void load(s);
    });
    return () => {
      alive.current = false;
    };
  }, [load]);

  if (!session) return null;
  const org = session.orgName;
  const me = session.userId;
  /** "Administrator + Ledelse", for who holds both. */
  const roleName = (held: string) =>
    held
      .split("+")
      .map((r) => t.portal.roles[r as PortalRole])
      .join(" + ");

  /** Runs one action: busy while it runs, its outcome in the status line (which takes the focus), and the list read again. */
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
        void load(session);
      });
  };
  const outcome = (sent: Sent, mailed: string, byHand: string, to: string): Said =>
    sent.mailed ? { ok: true, text: fill(mailed, { email: to }) } : { ok: true, text: fill(byHand, { email: to }), link: sent.link };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const to = addresses(email);
    if (to.length === 0) return;
    act(async () => {
      let last: Said | null = null;
      // One after another, as the portal counts them. Where one is refused, it and those after it stay in the field to try again.
      for (const [at, one] of to.entries()) {
        try {
          last = outcome(await invite(session.orgId, one, role, portal), t.portal.invited, t.portal.invitedLink, one.toLowerCase());
        } catch (e) {
          setEmail(to.slice(at).join(", "));
          if (to.length === 1) throw e;
          const code = typeof e === "string" ? e : "unexpected";
          setSignInAgain(SIGN_IN.has(code));
          return { ok: false, text: fill(t.portal.invitedSome, { sent: at, all: to.length, email: one, why: words(code) }) };
        }
        // A link to pass on by hand is shown one at a time: the rest wait in the field.
        if (last.link && at < to.length - 1) {
          setEmail(to.slice(at + 1).join(", "));
          return last;
        }
      }
      setEmail("");
      return to.length > 1 || !last ? { ok: true, text: fill(t.portal.invitedAll, { count: to.length }) } : last;
    });
  };
  const newPasskey = async (m: Member) => {
    if (!(await askFirst({ text: fill(t.portal.recoverConfirm, { name: m.name }), action: t.portal.recoverSend, cancel: t.portal.cancel })))
      return;
    act(async () => outcome(await recover(session.orgId, m.email, portal), t.portal.recovered, t.portal.recoveredLink, m.email));
  };
  const date = (iso: string) =>
    new Intl.DateTimeFormat(lang === "da" ? "da-DK" : "en-GB", { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));
  const again = (p: PendingInvitation) =>
    act(async () => outcome(await resendInvitation(session.orgId, p.id, portal), t.portal.resent, t.portal.resentLink, p.email));
  const withdraw = async (p: PendingInvitation) => {
    if (!(await askFirst({ text: fill(t.portal.withdrawConfirm, { email: p.email }), action: t.portal.withdraw, cancel: t.portal.cancel })))
      return;
    act(async () => {
      await withdrawInvitation(session.orgId, p.id, portal);
      return { ok: true, text: fill(t.portal.withdrawn, { email: p.email }) };
    });
  };
  const giveRole = async (m: Member, next: HeldRole) => {
    if (next === heldRole(m)) return;
    const named = { name: m.name, role: roleName(next), org };
    // Declined, nothing is sent; the menu shows the role the member has, which is still the list's.
    if (!(await askFirst({ text: fill(t.portal.roleConfirm, named), action: t.portal.roleGive, cancel: t.portal.cancel }))) return;
    act(async () => {
      await changeRole(session.orgId, m.id, next, portal);
      // One's own: what the app offers is by the role, so it is opened again with the new one.
      if (m.id === me) {
        // Come here for it, they go back to what is next: Kom i gang, on Projekter.
        if (sent.current) window.location.hash = "#/projekter";
        window.location.reload();
      }
      return { ok: true, text: fill(t.portal.roleChanged, named) };
    });
  };
  const suspend = async (m: Member) => {
    if (
      !(await askFirst({ text: fill(t.portal.suspendConfirm, { name: m.name, org }), action: t.portal.suspend, cancel: t.portal.cancel }))
    )
      return;
    act(async () => {
      await suspendMember(session.orgId, m.id, true, portal);
      return { ok: true, text: fill(t.portal.suspendedSaid, { name: m.name, org }) };
    });
  };
  const unsuspend = (m: Member) =>
    act(async () => {
      await suspendMember(session.orgId, m.id, false, portal);
      return { ok: true, text: fill(t.portal.unsuspended, { name: m.name, org }) };
    });
  const remove = async (m: Member) => {
    if (!(await askFirst({ text: fill(t.portal.removeConfirm, { name: m.name, org }), action: t.portal.remove, cancel: t.portal.cancel })))
      return;
    act(async () => {
      await removeMember(session.orgId, m.id, portal);
      return { ok: true, text: fill(t.portal.removed, { name: m.name, org }) };
    });
  };

  return (
    // Inside Indstillinger → Brugere, whose heading names it.
    <div className="portal-people grid gap-3">
      <form className="flex flex-wrap items-end gap-2" onSubmit={submit}>
        <label className="grid min-w-[14rem] flex-1 gap-1 text-note" htmlFor={ids.email}>
          {t.portal.inviteEmail}
          <Input
            id={ids.email}
            type="email"
            multiple
            autoComplete="off"
            spellCheck={false}
            required
            maxLength={4000}
            placeholder={t.portal.invitePlaceholder}
            value={email}
            onChange={(e) => setEmail(e.target.value.replaceAll(";", ","))}
            onPaste={(e) => {
              const pasted = addresses(e.clipboardData.getData("text"));
              if (pasted.length < 2) return;
              // A column of addresses would else run together in the one line.
              e.preventDefault();
              setEmail([...addresses(email), ...pasted].join(", "));
            }}
          />
        </label>
        <div className="grid gap-1 text-note">
          <label htmlFor={ids.role}>{t.portal.inviteRole}</label>
          <Select value={role} onValueChange={(v) => setRole(v as PortalRole)}>
            <SelectTrigger id={ids.role} className="min-w-[12rem]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {ROLES.map((r) => (
                <SelectItem key={r} value={r}>
                  {t.portal.roles[r]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <Button type="submit" disabled={busy}>
          {t.portal.inviteSend}
        </Button>
      </form>
      <p className="role-says m-0 text-note text-ink-2" aria-live="polite">
        {t.portal.roleSays[role]}
      </p>
      {/* Always there, so a screen reader hears what is put in it. */}
      <p ref={status} tabIndex={-1} className={said ? `banner m-0 ${said.ok ? "ok" : "warning"}` : "m-0"} role="status">
        {said?.text ?? ""}
      </p>
      {said?.link ? <Input readOnly aria-label={t.portal.inviteEmail} value={said.link} onFocus={(e) => e.currentTarget.select()} /> : null}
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
      {pending.length > 0 ? (
        <>
          <h4 id={ids.pending} className="m-0 font-medium text-[length:inherit]">
            {t.portal.pendingTitle}
          </h4>
          <ul className="m-0 grid list-none gap-2 p-0" aria-labelledby={ids.pending}>
            {pending.map((p) => (
              <li key={p.id} className="pending flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="grid min-w-52 flex-1 basis-full sm:basis-0">
                  <span className="truncate">{p.email}</span>
                  <span className="truncate text-note text-ink-3">
                    {fill(t.portal.pendingLine, {
                      role: t.portal.roles[p.role],
                      invited: date(p.invitedAt),
                      expires: date(p.expiresAt),
                    })}
                  </span>
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  aria-label={fill(t.portal.resendFor, { email: p.email })}
                  onClick={() => again(p)}
                >
                  {t.portal.resend}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  aria-label={fill(t.portal.withdrawFor, { email: p.email })}
                  onClick={() => void withdraw(p)}
                >
                  {t.portal.withdraw}
                </Button>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {list.length > 0 ? (
        <>
          <h4 id={ids.members} className="m-0 font-medium text-[length:inherit]">
            {t.portal.membersTitle}
          </h4>
          <ul className="m-0 grid list-none gap-2 p-0" aria-labelledby={ids.members}>
            {list.map((m) => (
              <li key={m.id} className="member flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="grid min-w-52 flex-1 basis-full sm:basis-0">
                  <span className="truncate">
                    {m.name}
                    {m.id === me ? ` (${t.portal.memberYou})` : ""}
                  </span>
                  <span className="truncate text-note text-ink-3">
                    {m.suspended ? <span className="font-medium text-warn">{t.portal.memberSuspended} · </span> : null}
                    {m.email}
                  </span>
                </span>
                {/* One's own role as an administrator stays; only the office role beside it is one's own to choose. */}
                <Select
                  value={heldRole(m)}
                  disabled={busy || (capabilities.demo && m.id === me)}
                  onValueChange={(v) => void giveRole(m, v as HeldRole)}
                  {...(m.id === me ? { open: ownOpen, onOpenChange: setOwnOpen } : {})}
                >
                  <SelectTrigger
                    className="w-60 max-w-full flex-1 sm:flex-none"
                    size="sm"
                    aria-label={fill(t.portal.roleFor, { name: m.name })}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {HELD_ROLES.filter((r) => m.id !== me || r.startsWith("organization-admin")).map((r) => (
                      <SelectItem key={r} value={r}>
                        {roleName(r)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {m.id === me ? (
                  // The others' menu button's room, so the roles stand under each other.
                  <span aria-hidden="true" className="w-8 pointer-coarse:w-11" />
                ) : (
                  <MoreMenu
                    label={fill(t.portal.memberMore, { name: m.name })}
                    actions={[
                      { icon: "passkey", label: t.portal.recover, run: () => void newPasskey(m), disabled: busy },
                      m.suspended
                        ? { icon: "undo", label: t.portal.unsuspend, run: () => unsuspend(m), disabled: busy }
                        : { icon: "closed", label: t.portal.suspend, run: () => void suspend(m), disabled: busy },
                      {
                        icon: "remove",
                        label: fill(t.portal.removeFor, { name: m.name, org }),
                        run: () => void remove(m),
                        disabled: busy,
                        apart: true,
                      },
                    ]}
                  />
                )}
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </div>
  );
}
