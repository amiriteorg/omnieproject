// A project's phase (DESK-076), against a fake backend that keeps the phases as phases.rs would (in the page, never on
// disk): the list's column and filter, remembered; setting a phase on a project's page with its date, refused in words
// before anything is sent; undo; the history newest first; phases that can't be read; English; the keyboard; axe's
// WCAG 2.2 A/AA in both themes; and forced colours. Invented data only; nothing is sent anywhere.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { ENGINE, launch, TAB } from "./browser.mjs";
import { ai, p, settings } from "./tl-data.mjs";

const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
/** A check that needs the browser's own forced colours mode: Chrome only (as qa2-checks.mjs). */
const forcedCheck = (name, ok, detail = "") =>
  ENGINE === "webkit"
    ? results.push(`SKIP  ${name}  (WebKit has no forced colours mode: no forced-color-adjust, no forced colours)`)
    : check(name, ok, detail);
const errors = [];
const text = (l) => l.innerText().then((s) => s.replace(/\s+/g, " ").trim());
const axe = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");

/** A change as Rust keeps it. */
const change = (id, project, projectName, phase, from) => ({ id, project, projectName, phase, from, at: "2026-12-11T10:40:12Z" });
const START = [
  change(1, "036", "Strandvejen 12", "solgt", "2026-03-02"),
  change(2, "036", "Strandvejen 12", "udfoerelse", "2026-09-14"),
  change(3, "039", "Amagerbrogade 140", "myndighedsbehandling", "2026-11-30"),
];

/** A page on the invented portfolio, with `changes` saved before it opens; `fail` makes a command fail with its code,
 * `hold` keeps the phases' read waiting until the page's `__release()`, `remembered` is the phase filter kept. */
async function page({
  lang = "da",
  changes = START,
  width = 1280,
  height = 900,
  project = null,
  fail = {},
  hold = false,
  theme = "light",
  remembered = null,
  forcedColors = "none",
} = {}) {
  // In Copenhagen's time, so the page's today (and a clock moved past its midnight) is the same wherever this runs.
  const context = await browser.newContext({ viewport: { width, height }, forcedColors, timezoneId: "Europe/Copenhagen" });
  const pg = await context.newPage();
  pg.on("pageerror", (e) => errors.push(String(e)));
  await pg.addInitScript(
    ([pf, s, a, language, start, failing, look, holding, kept]) => {
      localStorage.setItem("omnie.lang", language);
      localStorage.setItem("omnie.theme.chosen", look);
      if (kept !== null) localStorage.setItem("omnie.phaseFilter", kept);
      window.__asked = [];
      window.__changes = start;
      // As phases.rs numbers changes: the next number is kept, never given twice, also after the newest is removed.
      window.__nextId = Math.max(0, ...start.map((c) => c.id)) + 1;
      // Set to make phase_set or phase_remove wait until the page's `__answer()`, to see what a request under way allows.
      window.__slow = null;
      const later = (cmd, value) =>
        window.__slow === cmd ? new Promise((resolve) => (window.__answer = () => resolve(value()))) : value();
      // As phases.rs takes a change: one of the lifecycle's phases, a date from 1990 to today (the page's clock, which
      // a check can move), numbered after the last.
      const PHASES = [
        "tilbud",
        "solgt",
        "overdragelse",
        "myndighedsbehandling",
        "byggetilladelse",
        "opstart",
        "udfoerelse",
        "aflevering",
        "afsluttet",
        "garanti",
      ];
      const released = holding ? new Promise((resolve) => (window.__release = resolve)) : Promise.resolve();
      const answers = {
        portfolio: () => pf,
        settings: () => s,
        ai_settings: () => a,
        phases: () => released.then(() => ({ changes: window.__changes })),
        phase_set: ({ project, projectName, phase, from }) => {
          if (!PHASES.includes(phase)) return Promise.reject("phase-unknown");
          const d = new Date();
          const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
          if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || from < "1990-01-01" || from > today) return Promise.reject("phase-invalid-date");
          const id = window.__nextId;
          window.__nextId += 1;
          window.__changes = [...window.__changes, { id, project, projectName, phase, from, at: "2026-12-15T11:00:00Z" }];
          return later("phase_set", () => ({ changes: window.__changes, nextId: window.__nextId }));
        },
        phase_remove: ({ project, id }) => {
          window.__changes = window.__changes.filter((c) => !(c.project === project && c.id === id));
          return later("phase_remove", () => ({ changes: window.__changes, nextId: window.__nextId }));
        },
        // Spørg AI, as ask-project-checks.mjs fakes it: what would be sent, and an invented answer.
        ai_prepare: (args) => ({
          id: 1,
          provider: args.providerId,
          model: "llama4",
          location: "this-machine",
          destination: "http://localhost:11434/v1/chat/completions",
          headers: ["content-type"],
          keyHeader: null,
          question: args.question,
          figures: "{}",
          body: "{}",
        }),
        ai_send: () => ({ text: "Et opfundet svar.", stop: "complete" }),
        save_export: (args) => {
          window.__saved = [...(window.__saved ?? []), args];
          return args.name;
        },
      };
      window.__TAURI_INTERNALS__ = {
        invoke: async (cmd, args) => {
          window.__asked.push({ cmd, args });
          if (failing[cmd]) return Promise.reject(failing[cmd]);
          return answers[cmd] ? answers[cmd](args) : null;
        },
        transformCallback: () => 0,
      };
    },
    [p, settings, ai, lang, changes, fail, theme, hold, remembered],
  );
  await pg.goto(process.argv[2]);
  await pg.getByRole("heading", { name: lang === "da" ? "Projekter" : "Projects", level: 1 }).waitFor();
  if (project) {
    await pg.getByRole("button", { name: project }).click();
    await pg.locator(".crumbs").waitFor();
    await pg.locator(".phase-panel").waitFor();
  }
  pg.closeAll = () => context.close();
  return pg;
}

