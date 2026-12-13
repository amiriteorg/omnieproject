// The sign-in page's script (ADR-0009 decision 4): one file, loaded from 'self', no inline script. It starts a passkey ceremony
// with @simplewebauthn/browser, or a Microsoft sign-in (W4: the Worker answers Microsoft's address, and the page goes there), and
// talks to the Worker's own /api/ routes. Every sentence exists in Danish (the default) and English.
import { startAuthentication, startRegistration } from "@simplewebauthn/browser";

const TEXT = {
  da: {
    "signin.title": "Log ind",
    "signin.lead": "Brug din adgangsnøgle for at komme ind i Omnie Project.",
    "signin.button": "Log ind med adgangsnøgle",
    "signin.note": "Har du ikke en adgangsnøgle endnu, skal du bruge det invitationslink, din administrator har givet dig.",
    "signin.microsoft": "Log ind med Microsoft",
    "link.title": "Forbind med Microsoft",
    "link.lead": "Din organisation bruger Microsoft til at logge ind. Forbind din Microsoft-konto én gang for at komme ind.",
    "link.button": "Forbind til {org}",
    "link.signout": "Log ud",
    "link.reauth": "Log ind med din adgangsnøgle igen først, og forbind så inden for 5 minutter.",
    "link.already": "Din Microsoft-konto er allerede forbundet. Log ind med Microsoft.",
    "invite.microsoft": "Fortsæt med Microsoft",
    "invite.microsoft_required": "{org} bruger Microsoft til at logge ind. Skriv dit navn, og fortsæt med din Microsoft-konto.",
    "outcome.signin_failed": "Det lykkedes ikke at logge ind med Microsoft. Prøv igen, eller brug din adgangsnøgle.",
    "outcome.signin_limited": "For mange forsøg. Vent lidt, og prøv igen.",
    "outcome.link_failed": "Din Microsoft-konto blev ikke forbundet. Brug kontoen fra din organisation, og prøv igen.",
    "outcome.invite_failed":
      "Det lykkedes ikke at fortsætte med Microsoft. Åbn invitationslinket igen, og brug kontoen fra organisationen.",
    "invite.title": "Opret din adgangsnøgle",
    "invite.lead": "Din administrator har inviteret dig. Skriv dit navn, og opret en adgangsnøgle på denne enhed.",
    "invite.name": "Dit navn",
    "invite.button": "Opret adgangsnøgle",
    "error.signin_failed": "Det lykkedes ikke at logge ind. Prøv igen.",
    "error.too_many_attempts": "For mange forsøg. Vent {seconds} sekunder, og prøv igen.",
    "error.invitation_unavailable":
      "Invitationen kan ikke bruges. Den kan være udløbet eller allerede brugt. Bed din administrator om en ny.",
    "error.registration_failed": "Adgangsnøglen kunne ikke oprettes. Prøv igen.",
    "error.cancelled": "Afbrudt. Prøv igen, når du er klar.",
    "error.unsupported": "Denne browser kan ikke bruge adgangsnøgler.",
    "error.reauthentication_required": "Log ind igen for at fortsætte.",
    "error.generic": "Noget gik galt. Prøv igen.",
    "error.operator_recovery": "Kontoen kan ikke gendannes herfra. Kontakt Omnie, så hjælper vi dig.",
    "error.not_configured": "Login med Microsoft er ikke slået til.",
    "error.display_name_required": "Skriv dit navn først.",
  },
  en: {
    "signin.title": "Sign in",
    "signin.lead": "Use your passkey to get into Omnie Project.",
    "signin.button": "Sign in with a passkey",
    "signin.note": "If you don't have a passkey yet, use the invitation link your administrator gave you.",
    "signin.microsoft": "Sign in with Microsoft",
    "link.title": "Connect with Microsoft",
    "link.lead": "Your organization signs in with Microsoft. Connect your Microsoft account once to get in.",
    "link.button": "Connect to {org}",
    "link.signout": "Sign out",
    "link.reauth": "Sign in with your passkey again first, then connect within 5 minutes.",
    "link.already": "Your Microsoft account is connected already. Sign in with Microsoft.",
    "invite.microsoft": "Continue with Microsoft",
    "invite.microsoft_required": "{org} signs in with Microsoft. Enter your name and continue with your Microsoft account.",
    "outcome.signin_failed": "Signing in with Microsoft didn't work. Try again, or use your passkey.",
    "outcome.signin_limited": "Too many attempts. Wait a little, then try again.",
    "outcome.link_failed": "Your Microsoft account wasn't connected. Use your organization's account and try again.",
    "outcome.invite_failed": "Continuing with Microsoft didn't work. Open the invitation link again and use the organization's account.",
    "invite.title": "Create your passkey",
    "invite.lead": "Your administrator has invited you. Enter your name and create a passkey on this device.",
    "invite.name": "Your name",
    "invite.button": "Create passkey",
    "error.signin_failed": "Signing in didn't work. Try again.",
    "error.too_many_attempts": "Too many attempts. Wait {seconds} seconds, then try again.",
    "error.invitation_unavailable":
      "The invitation can't be used. It may have expired or been used already. Ask your administrator for a new one.",
    "error.registration_failed": "The passkey couldn't be created. Try again.",
    "error.cancelled": "Cancelled. Try again when you're ready.",
    "error.unsupported": "This browser can't use passkeys.",
    "error.reauthentication_required": "Sign in again to continue.",
    "error.generic": "Something went wrong. Try again.",
    "error.operator_recovery": "The account can't be recovered from here. Contact Omnie, and we'll help you.",
    "error.not_configured": "Signing in with Microsoft isn't turned on.",
    "error.display_name_required": "Enter your name first.",
  },
} as const;

