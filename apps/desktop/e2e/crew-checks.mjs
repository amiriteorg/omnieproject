// Bemanding against invented data: a crew, people put on projects week by week, double bookings named, and a plan
// that can't be read left alone. The fake backend keeps the plan in the page, as crew.rs keeps it on disk. The page
// lives in the week of Monday 14 December 2026, week 51 (NOW in browser.mjs). Invented names and projects only.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { launch, OUT, opened, pressButton } from "./browser.mjs";
import { ai, p, settings } from "./tl-data.mjs";

const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];

/** The page on Bemanding (or `place`), its plan starting as `plan`; `unreadable` makes reading it fail as a broken file
 * does. A saved workbook is kept in `window.__books`. */
async function page(plan, { unreadable = false, width = 1280, height = 820, lang = "da", place = "crew", failSave = false } = {}) {
  const pg = await browser.newPage({ viewport: { width, height } });
  pg.on("pageerror", (e) => errors.push(String(e)));
  await pg.addInitScript(
    ([pf, s, a, start, broken, language, at, failing]) => {
      localStorage.setItem("omnie.lang", language);
      localStorage.setItem("omnie.place", at);
      window.__plan = start;
      window.__saves = [];
      window.__books = [];
      const answers = {
        portfolio: () => pf,
        settings: () => s,
        ai_settings: () => a,
        crew: () => {
          if (broken) throw "crew-unreadable";
          return window.__plan;
        },
        crew_save: ({ plan: next }) => {
          if (broken) throw "crew-unreadable";
          if (failing) throw "crew-not-saved";
          window.__saves.push(next);
          window.__plan = next;
          return next;
        },
        save_workbook: (x) => {
          window.__books.push(x);
          return x.name;
        },
      };
      window.__TAURI_INTERNALS__ = { invoke: async (cmd, args) => (answers[cmd] ? answers[cmd](args) : null), transformCallback: () => 0 };
    },
    [p, settings, ai, plan, unreadable, lang, place, failSave],
  );
  await pg.goto(process.argv[2]);
  await opened(pg);
  const heading = place === "crew" ? (lang === "da" ? "Bemanding" : "Crew") : "Projekter";
  await pg.getByRole("heading", { name: heading, level: 1 }).waitFor();
  return pg;
}
const saved = (pg) => pg.evaluate(() => window.__plan);
const saves = (pg) => pg.evaluate(() => window.__saves.length);
const dialog = (pg) => pg.locator("dialog.crew-dialog");
const text = (l) => l.innerText().then((s) => s.replace(/\s+/g, " ").trim());
/** The padlock chip beside the title, or "" where there is none. */
const kept = async (pg) => ((await pg.locator(".view-head .kept").count()) ? text(pg.locator(".view-head .kept")) : "");
const focused = (pg) => pg.evaluate(() => `${document.activeElement?.tagName}:${document.activeElement?.textContent?.trim() ?? ""}`);