const asked = (pg, cmd) => pg.evaluate((c) => window.__asked.filter((x) => x.cmd === c).map((x) => x.args), cmd);
const row = (pg, number) =>
  pg.locator("table.list-table tbody tr", { has: pg.locator("td.number", { hasText: new RegExp(`^${number}$`) }) });
const phaseCell = (pg, number) => text(row(pg, number).locator("td.phase-cell"));
const numbersShown = (pg) => pg.locator("table.list-table tbody td.number").allInnerTexts();
const panel = (pg) => pg.locator(".phase-panel");
const current = (pg) => text(panel(pg).locator(".phase-current"));
const focusedId = (pg) => pg.evaluate(() => document.activeElement?.id ?? document.activeElement?.tagName);
/** Chooses a phase in a select (the shadcn/Radix one), from the keyboard: Enter opens it, the phase's name is typed (its
 * typeahead), Enter takes it. */
async function choose(pg, trigger, name) {
  await trigger.focus();
  await pg.keyboard.press("Enter");
  await pg.getByRole("listbox").waitFor();
  await pg.getByRole("option", { name: new RegExp(`^${name}`) }).focus();
  await pg.keyboard.press("Enter");
  await pg.getByRole("listbox").waitFor({ state: "detached" });
}

// ── The list: a column, "Ingen fase" where none is set, never a guess ──────────────────────────────────────────────
{
  const pg = await page({ width: 1440, hold: true });
  await pg.locator("table.list-table").waitFor();
  check(
    'before the phases are read, the list says no phase at all, not "Ingen fase"',
    (await pg.locator("table.list-table .phase-none, table.list-table .phase-name").count()) === 0 &&
      (await pg.locator(".phase-filter").count()) === 0,
  );
  await pg.evaluate(() => window.__release());
  await pg.locator("table.list-table .phase-name").first().waitFor();
  const head = pg.locator("table.list-table thead th.col-phase");
  check("at 1440px the list has a Fase column", (await head.isVisible()) && (await text(head)) === "Fase", await text(head));
  check("036's phase is its newest: Udførelse", (await phaseCell(pg, "036")) === "Udførelse", await phaseCell(pg, "036"));
  check(
    "039's is Myndighedsbehandling, wrapped in its cell rather than past it",
    (await row(pg, "039").locator("td.phase-cell").textContent()).trim() === "Myndighedsbehandling" &&
      (await row(pg, "039")
        .locator("td.phase-cell")
        .evaluate((td) => {
          const s = td.querySelector("span").getBoundingClientRect();
          const b = td.getBoundingClientRect();
          return s.right <= b.right - Number.parseFloat(getComputedStyle(td).paddingRight) + 1;
        })),
  );
  const nones = await pg.locator("table.list-table td.phase-cell .phase-none").allInnerTexts();
  check('a project with no phase set says "Ingen fase"', nones.length === 5 && nones.every((n) => n === "Ingen fase"), nones.join("|"));
  const layout = await pg.evaluate(() => {
    const panel = document.querySelector(".list").getBoundingClientRect();
    const table = document.querySelector("table.list-table").getBoundingClientRect();
    return {
      name: Math.round(document.querySelectorAll("table.list-table thead th")[1].getBoundingClientRect().width),
      fits: table.right <= panel.right + 1 && document.documentElement.scrollWidth <= innerWidth,
    };
  });
  check("with it, the name keeps 200px or more and the list fits", layout.name >= 200 && layout.fits, JSON.stringify(layout));
  await pg.setViewportSize({ width: 1280, height: 900 });
  const under = await text(row(pg, "036").locator(".phase-under"));
  check(
    "at 1280px the column gives way and the phase stands under the status, the column head saying so",
    !(await head.isVisible()) &&
      under === "Fase: Udførelse" &&
      (await text(pg.locator("table.list-table thead th.col-status .th-source"))) === "Fase",
    under,
  );
  await pg.closeAll();
}

