// The demo's people, one for each role a person can have: invented. The demo is seen as one of them, and what they may read,
// change and approve is what the portal lets that role do.

export interface DemoPerson {
  readonly id: string;
  readonly name: string;
  readonly role: string;
}

/** The fitter whose page is Mine timer (module 7). */
export const DEMO_FITTER = { id: "demo-fitter", name: "Mads Kjær", role: "fitter" } as const;

/** In the order they are offered. The first is who the demo opens as: management, who may do all the office does. */
export const DEMO_PEOPLE = [
  { id: "demo", name: "Dorthe Dam", role: "management" },
  { id: "demo-ole", name: "Ole Friis", role: "finance" },
  { id: "demo-line", name: "Line Brandt", role: "project-manager" },
  { id: "demo-mette", name: "Mette Krogh", role: "sales" },
  DEMO_FITTER,
  { id: "demo-rikke", name: "Rikke Lund", role: "auditor" },
  { id: "demo-anna", name: "Anna Vestergaard", role: "organization-admin" },
  { id: "demo-ivan", name: "Ivan Tved", role: "integration-admin" },
] as const satisfies readonly DemoPerson[];