{
  const pg = await page({ people: [], assignments: [] });
  // The plan is read before anything is said of it.
  await pg
    .getByText("Ingen på holdet endnu")
    .waitFor({ timeout: 10_000 })
    .catch(() => {});
  const body = await text(pg.locator("main"));
  check(
    "with no one yet it says what to do, and that the plan stays here",
    body.includes("Ingen på holdet endnu") && (await kept(pg)) === "Kun på denne computer",
    body.slice(0, 200),
  );
  // The audit of 2026-12-21 (shell 7): the subtitle was the privacy sentence. A chip now, the sentence behind the ⓘ.
  await pg
    .locator(".view-head button.about")
    .click({ timeout: 2000 })
    .catch(() => {});
  const head = await text(pg.locator("section.view"));
  check(
    "the ⓘ says it is never sent to e-conomic, Omnie Connect or an AI, and the subtitle no longer does",
    head.includes("sendes aldrig til e-conomic, Omnie Connect eller en AI") && (await pg.locator(".view-head .subtitle").count()) === 0,
    head,
  );
  check("Sæt på projekt waits for a person", await pg.getByRole("button", { name: "Sæt på projekt" }).isDisabled());
  check(
    "the sidebar has Bemanding, current, with ⌘4",
    (await pg.locator('.places button[aria-current="page"]').innerText()).includes("Bemanding") &&
      (await pg.locator('.places button[aria-current="page"]').getAttribute("aria-keyshortcuts")) === "Meta+4",
  );

  // Add two people; the first with a trade, typed with spaces to spare.
  await pg.getByRole("button", { name: "Tilføj person" }).click();
  await dialog(pg).waitFor();
  check("the dialog opens on the name", (await pg.evaluate(() => document.activeElement?.closest("label")?.innerText.trim())) === "Navn");
  await pg.keyboard.type("  Ida   Holm ");
  await pg.getByRole("textbox", { name: "Fag (valgfrit)", exact: true }).fill("Tømrer");
  await pg.getByRole("button", { name: "Gem", exact: true }).click();
  await dialog(pg).waitFor({ state: "detached" });
  await pg.getByRole("button", { name: "Tilføj person" }).click();
  await pg.getByRole("textbox", { name: "Navn", exact: true }).fill("Bo Lind");
  await pg.keyboard.press("Enter");
  await dialog(pg).waitFor({ state: "detached" });
  let plan = await saved(pg);
  check(
    "each person is saved, tidied, with an id",
    plan.people.length === 2 &&
      plan.people[0].name === "Ida Holm" &&
      plan.people[0].role === "Tømrer" &&
      plan.people[1].role === "" &&
      plan.people.every((x) => /^[0-9a-f-]{36}$/.test(x.id)),
    JSON.stringify(plan.people.map((x) => [x.name, x.role])),
  );
  const rows = await pg.locator(".crew-row .crew-who").allInnerTexts();
  check("the crew is listed by name", rows.map((r) => r.split("\n")[0]).join("|") === "Bo Lind|Ida Holm", rows.join("|"));
  check(
    "twelve weeks from this one, week 51",
    (await text(pg.locator(".crew-range"))) === "Uge 51 til 9",
    await text(pg.locator(".crew-range")),
  );
  // Its button says "Uge" before the number to a screen reader (place 8); the number is what the eye sees first.
  check(
    "this week is marked",
    (await pg.locator(".crew-week.current").innerText()).replace(/^Uge\s+/, "").startsWith("51") &&
      (await pg.locator(".crew-week.current button").getAttribute("data-week")) === "2026-12-14",
  );

  // Escape leaves without saving.
  const before = await saves(pg);
  await pressButton(pg.getByRole("button", { name: "Tilføj person" }));
  await pg.getByRole("textbox", { name: "Navn", exact: true }).fill("Nobody");
  await pg.keyboard.press("Escape");
  await dialog(pg).waitFor({ state: "detached" });
  check("Escape closes the dialog and saves nothing", (await saves(pg)) === before);
  check("and the focus goes back to what opened it", (await focused(pg)) === "BUTTON:Tilføj person", await focused(pg));

  // Ida on 036 from week 51 for three weeks, from the button above.
  await pg.getByRole("button", { name: "Sæt på projekt" }).click();
  await pg.getByRole("combobox", { name: "Person", exact: true }).selectOption({ label: "Ida Holm · Tømrer" });
  await pg.getByRole("combobox", { name: "Projekt", exact: true }).selectOption("036");
  check(
    "it starts in the first week shown",
    (await pg.getByRole("combobox", { name: "Fra uge", exact: true }).inputValue()) === "2026-12-14",
  );
  check(
    "a week is chosen by its number and Monday",
    (await pg.getByRole("combobox", { name: "Fra uge", exact: true }).locator("option:checked").innerText()).startsWith(
      "Uge 51 · 14. december 2026",
    ),
    await pg.getByRole("combobox", { name: "Fra uge", exact: true }).locator("option:checked").innerText(),
  );
  await pg.getByRole("spinbutton", { name: "Antal uger", exact: true }).fill("3");
  await pg.getByRole("button", { name: "Gem", exact: true }).click();
  await dialog(pg).waitFor({ state: "detached" });
  plan = await saved(pg);
  const ida = plan.people.find((x) => x.name === "Ida Holm");
  const a = plan.assignments[0];
  check(
    "the plan is saved by number, with the project's name and its Monday",
    plan.assignments.length === 1 &&
      a.person === ida.id &&
      a.project === "036" &&
      a.projectName === "Strandvejen 12" &&
      a.from === "2026-12-14" &&
      a.weeks === 3,
    JSON.stringify(a),
  );
  const bar = pg.getByRole("button", { name: "036 Strandvejen 12: uge 51 til uge 53, 3 uger. Ret" });
  check("Ida's row shows it as a bar, said in full", (await bar.count()) === 1 && (await bar.innerText()).startsWith("036"));

  // A week's empty space opens the plan for that person and week (Bo is free in week 52); where a plan is, its bar
  // takes the click instead.
  const boRow = pg.locator(".crew-row", { has: pg.getByRole("button", { name: "Bo Lind, ret" }) });
  const bo = plan.people.find((x) => x.name === "Bo Lind");
  await boRow.locator(".crew-cell").nth(1).click();
  await dialog(pg).waitFor();
  check(
    "a week's space opens it for that person and week",
    (await pg.getByRole("combobox", { name: "Person", exact: true }).inputValue()) === bo.id &&
      (await pg.getByRole("combobox", { name: "Fra uge", exact: true }).inputValue()) === "2026-12-21",
  );
  await pg.getByRole("button", { name: "Annullér" }).click();
  await dialog(pg).waitFor({ state: "detached" });
  check(
    "opened from a week's space, which takes no focus, it gives the focus to the heading",
    (await focused(pg)) === "H1:Bemanding",
    await focused(pg),
  );
  // Ida on 038 in week 52 too, from the button above.
  const idaRow = pg.locator(".crew-row", { has: pg.getByRole("button", { name: /^Ida Holm Tømrer, / }) });
  await pg.getByRole("button", { name: "Sæt på projekt" }).click();
  await pg.getByRole("combobox", { name: "Person", exact: true }).selectOption(ida.id);
  await pg.getByRole("combobox", { name: "Fra uge", exact: true }).selectOption("2026-12-21");
  await pg.getByRole("combobox", { name: "Projekt", exact: true }).selectOption("038");
  await pg.getByRole("button", { name: "Gem", exact: true }).click();
  await dialog(pg).waitFor({ state: "detached" });
  const doubles = await text(pg.locator(".crew-doubles"));
  check(
    "two projects in one week are named under the plan",
    doubles.includes("På to projekter på én gang") && doubles.includes("Ida Holm, uge 52: 036, 038"),
    doubles,
  );
  const order = await pg.evaluate(() =>
    [".crew-free", ".crew-doubles", ".crew-cash"].map((s) => document.querySelector(s)?.getBoundingClientRect().top ?? null),
  );
  check("…right under the people, before the money", order[1] >= order[0] && (order[2] === null || order[1] < order[2]), order.join(", "));
  check(
    "the overlap is on its own line, and the week is marked",
    (await idaRow.locator(".crew-bar").count()) === 2 && (await idaRow.locator(".crew-cell.double").count()) === 1,
  );
  check(
    "Ida's name carries the warning, in words for a screen reader",
    (await idaRow.locator(".crew-who").getAttribute("aria-label")) === "Ida Holm Tømrer, På to projekter i en af disse uger, ret",
    await idaRow.locator(".crew-who").getAttribute("aria-label"),
  );
  // Who is free: Bo all twelve weeks, Ida none of 51–53.
  const free = await pg.locator(".crew-free .crew-free-week .sr-only").allInnerTexts();
  // A week someone is free in is marked on their row: as many in each week as Ledige counts.
  const marked = await pg.evaluate(() => {
    const rows = [...document.querySelectorAll(".crew-rows > li")].map((li) => [...li.querySelectorAll(".crew-cell")]);
    const counted = [...document.querySelectorAll(".crew-free .crew-free-week [aria-hidden]")].map((e) => Number(e.textContent));
    return { counted, seen: counted.map((_, i) => rows.filter((cells) => cells[i]?.querySelector(".crew-open")).length) };
  });
  check(
    "a free week is marked on its person's row, as many as Ledige counts",
    marked.counted.some((n) => n > 0) && marked.counted.join() === marked.seen.join(),
    JSON.stringify(marked),
  );
  check(
    "under the crew, who is free each week, said in full",
    free.length === 12 && free[0] === "1 ledig i uge 51" && free[3] === "2 ledige i uge 1",
    free.slice(0, 4).join(" / "),
  );
  await pg.screenshot({ path: `${OUT}/crew-1280.png` });

  // Change the 038 plan to week 1 for two weeks: the double booking goes.
  await pg.getByRole("button", { name: "038 Østerbrogade 88: uge 52, 1 uge. Ret" }).click();
  await pg.getByRole("combobox", { name: "Fra uge", exact: true }).selectOption("2027-01-04");
  await pg.getByRole("spinbutton", { name: "Antal uger", exact: true }).fill("2");
  await pg.getByRole("button", { name: "Gem", exact: true }).click();
  await dialog(pg).waitFor({ state: "detached" });
  check(
    "a changed plan replaces the one before",
    (await saved(pg)).assignments.length === 2 && (await pg.locator(".crew-doubles").count()) === 0,
  );
  check(
    "and reads as it is now",
    (await pg.getByRole("button", { name: "038 Østerbrogade 88: uge 1 til uge 2, 2 uger. Ret" }).count()) === 1,
  );

  // A number of weeks out of range isn't saved.
  await pg.getByRole("button", { name: "Sæt på projekt" }).click();
  await pg.getByRole("combobox", { name: "Projekt", exact: true }).selectOption("039");
  await pg.getByRole("spinbutton", { name: "Antal uger", exact: true }).fill("0");
  check("no weeks can't be saved", await pg.getByRole("button", { name: "Gem", exact: true }).isDisabled());
  await pg.getByRole("spinbutton", { name: "Antal uger", exact: true }).fill("105");
  check("more than two years can't be saved", await pg.getByRole("button", { name: "Gem", exact: true }).isDisabled());
  await pg.keyboard.press("Escape");

  // Later and Earlier move four weeks; This week comes back.
  await pg.getByRole("button", { name: "Senere" }).click();
  check("Senere moves four weeks on", (await text(pg.locator(".crew-range"))) === "Uge 2 til 13", await text(pg.locator(".crew-range")));
  // 038 runs weeks 1 and 2: begun before the weeks shown, it starts square at their edge.
  check("a plan begun before the weeks shown starts square at the edge", (await pg.locator(".crew-bar.before").count()) === 1);
  await pg.getByRole("button", { name: "Tidligere" }).click();
  await pg.getByRole("button", { name: "Tidligere" }).click();
  check("Tidligere moves back", (await text(pg.locator(".crew-range"))) === "Uge 47 til 5", await text(pg.locator(".crew-range")));
  await pg.getByRole("button", { name: "Denne uge" }).click();
  check("Denne uge comes back", (await text(pg.locator(".crew-range"))) === "Uge 51 til 9");

  // Remove Ida: at once, though she is on two plans, both going with her; said, with Fortryd, and ⌘Z brings her and
  // them back (the QC of 2026-12-20: a second question, and no way back).
  const beforeIda = await saved(pg);
  await pg.getByRole("button", { name: /^Ida Holm Tømrer, / }).click();
  await dialog(pg).getByRole("button", { name: "Fjern" }).click();
  await dialog(pg).waitFor({ state: "detached" });
  plan = await saved(pg);
  check(
    "removing someone on a plan: gone at once, with what she was on",
    plan.people.length === 1 && plan.people[0].name === "Bo Lind" && plan.assignments.length === 0,
  );
  check("her row gone, the focus is on the page's heading", (await focused(pg)) === "H1:Bemanding", await focused(pg));
  const goneSaid = await text(pg.locator(".crew-said"));
  check("…said, with Fortryd", goneSaid === "Ida Holm er fjernet Fortryd", goneSaid);
  // ⌘Z on every system: the page is told it is on a Mac (browser.mjs), Linux in CI included.
  await pg.keyboard.press("Meta+z");
  await pg.locator(".crew-said", { hasText: "Fortrudt" }).waitFor();
  plan = await saved(pg);
  check(
    "⌘Z brings her back, with both her plans",
    JSON.stringify(plan.people) === JSON.stringify(beforeIda.people) &&
      JSON.stringify(plan.assignments) === JSON.stringify(beforeIda.assignments),
    `${plan.people.length} people, ${plan.assignments.length} plans`,
  );
  check("…and her row is there again", (await pg.getByRole("button", { name: /^Ida Holm Tømrer, / }).count()) === 1);
  await pg.close();
}