// ── The filter: by phase, from the keyboard, remembered ───────────────────────────────────────────────────────────
{
  const pg = await page({ width: 1440 });
  await pg.locator(".phase-filter").waitFor();
  const trigger = pg.getByRole("combobox", { name: "Fase" });
  check("the filter is named Fase and starts on every phase", (await text(trigger)).startsWith("Alle faser"), await text(trigger));
  await choose(pg, trigger, "Udførelse");
  check(
    "chosen from the keyboard, Udførelse shows only 036",
    JSON.stringify(await numbersShown(pg)) === '["036"]',
    (await numbersShown(pg)).join(),
  );
  check(
    "it is remembered on this computer, as the filter tab is",
    (await pg.evaluate(() => localStorage.getItem("omnie.phaseFilter"))) === "udfoerelse",
  );
  // The select hands the focus back to its trigger a moment after its list closes (about 25 ms on Windows with Edge, where
  // reading it at once found the page's body): waited for, up to five seconds, not read once.
  check(
    "the focus goes back to the filter",
    await pg
      .waitForFunction((el) => el === document.activeElement, await trigger.elementHandle(), { timeout: 5000 })
      .then(() => true)
      .catch(() => false),
    await pg.evaluate(() => document.activeElement?.outerHTML.slice(0, 120) ?? "none"),
  );
  // An export of the list as shown says the phase narrowed it (and carries no phase of its own).
  await pg.getByRole("button", { name: "Eksportér" }).click();
  await pg.getByRole("menuitem", { name: "CSV-fil (.csv)" }).click();
  await pg.getByText(/^Gemt som projekter-/).waitFor();
  const csv = (await pg.evaluate(() => window.__saved))[0]?.content ?? "";
  check(
    "an export of the list as shown names the phase among what narrowed it",
    csv.includes("Kun de viste projekter: 1 af 7 (fasen »Udførelse«)."),
    csv.split("\r\n").slice(0, 3).join(" / "),
  );
  await choose(pg, trigger, "Ingen fase");
  check(
    "Ingen fase shows the projects with none set",
    // In the list's order: by status, the worst first.
    JSON.stringify(await numbersShown(pg)) === '["041","045","47","044","038"]',
    (await numbersShown(pg)).join(),
  );
  await pg.getByRole("button", { name: "Eksportér" }).click();
  await pg.getByRole("menuitem", { name: "CSV-fil (.csv)" }).click();
  await pg.waitForFunction(() => window.__saved.length === 2);
  const noneCsv = (await pg.evaluate(() => window.__saved))[1]?.content ?? "";
  check(
    "…and with Ingen fase, it says so in words: the projects without a phase",
    noneCsv.includes("Kun de viste projekter: 5 af 7 (uden fase)."),
    noneCsv.split("\r\n").find((l) => l.includes("Kun de viste")) ?? "",
  );
  // Combined with a status tab: both apply.
  await pg
    .locator("fieldset.tabs")
    .getByRole("button", { name: /^Over budget/ })
    .click();
  check("with a status tab too, both apply", JSON.stringify(await numbersShown(pg)) === '["041"]', (await numbersShown(pg)).join());
  // A tab and a phase that leave none: said as that, not as if no project were in the phase.
  await choose(pg, trigger, "Udførelse");
  await pg
    .locator("fieldset.tabs")
    .getByRole("button", { name: /^På sporet/ })
    .click();
  check(
    "a tab and a phase that together leave none say so, not that no project is in the phase",
    (await text(pg.locator(".phase-no-match"))) === "Intet projekt under »På sporet« er i den valgte fase. Vis alle faser",
    await text(pg.locator(".list")),
  );
  await pg
    .locator("fieldset.tabs")
    .getByRole("button", { name: /^Alle projekter/ })
    .click();
  // A search that leaves none in the phase: said as the search finding nothing in the phase, which may be what hides the
  // match, with the way back to every phase (the QA run of 2026-12-18 found "Intet projekt matcher »Amager«" while 039
  // Amagerbrogade 140 was only in another phase).
  const search = pg.locator('.view-actions input[type="search"]');
  await search.fill("Amager");
  const said = await text(pg.locator("p.empty"));
  check(
    "a search that empties the phase's projects says the search found nothing in the phase, not that no project is in it",
    said === "Intet projekt i den valgte fase matcher »Amager«. Vis alle faser",
    said,
  );
  await pg.locator("p.empty").getByRole("button", { name: "Vis alle faser" }).click();
  check("…and Vis alle faser finds it", JSON.stringify(await numbersShown(pg)) === '["039"]', (await numbersShown(pg)).join());
  await search.fill("");
  await pg
    .locator("fieldset.tabs")
    .getByRole("button", { name: /^Alle projekter/ })
    .click();
  await choose(pg, trigger, "Garanti");
  const empty = pg.locator(".phase-no-match");
  check(
    "a phase no project is in says so, with the way back",
    (await text(empty)) === "Intet projekt er i fasen »Garanti«. Vis alle faser",
    await text(empty),
  );
  await empty.getByRole("button", { name: "Vis alle faser" }).click();
  check(
    "Vis alle faser shows every project again, and is remembered",
    (await numbersShown(pg)).length === 7 && (await pg.evaluate(() => localStorage.getItem("omnie.phaseFilter"))) === "all",
  );
  await pg.closeAll();

  const again = await page({ width: 1440, remembered: "myndighedsbehandling" });
  await again.locator(".phase-filter").waitFor();
  check(
    "opened again, the list keeps the phase chosen last",
    JSON.stringify(await numbersShown(again)) === '["039"]' &&
      (await text(again.getByRole("combobox", { name: "Fase" }))).startsWith("Myndighedsbehandling"),
    (await numbersShown(again)).join(),
  );
  await again.closeAll();
  const bogus = await page({ width: 1440, remembered: "færdig" });
  await bogus.locator(".phase-filter").waitFor();
  check("a remembered value that isn't a phase is every phase", (await numbersShown(bogus)).length === 7);
  await bogus.closeAll();
}

