// tl-data with Strandvejen 12's workbook carrying a payment plan (Faktureringsskema) and hours (Timeregistrering), as
// the reading process sends them (DESK-068): for payments-hours-checks.mjs and axe-payments.mjs. Invented data only.
import { ai, p as base, settings } from "./tl-data.mjs";

const v = (amount) => ({ state: "amount", amount });
const blank = { state: "blank" };
const item = (kind, label, cell, excl, invoice = null) => ({
  kind,
  label,
  cell,
  inclVat: excl === null ? blank : v(String(Number(excl) * 1.25)),
  exclVat: excl === null ? blank : v(excl),
  invoice,
});
const paymentPlan = {
  sheet: "Faktureringsskema",
  problem: null,
  contract: { label: "Kontraktsum, jf. entreprisekontrakt af 1. marts 2026", cell: "A7", amount: v("1840000") },
  items: [
    item("milestone", "Betaling ved underskrift", "A10", "460000", { date: "2026-03-02", number: "1043", amount: v("460000") }),
    item("milestone", "Betaling ved opnåelse af byggetilladelse", "A11", "0"),
    item("milestone", "Betaling ved levering af altan og dør", "A12", "552000", {
      date: "2026-06-15",
      number: "1077",
      amount: v("552000"),
    }),
    item("milestone", "Betaling efter montage af altaner og døre", "A13", "644000"),
    item("milestone", "Betaling ved godkendt aflevering", "A14", "184000"),
    item("change-order", "Tillægsaftale nr. 2 - ekstra dør", "A16", "34000", { date: "2026-09-01", number: "1102", amount: v("34000") }),
    item("change-order", "Ekstraarbejde, flytning af radiator", "A17", "12500"),
  ],
  moreItems: 0,
  total: v("1886500"),
  invoiced: v("1046000"),
  notInvoiced: v("840500"),
  invoicedWithoutAmount: 0,
  stated: { total: v("1886500"), invoiced: v("1046000"), notInvoiced: v("840500") },
  notes: ["Indekseres IKKE jf. kontrakt", "Byggesagsgebyr - ikke indeholdt i kontrakt", "Tilbud er gældende 60 dage"],
  moreNotes: 0,
  withheld: 1,
  leftOut: false,
};
const task = (label, cell, hours, warning = null) => ({ label, cell, hours: v(hours), warning });
const hoursEmpty = {
  sheet: "Timeregistrering",
  problem: null,
  budget: v("76.733333"),
  offerCheck: v("76.733333"),
  difference: v("0"),
  produced: blank,
  consumed: blank,
  deviation: blank,
  siteManager: blank,
  waiting: blank,
  weather: blank,
  completionBudget: v("50"),
  completionActual: blank,
  week: {
    produced: { previous: blank, this: blank, change: blank },
    consumed: { previous: blank, this: blank, change: blank },
    deviation: { previous: blank, this: blank, change: blank },
  },
  fitters: blank,
  sections: [
    { label: "Byggeplads/opstart", hours: v("4"), tasks: [task("Etablering af byggeplads", "A5", "4")] },
    {
      label: "Altaner",
      hours: v("31.333333"),
      tasks: [
        task("Montage af altan, inkl. trægulv og værn, 2,5 til 5 m", "A8", "18", "Kontrollér antal, tallet er for højt"),
        task("Montage af værn", "A9", "13.333333"),
      ],
    },
    { label: "Stål", hours: v("41.4"), tasks: [task("Montage af konsoller", "A11", "41.4")] },
    // A section whose tasks have no hours: nothing to list.
    { label: "Platform", hours: v("0"), tasks: [] },
  ],
  moreTasks: 0,
  tasksTotal: v("76.733333"),
  leftOut: false,
};
const hoursFilled = {
  ...hoursEmpty,
  produced: v("40"),
  consumed: v("38.5"),
  deviation: v("1.5"),
  completionActual: v("52"),
  siteManager: v("6"),
  waiting: v("0"),
  weather: v("0"),
  week: {
    ...hoursEmpty.week,
    produced: { previous: v("27.5"), this: v("12.5"), change: v("12.5") },
    consumed: { previous: v("28.5"), this: v("10"), change: v("10") },
  },
  fitters: v("2"),
};

const p = structuredClone(base);
const strandvejen = p.projects.find((r) => r.number === "036");
strandvejen.plan.paymentPlan = paymentPlan;
strandvejen.plan.hours = hoursFilled;

export { ai, hoursEmpty, hoursFilled, p, paymentPlan, settings };
