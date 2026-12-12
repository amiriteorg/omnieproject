// The sign-in page's script (ADR-0009 decision 4): one file, loaded from 'self', no inline script. It starts a passkey ceremony
// with @simplewebauthn/browser and talks to the Worker's own /api/ routes. Every sentence exists in Danish (the default) and English.
import { startAuthentication, startRegistration } from "@simplewebauthn/browser";

const TEXT = {
  da: {
    "signin.title": "Log ind",
    "signin.lead": "Brug din adgangsnøgle for at komme ind i Omnie Project.",
    "signin.button": "Log ind med adgangsnøgle",
    "signin.note": "Har du ikke en adgangsnøgle endnu, skal du bruge det invitationslink, din administrator har givet dig.",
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
  },
  en: {
    "signin.title": "Sign in",
    "signin.lead": "Use your passkey to get into Omnie Project.",
    "signin.button": "Sign in with a passkey",
    "signin.note": "If you don't have a passkey yet, use the invitation link your administrator gave you.",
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
  },
} as const;

type Key = keyof (typeof TEXT)["da"];
const lang: "da" | "en" = navigator.language.toLowerCase().startsWith("en") ? "en" : "da";
const t = (key: Key, seconds?: number): string => TEXT[lang][key].replace("{seconds}", String(seconds ?? ""));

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

async function accept(form: HTMLFormElement, button: HTMLButtonElement, token: string): Promise<void> {
  button.disabled = true;
  if (message) message.hidden = true;
  try {
    const name = (form.elements.namedItem("display-name") as HTMLInputElement).value;
    const start = await post("/api/invitations/accept/options", { token, displayName: name });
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

if (document.body.dataset.mode === "invite") {
  // The token is in the fragment, which is never sent to a server. It is read once and taken out of the address and the history.
  const token = decodeURIComponent(location.hash.slice(1));
  history.replaceState(null, "", location.pathname);
  const form = document.getElementById("invite-form") as HTMLFormElement | null;
  const button = document.getElementById("register-button") as HTMLButtonElement | null;
  if (!form || !button) throw new Error("invite page without its form");
  if (!window.PublicKeyCredential) say(t("error.unsupported"));
  if (!token) say(t("error.invitation_unavailable"));
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (token) void accept(form, button, token);
  });
} else {
  const button = document.getElementById("signin-button") as HTMLButtonElement | null;
  if (!button) throw new Error("sign-in page without its button");
  if (!window.PublicKeyCredential) say(t("error.unsupported"));
  button.addEventListener("click", () => void signIn(button));
}
