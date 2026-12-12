// The list's export ends each project with what waits on a signature; under Til underskrift, only those. Invented data only.
import { launch } from "./browser.mjs";
import { ai, p as base, settings } from "./tl-data.mjs";

const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];
const d = structuredClone(base);
const rows = d.projects.filter((r) => r.plan && r.revenue.state === "known" && r.revenue.source === "budgetark");
rows[0].plan.unsigned = { count: 2, revenue: "34000.5", changes: [] };
rows[1].plan.unsigned = { count: 1, revenue: null, changes: [] };
const pg = await browser.newPage({ viewport: { width: 1280, height: 900 } });
pg.on("pageerror", (e) => errors.push(String(e)));
await pg.addInitScript(
  ([pf, s, a]) => {
    localStorage.setItem("omnie.lang", "da");
    localStorage.removeItem("omnie.filter");
    window.__saved = [];
    const answers = {
      portfolio: () => pf,
      settings: () => s,
      ai_settings: () => a,
      save_export: (args) => {
        window.__saved.push(args);
        return Promise.resolve("x");
      },
      save_workbook: (args) => {
        window.__saved.push({ ...args, kind: "xlsx" });
        return Promise.resolve("x");
      },
    };
    window.__TAURI_INTERNALS__ = { invoke: async (cmd, args) => (answers[cmd] ? answers[cmd](args) : null), transformCallback: () => 0 };
  },
  [d, settings, ai],
);
await pg.goto(process.argv[2]);
await pg.locator(".tabs").waitFor();
const exportCsv = async () => {
  await pg.locator(".view-actions").getByRole("button", { name: "Eksportér" }).click();
  await pg.getByRole("menuitem", { name: "CSV-fil (.csv)" }).click();
  await pg.waitForTimeout(400);
  const saved = await pg.evaluate(() => window.__saved);
  return saved.at(-1)?.content ?? "";
};
let csv = await exportCsv();
const lines = csv.split(/\r?\n/).filter(Boolean);
check(
  "the header ends with what waits on a signature",
  lines[0].endsWith('"Ikke underskrevet";"Ikke underskrevne ændringer"'),
  lines[0].slice(-80),
);
const byNumber = (n) => lines.find((l) => l.startsWith(`"${n}"`)) ?? "";
check(
  "a project with two unsigned changes: the amount and how many",
  byNumber(rows[0].number).endsWith(";34000,5;2"),
  byNumber(rows[0].number).slice(-40),
);
check(
  "one whose sum isn't known: empty, never 0, and how many",
  byNumber(rows[1].number).endsWith(";;1"),
  byNumber(rows[1].number).slice(-40),
);
check("one with nothing waiting: empty", byNumber(rows[2].number).endsWith(";;"), byNumber(rows[2].number).slice(-40));
await pg.locator(".tabs .tab", { hasText: "Til underskrift" }).click();
csv = await exportCsv();
const shown = csv
  .split(/\r?\n/)
  .filter((l) => /^"\d/.test(l))
  .map((l) => l.split(";")[0].replaceAll('"', ""));
check(
  "under Til underskrift, only those projects, and it says so",
  JSON.stringify(shown.sort()) === JSON.stringify([rows[0].number, rows[1].number].sort()) && csv.includes("Til underskrift"),
  `${shown} | ${csv.slice(-120)}`,
);
check("no page errors", errors.length === 0, errors.join(" | "));
console.log(results.join("\n"));
await browser.close();
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
