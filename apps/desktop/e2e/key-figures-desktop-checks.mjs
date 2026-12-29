// Nøgletal in the desktop app, against invented data: where the organization has no records, the figures from the
// Budgetarks and e-conomic alone (sold, expected DG, invoiced), DG per project, and the months; nothing read from records
// and nothing written. Invented data only; nothing is sent anywhere (the fake backend answers only what the page reads).
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { launch } from "./browser.mjs";
import { ai, p, settings } from "./tl-data.mjs";

const axe = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];
const flat = (s) => s.replace(/\s+/g, " ").replace(/−/g, "-").trim();
async function page(data, { width = 1280, lang = "da" } = {}) {
  const pg = await browser.newPage({ viewport: { width, height: 900 } });
  pg.on("pageerror", (e) => errors.push(String(e)));
  await pg.addInitScript(
    ([pf, s, a, l]) => {
      localStorage.setItem("omnie.lang", l);
      window.__asked = [];
      const answers = { portfolio: () => pf, settings: () => s, ai_settings: () => a };
      window.__TAURI_INTERNALS__ = {
        invoke: async (cmd, args) => {
          window.__asked.push(cmd);
          return answers[cmd] ? answers[cmd](args) : null;
        },
        transformCallback: () => 0,
      };
    },
    [data, settings, ai, lang],
  );
  await pg.goto(process.argv[2]);
  await pg.locator("h1").first().waitFor();
  return pg;
}
const READS = new Set([
  "portfolio",
  "settings",
  "ai_settings",
  "phases",
  "closes",
  "commitments",
  "budget_edits",
  "crew",
  "economic_project",
  "update_check",
]);

{
  const pg = await page(p);
  const names = (await pg.locator(".places button").allInnerTexts()).map((s) => s.trim().split("\n")[0]);
  check(
    "the sidebar has Nøgletal first under Økonomi",
    names.indexOf("Nøgletal") === names.indexOf("Fejl i Budgetark") - 1,
    names.join(" | "),
  );
  await pg.locator(".places").getByRole("button", { name: "Nøgletal", exact: true }).click();
  await pg.getByRole("heading", { name: "Nøgletal", level: 1 }).waitFor();
  await pg.locator(".kf-margins").waitFor();
  const labels = (await pg.locator(".key-figures dt").allInnerTexts()).map(flat);
  check(
    "three figures, from the Budgetarks and e-conomic alone",
    labels.join(" | ") === "Solgt | Forventet DG | Faktureret",
    labels.join(" | "),
  );
  const lines = (await pg.locator(".kf-margins li button").allInnerTexts()).map(flat);
  const moved = lines.map((l) => Number((/, (-?[\d,]+) procentpoint\./.exec(l)?.[1] ?? "0").replace(",", ".")));
  check(
    "DG per project, the most fallen first",
    lines.length > 0 && moved.every((m, i) => i === 0 || m >= (moved[i - 1] ?? m)),
    `${lines.length} rows: ${moved.join(", ")}`,
  );
  check("no Hvor er pengene without the stades", (await pg.locator(".kf-money").count()) === 0);
  check("nothing said to be read from records", !flat(await pg.locator(".key-figures").innerText()).includes("…"));
  await pg.addScriptTag({ content: axe });
  const violations = await pg.evaluate(async () =>
    (
      await window.axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] } })
    ).violations.map((v) => v.id),
  );
  check("axe, the place", violations.length === 0, violations.join(", "));
  const asked = await pg.evaluate(() => window.__asked);
  check(
    "read-only: only reads asked of the app",
    asked.every((c) => READS.has(c)),
    asked.join(", "),
  );
  await pg.close();
}

// A firm's first day: no project yet. Five tiles of dashes and grey rings until 2026-12-29.
for (const width of [390, 1280]) {
  const pg = await page({ ...p, projects: [] }, { width });
  await pg.evaluate(() => {
    location.hash = "#/noegletal";
  });
  await pg.getByRole("heading", { name: "Nøgletal", level: 1 }).waitFor();
  await pg.locator("main .empty").waitFor();
  const said = flat(await pg.locator("main").innerText());
  check(
    `with no project Nøgletal says so once, and the way on, with no dash (${width})`,
    said.includes("Ingen nøgletal endnu De kommer med det første projekt. Tilføj Budgetark") && !/(^| )[–-]( |$)/.test(said),
    said,
  );
  await pg.close();
}

check("no errors in the page", errors.length === 0, errors.join(" | "));
await browser.close();
console.log(results.join("\n"));
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
