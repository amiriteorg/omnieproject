// Mine timer (module 7) in the demo build (`vite --mode demo`): the demo seen as its fitter, Mads Kjær (invented), on a
// phone. The page is Mine timer and nothing else; it opens on today (Tuesday 15 December, the fixed clock) with the
// projects he is on that day; yesterday's lines come in one press and go again with Fortryd; + offers his usual day at the
// first press, a quarter of an hour after; hours typed as 7:30 are 7,5, and words aren't hours; a day over 12 hours is
// said, with the way to it; ⌘S saves, and what is saved is still there after a visit to the office; ← and → move a day,
// never into one still to come; last month, approved, is frozen; English; the way back to the office; and axe-core's WCAG
// 2.2 A and AA rules, light and dark. Invented data only. Not part of run.mjs (the desktop's dev server has no records):
//
//   bunx vite --mode demo --port 4810 --strictPort     (in apps/desktop)
//   node apps/desktop/e2e/my-hours-checks.mjs http://127.0.0.1:4810/
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { launch } from "./browser.mjs";
import { seeAs } from "./menu.mjs";

const axe = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const url = process.argv[2] ?? "http://127.0.0.1:4810/";
const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];
const MOD = process.platform === "darwin" ? "Meta" : "Control";

const audit = async (pg) => {
  await pg.addScriptTag({ content: axe });
  return pg.evaluate(async () => {
    const r = await window.axe.run(document, {
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] },
    });
    return r.violations.map(
      (v) =>
        `${v.id}: ${v.nodes
          .map((n) => n.target.join(" "))
          .slice(0, 3)
          .join(", ")}`,
    );
  });
};

const pg = await browser.newPage({ viewport: { width: 1280, height: 900 } });
pg.on("pageerror", (e) => errors.push(String(e)));
pg.on("dialog", (d) => void d.accept());
await pg.goto(url);
await pg.getByRole("heading", { name: /^(Projekter|Projects)$/ }).waitFor({ timeout: 30_000 });

const field = (project) => pg.getByRole("textbox", { name: `Timer på ${project}` });
const S036 = "036 Strandvejen 12";
const S038 = "038 Østerbrogade 88";
const S046 = "046 Valby Langgade 60";
const dayHeading = () => pg.locator(".day-card h2").innerText();
const dayTotal = () => pg.locator(".day-card header p").innerText();
const bar = () =>
  pg
    .locator(".save-bar")
    .innerText()
    .catch(() => "");
const nbsp = (text) => text.replace(/[  ]/g, " ");

// The demo, seen as its fitter: chosen in the line over the page, then on a phone.
const asFitter = async () => {
  await seeAs(pg, "demo-fitter");
  await pg.getByRole("heading", { name: "Mine timer", exact: true }).waitFor({ timeout: 15_000 });
};
await asFitter();
// The audit of 2026-12-21 (people 6): what was pressed gone, the keyboard was on the page itself. The choice is on this page
// too, and the keyboard is still on it.
await pg.waitForTimeout(150);
check(
  "switched to the fitter, the keyboard is still on who the demo is seen as",
  await pg.evaluate(() => document.activeElement?.matches(".fitter-app .demo-as") && document.activeElement.value === "demo-fitter"),
  await pg.evaluate(() => `${document.activeElement?.tagName}:${document.activeElement?.textContent?.trim().slice(0, 30)}`),
);
await pg.setViewportSize({ width: 390, height: 844 });
await pg.locator(".day-card").waitFor({ timeout: 15_000 });
check(
  "the demo seen as a fitter is Mine timer and none of the office's places",
  (await pg.locator(".sidebar, aside").count()) === 0 &&
    (await pg.getByRole("button", { name: "Projekter", exact: true }).count()) === 0 &&
    (await pg.locator(".demo-as").inputValue()) === "demo-fitter",
);
check("it opens on today", (await dayHeading()) === "Tirsdag 15. december" && (await dayTotal()).startsWith("I dag"), await dayHeading());
const pressed = await pg.locator(".week li [aria-pressed=true]").innerText();
check(
  "the week's strip has today pressed, said in full, and today's date marked",
  (await pg.locator(".week h2").innerText()).startsWith("Uge 51") &&
    (await pg.getByRole("button", { name: "tirs 15. december ingen timer", exact: true, pressed: true }).count()) === 1 &&
    (await pg.getByRole("button", { name: "man 14. december 7,5 t", exact: true }).count()) === 1 &&
    (await pg.locator(".week [aria-current=date]").count()) === 1,
  pressed,
);
check(
  "the day offers the projects he is on that day, and no other",
  (await field(S036).count()) === 1 &&
    (await field(S038).count()) === 1 &&
    (await field(S046).count()) === 1 &&
    (await pg.getByText("039 Amagerbrogade 140").count()) === 0,
);
check("a day still to come can't be chosen", await pg.locator(".week li button").nth(2).isDisabled());
check("Mine timer fits a phone's width", (await pg.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)) <= 0);
const monthBefore = await pg.locator(".month p").first().innerText();