// ── A project's page: set a phase with its date, refused in words, undone ─────────────────────────────────────────
{
  const pg = await page({ project: "Strandvejen 12" });
  check("the panel says the phase and since when", (await current(pg)) === "Udførelse siden 14. september 2026", await current(pg));
  check(
    "and that it is kept on this computer only, in sight beside its title",
    (await panel(pg).locator(".kept").isVisible()) && (await panel(pg).locator(".kept").innerText()) === "Kun på denne computer",
  );
  const trigger = panel(pg).getByRole("combobox", { name: "Ny fase" });
  const date = panel(pg).getByLabel("Fra");
  check(
    "the date defaults to today, and can't be set past it",
    (await date.inputValue()) === "2026-12-15" && (await date.getAttribute("max")) === "2026-12-15",
    `${await date.inputValue()} max ${await date.getAttribute("max")}`,
  );
  const save = panel(pg).getByRole("button", { name: "Sæt fase" });
  const alert = panel(pg).getByRole("alert");
  // Refused in words, the field marked and described by it, nothing sent.
  await save.click();
  check(
    "no phase chosen: refused in words, the phase field marked, described and focused",
    (await text(alert)) === "Vælg en fase." &&
      (await trigger.getAttribute("aria-invalid")) === "true" &&
      (await trigger.getAttribute("aria-describedby")) === (await alert.getAttribute("id")) &&
      (await trigger.evaluate((el) => el === document.activeElement)),
    await text(alert),
  );
  await choose(pg, trigger, "Udførelse");
  check("choosing clears the error", (await alert.count()) === 0);
  await save.click();
  check("the phase it is in already: refused", (await text(alert)) === "Projektet er allerede i fasen »Udførelse«.", await text(alert));
  await choose(pg, trigger, "Aflevering");
  for (const [typed, said] of [
    ["2026-12-16", "Datoen kan ikke ligge efter i dag."],
    ["2031-01-01", "Datoen kan ikke ligge efter i dag."],
    ["1989-12-31", "Datoen kan ikke ligge før 1990."],
    ["", "Skriv den dato, fasen trådte i kraft."],
  ]) {
    await date.fill(typed);
    await save.click();
    const described = ((await date.getAttribute("aria-describedby")) ?? "").split(" ");
    check(
      `the date "${typed}" is refused in words, the date field marked, described and focused`,
      (await text(alert)) === said &&
        (await date.getAttribute("aria-invalid")) === "true" &&
        described.includes(await alert.getAttribute("id")) &&
        (await date.evaluate((el) => el === document.activeElement)),
      await text(alert),
    );
  }
  check("nothing refused is sent", (await asked(pg, "phase_set")).length === 0);

  // Set, from the keyboard: the date, then Enter.
  await date.fill("2026-12-01");
  await date.focus();
  await pg.keyboard.press("Enter");
  await panel(pg).locator(".phase-status p").waitFor();
  const sent = (await asked(pg, "phase_set"))[0];
  check(
    "Sæt fase sends the project, its name, the phase and the date it took effect",
    JSON.stringify(sent) === JSON.stringify({ project: "036", projectName: "Strandvejen 12", phase: "aflevering", from: "2026-12-01" }),
    JSON.stringify(sent),
  );
  const status = panel(pg).getByRole("status");
  check(
    "it says what was done, with Fortryd",
    (await text(status)) === "Fasen er sat til »Aflevering« fra 1. december 2026. Fortryd",
    await text(status),
  );
  check("the phase is now Aflevering, from that date", (await current(pg)) === "Aflevering siden 1. december 2026", await current(pg));
  check(
    "the form is ready for the next: no phase chosen, today's date",
    (await text(trigger)) === "Vælg en fase" && (await date.inputValue()) === "2026-12-15",
  );
  const history = panel(pg).locator("details.phase-history");
  check("the history waits behind a disclosure, closed", (await history.getAttribute("open")) === null);
  await history.locator("summary").focus();
  await pg.keyboard.press("Enter");
  const items = await history.locator("li").allInnerTexts();
  check(
    "opened from the keyboard, it lists the changes newest first, each with when it was set",
    (await text(history.locator("summary"))) === "Historik (3)" &&
      items.length === 3 &&
      items[0].startsWith("Aflevering fra 1. december 2026") &&
      items[1].startsWith("Udførelse fra 14. september 2026") &&
      items[2].startsWith("Solgt fra 2. marts 2026") &&
      items[0].includes("sat 15. december 2026"),
    items.join(" | "),
  );

  // Fortryd: the change taken back, the focus on the phase field.
  await status.getByRole("button", { name: "Fortryd" }).click();
  await panel(pg).getByText("Fortrudt: fasen er som før.").waitFor();
  check(
    "Fortryd removes that change, by its number",
    JSON.stringify((await asked(pg, "phase_remove"))[0]) === JSON.stringify({ project: "036", id: 4 }),
    JSON.stringify(await asked(pg, "phase_remove")),
  );
  check(
    "and the phase is as it was, said, with no Fortryd left",
    (await current(pg)) === "Udførelse siden 14. september 2026" &&
      (await text(status)) === "Fortrudt: fasen er som før." &&
      (await status.getByRole("button").count()) === 0,
    `${await current(pg)} | ${await text(status)}`,
  );
  check("the focus goes to the phase field", (await trigger.evaluate((el) => el === document.activeElement)) === true, await focusedId(pg));

  // A date before the phase there is: kept in the history, the phase unchanged, and said so.
  await choose(pg, trigger, "Opstart");
  await date.fill("2026-08-01");
  await save.click();
  await panel(pg)
    .getByText(/er gemt i historikken/)
    .waitFor();
  check(
    "a phase dated before the one it is in goes into the history, and the page says the phase is unchanged",
    (await text(status)) ===
      "»Opstart« fra 1. august 2026 er gemt i historikken. Fasen er stadig »Udførelse«, som trådte i kraft senere. Fortryd" &&
      (await current(pg)) === "Udførelse siden 14. september 2026",
    await text(status),
  );
  const order = await history.locator("li").allInnerTexts();
  check(
    "in its place in the history, by date",
    order.length === 3 && order[0].startsWith("Udførelse") && order[1].startsWith("Opstart") && order[2].startsWith("Solgt"),
    order.join(" | "),
  );

  // Back on the list, the phase set shows there too.
  await choose(pg, trigger, "Afsluttet");
  await date.fill("2026-12-15");
  await save.click();
  await panel(pg)
    .getByText(/Fasen er sat til »Afsluttet«/)
    .waitFor();
  await pg.locator(".crumbs").getByRole("button", { name: "Projekter" }).click();
  await pg.getByRole("heading", { name: "Projekter", level: 1 }).waitFor();
  await pg.locator("table.list-table").waitFor();
  check("the list shows the phase set on the page", (await text(row(pg, "036").locator(".phase-under"))) === "Fase: Afsluttet");
  await pg.closeAll();
}

// ── Without a phase; a save that fails; Rust's refusals said in words ─────────────────────────────────────────────
{
  const pg = await page({ project: "Østerbrogade 88" });
  check('a project with no phase says "Ingen fase"', (await current(pg)) === "Ingen fase", await current(pg));
  check("and has no history", (await panel(pg).locator("details.phase-history").count()) === 0);
  await pg.closeAll();

  for (const [code, said] of [
    ["phases-not-saved", "Fasen kunne ikke gemmes. Tjek at der er plads på disken, og prøv igen."],
    ["phase-invalid-date", "Datoen blev ikke taget imod: en fase træder i kraft på en dato fra 1990 til i dag."],
    ["phase-unknown", "Det er ikke en af faserne. Vælg en fra listen."],
  ]) {
    const failing = await page({ project: "Strandvejen 12", fail: { phase_set: code } });
    await choose(failing, panel(failing).getByRole("combobox", { name: "Ny fase" }), "Aflevering");
    await panel(failing).getByRole("button", { name: "Sæt fase" }).click();
    const alert = panel(failing).getByRole("alert");
    await alert.waitFor();
    check(
      `Rust's ${code} is said in words, and the phase stays as it was`,
      (await text(alert)) === said && (await current(failing)) === "Udførelse siden 14. september 2026",
      await text(alert),
    );
    await failing.closeAll();
  }
}

