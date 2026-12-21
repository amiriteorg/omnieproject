// A record made new and saved is itself from then on: gone to another place and back, the place opens on it as saved
// (version 1), not on a fresh copy not saved yet that would make a second one (the QC of 2026-12-21). For each place
// that makes records, in the demo build (`vite --mode demo`): Kalkulationer, Budgetter, Tillæg (an aftaleseddel), Stade
// and Betalingsplaner. Invented data only. Not part of run.mjs (the desktop's dev server has no records):
//
//   bunx vite --mode demo --port 4797 --strictPort     (in apps/desktop)
//   node apps/desktop/e2e/reopen-checks.mjs http://127.0.0.1:4797/
import { launch } from "./browser.mjs";

const url = process.argv[2] ?? "http://127.0.0.1:4797/";
const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];

async function page() {
  const pg = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  pg.on("pageerror", (e) => errors.push(String(e)));
  pg.on("dialog", (d) => void d.accept());
  await pg.goto(url);
  await pg.getByRole("heading", { name: "Projekter" }).waitFor({ timeout: 30_000 });
  return pg;
}
const toPlace = (pg, name) => pg.getByRole("navigation").getByRole("button", { name }).first().click();
const save = async (pg) => {
  await pg.getByRole("button", { name: "Gem", exact: true }).click();
  await pg.locator(".save-bar").waitFor({ state: "detached", timeout: 10_000 });
};
/** What the editor's head says of the record: "Ikke gemt endnu", or its version and when it was saved. */
const state = async (pg) => ({
  title: (await pg.locator("h1").first().innerText()).trim(),
  unsaved: await pg.getByText("Ikke gemt endnu", { exact: true }).count(),
  version1: await pg.getByText(/^Version 1, gemt /).count(),
});

/** Makes a new record in the place, saves it, goes to Projekter and back: the place is to open on it, as saved. */
async function reopens(place, nav, editor, make) {
  const pg = await page();
  await toPlace(pg, nav);
  await make(pg);
  await save(pg);
  const before = await state(pg);
  await toPlace(pg, /^Projekter/);
  await pg.getByRole("heading", { name: "Projekter", level: 1 }).waitFor();
  await toPlace(pg, nav);
  await pg.locator(editor).waitFor({ timeout: 15_000 });
  await pg
    .getByText(/^Version 1, gemt |^Ikke gemt endnu$/)
    .first()
    .waitFor({ timeout: 15_000 });
  const after = await state(pg);
  check(
    `${place}: saved as new, it reopens as itself, saved, not as a copy not saved yet`,
    before.version1 === 1 && after.version1 === 1 && after.unsaved === 0 && after.title === before.title,
    `${JSON.stringify(before)} → ${JSON.stringify(after)}`,
  );
  await pg.close();
}

await reopens("Kalkulationer", /^Kalkulationer/, ".calculation-editor", async (pg) => {
  await pg.locator("table.calculations, .calculation-editor, .empty").first().waitFor();
  await pg.getByRole("button", { name: "Ny kalkulation" }).click();
  await pg.getByRole("heading", { name: "Ny kalkulation", level: 1 }).waitFor();
});

await reopens("Budgetter", /^Budgetter/, ".budget-editor", async (pg) => {
  await pg.locator(".budgets-ready").waitFor();
  await pg.locator(".budgets-ready").getByRole("button", { name: "Lav budget" }).first().click();
  await pg.locator(".budget-editor").waitFor();
});

await reopens("Tillæg", /^Tillæg/, ".change-order-editor", async (pg) => {
  await pg.getByRole("button", { name: "Ny aftaleseddel" }).click();
  await pg.locator(".change-order-editor").waitFor();
  await pg.getByLabel("Projekt", { exact: true }).selectOption({ label: "048 Lyngby Hovedgade 22" });
  await pg.getByRole("heading", { name: "048 Lyngby Hovedgade 22: aftaleseddel 1", level: 1 }).waitFor();
  await pg.getByRole("textbox", { name: "Hvad der er aftalt" }).fill("Ekstra rækværk på altan 3");
});

await reopens("Stade", /^Stade/, ".stade-editor", async (pg) => {
  await pg.getByRole("button", { name: "Opret stade for 039 Amagerbrogade 140" }).click();
  await pg.locator(".stade-editor").waitFor();
});

await reopens("Betalingsplaner", /^Betalingsplaner/, ".payment-plan-editor", async (pg) => {
  await pg.getByRole("button", { name: "Lav betalingsplan: Lyngby Hovedgade 22, solgt" }).click();
  await pg.getByRole("heading", { name: "048 Lyngby Hovedgade 22: betalingsplan", level: 1 }).waitFor();
});

check("no errors in the page", errors.length === 0, errors.join(" | "));
await browser.close();
console.log(results.join("\n"));
const failed = results.filter((r) => r.startsWith("FAIL")).length;
console.log(`\n${results.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
