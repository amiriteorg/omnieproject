// A project's Økonomi export carries Til underskrift where the sheet names unsigned changes. Invented data only.
import { launch } from "./browser.mjs";
import { ai, p as base, settings } from "./tl-data-signed.mjs";

const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];
async function exported(data, kind) {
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
  await pg.locator(".finances-head").getByRole("button", { name: "Eksportér" }).click();
  await pg.getByRole("menuitem", { name: kind }).click();
  await pg.waitForTimeout(400);
  const saved = await pg.evaluate(() => window.__saved);
  await pg.close();
  return saved[0];
}
const book = await exported(base, "Excel-projektmappe (.xlsx)");
const names = (book?.book?.sheets ?? book?.sheets ?? []).map((s) => s.name);
check(
  "the workbook has Til underskrift after costs and months",
  JSON.stringify(names) === JSON.stringify(["Omkostninger efter type", "Måned for måned", "Til underskrift"]),
  JSON.stringify(names) || JSON.stringify(Object.keys(book ?? {})),
);
const sheet = (book?.book?.sheets ?? book?.sheets ?? []).find((s) => s.name === "Til underskrift");
const flat = JSON.stringify(sheet?.rows ?? []);
check(
  "each change by its words, figure and cell; a broken one empty with why",
  flat.includes("Tillægsaftale nr. 2 Radiator (ikke underskrevet)") &&
    flat.includes('"amount":"34000"') &&
    flat.includes("Cellen i arket er ikke et tal") &&
    flat.includes("B6"),
  flat.slice(0, 200),
);
const csv = await exported(base, "CSV-fil (.csv)");
check(
  "the CSV has it too, under its title",
  (csv?.content ?? "").includes("Til underskrift") && (csv?.content ?? "").includes("Tillægsaftale nr. 3 (ikke underskrevet)"),
  (csv?.content ?? "").slice(-200),
);
const plain = structuredClone(base);
plain.projects.find((r) => r.number === "036").plan.unsigned = { count: 0, revenue: null, changes: [] };
const none = await exported(plain, "Excel-projektmappe (.xlsx)");
check("nothing unsigned: no such sheet", (none?.book?.sheets ?? none?.sheets ?? []).length === 2);
check("no page errors", errors.length === 0, errors.join(" | "));
console.log(results.join("\n"));
await browser.close();
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
