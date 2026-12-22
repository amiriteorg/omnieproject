// A project's page as it first is (the owner's decision of 2026-12-22): where it ends and the lines over budget are open,
// every other section is a heading with its one figure, one press from open; what is opened stays open, on every project.
// Needs the demo build, for its projects:
//
//   bunx vite --mode demo --port 4810 --strictPort     (in apps/desktop)
//   node apps/desktop/e2e/fold-checks.mjs http://127.0.0.1:4810/
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { ALL_OPEN, launch } from "./browser.mjs";

const url = process.argv[2] ?? "http://127.0.0.1:4810/";
const axe = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const browser = await launch({ folded: true });
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];
const flat = (s) => s.replace(/\s+/g, " ").trim();

const open = async (number, options = {}) => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, ...options });
  const pg = await context.newPage();
  pg.on("pageerror", (e) => errors.push(String(e)));
  await go(pg, number);
  return pg;
};
const go = async (pg, number) => {
  await pg.goto("about:blank");
  await pg.goto(`${url}#/projekter/${number}`);
  await pg.locator("#ending-title").waitFor();
  // The last to arrive: the records' panels.
  await pg.locator("#fitters-title").waitFor();
  await pg.locator("#project-stade").waitFor();
};
const row = (pg, id) => pg.locator(`[data-fold="${id}"]`);
const heading = (pg, id) => pg.locator(`#${id} button`);
const folded = (pg) => pg.locator("[data-folded]").evaluateAll((l) => l.map((e) => e.dataset.fold));
const lines = (pg) =>
  pg
    .locator('[data-fold="costs-title"] tbody tr:visible')
    .evaluateAll((l) => l.map((e) => e.querySelector(".line-name").textContent.trim()));
const kept = (pg) => pg.evaluate(() => localStorage.getItem("omnie.project.open"));

{
  const pg = await open("036");
  const sections = await pg.locator("[data-fold]").evaluateAll((l) => l.map((e) => e.dataset.fold));
  const away = await folded(pg);
  check(
    "every section but the forecast and the lines over budget is folded",
    away.length === sections.length - 1 && !away.includes("costs-title") && away.length >= 15,
    `${away.length} of ${sections.length}`,
  );
  check(
    "the forecast and its bridge are open",
    (await pg.locator(".ending-says").isVisible()) && (await pg.locator(".ending-bridge").isVisible()),
  );
  const over = await lines(pg);
  check(
    "only the lines over budget are shown, under their type",
    over.join("|") === "Altaner|Stål|Glas|Montage altaner (Timeløn)",
    over.join("|"),
  );
  check("the sum of every line isn't shown under a few of them", !(await pg.locator('[data-fold="costs-title"] tfoot tr').isVisible()));
  const height = await pg.evaluate(() => document.documentElement.scrollHeight);
  check("the page is under half of what it was (6,200 px)", height < 3100, `${height} px`);
  const says = flat(await row(pg, "figures-title").innerText());
  check("a folded section says its one figure", /Hvor projektet står.*184\.000/.test(says), says);
  check("and nothing else of it is in sight", !(await row(pg, "figures-title").locator(".stands").isVisible()));
  const tall = await pg.locator("[data-folded]").evaluateAll((l) => Math.max(...l.map((e) => e.getBoundingClientRect().height)));
  check("a folded section is one line", tall <= 50, `${tall} px`);

  // Opened from the far end of its row: the whole of it is the button.
  const box = await row(pg, "offer-title").boundingBox();
  await row(pg, "offer-title").scrollIntoViewIfNeeded();
  await row(pg, "offer-title").click({ position: { x: box.width - 30, y: 20 } });
  check(
    "pressed anywhere on its row, a section opens",
    (await heading(pg, "offer-title").getAttribute("aria-expanded")) === "true" && (await pg.locator(".offer-figures").isVisible()),
  );
  await heading(pg, "hours-title").focus();
  await pg.keyboard.press("Enter");
  check(
    "by the keyboard too, and the focus stays on it",
    (await pg.locator(".hours-figures").isVisible()) &&
      (await pg.evaluate(() => document.activeElement?.closest("h2")?.id)) === "hours-title",
  );
  await go(pg, "036");
  check(
    "what was opened is open the next time",
    !(await folded(pg)).includes("offer-title") && (await folded(pg)).includes("phase-title"),
    await kept(pg),
  );
  await go(pg, "038");
  check("and on another project", (await kept(pg)) === "offer-title,hours-title" && (await folded(pg)).includes("figures-title"));
  await go(pg, "036");
  await heading(pg, "offer-title").click();
  check("pressed again, it folds", (await folded(pg)).includes("offer-title") && (await kept(pg)) === "hours-title", await kept(pg));

  // Every line, and back.
  await pg.locator(".costs-all").click();
  const every = await lines(pg);
  check(
    "every line is one press away, with their sum",
    every.length > 15 && (await pg.locator('[data-fold="costs-title"] tfoot tr').isVisible()),
    `${every.length} rows`,
  );
  await pg.locator(".costs-all").click();
  check("and only those over budget again", (await lines(pg)).length === 4);
  await pg.close();
}