type Key = keyof (typeof TEXT)["da"];
const lang: "da" | "en" = navigator.language.toLowerCase().startsWith("en") ? "en" : "da";
// Replaced by function, so a "$&" in an organization's name is shown as written.
const t = (key: Key, seconds?: number, org?: string): string =>
  TEXT[lang][key].replace("{seconds}", () => String(seconds ?? "")).replace("{org}", () => org ?? "");

document.documentElement.lang = lang;
for (const el of document.querySelectorAll<HTMLElement>("[data-i18n]")) el.textContent = t(el.dataset.i18n as Key);

const message = document.getElementById("message");
const say = (text: string): void => {
  if (!message) return;
  message.textContent = text;
  message.hidden = false;
};

interface ApiError {
  error?: string;
  retryAfter?: number;
}

async function post(path: string, body: unknown): Promise<{ ok: boolean; status: number; data: Record<string, unknown> & ApiError }> {
  const response = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    credentials: "same-origin",
  });
  const data = (await response.json().catch(() => ({}))) as Record<string, unknown> & ApiError;
  return { ok: response.ok, status: response.status, data };
}

function explain(data: ApiError, fallback: Key): string {
  if (data.error === "too_many_attempts") return t("error.too_many_attempts", data.retryAfter ?? 1);
  if (data.error === "invitation_unavailable") return t("error.invitation_unavailable");
  if (data.error === "registration_failed") return t("error.registration_failed");
  if (data.error === "signin_failed") return t("error.signin_failed");
  if (data.error === "reauthentication_required") return t("error.reauthentication_required");
  if (data.error === "operator_recovery") return t("error.operator_recovery");
  if (data.error === "not_configured") return t("error.not_configured");
  if (data.error === "display_name_required") return t("error.display_name_required");
  return t(fallback);
}

const cancelled = (error: unknown): boolean => error instanceof Error && error.name === "NotAllowedError";

