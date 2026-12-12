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

export { ai, p, settings };
