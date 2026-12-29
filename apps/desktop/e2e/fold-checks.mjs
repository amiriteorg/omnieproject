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
  // The last to arrive: the records' panels, and Kalkyle, which waits for what the project was sold on.
  await pg.locator("#kalkyle-title").waitFor();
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
    // By what is booked in e-conomic: Stål, 274.777 of 275.120, is within its own.
    over.join("|") === "Altaner|Glas|Montage altaner (Timeløn)",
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
  check("and only those over budget again", (await lines(pg)).length === 3);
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
  check("Fold sammen folds it again", (await folded(pg)).length >= 15 && (await lines(pg)).length === 3);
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
  await pg.waitForFunction(() => /1 af 15/.test(document.querySelector('[data-fold="costs-title"]')?.innerText ?? ""));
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

{
  // The owner's recording of 2026-12-22, on an iPhone: from Fejl i Budgetark to a project on its budget, down the page and
  // along the section bar. The bar at the top never said which project it was, nothing said where on the page it had come
  // to, the arrows lay against the screen's edge, two sections had one amount and no word for it, and there was no picture.
  const phone = { viewport: { width: 440, height: 956 }, hasTouch: true, isMobile: true };
  const pg = await open("044", phone);
  // The strip at the top is there once the page's own title has scrolled away.
  const where = async () => ((await pg.locator(".topbar-where").count()) ? flat(await pg.locator(".topbar-where").innerText()) : "");
  const here = async () => (await pg.locator(".section-bar [aria-current]").allInnerTexts()).join("|");
  const scroll = async (y) => {
    await pg.evaluate((to) => window.scrollTo(0, to), y);
    await pg.waitForTimeout(500);
  };
  check(
    "at a project's top its own title says which it is, and its first section is marked",
    (await where()) === "" && (await pg.locator("main h1").isVisible()) && (await here()) === "Hvor ender vi?",
    `${await where()}, ${await here()}`,
  );
  const bars = await pg.evaluate(() => {
    const box = (s) => document.querySelector(s)?.getBoundingClientRect();
    const [sold, invoiced] = [box(".standing-sold"), box(".standing-invoiced")];
    return sold && invoiced
      ? {
          sold: Math.round(sold.width),
          invoiced: Math.round(invoiced.width),
          parts: document.querySelectorAll(".standing-sold > span").length,
          // All the room its tile has, inside its 20px edges.
          room: Math.round(box(".ending").width) - 40,
        }
      : null;
  });
  check(
    "a project on its budget has a picture: sold in its three parts, over invoiced, as long",
    bars?.parts === 3 && bars.sold === bars.invoiced && bars.sold >= bars.room - 1 && bars.room > 350,
    JSON.stringify(bars),
  );
  const said = (await pg.locator(".ending-standing").count()) ? flat(await pg.locator(".ending-standing").innerText()) : "";
  const kr = (word) => Number(said.match(new RegExp(`${word} ([\\d.]+) kr`))?.[1].replaceAll(".", ""));
  check("its parts add up to what is sold, as shown", kr("Brugt") + kr("Mangler at bruge") + kr("DB") === kr("Solgt"), said);
  const ending = flat(await pg.locator(".ending").innerText());
  check(
    "what the answer says isn't said again under it",
    !ending.includes("DB ender som") && !ending.includes("Ingen omkostningslinjer"),
    ending.slice(0, 200),
  );
  const edge = await pg.locator(".fold svg").evaluateAll((l) => Math.min(...l.map((e) => Math.round(e.getBoundingClientRect().left))));
  check("no arrow lies against the screen's edge", edge >= 18, `${edge} px`);
  // Measured, not read: kept for a screen reader only, the words were there and nobody saw them.
  const words = await pg
    .locator(":is([data-fold='figures-title'], [data-fold='payments-title']) .fold-says span")
    .evaluateAll((l) =>
      l.filter((e) => e.textContent.trim() === "Mangler at fakturere").map((e) => Math.round(e.getBoundingClientRect().width)),
    );
  check("an amount on a folded row says what it is, in sight", words.length === 2 && words.every((w) => w > 100), words.join(", "));

  await scroll(420);
  check("scrolled past its title, the bar says which project it is", (await where()) === "Nørre Allé 7", await where());
  await pg.locator(".section-bar").getByRole("button", { name: "Bemanding", exact: true }).tap();
  await pg.waitForTimeout(500);
  const chip = await pg.locator(".section-bar").getByRole("button", { name: "Bemanding", exact: true }).boundingBox();
  check(
    "a section led to is the one marked, though it can't come to the top, and is in sight in the bar",
    (await here()) === "Bemanding" && chip.x >= 0 && chip.x + chip.width <= 440,
    `${await here()}, ${Math.round(chip.x)} px`,
  );
  await scroll(0);
  check(
    "back at the top, both go back",
    (await where()) === "" && (await here()) === "Hvor ender vi?",
    `${await where()}, ${await here()}`,
  );
  await scroll(420);
  await pg.goBack().catch(() => {});
  await pg.goto(`${url}#/tidslinje`);
  await pg.locator(".timeline, h1").first().waitFor();
  await pg.waitForTimeout(300);
  check("another page's bar doesn't keep the project's name", (await where()) !== "Nørre Allé 7", await where());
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
    // The theme's colours in full: halfway from light to dark, one was read as too faint (2026-12-26, four suites at once).
    await pg.evaluate(() =>
      Promise.all(
        document
          .getAnimations()
          .filter((a) => a instanceof CSSTransition)
          .map((a) => a.finished.catch(() => undefined)),
      ),
    );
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
