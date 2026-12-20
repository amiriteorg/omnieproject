import type { Role } from "./constants.ts";
import type { Env } from "./env.ts";

// How invitation and recovery links reach people (ADR-0009 W7 blocker 1, COMP-001). The email provider is Cloudflare Email Sending, a
// `send_email` binding (MAIL), chosen by the owner on 2026-12-18 so that no processor is added beyond Cloudflare.
//
// - MAIL bound: a link goes only to its target address, by email, and never in the API response.
// - MAIL unbound, on a local portal (https://localhost, RP ID localhost, as wrangler dev and the tests run it): the link is the answer,
//   as W3 had it, for the administrator to pass on. Passkeys made there can't be used on any other host.
// - MAIL unbound anywhere else: nothing is created. The answer is 503 email_unavailable.
//
// The mails are plain text, Danish first and English below: the portal doesn't know the reader's language. Names and organization names
// are cut to one line, so nothing written by a person can add a header or reshape the mail.

export type Delivery = "email" | "response";

/** How links reach people here, or null if they can't (a deployed portal without MAIL). */
export function delivery(env: Env): Delivery | null {
  if (env.MAIL && env.MAIL_FROM) return "email";
  return isLocal(env) ? "response" : null;
}

function isLocal(env: Env): boolean {
  try {
    const origin = new URL(env.PORTAL_ORIGIN);
    return env.RP_ID === "localhost" && origin.protocol === "https:" && origin.hostname === "localhost";
  } catch {
    return false;
  }
}

export interface Mail {
  subject: string;
  text: string;
}

const oneLine = (text: string): string =>
  [...text]
    .map((c) => (c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127 ? " " : c))
    .join("")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 100);

const ROLE_NAMES: Record<Role, { da: string; en: string }> = {
  "organization-admin": { da: "administrator", en: "administrator" },
  management: { da: "ledelse", en: "management" },
  finance: { da: "økonomi", en: "finance" },
  "project-manager": { da: "projektleder", en: "project manager" },
  sales: { da: "salg", en: "sales" },
  auditor: { da: "revisor", en: "auditor" },
  "integration-admin": { da: "integrationsadministrator", en: "integration administrator" },
  fitter: { da: "montør", en: "fitter" },
};

const SIGNATURE = "Omnie Project\n";

export function invitationMail(input: { organization: string; inviter: string | null; role: Role; link: string }): Mail {
  const org = oneLine(input.organization);
  const inviter = input.inviter ? oneLine(input.inviter) : null;
  const role = ROLE_NAMES[input.role];
  return {
    subject: `Invitation til ${org} i Omnie Project`,
    text: [
      "Hej",
      "",
      inviter
        ? `${inviter} har inviteret dig til ${org} i Omnie Project, som ${role.da}.`
        : `Du er inviteret til ${org} i Omnie Project, som ${role.da}.`,
      "",
      "Åbn linket, skriv dit navn, og opret en adgangsnøgle på din computer eller telefon. Der er ingen adgangskode.",
      "Linket virker én gang og udløber om 72 timer.",
      "",
      input.link,
      "",
      "Har du ikke ventet denne invitation, kan du se bort fra den.",
      "",
      "---",
      "",
      "Hello",
      "",
      inviter
        ? `${inviter} has invited you to ${org} in Omnie Project, as ${role.en}.`
        : `You're invited to ${org} in Omnie Project, as ${role.en}.`,
      "",
      "Open the link, enter your name and create a passkey on your computer or phone. There is no password.",
      "The link works once and expires in 72 hours.",
      "",
      input.link,
      "",
      "If you weren't expecting this invitation, you can ignore it.",
      "",
      SIGNATURE,
    ].join("\n"),
  };
}

export function recoveryMail(input: { organization: string; link: string }): Mail {
  const org = oneLine(input.organization);
  return {
    subject: `Ny adgangsnøgle til Omnie Project (${org})`,
    text: [
      "Hej",
      "",
      `En administrator i ${org} har givet dig mulighed for at oprette en ny adgangsnøgle til Omnie Project.`,
      "Når du opretter den, bliver alle dine tidligere adgangsnøgler slettet, og du bliver logget ud alle steder.",
      "Linket virker én gang og udløber om 72 timer.",
      "",
      input.link,
      "",
      "Har du ikke bedt om det, så tal med din administrator.",
      "",
      "---",
      "",
      "Hello",
      "",
      `An administrator in ${org} has let you create a new passkey for Omnie Project.`,
      "Creating it deletes every passkey you had and signs you out everywhere.",
      "The link works once and expires in 72 hours.",
      "",
      input.link,
      "",
      "If you didn't ask for this, talk to your administrator.",
      "",
      SIGNATURE,
    ].join("\n"),
  };
}

/** To the person's address after a recovery completed: every earlier passkey and session is gone (W7 blocker 2). */
export function recoveredMail(input: { origin: string }): Mail {
  return {
    subject: "Din adgang til Omnie Project er gendannet",
    text: [
      "Hej",
      "",
      "Der er netop oprettet en ny adgangsnøgle til din konto i Omnie Project. Alle dine tidligere adgangsnøgler er slettet, og du er logget ud alle steder.",
      "",
      "Var det ikke dig, så kontakt din administrator med det samme.",
      "",
      input.origin,
      "",
      "---",
      "",
      "Hello",
      "",
      "A new passkey was just created for your Omnie Project account. Every earlier passkey was deleted, and you were signed out everywhere.",
      "",
      "If this wasn't you, contact your administrator at once.",
      "",
      input.origin,
      "",
      SIGNATURE,
    ].join("\n"),
  };
}

/** To the administrators of a person's other organizations: a recovery waits for their decision (W3c, W7 blocker 3). The organization that
 * started it isn't named, as the page doesn't name it. */
export function consentMail(input: { organization: string; person: string; origin: string }): Mail {
  const org = oneLine(input.organization);
  const person = oneLine(input.person);
  return {
    subject: `En gendannelse venter på jeres svar (${org})`,
    text: [
      "Hej",
      "",
      `${person}, der er med i ${org}, skal have en ny adgangsnøgle. Det sletter personens adgangsnøgler i alle organisationer, så det sker først, når en administrator i hver af dem har sagt ja.`,
      "",
      "Log ind, og svar under Brugere:",
      input.origin,
      "",
      "---",
      "",
      "Hello",
      "",
      `${person}, a member of ${org}, needs a new passkey. That deletes the person's passkeys in every organization, so it happens only once an administrator of each has said yes.`,
      "",
      "Sign in, and answer under People:",
      input.origin,
      "",
      SIGNATURE,
    ].join("\n"),
  };
}

/** Sends one mail. Never throws, and never says why it failed: the error could carry the address, which is never logged. */
export async function send(env: Env, to: string, mail: Mail): Promise<boolean> {
  if (!env.MAIL || !env.MAIL_FROM) return false;
  try {
    await env.MAIL.send({ from: { name: "Omnie Project", email: env.MAIL_FROM }, to, subject: mail.subject, text: mail.text });
    return true;
  } catch {
    return false;
  }
}