{
  // A plan on 999, a project no longer in the list, still reads, by the name it was planned under; and goes on past
  // the weeks shown.
  const pg = await page({
    people: [{ id: "p1", name: "Ida Holm", role: "" }],
    assignments: [{ id: "a1", person: "p1", project: "999", projectName: "Gammel Kongevej 1", from: "2026-11-30", weeks: 20 }],
  });
  const bar = pg.locator(".crew-bar");
  check(
    "a project gone from the list keeps its plan, by the name it had",
    (await bar.innerText()).replace(/\s+/g, " ").startsWith("999 Gammel Kongevej 1"),
  );
  check(
    "a plan from before and past the weeks shown is cut square at both ends",
    (await pg.locator(".crew-bar.before.after").count()) === 1,
  );
  check(
    "and is said so",
    ((await bar.getAttribute("aria-label")) ?? "").endsWith("fortsætter fra før disse uger, fortsætter efter disse uger"),
  );
  await bar.click();
  check(
    "changing it keeps the project, marked as no longer in the list",
    (await pg.getByRole("combobox", { name: "Projekt", exact: true }).locator("option:checked").innerText()) ===
      "999 Gammel Kongevej 1 (ikke længere på listen)",
  );
  await pg.getByRole("button", { name: "Gem", exact: true }).click();
  await dialog(pg).waitFor({ state: "detached" });
  check("and saves it with its name", (await saved(pg)).assignments[0].projectName === "Gammel Kongevej 1");
  await pg.close();
}

{
  // A plan that can't be read is said, and nothing can save over it.
  const pg = await page({ people: [], assignments: [] }, { unreadable: true });
  const banner = await text(pg.locator(".banner.critical"));
  check(
    "a plan that can't be read is said, and how to start over",
    banner.includes("Bemandingsplanens fil kan ikke læses") && banner.includes("crew.json"),
    banner,
  );
  check("and nothing offers to change it", (await pg.getByRole("button", { name: "Tilføj person" }).count()) === 0);
  await pg.close();
}

{
  // In English, and in a narrow window: the weeks scroll under the pinned names, and nothing runs past the window.
  const pg = await page(
    {
      people: [{ id: "p1", name: "Ida Holm", role: "Carpenter" }],
      assignments: [
        { id: "a1", person: "p1", project: "041", projectName: "Frederiksberg Allé 3, bagbygning", from: "2026-12-14", weeks: 1 },
      ],
    },
    { lang: "en", width: 900 },
  );
  // The title has no line under it (28 December 2026): the crew is its rows, and the answer says who is free.
  const answer = await text(pg.locator(".crew-says-text"));
  check(
    "in English it is Crew",
    (await kept(pg)) === "On this computer only" &&
      answer === "Week 51: Ida Holm is on a project, free from week 52" &&
      (await pg.locator(".crew-rows > li").count()) === 1,
    answer,
  );
  check(
    "a one-week plan is said in the singular",
    (await pg.getByRole("button", { name: "041 Frederiksberg Allé 3, bagbygning: week 51, 1 week. Change" }).count()) === 1,
  );
  check("at 900px nothing runs past the window", (await pg.evaluate(() => document.documentElement.scrollWidth)) === 900);
  await pg.screenshot({ path: `${OUT}/crew-900-en.png` });
  await pg.close();
}

for (const [width, named] of [
  [320, "Uge 51 til 53"],
  [390, "Uge 51 til 2"],
]) {
  // On a phone only the weeks that fit are shown, and the weeks' line names just those (the audit of 2026-12-21,
  // people 3): at least four once ran past the plan, two of them in sight under "Uge 51 til 1".
  const pg = await page(
    {
      people: [{ id: "p1", name: "Ida Holm", role: "Tømrer" }],
      assignments: [{ id: "a1", person: "p1", project: "036", projectName: "Strandvejen 12", from: "2026-12-14", weeks: 6 }],
    },
    { width, height: 700 },
  );
  const fit = () =>
    pg
      .locator(".tl-scroll")
      .evaluate((s) => ({ hidden: s.scrollWidth - s.clientWidth, weeks: s.querySelectorAll(".crew-weeks > *").length }));
  const at = await fit();
  check(`at ${width}px every week shown is in sight, none behind a sideways scroll`, at.weeks > 0 && at.hidden <= 1, JSON.stringify(at));
  const range = await text(pg.locator(".crew-range"));
  check(`…and the weeks' line names the ${at.weeks} shown`, range === named, range);
  if (width === 320) {
    // Three weeks shown: Senere moves three on, so none is stepped over, and Tidligere back.
    await pg.getByRole("button", { name: "Senere" }).click();
    const on = await text(pg.locator(".crew-range"));
    check("at 320px Senere moves on by the weeks shown, none skipped", on === "Uge 1 til 3", on);
    await pg.getByRole("button", { name: "Tidligere" }).click();
    const back = await text(pg.locator(".crew-range"));
    check("…and Tidligere back", back === "Uge 51 til 53", back);
    await pg.screenshot({ path: `${OUT}/crew-320.png` });
  }
  await pg.close();
}

{
  // The export: every plan by person and week, with its years, and the twelve weeks shown, a row per person.
  const pg = await page({
    people: [
      { id: "p1", name: "Ida Holm", role: "Tømrer" },
      { id: "p2", name: "Bo Lind", role: "" },
    ],
    assignments: [
      { id: "a1", person: "p1", project: "036", projectName: "Strandvejen 12", from: "2026-12-14", weeks: 3 },
      { id: "a2", person: "p2", project: "038", projectName: "Østerbrogade 88", from: "2026-12-21", weeks: 1 },
    ],
  });
  await pg.locator(".view-actions").getByRole("button", { name: "Eksportér" }).click();
  await pg.getByRole("menuitem", { name: "Excel-projektmappe (.xlsx)" }).click();
  await pg.getByText(/^Gemt som bemanding-\d{4}-\d{2}-\d{2}\.xlsx\.$/).waitFor();
  const { name, book } = await pg.evaluate(() => window.__books[0]);
  const cells = (r) => r.cells.map((c) => (c === null ? null : (c.text ?? c.count ?? null)));
  check("the export is named for Bemanding", /^bemanding-\d{4}-\d{2}-\d{2}\.xlsx$/.test(name), name);
  check("its sheets: the plans, and week by week", book.sheets.map((s) => s.name).join("|") === "Bemanding|Uge for uge");
  // The list's name, a row of air, its column heads, then a row per plan.
  const first = cells(book.sheets[0].rows[3]);
  check(
    "a plan: person, trade, project, its name, first and last week with their years, and how many weeks",
    JSON.stringify(first) === JSON.stringify(["Bo Lind", null, "038", "Østerbrogade 88", "Uge 52, 2026", "Uge 52, 2026", 1]),
    JSON.stringify(first),
  );
  const ida = book.sheets[1].rows.map(cells).find((r) => r[0] === "Ida Holm");
  check(
    "week by week, the projects each week",
    JSON.stringify(ida?.slice(0, 6)) === JSON.stringify(["Ida Holm", "Tømrer", "036", "036", "036", null]),
    JSON.stringify(ida),
  );
  await pg.close();
}

