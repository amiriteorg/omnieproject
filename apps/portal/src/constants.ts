// The numbers of ADR-0009 decision 4. Where the ADR gives defaults, W3 may only tighten them.
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** The roles of plan section 6.3, and the fitter of module 7 (docs/plans/m7-hours.md), who reaches only their own hours on
 * the projects they are on. `organization-admin` holds no financial approval of itself: it may be given an office role as well. */
export const ROLES = [
  "organization-admin",
  "management",
  "finance",
  "project-manager",
  "sales",
  "auditor",
  "integration-admin",
  "fitter",
] as const;
export type Role = (typeof ROLES)[number];

/** What an administrator may be as well (migration 0010): one of the office's working roles. */
export const OFFICE_ROLES = ["management", "finance", "project-manager", "sales"] as const satisfies readonly Role[];
export type OfficeRole = (typeof OFFICE_ROLES)[number];

export const LIMITS = {
  /** A challenge lives 5 minutes and is used once. */
  challengeMs: 5 * MINUTE,
  /** An invitation expires after 72 hours. */
  invitationMs: 72 * HOUR,
  /** 12 hours idle, 7 days in any case. */
  sessionIdleMs: 12 * HOUR,
  sessionAbsoluteMs: 7 * DAY,
  /** Adding a passkey needs a sign-in in the last 5 minutes. */
  reauthMs: 5 * MINUTE,
  /** The session row's last_seen_at is written at most this often. */
  touchMs: MINUTE,
  /** Sign-in starts: 20 per truncated IP address per 10 minutes. There is no per-address limit: a passkey sign-in sends no address. */
  signinStartsPerIp: { limit: 20, windowMs: 10 * MINUTE },
  /** A hard cap per /24: this many failed ceremonies, with a credential the portal knows, refuse the next start from it. Looser than the per-credential delay. */
  failedCeremoniesPerIp: { limit: 10, windowMs: 10 * MINUTE },
  /** Failed ceremonies with a credential ID the portal doesn't know have a cap of their own, much higher: they prove nothing about any account. */
  unknownCeremoniesPerIp: { limit: 100, windowMs: 10 * MINUTE },
  /** Junk posted to the verify route (no credential, no challenge, a challenge never issued, expired or used) is throttled per /24. */
  junkPerIp: { limit: 300, windowMs: 10 * MINUTE },
  /** Attempts to accept an invitation: 10 per token per hour (and 30 per truncated IP address). */
  acceptPerToken: { limit: 10, windowMs: HOUR },
  acceptPerIp: { limit: 30, windowMs: HOUR },
  /** Invitations (and recoveries) started: 20 per organization per day. */
  invitationsPerOrg: { limit: 20, windowMs: DAY },
  /** Failed ceremonies of one credential from one truncated address: 1 s, 2 s, 4 s ... up to 15 minutes; forgotten after an hour without one. */
  failureBaseMs: 1000,
  failureMaxMs: 15 * MINUTE,
  failureForgetMs: HOUR,
  /** The Connect pass-through (W5): 240 requests per organization per minute. e-conomic itself counts tokens, for each app and agreement: some
   * 2,000 at once, filled up by some 30 a second (docs/plans/w5-connect-pass-through.md, "Rate"). One of these takes 8 to 15 of them, so what it
   * allows in a minute is this; past it e-conomic says how long to wait, and both Connect and the page do. */
  connectPerOrg: { limit: 240, windowMs: MINUTE },
} as const;

export const COOKIE_NAME = "__Host-omnie_session";
/** The most bytes a request body may have. */
export const MAX_BODY_BYTES = 16 * 1024;