async function signIn(button: HTMLButtonElement): Promise<void> {
  button.disabled = true;
  if (message) message.hidden = true;
  try {
    const start = await post("/api/auth/options", {});
    if (!start.ok) return say(explain(start.data, "error.generic"));
    const response = await startAuthentication({ optionsJSON: start.data.options as never });
    const done = await post("/api/auth/verify", { response });
    if (!done.ok) return say(explain(done.data, "error.signin_failed"));
    location.replace("/");
  } catch (error) {
    say(cancelled(error) ? t("error.cancelled") : t("error.generic"));
  } finally {
    button.disabled = false;
  }
}

async function accept(
  form: HTMLFormElement,
  button: HTMLButtonElement,
  token: string,
  onMicrosoft: (organization: string) => void,
): Promise<void> {
  button.disabled = true;
  if (message) message.hidden = true;
  try {
    const name = (form.elements.namedItem("display-name") as HTMLInputElement).value;
    const start = await post("/api/invitations/accept/options", { token, displayName: name });
    // An organization that signs in with Microsoft (or a recovery of a person linked with it): the page offers Microsoft instead.
    if (start.status === 409 && start.data.error === "microsoft_required") return onMicrosoft(String(start.data.organization ?? ""));
    if (!start.ok) return say(explain(start.data, "error.generic"));
    const response = await startRegistration({ optionsJSON: start.data.options as never });
    const done = await post("/api/invitations/accept/verify", { token, response });
    if (!done.ok) return say(explain(done.data, "error.registration_failed"));
    location.replace("/");
  } catch (error) {
    say(cancelled(error) ? t("error.cancelled") : t("error.generic"));
  } finally {
    button.disabled = false;
  }
}

/** Set once the page is on its way to Microsoft, or while a Microsoft request is out: a second press or Enter sends nothing more. */
let busy = false;

/** Goes to Microsoft's page, at the address the Worker answered (always Microsoft's own login origin). False if it isn't one. */
function toMicrosoft(url: unknown): boolean {
  if (typeof url === "string" && url.startsWith("https://login.microsoftonline.com/")) {
    location.assign(url);
    return true;
  }
  say(t("error.generic"));
  return false;
}

/** Runs one Microsoft request at a time. The button stays disabled once the page is leaving for Microsoft. */
async function once(button: HTMLButtonElement, request: () => Promise<boolean>): Promise<void> {
  if (busy) return;
  busy = true;
  button.disabled = true;
  if (message) message.hidden = true;
  let leaving = false;
  try {
    leaving = await request();
  } catch {
    say(t("error.generic"));
  } finally {
    if (!leaving) {
      busy = false;
      button.disabled = false;
    }
  }
}

function microsoftSignIn(button: HTMLButtonElement): Promise<void> {
  return once(button, async () => {
    const start = await post("/api/auth/microsoft/start", {});
    if (!start.ok) {
      say(explain(start.data, "error.generic"));
      return false;
    }
    return toMicrosoft(start.data.url);
  });
}

function microsoftAccept(form: HTMLFormElement, button: HTMLButtonElement, token: string): Promise<void> {
  return once(button, async () => {
    const name = (form.elements.namedItem("display-name") as HTMLInputElement).value;
    const start = await post("/api/invitations/accept/microsoft/start", { token, displayName: name });
    if (!start.ok) {
      say(explain(start.data, "error.generic"));
      return false;
    }
    return toMicrosoft(start.data.url);
  });
}

/** The outcome a Microsoft return sent the person back with (`search`, read before anything changes the address), said in words.
 * True if there was one. */
function sayOutcome(search: string): boolean {
  const query = new URLSearchParams(search);
  const keys: [string, string, Key][] = [
    ["signin", "failed", "outcome.signin_failed"],
    ["signin", "limited", "outcome.signin_limited"],
    ["link", "failed", "outcome.link_failed"],
    ["microsoft", "failed", "outcome.invite_failed"],
  ];
  const found = keys.find(([name, value]) => query.get(name) === value);
  if (found) say(t(found[2]));
  return found !== undefined;
}

/** A person signed in who must link with Microsoft before any organization admits them: one button per organization waiting, in
 * place of the sign-in buttons. */