// Yesterday's lines in one press, and back with Fortryd.
const same = pg.getByRole("button", { name: /^Samme som i går/ });
check("yesterday's lines are offered in one press", (await same.count()) === 1 && /036 4 t · 038 3,5 t/.test(nbsp(await same.innerText())));
await same.click();
check(
  "pressed, today has yesterday's projects and hours",
  (await field(S036).inputValue()) === "4" &&
    (await field(S038).inputValue()) === "3,5" &&
    (await field(S046).inputValue()) === "" &&
    nbsp(await dayTotal()).includes("7,5 t i alt") &&
    (await bar()).includes("1 dag ikke gemt"),
  nbsp(await dayTotal()),
);
await pg.getByRole("button", { name: "Fortryd" }).click();
check(
  "Fortryd takes them back, and nothing is left unsaved",
  (await field(S036).inputValue()) === "" && (await pg.locator(".save-bar").count()) === 0 && (await same.count()) === 1,
);
await same.click();

// + and −, in quarters; the first + on an empty line the rest of his usual day.
await pg.getByRole("button", { name: `Et kvarter mere på ${S046}` }).click();
check(
  "the first + on an empty line offers what is left of his usual day: a quarter of an hour here",
  (await field(S046).inputValue()) === "0,25",
);
await pg.getByRole("button", { name: `Et kvarter mere på ${S046}` }).click();
check("the next + adds a quarter of an hour", (await field(S046).inputValue()) === "0,5");
await pg.getByRole("button", { name: `Et kvarter mindre på ${S046}` }).click();
await pg.getByRole("button", { name: `Et kvarter mindre på ${S046}` }).click();
check(
  "− takes it to nothing, and the line is gone",
  (await field(S046).inputValue()) === "" && nbsp(await dayTotal()).includes("7,5 t i alt"),
);

// Typed: 7:30 is 7,5; words are said not to be hours, and Escape takes them back.
await field(S036).fill("3:30");
await field(S036).press("Enter");
check("3:30 typed is 3,5", (await field(S036).inputValue()) === "3,5" && nbsp(await dayTotal()).includes("7 t i alt"));
await field(S036).fill("fire");
await field(S036).press("Enter");
check(
  "words are said not to be hours",
  (await field(S036).getAttribute("aria-invalid")) === "true" &&
    (await pg.getByRole("alert").filter({ hasText: "Det er ikke timer" }).count()) === 1,
);
await field(S036).press("Escape");
check("Escape takes them back", (await field(S036).inputValue()) === "3,5" && (await field(S036).getAttribute("aria-invalid")) === null);

// A long day is said, with the way to it.
await field(S036).fill("10");
await field(S036).press("Enter");
const flaw = pg.locator(".flaws");
check(
  "a day over 12 hours is said",
  (await flaw.count()) === 1 && nbsp(await flaw.innerText()).includes("13,5 t på én dag. Passer det?"),
  nbsp(await flaw.innerText().catch(() => "")),
);
await field(S036).fill("4");
await field(S036).press("Enter");
check("put right, it is no longer said", (await flaw.count()) === 0);

// A note.
await pg.getByRole("button", { name: "Tilføj note" }).first().click();
const note = pg.getByRole("textbox", { name: `Note til ${S036}` });
check("Tilføj note opens the note, to type in", await note.evaluate((el) => el === document.activeElement));
await note.fill("Ventede på kran");
await note.press("Enter");

// Saved with ⌘S; still there after the office and back.
await pg.locator(".day-card h2").click();
await pg.keyboard.press(`${MOD}+s`);
// "Gemt kl. 21.12": a time, never read as the 21st of December (the QC of 2026-12-20).
await pg
  .getByText(/^Gemt kl\. \d/)
  .waitFor({ timeout: 10_000 })
  .catch(() => {});
check("⌘S saves the day, said as a time", /^Gemt kl\. \d{2}\.\d{2}/.test(await bar()), await bar());
const monthAfter = await pg.locator(".month p").first().innerText();
check("the month's hours count the day", nbsp(monthBefore) === "76 t" && nbsp(monthAfter) === "83,5 t", `${monthBefore} → ${monthAfter}`);
await pg.setViewportSize({ width: 1280, height: 900 });
await seeAs(pg, "demo");
await pg.getByRole("heading", { level: 1 }).first().waitFor({ timeout: 15_000 });
check(
  "the way back to the office is the office's page again",
  (await pg.locator(".fitter-app").count()) === 0 && (await pg.getByRole("navigation").count()) > 0,
);
await asFitter();
await pg.setViewportSize({ width: 390, height: 844 });
await pg.locator(".day-card").waitFor({ timeout: 15_000 });
check(
  "what was saved is still there",
  (await field(S036).inputValue()) === "4" &&
    (await field(S038).inputValue()) === "3,5" &&
    (await pg.getByRole("textbox", { name: `Note til ${S036}` }).inputValue()) === "Ventede på kran",
);

