// tl-data with Strandvejen 12's Budgetark naming two unsigned changes, so its page shows Til underskrift.
import { ai, p as base, settings } from "./tl-data.mjs";

const p = structuredClone(base);
p.projects.find((r) => r.number === "036").plan.unsigned = {
  count: 2,
  revenue: null,
  changes: [
    { label: "Tillægsaftale nr. 2 Radiator (ikke underskrevet)", revenue: "34000", cell: "B5" },
    { label: "Tillægsaftale nr. 3 (ikke underskrevet)", revenue: null, cell: "B6" },
  ],
};

export { ai, p, settings };