{
  // What leads to a section opens it: the section bar, the phase beside the title. Led to, it isn't remembered.
  const pg = await open("036");
  await pg.getByRole("navigation", { name: "Afsnit" }).getByRole("button", { name: "Disponeret" }).click();
  const at = await pg.locator("#commitments-title").boundingBox();
  check(
    "the section bar opens the section it leads to",
    !(await folded(pg)).includes("commitments-title") && at.y >= 0 && at.y < 900,
    `at ${Math.round(at.y)} px`,
  );
  await pg.locator(".phase-chip").click();
  check(
    "the phase beside the title opens Fase, on its choice",
    !(await folded(pg)).includes("phase-title") && (await pg.evaluate(() => document.activeElement?.classList.contains("phase-choice"))),
  );
  check("a section led to isn't remembered as opened", !(await kept(pg)), String(await kept(pg)));

  await pg.getByRole("button", { name: "Fold alt ud" }).click();
  check("Fold alt ud opens everything", (await folded(pg)).length === 0 && (await lines(pg)).length > 15);
  check("the checks' own list is every section there is", (await kept(pg)) === ALL_OPEN, await kept(pg));
  await pg.getByRole("button", { name: "Fold sammen" }).click();
  check("Fold sammen folds it again", (await folded(pg)).length >= 15 && (await lines(pg)).length === 4);
  await pg.close();
}

{
  const pg = await open("038");
  check(
    "a project with no line over budget says so, with no empty table",
    (await lines(pg)).length === 0 &&
      flat(await row(pg, "costs-title").innerText()).includes("Ingen linjer er over budget") &&
      !(await row(pg, "costs-title").locator("table").isVisible()),
  );
  await pg.close();
}

{
  // A line brought back within its budget stays while it is worked on.
  const pg = await open("036");
  await pg.getByRole("button", { name: /Justér.*Glas/ }).click();
  await row(pg, "costs-title").locator("input").first().fill("250000");
  await row(pg, "costs-title").locator("form").getByRole("button", { name: "Gem" }).click();
  await pg.waitForFunction(() => /2 af 15/.test(document.querySelector('[data-fold="costs-title"]')?.innerText ?? ""));
  const after = await lines(pg);
  check("a line put right stays in sight on the page it was put right on", after.includes("Glas"), after.join("|"));
  await pg.close();
}

{
  // What needs a look inside a folded section is said on its row.
  const pg = await open("036");
  const marks = () => pg.locator(".fold-look:visible").count();
  const before = await marks();
  await pg.evaluate(() => {
    const p = document.createElement("p");
    p.className = "banner warning";
    document.querySelector('[data-fold="hours-title"]').append(p);
  });
  check("a folded section with something to look at says so", before === 0 && (await marks()) === 1, `${before}, ${await marks()}`);
  await pg.close();
}

for (const [width, height] of [
  [1280, 900],
  [820, 1180],
  [390, 844],
  [320, 640],
]) {
  for (const theme of ["light", "dark"]) {
    const pg = await open("036", { viewport: { width, height } });
    await pg.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
    const over = await pg.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    const tall = await pg.locator("[data-folded]").evaluateAll((l) => Math.max(...l.map((e) => e.getBoundingClientRect().height)));
    check(`at ${width} px every row is one line and nothing is cut at the side (${theme})`, over <= 0 && tall <= 50, `${over}, ${tall} px`);
    await pg.addScriptTag({ content: axe });
    const found = await pg.evaluate(async () => {
      const r = await window.axe.run(document.querySelector("main") ?? document, {
        runOnly: ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"],
      });
      return r.violations.map((v) => `${v.id}: ${v.nodes[0]?.target}`);
    });
    check(`axe finds nothing at ${width} px (${theme})`, found.length === 0, found.join("; "));
    await pg.close();
  }
}

check("no page error", errors.length === 0, errors.join(" | "));
console.log(results.join("\n"));
await browser.close();
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