// ── Phases that can't be read: reported, nothing shown or guessed, nothing set ───────────────────────────────────
{
  const pg = await page({ width: 1440, fail: { phases: "phases-unreadable" } });
  await pg.locator("table.list-table").waitFor();
  const banner = pg.locator(".banner.warning", { hasText: "faser" });
  await banner.waitFor();
  check(
    "the list says the phases couldn't be read, and that the file is left as it is",
    (await text(banner)) === "Projekternes faser kunne ikke læses, så ingen vises, og ingen kan sættes. Filen er ladt, som den er.",
    await text(banner),
  );
  const cells = await pg.locator("table.list-table td.phase-cell").allTextContents();
  check(
    'each phase is a dash, said to a screen reader as not read, never "Ingen fase"',
    cells.length === 7 && cells.every((c) => c === "–Faserne kan ikke læses"),
    cells[0],
  );
  check("there is no phase filter", (await pg.locator(".phase-filter").count()) === 0);
  await pg.getByRole("button", { name: "Strandvejen 12" }).click();
  await panel(pg).waitFor();
  check(
    "on the page, the panel says why and offers nothing to set",
    (await text(panel(pg))).includes("Filen med faser kan ikke læses") &&
      (await panel(pg).locator("form").count()) === 0 &&
      (await asked(pg, "phase_set")).length === 0,
  );
  await pg.closeAll();
}

// ── English ──────────────────────────────────────────────────────────────────────────────────────────────────────
{
  const pg = await page({ lang: "en", project: "Strandvejen 12" });
  check("in English, the panel names the phase", (await current(pg)) === "In execution since 14 September 2026", await current(pg));
  await choose(pg, panel(pg).getByRole("combobox", { name: "New phase" }), "Handover to client");
  await panel(pg).getByLabel("From").fill("2026-12-20");
  await panel(pg).getByRole("button", { name: "Set phase" }).click();
  check("and refuses in English", (await text(panel(pg).getByRole("alert"))) === "The date can't be later than today.");
  await panel(pg).getByLabel("From").fill("2026-12-10");
  await panel(pg).getByRole("button", { name: "Set phase" }).click();
  await panel(pg)
    .getByText(/The phase is set to/)
    .waitFor();
  check(
    "and says what was done in English",
    (await text(panel(pg).getByRole("status"))) === "The phase is set to “Handover to client” from 10 December 2026. Undo",
    await text(panel(pg).getByRole("status")),
  );
  await pg.locator(".crumbs").getByRole("button", { name: "Projects" }).click();
  await pg.locator("table.list-table").waitFor();
  check(
    'the list says "No phase" in English',
    (await text(row(pg, "038").locator(".phase-under"))) === "Phase: No phase",
    await text(row(pg, "038").locator(".phase-under")),
  );
  await pg.closeAll();
}

/** Reaches `target` as a keyboard does: the focus on the control before it in the page's order, then Tab (each
 * engine's, as browser.mjs says). WebKit takes Shift+Tab out of a date field through its parts, so not from there. */
async function reachByTab(pg, target) {
  await target.evaluate((el) => {
    const all = [
      ...document.querySelectorAll("a[href], button:not([disabled]), input:not([disabled]), select, textarea, [tabindex]"),
    ].filter((e) => e.tabIndex >= 0 && e.getClientRects().length > 0);
    all[all.indexOf(el) - 1]?.focus();
  });
  await pg.keyboard.press(TAB);
}

/** Whether a box-shadow holds a ring (2px since the audit of 2026-12-21, at full strength) in a colour that isn't
 * transparent (the focus ring). */
const ringShown = (shadow) => {
  const colour = /([a-z]+\([^)]*\)) 0px 0px 0px [1-9]\d*px/.exec(shadow)?.[1];
  return colour !== undefined && !/(\/ 0\)|, 0\))$/.test(colour);
};

// ── Past midnight with the page open: today moves on ─────────────────────────────────────────────────────────────
{
  const pg = await page({ project: "Strandvejen 12" });
  const date = panel(pg).getByLabel("Fra");
  check("the premise: opened on 15 December, the date says so", (await date.inputValue()) === "2026-12-15");
  await pg.clock.setFixedTime(new Date("2026-12-16T00:30:00+01:00"));
  await choose(pg, panel(pg).getByRole("combobox", { name: "Ny fase" }), "Aflevering");
  await panel(pg).getByRole("button", { name: "Sæt fase" }).click();
  await panel(pg)
    .getByText(/Fasen er sat til/)
    .waitFor();
  check(
    "set after midnight with the date left as it was, it takes the new today, not yesterday",
    (await asked(pg, "phase_set"))[0]?.from === "2026-12-16" &&
      (await text(panel(pg).getByRole("status"))) === "Fasen er sat til »Aflevering« fra 16. december 2026. Fortryd",
    JSON.stringify(await asked(pg, "phase_set")),
  );
  check(
    "and the form's date and its limit are the new today",
    (await date.inputValue()) === "2026-12-16" && (await date.getAttribute("max")) === "2026-12-16",
  );
  await pg.closeAll();

  const typed = await page({ project: "Strandvejen 12" });
  await typed.clock.setFixedTime(new Date("2026-12-16T00:30:00+01:00"));
  await choose(typed, panel(typed).getByRole("combobox", { name: "Ny fase" }), "Aflevering");
  await panel(typed).getByLabel("Fra").fill("2026-12-16");
  await panel(typed).getByRole("button", { name: "Sæt fase" }).click();
  await panel(typed)
    .getByText(/Fasen er sat til/)
    .waitFor({ timeout: 5000 })
    .catch(() => {});
  check(
    "after midnight, the real today typed in is taken, not refused",
    (await panel(typed).getByRole("alert").count()) === 0 && (await asked(typed, "phase_set"))[0]?.from === "2026-12-16",
    JSON.stringify(await asked(typed, "phase_set")),
  );
  await typed.closeAll();
}

