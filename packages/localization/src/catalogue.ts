import { GLOSSARY as G } from "./glossary.ts";
import type { Lang } from "./lang.ts";

// Every user-facing string, in English and Danish. Both catalogues have the type `Catalogue`, so a
// key missing (or extra) in either language fails the typecheck (plan §3.3).

type Widen<T> = { readonly [K in keyof T]: T[K] extends string ? string : Widen<T[K]> };

const EN = {
  states: {
    sold: G.solgt.en,
    originalBudget: G.oprindeligtBudget.en,
    approvedBudget: G.godkendtBudget.en,
    actual: G.realiseret.en,
    committed: G.disponeret.en,
    forecast: G.slutprognose.en,
    closed: G.slutregnskab.en,
  },
  figures: {
    revenue: "Revenue",
    cost: "Cost",
    db: G.db.en,
    dg: G.dg.en,
    eac: G.eac.en,
    costProgress: G.omkostningsfremdrift.en,
    uninvoiced: G.ejFaktureret.en,
    pendingChanges: "Variations, optional extras and change orders awaiting a decision",
    dbVariance: "DB variance",
    costVariance: "Cost variance",
    dgVariance: "DG variance",
  },
  units: {
    percentagePoints: "pp",
  },
  // Keyed by the finance engine's reasons for an unknown figure.
  unknown: {
    "zero-revenue": "Undefined: no revenue",
    "negative-revenue": "Undefined: negative revenue",
    "zero-estimate": "Undefined: the cost estimate is zero",
    "negative-estimate": "Undefined: the cost estimate is negative",
    "source-unavailable": "The accounting system can't be reached",
    "source-mismatch": "The accounting system's figures don't fit this project (currency or link)",
    "not-provided": "Not entered yet",
    incomplete: "Incomplete: some projects are missing figures",
  },
  errors: {
    notFound: "Not found.",
    projectNotFound: "This project doesn't exist, or you don't have access to it.",
    badRequest: "The request isn't valid.",
    unsupportedParameter: "The request uses a parameter or value the API doesn't support yet.",
    incompatibleUnits: "This project's figures mix currencies or VAT bases and can't be combined. Check the project's set-up.",
    noSoldBaseline: "This project has no approved sold baseline (quotation) yet, so its figures can't be compared.",
    versionConflict: "Someone else changed this in the meantime. Reload to see their change, then try again.",
    transitionNotAllowed: "That step isn't possible from the current status.",
    rationaleRequired: "A decision needs a rationale.",
    forbidden: "This request isn't allowed.",
    fileTooLarge: "The file is too large to import.",
    importExpired: "This preview has expired. Upload the file again.",
    importOutdated: "The project has changed since this preview. Look at the preview again before importing.",
    importNotAllowed: "This file can't be imported as it is. The preview says why.",
    importInProgress: "This file is being imported already.",
    importBusy: "Too many files are waiting to be read. Try again in a moment.",
    liveNotEnabled: "This server has no live e-conomic connection.",
    liveUnavailable: "e-conomic couldn't be read through Omnie Connect. Try again in a moment.",
    liveSourceUnknown: "That e-conomic project wasn't found in the connection.",
    liveLinkTaken: "That e-conomic project is already paired with another project.",
    liveNeedsReconnect: "e-conomic must be reconnected in Omnie Connect before it can be read.",
    internal: "Something went wrong. Try again, and contact support if it keeps happening.",
  },
};

export type Catalogue = Widen<typeof EN>;

export const en: Catalogue = EN;

export const da: Catalogue = {
  states: {
    sold: G.solgt.da,
    originalBudget: G.oprindeligtBudget.da,
    approvedBudget: G.godkendtBudget.da,
    actual: G.realiseret.da,
    committed: G.disponeret.da,
    forecast: G.slutprognose.da,
    closed: G.slutregnskab.da,
  },
  figures: {
    revenue: "Omsætning",
    cost: "Omkostninger",
    db: G.db.da,
    dg: G.dg.da,
    eac: G.eac.da,
    costProgress: G.omkostningsfremdrift.da,
    uninvoiced: G.ejFaktureret.da,
    pendingChanges: "Tillæg, tilvalg og aftalesedler, der afventer en beslutning",
    dbVariance: "DB-afvigelse",
    costVariance: "Omkostningsafvigelse",
    dgVariance: "DG-afvigelse",
  },
  units: {
    percentagePoints: "procentpoint",
  },
  unknown: {
    "zero-revenue": "Ikke defineret: ingen omsætning",
    "negative-revenue": "Ikke defineret: negativ omsætning",
    "zero-estimate": "Ikke defineret: omkostningsestimatet er nul",
    "negative-estimate": "Ikke defineret: omkostningsestimatet er negativt",
    "source-unavailable": "Regnskabssystemet kan ikke nås",
    "source-mismatch": "Regnskabssystemets tal passer ikke til projektet (valuta eller kobling)",
    "not-provided": "Ikke indtastet endnu",
    incomplete: "Ufuldstændig: nogle projekter mangler tal",
  },
  errors: {
    notFound: "Ikke fundet.",
    projectNotFound: "Projektet findes ikke, eller du har ikke adgang til det.",
    badRequest: "Forespørgslen er ugyldig.",
    unsupportedParameter: "Forespørgslen bruger en parameter eller værdi, som API'et ikke understøtter endnu.",
    incompatibleUnits: "Projektets tal blander valutaer eller momsgrundlag og kan ikke lægges sammen. Tjek projektets opsætning.",
    noSoldBaseline: "Projektet har endnu ingen godkendt tilbudskalkulation (solgt), så tallene kan ikke sammenlignes.",
    versionConflict: "En anden har ændret dette imens. Genindlæs for at se ændringen, og prøv igen.",
    transitionNotAllowed: "Det trin er ikke muligt fra den nuværende status.",
    rationaleRequired: "En beslutning skal have en begrundelse.",
    forbidden: "Forespørgslen er ikke tilladt.",
    fileTooLarge: "Filen er for stor til at blive importeret.",
    importExpired: "Forhåndsvisningen er udløbet. Upload filen igen.",
    importOutdated: "Projektet er ændret siden forhåndsvisningen. Se forhåndsvisningen igen, før du importerer.",
    importNotAllowed: "Filen kan ikke importeres, som den er. Forhåndsvisningen viser hvorfor.",
    importInProgress: "Filen er ved at blive importeret.",
    importBusy: "For mange filer venter på at blive læst. Prøv igen om et øjeblik.",
    liveNotEnabled: "Denne server har ingen live-forbindelse til e-conomic.",
    liveUnavailable: "e-conomic kunne ikke læses gennem Omnie Connect. Prøv igen om et øjeblik.",
    liveSourceUnknown: "Det e-conomic-projekt findes ikke i forbindelsen.",
    liveLinkTaken: "Det e-conomic-projekt er allerede parret med et andet projekt.",
    liveNeedsReconnect: "e-conomic skal forbindes igen i Omnie Connect, før det kan læses.",
    internal: "Noget gik galt. Prøv igen, og kontakt support, hvis det bliver ved.",
  },
};

export const CATALOGUES: Readonly<Record<Lang, Catalogue>> = { da, en };

export function catalogue(lang: Lang): Catalogue {
  return CATALOGUES[lang];
}
