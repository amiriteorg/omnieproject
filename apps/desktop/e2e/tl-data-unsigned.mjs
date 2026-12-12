// tl-data with Strandvejen 12's Budgetark marking two changes unsigned, so its page shows the note under Solgt.
import { ai, p as base, settings } from "./tl-data.mjs";

const p = structuredClone(base);
p.projects.find((r) => r.number === "036").plan.unsigned = { count: 2, revenue: "50000.5" };

export { ai, p, settings };
