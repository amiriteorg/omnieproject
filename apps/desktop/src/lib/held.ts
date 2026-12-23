// The role a person's page is offered by. An administrator may hold one office role as well (the portal's migration 0010), and
// then holds both: "organization-admin+management". Everyone else's is their role as it is. The portal decides again.

/** What an administrator may be as well, in the order the page offers them. */
export const OFFICE_ROLES = ["management", "finance", "project-manager", "sales"] as const;
export type OfficeRole = (typeof OFFICE_ROLES)[number];
export const isOfficeRole = (value: unknown): value is OfficeRole =>
  typeof value === "string" && (OFFICE_ROLES as readonly string[]).includes(value);

/** The role and the office role held beside it, as one. */
export const heldRole = (who: { readonly role: string; readonly officeRole?: OfficeRole | null | undefined }): string =>
  who.officeRole ? `${who.role}+${who.officeRole}` : who.role;

/** Whether who holds this (one role, or two as `heldRole` puts them) may do what `roles` may. */
export const holds = (held: string | null, roles: readonly string[]): boolean =>
  held !== null && held.split("+").some((role) => roles.includes(role));