async function offerLink(): Promise<void> {
  const session = await fetch("/api/session", { credentials: "same-origin", cache: "no-store" }).catch(() => null);
  if (!session?.ok) return;
  const data = (await session.json().catch(() => ({}))) as { linkRequired?: { id: string; name: string }[] };
  const pending = Array.isArray(data.linkRequired) ? data.linkRequired : [];
  const section = document.getElementById("link");
  const list = document.getElementById("link-list");
  if (pending.length === 0 || !section || !list) return;
  for (const org of pending) {
    const item = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = t("link.button", undefined, org.name);
    button.addEventListener("click", () => {
      void once(button, async () => {
        const start = await post("/api/auth/microsoft/link/start", { organizationId: org.id });
        if (start.ok) return toMicrosoft(start.data.url);
        if (start.data.error === "reauthentication_required") say(t("link.reauth"));
        else if (start.data.error === "already_linked") say(t("link.already"));
        else say(explain(start.data, "error.generic"));
        return false;
      });
    });
    item.append(button);
    list.append(item);
  }
  for (const id of ["signin-button", "microsoft-button", "signin-lead", "signin-note"]) {
    const el = document.getElementById(id);
    if (el) el.hidden = true;
  }
  section.hidden = false;
  document.getElementById("signout-button")?.addEventListener("click", () => {
    void post("/api/session/signout", {}).finally(() => location.replace("/"));
  });
}

/** Whether the Worker offers Microsoft here (its registration is given). */
async function microsoftOffered(): Promise<boolean> {
  const answer = await fetch("/api/auth/methods", { credentials: "same-origin", cache: "no-store" }).catch(() => null);
  const data = answer?.ok ? ((await answer.json().catch(() => ({}))) as { microsoft?: unknown }) : {};
  return data.microsoft === true;
}

// The query a Microsoft return came back with, read before anything changes the address, then taken out of it.
const search = location.search;

if (document.body.dataset.mode === "invite") {
  // The token is in the fragment, which is never sent to a server. It is read once and taken out of the address and the history.
  const token = decodeURIComponent(location.hash.slice(1));
  history.replaceState(null, "", location.pathname);
  const form = document.getElementById("invite-form") as HTMLFormElement | null;
  const button = document.getElementById("register-button") as HTMLButtonElement | null;
  const microsoft = document.getElementById("invite-microsoft") as HTMLButtonElement | null;
  if (!form || !button || !microsoft) throw new Error("invite page without its form");
  const outcome = sayOutcome(search);
  if (!outcome && !window.PublicKeyCredential) say(t("error.unsupported"));
  if (!outcome && !token) say(t("error.invitation_unavailable"));
  // An organization that signs in with Microsoft (or a recovery of a person linked with it) answers so to the passkey path: the page
  // then offers Microsoft in its place. Both buttons submit the form, so the name is checked either way.
  let useMicrosoft = false;
  const offerMicrosoft = (organization: string) => {
    useMicrosoft = true;
    button.hidden = true;
    microsoft.hidden = false;
    microsoft.focus();
    say(t("invite.microsoft_required", undefined, organization));
  };
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!token) return;
    if (useMicrosoft) void microsoftAccept(form, microsoft, token);
    else void accept(form, button, token, offerMicrosoft);
  });
} else {
  const button = document.getElementById("signin-button") as HTMLButtonElement | null;
  const microsoft = document.getElementById("microsoft-button") as HTMLButtonElement | null;
  if (!button || !microsoft) throw new Error("sign-in page without its buttons");
  const outcome = sayOutcome(search);
  if (search) history.replaceState(null, "", location.pathname);
  if (!outcome && !window.PublicKeyCredential) say(t("error.unsupported"));
  button.addEventListener("click", () => void signIn(button));
  microsoft.addEventListener("click", () => void microsoftSignIn(microsoft));
  void microsoftOffered().then((offered) => {
    microsoft.hidden = !offered;
  });
  void offerLink();
}