// The narrowest phone: the page isn't wider than it, and what isn't saved has one row (122px, half of it off the screen, 2026-12-29).
await pg.setViewportSize({ width: 320, height: 700 });
await field(S046).fill("1");
await pg.locator(".save-bar").waitFor();
const narrow = await pg.evaluate(() => ({
  wide: document.documentElement.scrollWidth,
  tall: Math.round(document.querySelector(".save-bar").getBoundingClientRect().height),
}));
check("at 320px the page fits and the save bar is one row", narrow.wide === 320 && narrow.tall <= 60, JSON.stringify(narrow));
await pg.locator(".save-bar").getByRole("button", { name: "Fortryd" }).click();
await pg.setViewportSize({ width: 390, height: 844 });

// The keyboard: ← and → move a day, never into one still to come.
await pg.locator(".day-card h2").click();
await pg.keyboard.press("ArrowLeft");
check("← shows the day before", (await dayHeading()) === "Mandag 14. december");
await pg.keyboard.press("ArrowRight");
await pg.keyboard.press("ArrowRight");
check("→ goes no further than today", (await dayHeading()) === "Tirsdag 15. december");

// Last month: approved, so frozen.
await pg.getByRole("button", { name: "Forrige måned" }).click();
check(
  "last month opens on its last day, approved and frozen",
  (await dayHeading()) === "Mandag 30. november" &&
    (await pg.getByRole("note").filter({ hasText: "Godkendt af Line Brandt" }).count()) === 1 &&
    (await pg.locator(".day-card input").evaluateAll((els) => els.every((e) => e.disabled))) &&
    (await pg.getByRole("button", { name: /^Samme som/ }).count()) === 0,
);
// The audit of 2026-12-20 (P16): the demo said November was approved on 25 November, before it was over; a month is
// approved once it has ended.
const approvedOn = (
  await pg
    .getByRole("note")
    .filter({ hasText: "Godkendt af Line Brandt" })
    .innerText()
    .catch(() => "")
).replace(/\s+/g, " ");
check("approved once the month was over: in December, not November", /Godkendt af Line Brandt \d+\. december/.test(approvedOn), approvedOn);
check("the month's chart says its hours by project in words", (await pg.locator(".month li").count()) >= 2);
check("axe: Mine timer on a phone, light", (await audit(pg)).length === 0, (await audit(pg)).join(" | "));
await pg.getByRole("button", { name: "Næste måned" }).click();
check("Næste måned comes back to this month, on today", (await dayHeading()) === "Tirsdag 15. december");
// The day shown is marked under the axis, not outlined the chart's full height: that read as a day bigger than any (the QC
// of 2026-12-20).
{
  const chosen = await pg.locator(".month-bars button[data-chosen]").evaluateAll((bs) =>
    bs.map((b) => {
      const mark = getComputedStyle(b, "::after");
      return { outline: getComputedStyle(b).outlineStyle, mark: mark.content !== "none" ? mark.height : null };
    }),
  );
  check(
    "the day shown is marked under its column, with no outline around the chart's height",
    chosen.length === 1 && chosen[0].outline === "none" && chosen[0].mark === "4px",
    JSON.stringify(chosen),
  );
}
check("axe: Mine timer on a phone, light, this month", (await audit(pg)).length === 0, (await audit(pg)).join(" | "));

// Dark, and English, from the menu.
await pg.getByRole("button", { name: "Menu" }).click();
await pg.getByRole("menuitemradio", { name: "Mørk" }).click();
await pg.waitForTimeout(200);
check("axe: Mine timer on a phone, dark", (await audit(pg)).length === 0, (await audit(pg)).join(" | "));
await pg.getByRole("button", { name: "Menu" }).click();
// The menu marks the theme chosen with a dot that can be seen.
const dot = await pg.getByRole("menuitemradio", { name: "Mørk" }).locator(".rounded-full").boundingBox();
check("the menu's dot marks the theme chosen", (dot?.width ?? 0) >= 6 && (dot?.height ?? 0) >= 6, JSON.stringify(dot));
await pg.getByRole("menuitemradio", { name: "English" }).click();
await pg.getByRole("heading", { name: "My hours", exact: true }).waitFor({ timeout: 10_000 });
await pg.locator(".day-card").waitFor({ timeout: 10_000 });
check(
  "in English",
  (await dayHeading()) === "Tuesday 15 December" &&
    (await pg.getByRole("textbox", { name: `Hours on ${S036}` }).inputValue()) === "4" &&
    (await pg.getByRole("textbox", { name: `Hours on ${S038}` }).inputValue()) === "3.5",
  await dayHeading(),
);
await pg.getByRole("button", { name: "Menu" }).click();
await pg.getByRole("menuitemradio", { name: "Dansk" }).click();
await pg
  .getByRole("menuitemradio", { name: "Lys" })
  .click()
  .catch(() => {});

check("no page errors", errors.length === 0, errors.slice(0, 3).join(" | "));
await browser.close();
for (const r of results) console.log(r);
const failed = results.filter((r) => r.startsWith("FAIL")).length;
console.log(`\n${results.length - failed} pass, ${failed} fail`);
process.exit(failed ? 1 : 0);