// ── One request at a time: Sæt fase and Fortryd wait for each other; a number is never given twice ─────────────
{
  const pg = await page({ project: "Strandvejen 12" });
  const save = panel(pg).getByRole("button", { name: "Sæt fase" });
  const undo = panel(pg).getByRole("status").getByRole("button", { name: "Fortryd" });
  await choose(pg, panel(pg).getByRole("combobox", { name: "Ny fase" }), "Aflevering");
  await save.click();
  await undo.waitFor();
  // A second change, answered only when the check says so.
  await pg.evaluate(() => {
    window.__slow = "phase_set";
    window.__answer = undefined;
  });
  await choose(pg, panel(pg).getByRole("combobox", { name: "Ny fase" }), "Afsluttet");
  await save.click();
  await pg.waitForFunction(() => typeof window.__answer === "function");
  check("while a change is saved, Sæt fase and Fortryd can't be pressed", (await save.isDisabled()) && (await undo.isDisabled()));
  await pg.evaluate(() => {
    window.__slow = null;
    window.__answer();
  });
  await panel(pg)
    .getByText(/Fasen er sat til »Afsluttet«/)
    .waitFor();
  // Undoing it, answered only when the check says so.
  await pg.evaluate(() => {
    window.__slow = "phase_remove";
    window.__answer = undefined;
  });
  await undo.click();
  await pg.waitForFunction(() => typeof window.__answer === "function");
  check("while Fortryd is saved, Sæt fase and Fortryd can't be pressed", (await save.isDisabled()) && (await undo.isDisabled()));
  await pg.evaluate(() => {
    window.__slow = null;
    window.__answer();
  });
  await panel(pg).getByText("Fortrudt: fasen er som før.").waitFor();
  check(
    "Fortryd took away the change it was for, by its number",
    JSON.stringify(await asked(pg, "phase_remove")) === JSON.stringify([{ project: "036", id: 5 }]) &&
      (await current(pg)) === "Aflevering siden 15. december 2026",
    JSON.stringify(await asked(pg, "phase_remove")),
  );
  // The next change gets a fresh number, and Fortryd takes that one away.
  await choose(pg, panel(pg).getByRole("combobox", { name: "Ny fase" }), "Garanti");
  await save.click();
  await panel(pg)
    .getByText(/Fasen er sat til »Garanti«/)
    .waitFor();
  await undo.click();
  await panel(pg).getByText("Fortrudt: fasen er som før.").waitFor();
  check(
    "a change after one undone gets a fresh number, so Fortryd can only take that one",
    JSON.stringify((await asked(pg, "phase_remove")).at(-1)) === JSON.stringify({ project: "036", id: 6 }) &&
      (await current(pg)) === "Aflevering siden 15. december 2026",
    JSON.stringify(await asked(pg, "phase_remove")),
  );
  await pg.closeAll();
}

// ── Nothing sends a phase: after setting one, exporting and asking an AI ─────────────────────────────────────────
{
  // Every phase as the files and the page have it: its key, and its Danish and English names.
  const NAMES = [
    ...["tilbud", "solgt", "overdragelse", "myndighedsbehandling", "byggetilladelse", "opstart", "udfoerelse", "aflevering"],
    ...["afsluttet", "garanti", "udførelse", "quotation", "sold", "handover", "authority review", "building permit"],
    ...["start-up", "in execution", "handover to client", "finished", "warranty"],
  ];
  const pg = await page({ project: "Strandvejen 12" });
  await choose(pg, panel(pg).getByRole("combobox", { name: "Ny fase" }), "Aflevering");
  await panel(pg).getByRole("button", { name: "Sæt fase" }).click();
  await panel(pg)
    .getByText(/Fasen er sat til »Aflevering«/)
    .waitFor();
  // Spørg AI about the project, shown and sent.
  await pg.locator(".view-actions").getByRole("button", { name: "Spørg AI" }).click();
  const drawer = pg.locator(".ask");
  await drawer.waitFor();
  await drawer.locator("select").selectOption("p2");
  await drawer.locator("textarea").fill("Hvordan står økonomien?");
  await drawer.getByRole("button", { name: /Vis hvad der sendes/ }).click();
  await drawer.getByRole("button", { name: "Send", exact: true }).click();
  await drawer.getByText("Et opfundet svar.").waitFor();
  // The list, narrowed to the phase, exported.
  await pg.locator(".crumbs").getByRole("button", { name: "Projekter" }).click();
  await pg.getByRole("heading", { name: "Projekter", level: 1 }).waitFor();
  await choose(pg, pg.getByRole("combobox", { name: "Fase" }), "Aflevering");
  await pg.getByRole("button", { name: "Eksportér" }).click();
  await pg.getByRole("menuitem", { name: "CSV-fil (.csv)" }).click();
  await pg.getByText(/^Gemt som projekter-/).waitFor();
  const all = await pg.evaluate(() => window.__asked);
  const cmds = new Set(all.map((a) => a.cmd));
  // The person's own export carries the phase: a last column, the project's phase in it.
  const listCsv = all.filter((a) => a.cmd === "save_export").at(-1)?.args?.content ?? "";
  const listLines = listCsv.split(/\r?\n/);
  check(
    "the list's export ends each row with the project's phase (Fase)",
    (listLines[0] ?? "").endsWith('"Fase"') && listLines.some((l) => l.startsWith('"036"') && l.endsWith('"Aflevering"')),
    `${(listLines[0] ?? "").slice(-40)} | ${listLines.find((l) => l.startsWith('"036"'))?.slice(-30) ?? "no 036"}`,
  );
  // The phases' own commands, and the person's own export to a file they choose, may carry one; nothing else.
  const carrying = all
    .filter((a) => !["phases", "phase_set", "phase_remove", "save_export"].includes(a.cmd))
    .filter((a) => {
      const sent = JSON.stringify(a.args ?? {}).toLowerCase();
      return NAMES.some((n) => sent.includes(n));
    });
  check(
    "the premise: a phase was set, an AI asked and answered, and the list exported",
    ["phase_set", "ai_prepare", "ai_send", "save_export"].every((c) => cmds.has(c)),
    [...cmds].join(","),
  );
  check(
    "no command but the phases' own and the export to a file is sent a phase, by key or by name",
    carrying.length === 0,
    JSON.stringify(carrying).slice(0, 300),
  );
  await pg.closeAll();
}