{
  // A project's page says who is on it and when; one with no one says so; with no crew at all, nothing is said.
  const plan = {
    people: [{ id: "p1", name: "Ida Holm", role: "Tømrer" }],
    assignments: [{ id: "a1", person: "p1", project: "036", projectName: "Strandvejen 12", from: "2026-12-14", weeks: 3 }],
  };
  let pg = await page(plan, { place: "projects" });
  await pg.getByRole("button", { name: "Strandvejen 12" }).click();
  await pg.locator(".crumbs").waitFor();
  const section = pg.locator("section.crew-on");
  await section.waitFor();
  const said = await text(section);
  check(
    "a project's page says who is on it, which weeks, now, and the dates",
    said.includes("Bemanding") &&
      said.includes("Ida Holm Tømrer") &&
      said.includes("Uge 51 til uge 53 nu") &&
      said.includes("14.12.2026–03.01.2027"),
    said,
  );
  await section.getByRole("button", { name: "Åbn Bemanding" }).click();
  await pg.getByRole("heading", { name: "Bemanding", level: 1 }).waitFor();
  check(
    "Åbn Bemanding goes there, its place current in the sidebar, focus on the heading",
    (await pg.locator('.places button[aria-current="page"]').innerText()).includes("Bemanding") && (await focused(pg)) === "H1:Bemanding",
    await focused(pg),
  );
  await pg
    .locator(".places")
    .getByRole("button", { name: /^Projekter/ })
    .click();
  await pg.getByRole("heading", { name: "Projekter", level: 1 }).waitFor();
  await pg.getByRole("button", { name: "Amagerbrogade 140" }).click();
  await pg.locator(".crumbs").waitFor();
  await section.waitFor();
  check(
    "one with no one on it says so, and still offers Åbn Bemanding",
    (await text(section)).includes("Ingen uger planlagt.") && (await section.getByRole("button", { name: "Åbn Bemanding" }).isVisible()),
  );
  // Put someone on it from here: the plan dialog with the project chosen, the panel says them after.
  await pressButton(section.getByRole("button", { name: "Planlæg uger" }));
  const planDialog = pg.locator("dialog.crew-dialog");
  await planDialog.waitFor();
  check(
    "Planlæg uger opens the plan dialog with this project chosen",
    (await planDialog.getByRole("combobox", { name: "Projekt", exact: true }).inputValue()) === "039",
  );
  await planDialog.getByRole("spinbutton", { name: "Antal uger", exact: true }).fill("2");
  await planDialog.getByRole("button", { name: "Gem", exact: true }).click();
  await planDialog.waitFor({ state: "detached" });
  const added = (await pg.evaluate(() => window.__plan)).assignments.find((a) => a.project === "039");
  check(
    "saved on the project, and the panel says who",
    added?.weeks === 2 && added?.projectName === "Amagerbrogade 140" && (await text(section)).includes("Ida Holm Tømrer"),
    JSON.stringify(added),
  );
  check("the focus goes back to Planlæg uger", (await focused(pg)) === "BUTTON:Planlæg uger", await focused(pg));
  await pg.close();
  pg = await page({ people: [], assignments: [] }, { place: "projects" });
  await pg.getByRole("button", { name: "Strandvejen 12" }).click();
  await pg.locator(".crumbs").waitFor();
  await pg.waitForTimeout(300);
  check("with no crew at all, a project's page says nothing of it", (await pg.locator("section.crew-on").count()) === 0);
  await pg.close();
  // A plan that can't be read: a project's page says nothing of it (Bemanding says why), and nothing breaks.
  pg = await page(plan, { place: "projects", unreadable: true });
  await pg.getByRole("button", { name: "Strandvejen 12" }).click();
  await pg.locator(".crumbs").waitFor();
  await pg.waitForTimeout(300);
  check("with a plan that can't be read, a project's page says nothing of it", (await pg.locator("section.crew-on").count()) === 0);
  await pg.close();
}

{
  // One trade at a time: the rows, who is free and the double bookings follow it.
  const pg = await page({
    people: [
      { id: "p1", name: "Ida Holm", role: "Tømrer" },
      { id: "p2", name: "Bo Lind", role: "Maler" },
      { id: "p3", name: "Åse Berg", role: "Tømrer" },
    ],
    assignments: [
      { id: "a1", person: "p1", project: "036", projectName: "Strandvejen 12", from: "2026-12-14", weeks: 1 },
      { id: "a2", person: "p2", project: "038", projectName: "Østerbrogade 88", from: "2026-12-14", weeks: 1 },
      { id: "a3", person: "p2", project: "039", projectName: "Amagerbrogade 140", from: "2026-12-14", weeks: 1 },
    ],
  });
  const names = () => pg.locator(".crew-row .crew-person").allInnerTexts();
  const freeFirst = () => pg.locator(".crew-free .crew-free-week .sr-only").first().innerText();
  const trade = pg.getByRole("combobox", { name: "Fag", exact: true });
  check(
    "with two trades, a trade filter, all trades at first",
    (await trade.inputValue()) === "" && (await trade.locator("option").allInnerTexts()).join("|") === "Alle fag|Maler|Tømrer",
  );
  check("all at first: three rows, one free in week 51", (await names()).length === 3 && (await freeFirst()) === "1 ledig i uge 51");
  await trade.selectOption("Tømrer");
  check(
    "Tømrer: their rows alone, who of them is free, no one else's double booking",
    (await names()).join("|") === "Ida Holm|Åse Berg" &&
      (await freeFirst()) === "1 ledig i uge 51" &&
      (await pg.locator(".crew-doubles").count()) === 0,
    `${(await names()).join("|")} / ${await freeFirst()}`,
  );
  await trade.selectOption("Maler");
  check(
    "Maler: Bo, busy, and his double booking",
    (await names()).join("|") === "Bo Lind" &&
      (await freeFirst()) === "Ingen ledige i uge 51" &&
      (await pg.locator(".crew-doubles").count()) === 1,
  );
  await trade.selectOption("");
  check("all trades again", (await names()).length === 3);
  // The review of #67: what is shown is said, and the filter never hides anyone without its control in sight.
  await trade.selectOption("Tømrer");
  check(
    "a trade chosen is said with how many",
    (await text(pg.locator(".crew-range"))).endsWith("· Tømrer: 2 af 3"),
    await text(pg.locator(".crew-range")),
  );
  await pg.getByRole("button", { name: "Tilføj person" }).click();
  await pg.getByRole("textbox", { name: "Navn", exact: true }).fill("Kim Ry");
  await pg.getByRole("textbox", { name: "Fag (valgfrit)", exact: true }).fill("Maler");
  await pg.getByRole("button", { name: "Gem", exact: true }).click();
  await dialog(pg).waitFor({ state: "detached" });
  check(
    "someone saved with another trade than the one shown: all trades again, so they are in sight",
    (await trade.inputValue()) === "" && (await names()).includes("Kim Ry"),
    `${await trade.inputValue()} / ${(await names()).join("|")}`,
  );
  await trade.selectOption("Maler");
  for (const who of ["Bo Lind", "Kim Ry"]) {
    await pg.getByRole("button", { name: new RegExp(`^${who} Maler, `) }).click();
    await dialog(pg).getByRole("button", { name: "Fjern" }).click();
    const asks = dialog(pg).locator(".crew-ask");
    if (await asks.count()) await asks.getByRole("button", { name: "Fjern" }).click();
    await dialog(pg).waitFor({ state: "detached" });
  }
  check(
    "the chosen trade's last person gone, one trade left: no filter, and everyone shown",
    (await trade.count()) === 0 && (await names()).join("|") === "Ida Holm|Åse Berg",
    (await names()).join("|"),
  );
  await pg.getByRole("button", { name: "Tilføj person" }).click();
  await pg.getByRole("textbox", { name: "Navn", exact: true }).fill("Ny Maler");
  await pg.getByRole("textbox", { name: "Fag (valgfrit)", exact: true }).fill("Maler");
  await pg.getByRole("button", { name: "Gem", exact: true }).click();
  await dialog(pg).waitFor({ state: "detached" });
  check(
    "that trade back: the filter is there again, but not taken up by itself",
    (await trade.inputValue()) === "" && (await names()).length === 3,
    `${await trade.inputValue()} / ${(await names()).join("|")}`,
  );
  await pg.close();
}

{
  // A trade written two ways is one: the field always shows the trade applied, in the spelling it lists (the review of #67).
  const pg = await page({
    people: [
      { id: "p1", name: "Ane Bo", role: "Tømrer" },
      { id: "p2", name: "Bent Ry", role: "Maler" },
      { id: "p3", name: "Carl Ek", role: "tømrer" },
    ],
    assignments: [],
  });
  const trade = pg.getByRole("combobox", { name: "Fag", exact: true });
  check("Tømrer and tømrer are one trade", (await trade.locator("option").allInnerTexts()).join("|") === "Alle fag|Maler|Tømrer");
  await trade.selectOption("Tømrer");
  await pg.getByRole("button", { name: /^Ane Bo Tømrer, / }).click();
  await dialog(pg).getByRole("button", { name: "Fjern" }).click();
  await dialog(pg).waitFor({ state: "detached" });
  const names = await pg.locator(".crew-row .crew-person").allInnerTexts();
  const showing = await trade.locator("option:checked").innerText();
  check(
    "its first spelling gone, the field shows the trade still applied, as it now lists it",
    showing === "tømrer" && names.join("|") === "Carl Ek",
    `${showing} / ${names.join("|")}`,
  );
  await pg.close();
}

