// The invented portfolio for the timeline: projects over different months. Invented data only.

import { ai, portfolio, settings } from "./data.mjs";

const p = structuredClone(portfolio);
const blank = { state: "blank" };
const amount = (a) => ({ state: "amount", amount: a });
const monthAt = (i) => `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`;
const now = 2026 * 12 + 11; // December 2026
// Start and length (months) for each project with a sheet, in list order; recorded up to last month.
const plans = [
  [-9, 12],
  [-6, 14],
  [-14, 15],
  [-3, 9],
  [1, 8],
  [-12, 6],
];
p.projects
  .filter((r) => r.plan)
  .forEach((r, i) => {
    const [start, length] = plans[i] ?? [-2, 6];
    r.plan = structuredClone(r.plan);
    r.plan.finances.months = Array.from({ length }, (_, j) => {
      const index = now + start + j;
      const recorded = index < now && (i !== 3 || j % 3 !== 1);
      const cost = recorded ? amount(String(10000 + j * 1000)) : blank;
      return { month: monthAt(index), label: monthAt(index), figures: { cost, revenue: blank }, running: { cost, revenue: blank } };
    });
  });
// Budget PROJEKT's revenue and cost in each Plan, as the Rust side sends them: the invented sheets have no
// regulations, so they are the rows' own.
for (const r of p.projects) {
  if (!r.plan) continue;
  r.plan.revenue = r.revenue.state === "known" ? r.revenue.amount : null;
  r.plan.costBudgetProject = r.costBudget.state === "known" ? r.costBudget.amount : null;
}
// One sheet whose months carry no year.
p.projects[5].plan = {
  ...p.projects[5].plan,
  finances: {
    ...p.projects[5].plan.finances,
    months: [
      { month: null, label: "Kolonne Q", figures: { cost: amount("1"), revenue: blank }, running: { cost: amount("1"), revenue: blank } },
    ],
  },
};

// Each Budgetark's change orders (Tillæg), as the Rust side sends them: one unsigned, signed ones invoiced in full, in
// part, not at all and not known, a deduction, and two sheets with none.
const change = (label, cell, amt, toDate, signed = true) => ({
  label,
  cell,
  signed,
  amount: amount(amt),
  toDate: toDate === null ? blank : amount(toDate),
});
const changeOrders = {
  "036": [
    change("Tillægsaftale nr. 1 Ekstra gelænder", "B5", "44000", "44000"),
    change("Aftaleseddel Nr. 02 Flytning af nedløb (ikke underskrevet)", "B6", "9800", "0", false),
  ],
  "038": [change("Tilvalg 1 Ekstra lysninger", "B5", "12400.5", "0"), change("Tillægsaftale nr. 2 Miljøsanering", "B6", "38500", "10000")],
  "039": [change("Aftaleseddel Nr. 01 Tørledning", "B5", "18900", null)],
  "041": [change("Tillægsaftale nr. 1 Ændringer", "B5", "-64000", "-64000")],
};
for (const r of p.projects) {
  if (r.plan) r.plan.changeOrders = { items: changeOrders[r.number] ?? [], more: 0, rowsUnread: false, reconciliation: "reconciled" };
}

export { ai, p, settings };