// ── The keyboard: through the form in order, Escape closes the list of phases ────────────────────────────────────
{
  const pg = await page({ project: "Strandvejen 12" });
  const trigger = panel(pg).getByRole("combobox", { name: "Ny fase" });
  const dateId = await panel(pg).getByLabel("Fra").getAttribute("id");
  // Reached from the keyboard (Tab from the control before it), so its ring is the keyboard's.
  await reachByTab(pg, trigger);
  // Once its ring has eased in (its box-shadow is transitioned).
  await pg.waitForTimeout(400);
  const ring = await trigger.evaluate((el) =>
    el === document.activeElement && el.matches(":focus-visible") ? getComputedStyle(el).boxShadow : "not focused from the keyboard",
  );
  await pg.keyboard.press(TAB);
  const second = await focusedId(pg);
  // A date field takes Tab through its day, month and year first (the browser's own); then Sæt fase.
  let third = "";
  for (let i = 0; i < 6 && third !== "Sæt fase"; i++) {
    await pg.keyboard.press(TAB);
    third = await pg.evaluate(() => (document.activeElement?.tagName === "BUTTON" ? document.activeElement.textContent : ""));
  }
  check(
    "Tab goes from the phase to the date to Sæt fase, the phase showing its focus ring",
    ringShown(ring) && second === dateId && third === "Sæt fase",
    `${ring} | ${second} | ${third}`,
  );
  await trigger.focus();
  await pg.keyboard.press("Enter");
  await pg.getByRole("listbox").waitFor();
  const options = await pg.getByRole("option").allInnerTexts();
  check(
    "the list holds the ten phases in the lifecycle's order",
    JSON.stringify(options) ===
      JSON.stringify([
        "Tilbud",
        "Solgt",
        "Overdragelse",
        "Myndighedsbehandling",
        "Byggetilladelse",
        "Opstart",
        "Udførelse",
        "Aflevering",
        "Afsluttet",
        "Garanti",
      ]),
    options.join(","),
  );
  await pg.keyboard.press("Escape");
  await pg.getByRole("listbox").waitFor({ state: "detached" });
  // Radix gives the focus back once the list has closed, a moment after it is gone: waited for, at most 2s.
  const back = await pg
    .waitForFunction((id) => document.activeElement?.id === id, await trigger.getAttribute("id"), { timeout: 2000 })
    .then(() => true)
    .catch(() => false);
  check(
    "Escape closes it with nothing chosen, the focus back on the field",
    (await text(trigger)) === "Vælg en fase" && back,
    await focusedId(pg),
  );
  await pg.closeAll();
}

// ── axe: WCAG 2.2 A/AA on the panel and the list, both themes, with an error, a status and the history open ──────
for (const theme of ["light", "dark"]) {
  for (const lang of ["da", "en"]) {
    const pg = await page({ theme, lang, project: "Strandvejen 12" });
    const words = lang === "da" ? { save: "Sæt fase", history: /^Historik/ } : { save: "Set phase", history: /^History/ };
    await panel(pg).getByRole("button", { name: words.save }).click();
    await panel(pg).locator("details.phase-history summary").click();
    await pg.waitForTimeout(300);
    await pg.addScriptTag({ content: axe });
    const run = (include) =>
      pg.evaluate(async (only) => {
        const r = await window.axe.run(
          { include: only.map((s) => [s]) },
          { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] } },
        );
        return r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);
      }, include);
    const onPanel = await run([".phase-panel"]);
    check(
      `axe WCAG 2.2 A/AA: the phase panel, with an error and its history open (${theme}, ${lang})`,
      onPanel.length === 0,
      onPanel.join(" | "),
    );
    // Contrast with the glass made solid and the gradients off, where axe can judge every text (as axe-audit.mjs).
    await pg.addStyleTag({
      content:
        ".liquid{background-color:var(--glass-solid)!important;backdrop-filter:none!important}*,*::before,*::after{background-image:none!important}",
    });
    const contrast = await pg.evaluate(async () => {
      const r = await window.axe.run({ include: [[".phase-panel"]] }, { runOnly: { type: "rule", values: ["color-contrast"] } });
      return r.violations.map((v) => v.nodes.map((n) => n.target.join(" ")).join(", "));
    });
    check(`…and its colour contrast on solid glass (${theme}, ${lang})`, contrast.length === 0, contrast.join(" | "));
    await pg.closeAll();

    const list = await page({ theme, lang, width: 1440 });
    await list.locator(".phase-filter").waitFor();
    await list.addScriptTag({ content: axe });
    const onList = await list.evaluate(async () => {
      const r = await window.axe.run(
        { include: [[".list"]] },
        { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] } },
      );
      return r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);
    });
    check(`axe WCAG 2.2 A/AA: the list with its phase column and filter (${theme}, ${lang})`, onList.length === 0, onList.join(" | "));
    await list.closeAll();
  }
}