{
  // Before saving, the assignment dialog warns when a person is already on another project in any of those weeks,
  // including weeks outside the twelve shown, without blocking save; same project or non-overlapping weeks stay quiet.
  const pg = await page({
    people: [
      { id: "p1", name: "Ida Holm", role: "Tømrer" },
      { id: "p2", name: "Bo Lind", role: "Maler" },
    ],
    assignments: [
      { id: "a1", person: "p1", project: "036", projectName: "Strandvejen 12", from: "2026-12-14", weeks: 3 },
      // Farther out (beyond the 12 weeks shown): week 14, 2027.
      { id: "a2", person: "p1", project: "038", projectName: "Østerbrogade 88", from: "2027-04-05", weeks: 2 },
    ],
  });
  await pg.getByRole("button", { name: "Sæt på projekt" }).click();
  const d = dialog(pg);
  await d.waitFor();
  const warn = d.locator(".crew-overlap");
  // Bo Lind sorts first; choose Ida Holm, who has 036 in weeks 51–53 and 038 in weeks 14–15.
  await d.getByRole("combobox", { name: "Person" }).selectOption("p1");
  check("no overlap warning before a project is chosen", (await warn.count()) === 0);
  await d.getByRole("combobox", { name: "Projekt" }).selectOption("036");
  check("same project is not warned as a double booking", (await warn.count()) === 0);
  await d.getByRole("combobox", { name: "Projekt" }).selectOption("039");
  await warn.waitFor();
  const oneWeek = await text(warn);
  check(
    "warns for a single overlapping week with the other project's name",
    oneWeek === "Ida Holm er allerede på 036 Strandvejen 12 i uge 51.",
    oneWeek,
  );
  await d.getByRole("spinbutton", { name: "Antal uger" }).fill("3");
  const rangeText = await text(warn);
  check(
    "updates to a week range as duration grows",
    rangeText === "Ida Holm er allerede på 036 Strandvejen 12 i uge 51 til uge 53.",
    rangeText,
  );
  // Extend to 18 weeks so it also hits 038 in weeks 14–15, outside the 12 weeks shown.
  await d.getByRole("spinbutton", { name: "Antal uger" }).fill("18");
  const manyText = await text(warn);
  check(
    "lists multiple overlaps, including weeks outside the twelve shown",
    manyText.includes("Ida Holm er allerede sat på:") &&
      manyText.includes("036 Strandvejen 12: uge 51 til uge 53") &&
      manyText.includes("038 Østerbrogade 88: uge 14 til uge 15"),
    manyText,
  );
  // Switching to a free person clears the warning.
  await d.getByRole("combobox", { name: "Person" }).selectOption("p2");
  check("switching to a free person clears the warning", (await warn.count()) === 0);
  // Back to Ida Holm: saving is still allowed even with an overlap warning.
  await d.getByRole("combobox", { name: "Person" }).selectOption("p1");
  await d.getByRole("spinbutton", { name: "Antal uger" }).fill("1");
  check("save stays enabled while warned", await d.getByRole("button", { name: "Gem", exact: true }).isEnabled());
  await d.getByRole("button", { name: "Gem", exact: true }).click();
  await d.waitFor({ state: "detached" });
  // Re-opening the saved bar shows the overlap on open, and ignores itself when moved to a free week.
  await pg.getByRole("button", { name: /^039 Amagerbrogade 140: uge 51,/ }).click();
  await d.waitFor();
  check(
    "editing an overlapping bar shows the warning on open",
    (await text(warn)) === "Ida Holm er allerede på 036 Strandvejen 12 i uge 51.",
  );
  await d.getByRole("combobox", { name: "Fra uge" }).selectOption("2027-01-04");
  check("moving it to a free week clears the warning", (await warn.count()) === 0);
  // Changing person while editing checks overlaps for the newly selected person.
  await d.getByRole("combobox", { name: "Fra uge" }).selectOption("2026-12-14");
  await d.getByRole("combobox", { name: "Person" }).selectOption("p2");
  check("changing person while editing clears the old person's overlap", (await warn.count()) === 0);
  await pg.keyboard.press("Escape");
  await d.waitFor({ state: "detached" });
  await pg.close();
}

{
  // Multi-year plans name the year so repeated ISO week numbers stay distinct, and tall overlap lists keep the dialog
  // inside the viewport with Gem reachable by scrolling (the review of #69).
  const longName = "Frederiksberg Allé, bagbygning, altaner og facaderenovering, etape vest";
  const pg = await page(
    {
      people: [{ id: "p1", name: "Ida Holm", role: "Tømrer" }],
      assignments: [
        { id: "y1", person: "p1", project: "036", projectName: "Strandvejen 12", from: "2026-12-21", weeks: 1 },
        { id: "y2", person: "p1", project: "036", projectName: "Strandvejen 12", from: "2027-12-27", weeks: 1 },
      ],
    },
    { width: 640, height: 450 },
  );
  await pg.getByRole("button", { name: "Sæt på projekt" }).click();
  const d = dialog(pg);
  await d.waitFor();
  await d.getByRole("combobox", { name: "Projekt" }).selectOption("039");
  await d.getByRole("spinbutton", { name: "Antal uger" }).fill("104");
  const warn = d.locator(".crew-overlap");
  await warn.waitFor();
  const repeated = await text(warn);
  check(
    "multi-year plan names the year so repeated week 52 bullets stay distinct",
    repeated.includes("036 Strandvejen 12: uge 52, 2026") && repeated.includes("036 Strandvejen 12: uge 52, 2027"),
    repeated,
  );
  await pg.close();

  const many = await page(
    {
      people: [{ id: "p1", name: "Ida Holm", role: "Tømrer" }],
      assignments: Array.from({ length: 7 }, (_, i) => ({
        id: `m${i}`,
        person: "p1",
        project: String(100 + i),
        projectName: `${longName} ${i + 1}`,
        from: "2026-12-14",
        weeks: 2,
      })),
    },
    { width: 640, height: 450 },
  );
  await many.getByRole("button", { name: "Sæt på projekt" }).click();
  const md = dialog(many);
  await md.waitFor();
  await md.getByRole("combobox", { name: "Projekt" }).selectOption("039");
  const mwarn = md.locator(".crew-overlap");
  await mwarn.waitFor();
  const capped = await text(mwarn);
  check(
    "caps past six overlaps to five plus a count of the rest",
    (await mwarn.locator("li").count()) === 5 && capped.includes("… og 2 flere."),
    capped,
  );
  const fit = await md.evaluate((el) => {
    const rect = el.getBoundingClientRect();
    el.scrollTop = el.scrollHeight;
    const save = el.querySelector('button[type="submit"]')?.getBoundingClientRect();
    return { dlgBottom: rect.bottom, saveBottom: save?.bottom ?? 9999, vh: window.innerHeight };
  });
  check(
    "tall overlap dialog stays inside a 200%-zoomed viewport with Gem reachable",
    fit.dlgBottom <= fit.vh && fit.saveBottom <= fit.vh,
    JSON.stringify(fit),
  );
  await many.close();
}

