import type { ProjectRow } from "./ipc.ts";

/** The project by its Budgetark's own figures, where its lines have e-conomic's booked costs (lib/booked.ts): for Kalkyle's Excel
 * view, the sheet beside e-conomic, and the monthly closes, which keep nothing of e-conomic's (ADR-0002 decision 6). */
export const bySheet = (row: ProjectRow): ProjectRow => (row.sheetPlan ? { ...row, plan: row.sheetPlan } : row);
