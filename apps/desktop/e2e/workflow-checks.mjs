// Indstillinger › Arbejdsgang in the demo build (`vite --mode demo`): how the organization works (docs/plans/org-settings.md),
// kept in the demo's store with the portal's rules (lib/demo/records.ts). "Betalt": e-conomic's word first by default; the
// mark chosen in a press, said, taken back with Fortryd and with ⌘Z, and kept across places; English; and axe-core's WCAG
// 2.2 A and AA rules on the section, light and dark. Invented data only. Not part of run.mjs (the desktop's dev server has
// no records):
//
//   bunx vite --mode demo --port 4797 --strictPort     (in apps/desktop)
//   node apps/desktop/e2e/workflow-checks.mjs http://127.0.0.1:4797/
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { launch } from "./browser.mjs";

const axe = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const url = process.argv[2] ?? "http://127.0.0.1:4797/";
const browser = await launch();

const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];
const flat = (s) => s.replace(/\s+/g, " ").trim();

async function page(width = 1280) {
  const pg = await browser.newPage({ viewport: { width, height: 900 } });
  pg.on("pageerror", (e) => errors.push(String(e)));
  await pg.goto(url);
  await pg.getByRole("heading", { name: "Projekter" }).waitFor({ timeout: 30_000 });
  return pg;
}
const toPlace = (pg, name) => pg.getByRole("navigation").getByRole("button", { name }).first().click();
/** Indstillinger, at Arbejdsgang. */
async function toWorkflow(pg, settings = /^Indstillinger/, section = "Arbejdsgang") {
  await toPlace(pg, settings);
  await pg.locator(".workflow").waitFor({ timeout: 15_000 });
  await pg.locator("nav[aria-label]").last().getByRole("button", { name: section, exact: true }).click();
}
const pressed = (pg, group) =>
  pg
    .getByRole("group", { name: group })
    .locator("[aria-pressed=true]")
    .innerText()
    .then((s) => s.trim());
/** axe-core's WCAG 2.2 A and AA rules on the part of the page the selector names: what they find. */
const audit = async (pg, within) => {
  await pg.addScriptTag({ content: axe });
  return pg.evaluate(async (selector) => {
    const r = await window.axe.run(document.querySelector(selector), {
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] },
    });
    return r.violations.map(
      (v) =>
        `${v.id}: ${v.nodes
          .map((n) => n.target.join(" "))
          .slice(0, 3)
          .join("; ")}`,
    );
  }, within);
};

// "Betalt": e-conomic first by default; the mark chosen in a press, said with Fortryd, which takes it back, as ⌘Z does.
{
  const pg = await page();
  await toWorkflow(pg);
  const section = pg.locator("#settings-workflow");
  check(
    "Arbejdsgang is a section of Indstillinger, with its own icon in the list of sections",
    (await section.getByRole("heading", { name: "Arbejdsgang", level: 2 }).count()) === 1 &&
      (await pg.locator("nav[aria-label=Afsnit]").getByRole("button", { name: "Arbejdsgang" }).locator("svg").count()) === 1,
  );
  check(
    "Betalt: e-conomic's word first, as the owner set the default",
    (await pressed(pg, "Betalt")) === "e-conomic",
    await pressed(pg, "Betalt"),
  );
  await pg.getByRole("group", { name: "Betalt" }).getByRole("button", { name: "Markeringen" }).click();
  const said = pg.locator(".workflow-said");
  await said.waitFor();
  check(
    "the mark chosen in a press: kept at once and said, with Fortryd",
    (await pressed(pg, "Betalt")) === "Markeringen" && flat(await said.innerText()) === "En markering i Omnie afgør Betalt. Fortryd",
    flat(await said.innerText()),
  );
  await said.getByRole("button", { name: "Fortryd" }).click();
  await pg.locator(".workflow-said", { hasText: "Fortrudt" }).waitFor({ timeout: 5000 });
  check("Fortryd takes it back to e-conomic", (await pressed(pg, "Betalt")) === "e-conomic");
  await pg.getByRole("group", { name: "Betalt" }).getByRole("button", { name: "Markeringen" }).click();
  await pg.locator(".workflow-said", { hasText: "En markering" }).waitFor();
  await pg.locator("body").click({ position: { x: 900, y: 860 } });
  // ⌘Z on every system: the page is told it is on a Mac (browser.mjs).
  await pg.keyboard.press("Meta+z");
  const back = await pg
    .locator(".workflow-said", { hasText: "Fortrudt" })
    .waitFor({ timeout: 5000 })
    .then(
      () => true,
      () => false,
    );
  check("…and so does ⌘Z", back && (await pressed(pg, "Betalt")) === "e-conomic");
  // Kept: chosen again, it is the choice after another place.
  await pg.getByRole("group", { name: "Betalt" }).getByRole("button", { name: "Markeringen" }).click();
  await pg.locator(".workflow-said", { hasText: "En markering" }).waitFor();
  await toPlace(pg, /^Projekter/);
  await pg.getByRole("heading", { name: "Projekter", level: 1 }).waitFor();
  await toWorkflow(pg);
  await pg.getByRole("group", { name: "Betalt" }).locator("[aria-pressed=true]").waitFor();
  check("the choice is kept: still the mark after another place", (await pressed(pg, "Betalt")) === "Markeringen");
  for (const theme of ["light", "dark"]) {
    await pg.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
    await pg.waitForTimeout(200);
    const found = await audit(pg, "#settings-workflow");
    check(`axe, Arbejdsgang (${theme})`, found.length === 0, found.join(", "));
  }
  await pg.close();
}

// English, on a phone: every word whole, and the choice within the screen.
{
  const pg = await page(390);
  await pg.getByRole("button", { name: "Åbn menu" }).first().click();
  await pg.getByRole("button", { name: "EN", exact: true }).click();
  await toWorkflow(pg, /^Settings/, "Workflow");
  const group = pg.getByRole("group", { name: "Paid" });
  const box = await group.boundingBox();
  check(
    "in English on a phone: Workflow › Paid, e-conomic first, the choice within the screen",
    (await pressed(pg, "Paid")) === "e-conomic" && box !== null && box.x >= 0 && box.x + box.width <= 390,
    JSON.stringify(box),
  );
  await pg.close();
}

check("no errors in the page", errors.length === 0, errors.join(" | "));
await browser.close();
console.log(results.join("\n"));
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