// ── Tidslinje: each row says its project's phase now, under its name, and nothing where none is set or read ─────
{
  const toTimeline = async (pg, name = "Tidslinje") => {
    await pg.locator(".places").getByRole("button", { name }).click();
    await pg.locator(".tl-row").first().waitFor();
  };
  const row = (pg, name) => pg.locator(".tl-row", { hasText: name });
  /** The phase a row shows, or null: read without waiting, so a row without one fails its check instead of timing out. */
  const shownPhase = async (r) => ((await r.locator(".tl-phase").count()) === 1 ? text(r.locator(".tl-phase")) : null);
  /** Rows whose spoken name doesn't begin with the words seen on them (WCAG 2.5.3). */
  const notPrefixed = (pg) =>
    pg
      .locator(".tl-row")
      .evaluateAll((els) =>
        els
          .map((el) => [el.innerText, el.getAttribute("aria-label") ?? ""].map((words) => words.replace(/\s+/g, " ").trim()))
          .filter(([seen, name]) => !name.startsWith(seen)),
      );
  // A change dated before the current one but numbered after it: the phase now is by date, not by number.
  const pg = await page({ changes: [...START, change(4, "036", "Strandvejen 12", "opstart", "2026-05-04")] });
  await toTimeline(pg);
  const set = row(pg, "Strandvejen 12");
  check(
    "Tidslinje: a row shows its project's phase now, by date (a change dated earlier but numbered later isn't it)",
    (await shownPhase(set)) === "Udførelse",
    await text(set),
  );
  check(
    "…every row's spoken name begins with the words seen on it, the phase too (label in name)",
    (await notPrefixed(pg)).length === 0 &&
      /^036 Strandvejen 12 Udførelse 106\s% af budget: /.test((await set.getAttribute("aria-label")) ?? ""),
    JSON.stringify(await notPrefixed(pg)).slice(0, 200),
  );
  const unset = pg.locator(".tl-row").filter({ hasNotText: "Strandvejen 12" }).filter({ hasNotText: "Amagerbrogade 140" });
  check(
    "…a project with no phase set shows none",
    (await unset.count()) > 0 && (await unset.locator(".tl-phase").count()) === 0,
    String(await unset.count()),
  );
  await pg.closeAll();
  // The phase is under the name, never in its room: the title is as wide with a phase as without, wide and narrow.
  for (const width of [1280, 900]) {
    const widths = [];
    for (const changes of [START, []]) {
      const at = await page({ width, changes });
      await toTimeline(at);
      widths.push(
        await row(at, "Amagerbrogade 140")
          .locator(".tl-title")
          .evaluate((el) => el.getBoundingClientRect().width),
      );
      await at.closeAll();
    }
    check(
      `…at ${width}px the name keeps its width beside "Myndighedsbehandling"`,
      widths[0] === widths[1] && widths[0] > 0,
      widths.join(" vs "),
    );
  }
  // The timeline's export: the phase last, "Ingen fase" where none is set.
  const exporting = await page();
  await toTimeline(exporting);
  await exporting.getByRole("button", { name: "Eksportér" }).click();
  await exporting.getByRole("menuitem", { name: "CSV-fil (.csv)" }).click();
  await exporting.getByText(/^Gemt som /).waitFor();
  const tlCsv = await exporting.evaluate(() => window.__asked.filter((a) => a.cmd === "save_export").at(-1)?.args?.content ?? "");
  const tlLines = tlCsv.split(/\r?\n/);
  check(
    "…its export ends each row with the phase, or Ingen fase",
    (tlLines[0] ?? "").endsWith('"Fase"') &&
      tlLines.some((l) => l.startsWith('"036"') && l.endsWith('"Udførelse"')) &&
      tlLines.some((l) => /^"0\d\d"/.test(l) && l.endsWith('"Ingen fase"')),
    `${(tlLines[0] ?? "").slice(-30)} | ${tlLines
      .filter((l) => /^"0\d\d"/.test(l))
      .map((l) => l.slice(-14))
      .join(" ")}`,
  );
  await exporting.closeAll();
  const held = await page({ hold: true });
  await held.locator(".places").getByRole("button", { name: "Tidslinje" }).click();
  await held.locator(".tl-row").first().waitFor();
  const before = await held.locator(".tl-phase").count();
  await held.evaluate(() => window.__release());
  await row(held, "Strandvejen 12").locator(".tl-phase").waitFor();
  check(
    "…none before the phases are read, then each",
    before === 0 && (await shownPhase(row(held, "Strandvejen 12"))) === "Udførelse",
    String(before),
  );
  await held.closeAll();
  const unreadable = await page({ fail: { phases: "phases-unreadable" } });
  await toTimeline(unreadable);
  check(
    "…and phases that can't be read show on no row",
    (await unreadable.locator(".tl-phase").count()) === 0,
    String(await unreadable.locator(".tl-phase").count()),
  );
  await unreadable.closeAll();
  const english = await page({ lang: "en" });
  await toTimeline(english, "Timeline");
  const en = row(english, "Strandvejen 12");
  check(
    "…in English too, seen and spoken",
    (await shownPhase(en)) === "In execution" &&
      /^036 Strandvejen 12 In execution 106% of budget: /.test((await en.getAttribute("aria-label")) ?? ""),
    (await en.getAttribute("aria-label")) ?? "",
  );
  await english.closeAll();
}

// ── Forced colours: the fields keep their edges, and the focus shows ─────────────────────────────────────────────
{
  const pg = await page({ project: "Strandvejen 12", forcedColors: "active" });
  const trigger = panel(pg).getByRole("combobox", { name: "Ny fase" });
  const date = panel(pg).getByLabel("Fra");
  const edges = await Promise.all([trigger, date].map((l) => l.evaluate((el) => getComputedStyle(el).borderTopStyle)));
  forcedCheck(
    "forced colours: the phase and date fields keep their edges",
    edges.every((s) => s === "solid"),
    edges.join(" "),
  );
  await reachByTab(pg, trigger);
  const outline = await trigger.evaluate((el) =>
    el === document.activeElement ? `${getComputedStyle(el).outlineStyle} ${getComputedStyle(el).outlineWidth}` : "not focused",
  );
  forcedCheck("…and a field the keyboard is on shows it (an outline, as the ring is gone)", outline.startsWith("solid"), outline);
  await pg.closeAll();
}

console.log(results.join("\n"));
console.log(errors.length ? `FAIL  no page errors  (${errors.join(" | ")})` : "PASS  no page errors");
await browser.close();
process.exit(results.some((r) => r.startsWith("FAIL")) || errors.length ? 1 : 0);
