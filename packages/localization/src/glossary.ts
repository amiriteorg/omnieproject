// One agreed translation per domain term (plan §3.3). Catalogues take their labels from here, so a
// term can't drift between screens. Draft until finance signs the calculation glossary (plan §14).

export interface GlossaryEntry {
  readonly da: string;
  readonly en: string;
  readonly meaning: string;
}

export const GLOSSARY = {
  tilbudskalkulation: { da: "Tilbudskalkulation", en: "Quotation estimate", meaning: "The priced estimate behind an accepted offer." },
  solgt: { da: "Solgt", en: "Sold", meaning: "The accepted quotation: contracted revenue and estimated direct cost." },
  oprindeligtBudget: { da: "Oprindeligt budget", en: "Original budget", meaning: "The approved operational handover budget." },
  godkendtBudget: { da: "Godkendt budget", en: "Approved budget", meaning: "The latest approved budget revision." },
  realiseret: { da: "Realiseret", en: "Actual", meaning: "Booked accounting entries, read from the accounting system." },
  disponeret: { da: "Disponeret", en: "Committed", meaning: "Outstanding contractual commitments." },
  slutprognose: { da: "Slutprognose", en: "Forecast at completion", meaning: "Expected total revenue and cost at completion." },
  slutregnskab: { da: "Slutregnskab", en: "Final accounts", meaning: "The approved final project accounts." },
  maanedsafslutning: { da: "Månedsafslutning", en: "Monthly close", meaning: "The approved monthly snapshot of every project." },
  db: { da: "Dækningsbidrag (DB)", en: "Contribution margin (DB)", meaning: "Revenue minus direct costs." },
  dg: { da: "Dækningsgrad (DG)", en: "Contribution ratio (DG)", meaning: "DB as a percentage of revenue." },
  eac: {
    da: "Forventet slutomkostning",
    en: "Estimate at completion (EAC)",
    meaning: "Booked cost + incurred unbooked cost + open commitments + uncommitted remaining cost.",
  },
  omkostningsfremdrift: {
    da: "Omkostningsfremdrift",
    en: "Cost progress",
    meaning: "Booked cost as a share of EAC. Not physical completion.",
  },
  tillaeg: { da: "Tillæg", en: "Variation", meaning: "A change to the contract's scope and price." },
  tilvalg: { da: "Tilvalg", en: "Optional extra", meaning: "Scope the customer adds from offered options." },
  aftaleseddel: { da: "Aftaleseddel", en: "Change order", meaning: "A signed agreement for additional or changed work." },
  ejFaktureret: { da: "Ej faktureret", en: "Not yet invoiced", meaning: "Approved contract value minus net invoiced." },
  igva: { da: "Igangværende arbejder (IGVA)", en: "Work in progress (WIP)", meaning: "Revenue recognised on unfinished projects." },
  ordrebeholdning: { da: "Ordrebeholdning", en: "Order backlog", meaning: "Contracted revenue not yet recognised." },
  sjak: { da: "Sjak", en: "Crew", meaning: "A team that works on site together." },
  stade: {
    da: "Stade",
    en: "Progress valuation",
    meaning: "Physical completion of a project's work at a month's end, as judged on site. Not cost progress.",
  },
  udfoert: { da: "Udført", en: "Earned", meaning: "What the work done is worth: each part's value times its completion." },
  underfaktureret: { da: "Underfaktureret", en: "Under-invoiced", meaning: "Work done and not yet invoiced: invoiced below earned." },
  overfaktureret: { da: "Overfaktureret", en: "Over-invoiced", meaning: "Invoiced ahead of the work done: invoiced above earned." },
  underentreprenoer: {
    da: "Underentreprenør (UE)",
    en: "Subcontractor",
    meaning: "A firm doing part of a project's work under contract to the client, invoicing the client for it.",
  },
  tilbageholdelse: {
    da: "Tilbageholdelse",
    en: "Retention",
    meaning: "A share of what a subcontractor's work justifies, held back until handover.",
  },
} as const satisfies Record<string, GlossaryEntry>;

export type GlossaryKey = keyof typeof GLOSSARY;
