import { describe, expect, it } from "vitest";
import { askedFor, bookedRow, bySheet, pairKey, readTypes, withBooked } from "./booked.ts";
import { company, economicProject, portfolio } from "./demo/portfolio.ts";
import { forecastOf } from "./forecast.ts";
const NOW = new Date("2026-12-15T10:00:00+01:00");
const data = portfolio(company(NOW), new Map(), NOW);
it("look", () => {
  console.log(askedFor(data).map((p) => p.number));
  for (const p of data.projects) {
    if (!p.economic || !p.plan) continue;
    const e = economicProject(p, "2026-12-15", NOW);
    const b = bookedRow(p, e.lines ?? [], new Map());
    console.log(p.number, b !== p, p.costToDate, e.total, forecastOf(p).ratio, forecastOf(b).ratio, JSON.stringify(e.lines?.map((l) => [l.number, l.name, l.amount])).slice(0, 300));
  }
});
