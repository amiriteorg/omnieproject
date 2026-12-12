// A Budgetark too large for its lines and months: its export carries the changes still to be signed. Invented data only.
import { launch } from "./browser.mjs";
import { ai, p as base, settings } from "./tl-data-signed.mjs";

const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];
async function page(data) {
  const pg = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  pg.on("pageerror", (e) => errors.push(String(e)));
  await pg.addInitScript(
    ([pf, s, a]) => {
      localStorage.setItem("omnie.lang", "da");
      window.__saved = [];
      const answers = {
        portfolio: () => pf,
        settings: () => s,
        ai_settings: () => a,
        save_workbook: (args) => {
          window.__saved.push({ ...args, kind: "xlsx" });
          return Promise.resolve("x");
        },
        save_export: (args) => {
          window.__saved.push(args);
          return Promise.resolve("x");
        },
      };
      window.__TAURI_INTERNALS__ = { invoke: async (cmd, args) => (answers[cmd] ? answers[cmd](args) : null), transformCallback: () => 0 };
    },
    [data, settings, ai],
  );
  await pg.goto(process.argv[2]);
  await pg.getByRole("button", { name: "Strandvejen 12" }).click();
  await pg.getByRole("heading", { name: "Økonomi" }).waitFor();
  return pg;
}
const tooLarge = (withChanges) => {
  const d = structuredClone(base);
  const plan = d.projects.find((r) => r.number === "036").plan;
  plan.finances = { ...plan.finances, leftOut: true, groups: [], months: [] };
  if (!withChanges) plan.unsigned = { count: 0, revenue: null, changes: [] };
  return d;
};
let pg = await page(tooLarge(true));
const button = pg.locator(".finances-head").getByRole("button", { name: "Eksportér" });
check("too large, with changes to sign: the export is there", (await button.count()) === 1);
await button.click();
await pg.getByRole("menuitem", { name: "Excel-projektmappe (.xlsx)" }).click();
await pg.waitForTimeout(400);
const saved = await pg.evaluate(() => window.__saved);
const names = (saved[0]?.book?.sheets ?? saved[0]?.sheets ?? []).map((s) => s.name);
const flat = JSON.stringify(saved[0] ?? {});
check(
  "it holds Til underskrift alone, under a line saying why",
  JSON.stringify(names) === JSON.stringify(["Til underskrift"]) && flat.includes("for meget tekst"),
  `${JSON.stringify(names)} ${flat.slice(0, 160)}`,
);
await pg.close();
pg = await page(tooLarge(false));
check(
  "too large, nothing to sign: no export, as before",
  (await pg.locator(".finances-head").getByRole("button", { name: "Eksportér" }).count()) === 0,
);
await pg.close();
check("no page errors", errors.length === 0, errors.join(" | "));
console.log(results.join("\n"));
await browser.close();
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