{
  // Changing a plan whose project is in the list offers "Åbn projekt" in the dialog heading: initial focus stays on
  // Person, clicking it opens the project without saving unsaved edits, its breadcrumb leads back to Bemanding, and a
  // new plan or a project no longer in the list omits the button.
  const pg = await page({
    people: [{ id: "p1", name: "Ida Holm", role: "Tømrer" }],
    assignments: [
      { id: "a1", person: "p1", project: "036", projectName: "Strandvejen 12", from: "2026-12-14", weeks: 2 },
      { id: "a2", person: "p1", project: "999", projectName: "Gammel Kongevej 1", from: "2027-01-04", weeks: 1 },
    ],
  });
  await pg.getByRole("button", { name: "Sæt på projekt" }).click();
  const d = dialog(pg);
  await d.waitFor();
  await d.getByRole("combobox", { name: "Projekt" }).selectOption("036");
  check("new plan dialog omits Åbn projekt", (await d.getByRole("button", { name: "Åbn projekt" }).count()) === 0);
  await pg.keyboard.press("Escape");
  await d.waitFor({ state: "detached" });

  // Unlisted project (999): no project page to open.
  await pg.getByRole("button", { name: /^999 Gammel Kongevej 1:/ }).click();
  await d.waitFor();
  check("plan for a project no longer in the list omits Åbn projekt", (await d.getByRole("button", { name: "Åbn projekt" }).count()) === 0);
  await pg.keyboard.press("Escape");
  await d.waitFor({ state: "detached" });

  // Listed project (036): initial focus lands directly on Person; switching project updates Åbn projekt; edits aren't
  // saved when opening the project; breadcrumb goes back.
  await pg.getByRole("button", { name: /^036 Strandvejen 12:/ }).click();
  await d.waitFor();
  const initialField = await pg.evaluate(
    () =>
      `${document.activeElement?.tagName}:${document.activeElement?.closest("label")?.querySelector(".crew-label")?.textContent?.trim() ?? ""}`,
  );
  const openBtn = d.getByRole("button", { name: /^Åbn projekt( uden at gemme)?$/ });
  check(
    "editing a listed project offers Åbn projekt while keeping initial focus on Person",
    (await openBtn.isVisible()) && initialField === "SELECT:Person",
    initialField,
  );
  await d.getByRole("combobox", { name: "Projekt" }).selectOption("039");
  check(
    "switching project in the dialog updates Åbn projekt's target",
    (await openBtn.getAttribute("title")) === "039 Amagerbrogade 140",
    await openBtn.getAttribute("title"),
  );
  await d.getByRole("combobox", { name: "Projekt" }).selectOption("036");
  check("unchanged, it is plain Åbn projekt", (await openBtn.innerText()).trim() === "Åbn projekt", await openBtn.innerText());
  const fromWeek = d.getByRole("combobox", { name: "Fra uge", exact: true });
  const firstFrom = await fromWeek.inputValue();
  await fromWeek.selectOption("2026-12-21");
  const movedSays = (await openBtn.innerText()).trim();
  await fromWeek.selectOption(firstFrom);
  check(
    "another week says it, and back again it is plain",
    movedSays === "Åbn projekt uden at gemme" && (await openBtn.innerText()).trim() === "Åbn projekt",
    `${movedSays} / ${(await openBtn.innerText()).trim()}`,
  );
  await d.getByRole("spinbutton", { name: "Antal uger" }).fill("5");
  check(
    "changed, it says it opens without saving",
    (await openBtn.innerText()).trim() === "Åbn projekt uden at gemme",
    await openBtn.innerText(),
  );
  await openBtn.click();
  await pg.locator(".crumbs").waitFor();
  check(
    "Åbn projekt opens the project without saving, with Bemanding as breadcrumb and sidebar current",
    (await saves(pg)) === 0 &&
      (await pg.locator(".crumbs .crumb").innerText()) === "Bemanding" &&
      (await pg.locator('.places button[aria-current="page"]').innerText()).includes("Bemanding") &&
      (await focused(pg)) === "H1:Strandvejen 12",
    `${await saves(pg)} / ${await pg.locator(".crumbs .crumb").innerText()} / ${await focused(pg)}`,
  );
  await pg.locator(".crumbs .crumb").click();
  await pg.getByRole("heading", { name: "Bemanding", level: 1 }).waitFor();
  check("breadcrumb leads back to Bemanding with focus on the heading", (await focused(pg)) === "H1:Bemanding", await focused(pg));
  // Pressing Enter in Antal uger submits the form rather than activating Åbn projekt.
  await pg.getByRole("button", { name: /^036 Strandvejen 12:/ }).click();
  await d.waitFor();
  const weeksInput = d.getByRole("spinbutton", { name: "Antal uger" });
  await weeksInput.fill("3");
  await weeksInput.press("Enter");
  await d.waitFor({ state: "detached" });
  check(
    "Enter in Antal uger saves the plan instead of opening the project",
    (await saves(pg)) === 1 && (await pg.locator("h1").innerText()) === "Bemanding",
    `${await saves(pg)} / ${await pg.locator("h1").innerText()}`,
  );
  // Opening a project via Gå til while on Bemanding also leads back to Bemanding.
  await pg.keyboard.press("Meta+k");
  await pg.locator(".palette input").waitFor();
  await pg.keyboard.type("amager");
  await pg.keyboard.press("Enter");
  await pg.locator(".crumbs").waitFor();
  check(
    "Gå til from Bemanding keeps Bemanding as the project's breadcrumb",
    (await pg.locator(".crumbs .crumb").innerText()) === "Bemanding",
    await pg.locator(".crumbs .crumb").innerText(),
  );
  await pg.close();
}

{
  // A save that fails is said in the dialog, where the person is, and the dialog stays with what was chosen.
  const pg = await page({ people: [{ id: "p1", name: "Ida Holm", role: "Tømrer" }], assignments: [] }, { failSave: true });
  await pg.getByRole("button", { name: "Sæt på projekt" }).click();
  const d = pg.locator("dialog.crew-dialog");
  await d.getByRole("combobox", { name: "Projekt", exact: true }).selectOption("036");
  await d.getByRole("button", { name: "Gem", exact: true }).click();
  await d.locator(".banner.critical").waitFor();
  check(
    "a failed save is said in the dialog, which stays open with the project chosen",
    (await text(d.locator(".banner.critical"))).includes("Bemandingsplanen kunne ikke gemmes") &&
      (await d.getByRole("combobox", { name: "Projekt", exact: true }).inputValue()) === "036",
  );
  await pg.close();
}

{
  // The QC of 2026-12-20: every bar was the same slate, and a short one cut its name to "041 Fr…". A project has its
  // own colour, the same on every row; a bar too short for its name says the number, the name in its label.
  const pg = await page({
    people: [
      { id: "p1", name: "Ida Holm", role: "" },
      { id: "p2", name: "Bo Lind", role: "" },
    ],
    assignments: [
      { id: "a1", person: "p1", project: "036", projectName: "Strandvejen 12", from: "2026-12-14", weeks: 4 },
      { id: "a2", person: "p2", project: "036", projectName: "Strandvejen 12", from: "2026-12-14", weeks: 4 },
      { id: "a3", person: "p2", project: "041", projectName: "Frederiksberg Allé 3, bagbygning", from: "2027-01-11", weeks: 1 },
    ],
  });
  const bars = await pg.locator(".crew-bar").evaluateAll((bs) =>
    bs.map((b) => ({
      project: b.querySelector("span")?.textContent,
      edge: getComputedStyle(b).boxShadow,
      text: b.innerText.trim(),
      label: b.getAttribute("aria-label") ?? "",
    })),
  );
  const of = (n) => bars.filter((b) => b.project === n);
  check(
    "a project has its own colour, the same on every row",
    of("036").length === 2 && of("036")[0].edge === of("036")[1].edge && of("041")[0]?.edge !== of("036")[0].edge,
    bars.map((b) => `${b.project} ${b.edge}`).join(" | "),
  );
  check(
    "a bar too short for its name says the number, the name still in its label",
    of("041")[0]?.text === "041" && of("041")[0]?.label.includes("Frederiksberg Allé 3, bagbygning"),
    JSON.stringify(of("041")[0]),
  );
  await pg.close();
}

{
  // The owner's decision of 2026-12-22: a colour per project. Eight on one page, no two alike, in either theme.
  const pg = await page({
    people: [{ id: "p1", name: "Ida Holm", role: "" }],
    assignments: Array.from({ length: 8 }, (_, i) => ({
      id: `a${i}`,
      person: "p1",
      project: `03${i}`,
      projectName: "",
      from: "2026-12-14",
      weeks: 2,
    })),
  });
  for (const theme of ["light", "dark"]) {
    await pg.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
    const edges = await pg.locator(".crew-bar").evaluateAll((bs) => bs.map((b) => getComputedStyle(b).getPropertyValue("--bar")));
    check(`eight projects have eight colours (${theme})`, edges.length === 8 && new Set(edges).size === 8, edges.join(" "));
  }
  await pg.close();
}

// ── Who is free in the weeks asked (place 8 of docs/plans/thinking-out-loud.md) ────────────────────────────────────────
{
  const axe = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
  // Week 51 is 14 December 2026; 2026 has a week 53. Ida: weeks 51–52; Bo: 51–3; Alma: 1–2; Carl: none.
  const plan = {
    people: [
      { id: "q1", name: "Ida Testesen", role: "Tømrer" },
      { id: "q2", name: "Bo Prøve", role: "Montør" },
      { id: "q3", name: "Alma Eksempel", role: "Smed" },
      { id: "q4", name: "Carl Demo", role: "Montør" },
    ],
    assignments: [
      { id: "b1", person: "q1", project: "036", projectName: "Testvej 1", from: "2026-12-14", weeks: 2 },
      { id: "b2", person: "q2", project: "038", projectName: "Prøvegade 3", from: "2026-12-14", weeks: 6 },
      { id: "b3", person: "q3", project: "041", projectName: "Eksempelvej 9", from: "2027-01-04", weeks: 2 },
    ],
  };
  /** Who the plan itself has on no project in every week from `from` for `n` weeks: worked out here, apart from the page. */
  const freeHere = (from, n) => {
    const day = (d) => Date.parse(`${d}T00:00:00Z`);
    const weeks = Array.from({ length: n }, (_, i) => day(from) + i * 7 * 86_400_000);
    const busy = (id, w) => plan.assignments.some((a) => a.person === id && day(a.from) <= w && w < day(a.from) + a.weeks * 7 * 86_400_000);
    return plan.people
      .filter((p) => weeks.every((w) => !busy(p.id, w)))
      .map((p) => p.name)
      .sort((a, b) => a.localeCompare(b, "da"));
  };
  const pg = await page(plan);
  const says = () => text(pg.locator(".crew-says-text"));
  const order = async () => (await pg.locator(".crew-rows .crew-person").allInnerTexts()).join(", ");
  const week = (monday) => pg.locator(`.crew-head button[data-week="${monday}"]`);
  const glides = () => pg.evaluate(() => document.getAnimations().filter((a) => a.id === "glide").length);
  const settled = () => pg.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))));
  const byName = "Alma Eksempel, Bo Prøve, Carl Demo, Ida Testesen";
  const rest = "Uge 51: Alma Eksempel og Carl Demo er ledige";
  const underlined = () =>
    pg.evaluate(() =>
      [...document.querySelectorAll(".crew-head .crew-week")]
        .filter((w) => getComputedStyle(w).boxShadow.includes("inset"))
        .map((w) => w.querySelector("button[data-week]")?.getAttribute("data-week"))
        .join(", "),
    );
  check("Bemanding leads with its answer: who is free this week, by name", (await says()) === rest, await says());
  check(
    "…the same people the plan has on no project, and as many as Ledige counts",
    freeHere("2026-12-14", 1).join(" og ") === "Alma Eksempel og Carl Demo" &&
      (await text(pg.locator(".crew-free-week").first())).startsWith("2"),
    await text(pg.locator(".crew-free-week").first()),
  );
  const look = await pg.locator(".crew-says-text").evaluate((el) => {
    const s = getComputedStyle(el);
    const h1 = getComputedStyle(document.querySelector("h1"));
    return { size: s.fontSize, weight: s.fontWeight, color: s.color, ink: h1.color, live: el.getAttribute("aria-live") };
  });
  check(
    "…at 20px, semibold, in the titles' solid ink, said to a screen reader as it changes",
    look.size === "20px" && look.weight === "590" && look.color === look.ink && look.live === "polite",
    JSON.stringify(look),
  );

  // ── Take hold: a drag across the weeks' numbers ──
  const a = await week("2027-01-04").boundingBox();
  const b = await week("2027-01-11").boundingBox();
  await pg.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await pg.mouse.down();
  await pg.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 5 });
  await pg.mouse.up();
  const moving = await glides();
  check(
    "a drag across weeks 1–2: who is free all the way, as the plan has it",
    (await says()) === "Uge 1–2: Carl Demo og Ida Testesen er ledige hele vejen" &&
      freeHere("2027-01-04", 2).join(" og ") === "Carl Demo og Ida Testesen",
    await says(),
  );
  check(
    "…and the crew re-sorted, those free first, the rows gliding to their places",
    (await order()) === "Carl Demo, Ida Testesen, Alma Eksempel, Bo Prøve" && moving > 0,
    `${await order()} · ${moving} gliding`,
  );
  const marks = await pg.evaluate(() => {
    const head = [...document.querySelectorAll(".crew-head .crew-week")].filter((w) => getComputedStyle(w).boxShadow.includes("inset"));
    return { underlined: head.length, current: document.activeElement?.getAttribute("data-week") ?? "" };
  });
  check("…the weeks taken underlined, and only they", marks.underlined === 2, JSON.stringify(marks));
  await settled();

  // ── Shift and the arrows, a plain arrow, Escape, Enter ──
  await week("2026-12-21").focus();
  await pg.keyboard.press("Shift+ArrowRight");
  check(
    "Shift and an arrow take weeks 52–53",
    (await says()) === "Uge 52–53: Alma Eksempel og Carl Demo er ledige hele vejen" &&
      (await order()) === "Alma Eksempel, Carl Demo, Ida Testesen, Bo Prøve",
    `${await says()} · ${await order()}`,
  );
  await pg.keyboard.press("ArrowRight");
  check(
    "a plain arrow puts the crew back, by name",
    (await says()) === rest &&
      (await order()) === byName &&
      (await pg.evaluate(() => document.activeElement?.getAttribute("data-week"))) === "2027-01-04",
    `${await says()} · ${await order()}`,
  );
  await pg.keyboard.press("Shift+ArrowLeft");
  await pg.keyboard.press("Escape");
  check("Escape puts the crew back", (await says()) === rest && (await order()) === byName, await says());
  await pg.keyboard.press("Enter");
  const one = await says();
  const oneWeek = await underlined();
  await pg.keyboard.press("Enter");
  check(
    "Enter takes the week, and again puts the crew back",
    one === "Uge 53: Alma Eksempel, Carl Demo og Ida Testesen er ledige" &&
      oneWeek === "2026-12-28" &&
      (await underlined()) === "" &&
      freeHere("2026-12-28", 1).length === 3 &&
      (await says()) === rest,
    `${one} · ${oneWeek} · ${await says()}`,
  );
  await settled();

  // ── Læg tilbage ──
  await week("2027-01-04").focus();
  await pg.keyboard.press("Shift+ArrowRight");
  const putBack = pg.getByRole("button", { name: "Læg tilbage" });
  await putBack.click();
  check(
    "Læg tilbage puts the crew back, goes, and hands the keyboard to the weeks",
    (await says()) === rest &&
      (await putBack.count()) === 0 &&
      (await pg.evaluate(() => document.activeElement?.getAttribute("data-week"))) === "2027-01-11",
    await says(),
  );
  await settled();

  // ── One trade: its people only ──
  await pg.getByRole("combobox", { name: "Fag" }).selectOption("Tømrer");
  await week("2026-12-14").focus();
  await pg.keyboard.press("Shift+ArrowRight");
  check(
    "one trade: its one person on a project, and when they are free",
    (await says()) === "Uge 51–52: Ida Testesen er sat på, ledig fra uge 53",
    await says(),
  );
  await pg.getByRole("combobox", { name: "Fag" }).selectOption("Smed");
  await week("2026-12-28").focus();
  await pg.keyboard.press("Shift+ArrowRight");
  check(
    "nobody free all the way: how many are part of it",
    (await says()) === "Uge 53–1: ingen er ledige hele vejen, 1 en del af den",
    await says(),
  );
  await pg.keyboard.press("Escape");
  await pg.getByRole("combobox", { name: "Fag" }).selectOption({ index: 0 });

  // ── Speed: a Shift press answered within 100 ms ──
  await week("2026-12-14").focus();
  const times = [];
  for (const key of ["ArrowRight", "ArrowRight", "ArrowRight", "ArrowLeft", "ArrowRight", "ArrowRight"]) {
    times.push(
      await pg.evaluate((k) => {
        const el = document.querySelector(".crew-says-text");
        const was = el.textContent;
        const t0 = performance.now();
        return new Promise((done) => {
          const seen = new MutationObserver(() => {
            if (el.textContent === was) return;
            seen.disconnect();
            done(Math.round(performance.now() - t0));
          });
          seen.observe(el, { childList: true, characterData: true, subtree: true });
          setTimeout(() => {
            seen.disconnect();
            done(Number.POSITIVE_INFINITY);
          }, 2000);
          document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: k, shiftKey: true, bubbles: true }));
        });
      }, key),
    );
  }
  check("every Shift press is answered within 100 ms", Math.max(...times) < 100, `${times.join(", ")} ms`);

  // ── axe, weeks taken, both themes ──
  await settled();
  const audit = async () => {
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
            .join("; ")}`,
      );
    });
  };
  const light = await audit();
  check("axe: weeks taken, light", light.length === 0, light.join(" | "));
  await pg.evaluate(() => {
    document.documentElement.dataset.theme = "dark";
  });
  const dark = await audit();
  check("axe: weeks taken, dark", dark.length === 0, dark.join(" | "));

  // ── Later weeks: weeks taken that are no longer shown are let go ──
  await pg.getByRole("button", { name: "Senere" }).click();
  check("weeks taken out of sight are let go", (await pg.getByRole("button", { name: "Læg tilbage" }).count()) === 0, await says());
  await pg.close();
}
{
  // Under reduced motion the crew is simply re-sorted.
  const pg = await page({
    people: [
      { id: "q1", name: "Ida Testesen", role: "" },
      { id: "q4", name: "Carl Demo", role: "" },
    ],
    assignments: [{ id: "b1", person: "q4", project: "036", projectName: "Testvej 1", from: "2026-12-14", weeks: 1 }],
  });
  await pg.emulateMedia({ reducedMotion: "reduce" });
  await pg.locator('.crew-head button[data-week="2026-12-14"]').focus();
  await pg.keyboard.press("Enter");
  const moving = await pg.evaluate(() => document.getAnimations().filter((a) => a.id === "glide").length);
  check(
    "under reduced motion the crew is re-sorted at once, nothing gliding",
    moving === 0 && (await pg.locator(".crew-rows .crew-person").allInnerTexts()).join(", ") === "Ida Testesen, Carl Demo",
    `${moving} gliding`,
  );
  await pg.close();
}

// ── A bar held and carried (the Try It Rule in DESIGN.md) ──────────────────────────────────────────────────────────
// The owner's references of 2026-12-21: while it is held the page is the plan as it would be; let go, it is kept, with
// Fortryd; Escape puts it back.
for (const width of [1280, 390]) {
  const axe = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
  const who = width === 390 ? "on a phone, " : "";
  const pg = await page({
    people: [
      { id: "h1", name: "Asta Prøvesen", role: "Montør" },
      { id: "h2", name: "Bent Prøvesen", role: "Montør" },
      { id: "h3", name: "Carl Prøvesen", role: "Smed" },
    ],
    assignments: [
      { id: "ha", person: "h1", project: "036", projectName: "Testvej 1", from: "2026-12-14", weeks: 1 },
      { id: "hb", person: "h2", project: "038", projectName: "Testvej 3", from: "2026-12-21", weeks: 1 },
    ],
  });
  await pg.setViewportSize({ width, height: 900 });
  await pg.waitForTimeout(400);
  const bar = pg.locator('.crew-bar[data-bar="ha"]');
  const row = (name) => pg.locator(".crew-rows > li").filter({ hasText: name });
  const says = () => text(pg.locator(".crew-says-text"));
  const free = async () => (await pg.locator(".crew-free-week [aria-hidden]").allInnerTexts()).slice(0, 3).join(" ");
  const top = () => pg.locator(".crew-rows").evaluate((e) => Math.round(e.getBoundingClientRect().top));
  const planOf = async (id) => {
    const a = (await saved(pg)).assignments.find((x) => x.id === id);
    return `${a.person} ${a.from} ${a.weeks}`;
  };
  const week = await pg
    .locator(".crew-weeks")
    .evaluate((e) => e.getBoundingClientRect().width / e.querySelectorAll("button[data-week]").length);
  const at = async (l) => {
    const b = await l.boundingBox();
    return [b.x + Math.min(20, b.width / 2), b.y + b.height / 2];
  };
  const [x, y] = await at(bar);
  const tall = await top();
  const rest = await free();
  await pg.mouse.move(x, y);
  await pg.mouse.down();
  await pg.mouse.move(x + week, y, { steps: 5 });
  await pg.waitForTimeout(500);
  check(
    `${who}a bar held a week on: its new week and how far are said, and who is free follows`,
    (await says()).includes("036 Testvej 1 · uge 52") &&
      (await says()).includes("+1 uge") &&
      rest === "2 2 3" &&
      (await free()) === "3 1 3",
    `${await says()} | ${rest} → ${await free()}`,
  );
  const [, below] = await at(row("Bent Prøvesen"));
  await pg.mouse.move(x + week, below, { steps: 5 });
  await pg.waitForTimeout(500);
  check(
    `${who}carried onto someone already on a project that week, it says so before it is let go`,
    (await says()).includes("Også på 038 Testvej 3, uge 52") && (await row("Bent Prøvesen").locator(".crew-bar").count()) === 2,
    await says(),
  );
  check(
    `${who}…where it was stays marked, and the plan hasn't moved under it`,
    (await row("Asta Prøvesen").locator(".crew-was").count()) === 1 && (await top()) === tall && (await saves(pg)) === 0,
    `${await top()} ${tall}, ${await saves(pg)} saves`,
  );
  await pg.keyboard.press("Escape");
  await pg.mouse.up();
  await pg.waitForTimeout(200);
  check(
    `${who}Escape puts it back: nothing kept, and no dialog`,
    (await saves(pg)) === 0 && (await row("Asta Prøvesen").locator(".crew-bar").count()) === 1 && (await dialog(pg).count()) === 0,
  );
  await pg.mouse.move(x, y);
  await pg.mouse.down();
  await pg.mouse.move(x + week * 2, below, { steps: 6 });
  await pg.mouse.up();
  await pg.locator(".crew-said", { hasText: "Fortryd" }).waitFor();
  check(
    `${who}let go, it is kept with its person and week, the plan still in its place`,
    (await planOf("ha")) === "h2 2026-12-28 1" && (await dialog(pg).count()) === 0 && (await top()) === tall,
    `${await planOf("ha")}, ${await top()} ${tall}`,
  );
  await pg.locator(".crew-said").getByRole("button", { name: "Fortryd" }).click();
  await pg.locator(".crew-said", { hasText: "Fortrudt" }).waitFor();
  check(`${who}Fortryd puts it back`, (await planOf("ha")) === "h1 2026-12-14 1", await planOf("ha"));
  // By its right edge: longer, never under a week.
  const edge = await bar.locator(".crew-edge").boundingBox();
  await pg.mouse.move(edge.x + 5, y);
  await pg.mouse.down();
  await pg.mouse.move(edge.x + 5 + week * 2, y + 60, { steps: 6 });
  await pg.waitForTimeout(400);
  check(
    `${who}pulled by its edge it grows, and stays with its person`,
    (await says()).includes("uge 51 til 53") && (await says()).includes("3 uger"),
    await says(),
  );
  await pg.mouse.move(edge.x - week * 4, y, { steps: 6 });
  await pg.mouse.up();
  await pg.waitForTimeout(200);
  check(`${who}never under a week`, (await planOf("ha")) === "h1 2026-12-14 1", await planOf("ha"));
  if (width === 1280) {
    await bar.focus();
    await pg.keyboard.press("ArrowRight");
    await pg.keyboard.press("ArrowDown");
    await pg.keyboard.press("ArrowDown");
    await pg.keyboard.press("Shift+ArrowRight");
    check(
      "the arrows carry it, across people too, and Shift makes it longer, the keyboard still on it",
      (await says()).includes("Carl Prøvesen · 036 Testvej 1 · uge 52 til 53") &&
        (await bar.evaluate((e) => e === document.activeElement)) &&
        (await saves(pg)) === 2,
      await says(),
    );
    await pg.addScriptTag({ content: axe });
    const found = await pg.evaluate(async () =>
      (
        await window.axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] } })
      ).violations.map((v) => `${v.id}: ${v.nodes[0]?.target}`),
    );
    check("axe, with a bar held", found.length === 0, found.join(", "));
    await pg.keyboard.press("Tab");
    await pg.waitForTimeout(200);
    check(
      "left with Tab, it is back where it was",
      (await saves(pg)) === 2 && (await row("Asta Prøvesen").locator(".crew-bar").count()) === 1,
    );
    await bar.focus();
    await pg.keyboard.press("ArrowRight");
    await pg.keyboard.press("Enter");
    await pg.locator(".crew-said", { hasText: "Fortryd" }).waitFor();
    check("Enter keeps it", (await planOf("ha")) === "h1 2026-12-21 1" && (await dialog(pg).count()) === 0, await planOf("ha"));
    await bar.click();
    await dialog(pg).waitFor();
    check("a press without a drag still opens it to edit", true);
  }
  await pg.close();
}

check("no page errors", errors.length === 0, errors.join(" | "));
console.log(results.join("\n"));
await browser.close();
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
