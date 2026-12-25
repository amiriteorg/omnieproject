// Fixes from the QA run of 2026-12-09 on the redesign, each kept: Bemanding shows only the weeks that fit and says so;
// the filter tabs fit 900px and a focused one scrolls into view; an empty list says what Omnie needs, with the way to
// it; the list keeps its search and scroll back from a project; removing a plan asks first; a failed read says "Prøv
// igen" once over a calm page; "Gemt som" keeps the file's name whole; a cell is named once; forced colours draw one
// ring, a chosen filter and the bars; money per week has one precision; Danish quotes in Danish; Tidslinje's axes line
// up and never collide. Invented data only, through a fake backend; nothing is sent anywhere.
import { ENGINE, launch, TAB } from "./browser.mjs";
import { ai, p, settings } from "./tl-data.mjs";
import { p as withUnsigned } from "./tl-data-unsigned.mjs";

const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
/** A check that needs the browser's own forced colours mode (forced-color-adjust, colours it forces): Chrome only.
 * WebKit matches the emulated media query but has no such mode (macOS has none), so it is said skipped there. */
const forcedCheck = (name, ok, detail = "") =>
  ENGINE === "webkit"
    ? results.push(`SKIP  ${name}  (WebKit has no forced colours mode: no forced-color-adjust, no forced colours)`)
    : check(name, ok, detail);
const errors = [];
const text = (l) => l.innerText().then((s) => s.replace(/\s+/g, " ").trim());

const P1 = "00000000-0000-4000-8000-000000000001";
const P2 = "00000000-0000-4000-8000-000000000002";
const CREW = {
  people: [
    { id: P1, name: "Ida Holm", role: "Tømrer" },
    { id: P2, name: "Bo Lind", role: "" },
  ],
  assignments: [
    {
      id: "00000000-0000-4000-8000-0000000000a1",
      person: P1,
      project: "039",
      projectName: "Amagerbrogade 140",
      from: "2026-12-14",
      weeks: 8,
    },
    {
      id: "00000000-0000-4000-8000-0000000000a2",
      person: P2,
      project: "038",
      projectName: "Østerbrogade 88",
      from: "2026-12-21",
      weeks: 4,
    },
    { id: "00000000-0000-4000-8000-0000000000a3", person: P2, project: "036", projectName: "Strandvejen 12", from: "2027-02-15", weeks: 2 },
  ],
};

/** A page on `place`, its backend answering with `portfolio` (or failing with `fail`), the crew plan `crew`, and a save
 * that lands at `folder` + the name. */
async function page({
  place = "projects",
  lang = "da",
  width = 1280,
  height = 900,
  portfolio = p,
  fail = null,
  crew = CREW,
  folder = "",
  forcedColors = "none",
  setup = settings,
  /** Holds back the phase filter's code (a route's handler). */
  hold = null,
} = {}) {
  const context = await browser.newContext({ viewport: { width, height }, forcedColors });
  const pg = await context.newPage();
  pg.on("pageerror", (e) => errors.push(String(e)));
  await pg.addInitScript(
    ([pf, s, a, plan, language, at, failing, dir]) => {
      localStorage.setItem("omnie.lang", language);
      localStorage.setItem("omnie.place", at);
      window.__plan = plan;
      window.__reads = 0;
      const answers = {
        portfolio: () => {
          window.__reads += 1;
          if (failing) throw failing;
          return pf;
        },
        settings: () => s,
        ai_settings: () => a,
        crew: () => window.__plan,
        crew_save: ({ plan: next }) => {
          window.__plan = next;
          return next;
        },
        save_workbook: (x) => `${dir}${x.name}`,
        save_export: (x) => `${dir}${x.name}`,
      };
      window.__TAURI_INTERNALS__ = { invoke: async (cmd, args) => (answers[cmd] ? answers[cmd](args) : null), transformCallback: () => 0 };
    },
    [portfolio, setup, ai, crew, lang, place, fail, folder],
  );
  if (hold) await pg.route(/phase-filter/, hold);
  await pg.goto(process.argv[2]);
  await pg.locator("main h1").first().waitFor();
  return pg;
}
const close = (pg) => pg.context().close();

{
  // (1) Bemanding at 900px: every week the line names is in view, none scrolled out of sight, and the line names the
  // last week shown.
  const pg = await page({ place: "crew", width: 900 });
  await pg.locator(".crew-week").first().waitFor();
  const r = await pg.evaluate(() => {
    const scroller = document.querySelector(".crew .tl-scroll");
    const weeks = [...document.querySelectorAll(".crew-week")];
    const last = weeks.at(-1);
    return {
      range: document.querySelector(".crew-range")?.textContent ?? "",
      // The week's number is its button's first line; a screen reader hears "Uge" before it (place 8).
      lastWeek: (last?.querySelector("button")?.firstElementChild?.textContent ?? "").replace(/^Uge\s+/, ""),
      lastRight: last?.getBoundingClientRect().right ?? 0,
      edge: scroller?.getBoundingClientRect().right ?? 0,
      hidden: (scroller?.scrollWidth ?? 0) - (scroller?.clientWidth ?? 0),
      count: weeks.length,
    };
  });
  check(
    "Bemanding at 900px: no week is hidden past the panel's edge",
    r.hidden <= 1 && r.lastRight <= r.edge + 1 && r.count >= 4,
    JSON.stringify(r),
  );
  check("…and the weeks' line ends on the last week shown", r.range.endsWith(` til ${r.lastWeek}`), `${r.range} / ${r.lastWeek}`);
  await close(pg);
}

{
  // (2) Projekter's filter tabs fit a 900px window in either language, and a tab cut off where they don't (with Til
  // underskrift too) scrolls into view when the keyboard reaches it.
  for (const lang of ["da", "en"]) {
    const pg = await page({ width: 900, lang });
    const over = await pg.locator("fieldset.tabs").evaluate((fs) => fs.scrollWidth - fs.clientWidth);
    check(`the five filter tabs fit at 900px (${lang})`, over <= 0, `${over}px over`);
    await close(pg);
  }
  const pg = await page({ width: 900, portfolio: withUnsigned });
  const tabs = pg.locator("fieldset.tabs button");
  await tabs.first().focus();
  const count = await tabs.count();
  for (let i = 1; i < count; i++) await pg.keyboard.press(TAB);
  const r = await pg.evaluate(() => {
    const fs = document.querySelector("fieldset.tabs");
    const tab = document.activeElement;
    return {
      tab: tab?.textContent ?? "",
      overflowed: fs.scrollWidth > fs.clientWidth,
      right: tab.getBoundingClientRect().right,
      edge: fs.getBoundingClientRect().right,
    };
  });
  check(
    "a filter tab reached by Tab scrolls into view",
    r.overflowed && r.tab.startsWith("Til underskrift") && r.right <= r.edge + 1,
    JSON.stringify(r),
  );
  await close(pg);
}

const zero = { state: "known", amount: "0", source: "calculated" };
const empty = {
  ...structuredClone(p),
  projects: [],
  stale: [],
  unpaired: [],
  files: { read: 0, problems: [] },
  budgetFolder: null,
  liveProblem: "not-configured",
  connections: [],
  totals: {
    projects: 0,
    revenue: zero,
    revenueCounted: 0,
    invoiced: zero,
    invoicedCounted: 0,
    costToDate: zero,
    costBudget: zero,
    budgetLeft: zero,
    budgetCounted: 0,
  },
};

{
  // (3) The first-run list says what Omnie needs, each with the way to its section of Indstillinger, and offers no
  // Spørg AI with nothing to ask about.
  const pg = await page({ portfolio: empty, setup: { ...settings, budgetFolder: null, liveProblem: "not-configured" } });
  const panel = pg.locator(".first-run");
  await panel.waitFor({ timeout: 3000 }).catch(() => {});
  const body = (await panel.count()) ? await text(panel) : "";
  check(
    "an empty list says what Omnie needs: a Budgetark folder and Omnie Connect",
    body.includes("Ingen projekter endnu") && body.includes("Budgetark-mappen") && body.includes("Omnie Connect"),
    body,
  );
  check("…and offers no Spørg AI", (await pg.getByRole("button", { name: "Spørg AI" }).count()) === 0);
  for (const [button, section] of [
    ["Vælg mappen", "Budgetark"],
    ["Sæt Omnie Connect op", "e-conomic"],
  ]) {
    const way = pg.getByRole("button", { name: button });
    if ((await way.count()) === 0) {
      check(`"${button}" opens ${section} in Indstillinger`, false, "no such button");
      continue;
    }
    await way.click();
    await pg.getByRole("heading", { name: "Indstillinger", level: 1 }).waitFor();
    await pg.waitForTimeout(200);
    const at = await pg.evaluate(() => document.activeElement?.textContent?.trim());
    check(`"${button}" opens ${section} in Indstillinger`, at === section, at);
    await pg
      .getByRole("button", { name: /^Projekter/ })
      .first()
      .click();
    await pg.getByRole("heading", { name: "Projekter", level: 1 }).waitFor();
  }
  await close(pg);
  // Connect configured, but unread or with no e-conomic company connected: never claim e-conomic has no projects.
  for (const [label, patch, expected] of [
    ["unread e-conomic", { liveProblem: null, readProblem: "unavailable", connections: [] }, "e-conomic kunne ikke læses"],
    ["no e-conomic company", { liveProblem: null, readProblem: null, connections: [] }, "e-conomic ikke forbundet"],
  ]) {
    const pg2 = await page({
      portfolio: { ...empty, ...patch },
      setup: { ...settings, budgetFolder: null, liveProblem: null },
    });
    const txt = await text(pg2.locator(".first-run"));
    check(
      `FirstRun (${label}) never claims e-conomic has no projects`,
      txt.includes(expected) && !txt.includes("har ingen projekter"),
      txt,
    );
    await close(pg2);
  }
}

{
  // (4) Back from a project opened from Projekter, the list keeps its search and where it was scrolled to; opening a
  // project starts at its top; coming to Projekter from a project opened from Tidslinje does not jump to stale scroll.
  const pg = await page({ height: 500 });
  await pg.getByRole("searchbox", { name: "Søg projekt" }).fill("e");
  await pg.evaluate(() => window.scrollTo(0, 220));
  await pg.waitForTimeout(100);
  const before = await pg.evaluate(() => window.scrollY);
  await pg.locator("tbody tr").nth(1).locator("button.row-link").click();
  await pg.locator(".crumbs").waitFor();
  const projectScroll = await pg.evaluate(() => window.scrollY);
  await pg.locator(".crumbs").getByRole("button", { name: "Projekter" }).click();
  await pg.getByRole("heading", { name: "Projekter", level: 1 }).waitFor();
  await pg.waitForTimeout(100);
  const query = await pg.getByRole("searchbox", { name: "Søg projekt" }).inputValue();
  const scroll = await pg.evaluate(() => window.scrollY);
  check("back from a project, the search is kept", query === "e", JSON.stringify(query));
  check("opening a project from a scrolled list starts at its top", projectScroll === 0, String(projectScroll));
  check("…and the list opens where it was scrolled to", before >= 150 && Math.abs(scroll - before) <= 1, `${before} → ${scroll}`);
  // Go to Tidslinje → open a project from Tidslinje → click Projekter in sidebar: must start at top, not stale scroll.
  await pg
    .locator(".places")
    .getByRole("button", { name: /Tidslinje/ })
    .click();
  await pg.locator(".tl-rows button").first().waitFor();
  await pg.locator(".tl-rows button").first().click();
  await pg.locator(".crumbs").waitFor();
  await pg
    .locator(".places")
    .getByRole("button", { name: /Projekter/ })
    .click();
  await pg.getByRole("heading", { name: "Projekter", level: 1 }).waitFor();
  await pg.waitForTimeout(100);
  const afterTimeline = await pg.evaluate(() => window.scrollY);
  check("coming to Projekter from a Tidslinje project starts at the top", afterTimeline === 0, String(afterTimeline));
  await close(pg);
}

{
  // (5) Fjern fra planen removes it at once, says who and which project, with Fortryd under the page's head; Fortryd
  // brings it back as it was (the QC of 2026-12-20: it asked a second time, and there was no way back).
  const pg = await page({ place: "crew" });
  const dialog = pg.locator("dialog.crew-dialog");
  const plans = () => pg.evaluate(() => window.__plan.assignments.length);
  const before = await pg.evaluate(() => JSON.stringify(window.__plan.assignments));
  await pg.getByRole("button", { name: /^039 Amagerbrogade 140:/ }).click();
  await dialog.waitFor();
  await dialog.getByRole("button", { name: "Fjern fra planen" }).click();
  await dialog.waitFor({ state: "detached" });
  const said = await text(pg.locator(".crew-said"));
  check(
    "Fjern fra planen removes it at once, saying who and which project, with Fortryd",
    (await plans()) === 2 && said === "Ida Holm er taget af 039 Amagerbrogade 140 Fortryd",
    `${await plans()} plans · ${said}`,
  );
  await pg.locator(".crew-said").getByRole("button", { name: "Fortryd" }).click();
  await pg.locator(".crew-said", { hasText: "Fortrudt" }).waitFor();
  check(
    "…Fortryd brings it back as it was",
    (await pg.evaluate(() => JSON.stringify(window.__plan.assignments))) === before,
    await text(pg.locator(".crew-said")),
  );
  await close(pg);
}

{
  // (6) A failed read says "Prøv igen" once, beside its button, over a calm page rather than a blank one.
  const pg = await page({ fail: "folder-read-failed" });
  const banner = pg.locator(".banner.critical");
  await banner.waitFor();
  const said = await text(banner);
  check("a failed read says Prøv igen once", said === "Budgetark-mappen kunne ikke læses. Prøv igen", said);
  const calm = (await pg.locator(".not-read").count()) ? await text(pg.locator(".not-read")) : "";
  check(
    "…over a calm page that says what will be there, and where to look",
    calm.includes("Projekterne vises her, når de er læst.") && calm.includes("Se Datakilder"),
    calm,
  );
  const before = await pg.evaluate(() => window.__reads);
  await pg.getByRole("button", { name: "Prøv igen" }).click();
  await pg.waitForTimeout(200);
  check("…and its button reads again", (await pg.evaluate(() => window.__reads)) === before + 1);
  await close(pg);
}

for (const width of [1280, 900]) {
  // (7) After an export, "Gemt som" shows the file's name whole, however long its folder.
  const pg = await page({ width, folder: "/Users/eksempel/Library/Mobile Documents/com~apple~CloudDocs/Byggeri/Økonomi/2026/" });
  await pg.getByRole("button", { name: "Strandvejen 12" }).click();
  await pg.locator(".crumbs").waitFor();
  await pg.locator("main").getByRole("button", { name: "Eksportér" }).click();
  await pg.getByRole("menuitem", { name: "Excel-projektmappe (.xlsx)" }).click();
  const said = pg.locator(".export-said").filter({ hasText: /^Gemt som / });
  await said.waitFor();
  const r = await said.evaluate((el) => {
    // The file's name as drawn, in whatever holds it: inside the line's box, and not cut.
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let name = null;
    for (let n = walker.nextNode(); n; n = walker.nextNode()) if (/^økonomi-.*\.xlsx$/.test(n.textContent ?? "")) name = n;
    const host = name?.parentElement;
    if (!name || !host) return { found: false, said: el.textContent };
    const range = document.createRange();
    range.selectNodeContents(name);
    const box = range.getBoundingClientRect();
    const line = el.getBoundingClientRect();
    return {
      found: true,
      text: host.textContent,
      inside: box.left >= line.left - 1 && box.right <= line.right + 1,
      beforeInside: (el.firstElementChild?.firstElementChild?.getBoundingClientRect().left ?? 0) >= line.left - 1,
      cut: host.scrollWidth > host.clientWidth + 1,
      hasLrm: (el.textContent ?? "").includes("\u200e"),
    };
  });
  check(
    `"Gemt som" keeps the file's name whole (${width}px)`,
    r.found && r.inside && r.beforeInside && !r.cut && !r.hasLrm && /^økonomi-036-Strandvejen-12-\d{4}-\d{2}-\d{2}\.xlsx\.$/.test(r.text),
    JSON.stringify(r),
  );
  await close(pg);
}
{
  // Long export filename beside Økonomi: "Gemt som " must stay inside .export-said rather than overflowing left.
  const longP = structuredClone(p);
  longP.projects[0].name = "Frederiksberg Allé 3 bagbygning og altaner hovedentreprise ekstra langt navn";
  const pg = await page({
    width: 900,
    portfolio: longP,
    folder: "/Users/eksempel/Dokumenter/Byggeri/2026/",
  });
  await pg.getByRole("button", { name: /Frederiksberg Allé 3 bagbygning/ }).click();
  await pg.locator(".crumbs").waitFor();
  await pg.locator("main").getByRole("button", { name: "Eksportér" }).click();
  await pg.getByRole("menuitem", { name: "Excel-projektmappe (.xlsx)" }).click();
  await pg.getByText(/^Gemt som /).waitFor();
  const r = await pg.locator(".export-said").evaluate((el) => {
    const line = el.getBoundingClientRect();
    const grid = el.firstElementChild;
    const before = grid?.firstElementChild?.getBoundingClientRect();
    const file = el.querySelector(".saved-file")?.getBoundingClientRect();
    return {
      leftOk: (before?.left ?? -1) >= line.left - 1,
      rightOk: (file?.right ?? Infinity) <= line.right + 1,
      hasLrm: (el.textContent ?? "").includes("\u200e"),
    };
  });
  check("long export filename never pushes Gemt som past the left edge", r.leftOk && r.rightOk && !r.hasLrm, JSON.stringify(r));
  await close(pg);
}

{
  // (8) Fejl i Budgetark names a cell once, with Hent nyeste beside the file.
  const pg = await page({ place: "toFix" });
  const panel = pg.locator(".to-fix").first();
  await panel.waitFor();
  const body = await text(panel);
  check("a problem names its cell once", body.includes(": F42") && body.split("F42").length === 2, body);
  const before = await pg.evaluate(() => window.__reads);
  const again = panel.getByRole("button", { name: "Hent nyeste" });
  if (await again.count()) {
    await again.click();
    await pg.waitForTimeout(200);
  }
  check("…and Hent nyeste beside it reads the sheets again", (await pg.evaluate(() => window.__reads)) === before + 1);
  await close(pg);
}

{
  // (10) Forced colours: a control at rest draws no outline of its own (one ring, on focus only); the chosen filter is
  // outlined; a budget bar keeps its track and fill.
  const pg = await page({ forcedColors: "active" });
  await pg.locator("fieldset.tabs").waitFor();
  const r = await pg.evaluate(() => {
    const style = (el) => getComputedStyle(el);
    const resting = [...document.querySelectorAll(".places button:not([aria-current]), fieldset.tabs button[aria-pressed=false]")];
    const tabs = [...document.querySelectorAll("fieldset.tabs button[aria-pressed=false]")];
    const pressed = document.querySelector("fieldset.tabs button[aria-pressed=true]");
    const track = document.querySelector("table.list-table .track");
    const fill = track?.firstElementChild;
    return {
      outlined: resting.filter((b) => style(b).outlineStyle !== "none").length,
      pressed: pressed ? `${style(pressed).outlineStyle} ${style(pressed).outlineWidth}` : "none",
      // What sets the chosen tab apart from the others, as drawn: an outline they don't have.
      apart: pressed
        ? tabs.every(
            (b) => `${style(b).outlineStyle} ${style(b).outlineWidth}` !== `${style(pressed).outlineStyle} ${style(pressed).outlineWidth}`,
          )
        : false,
      track: track ? `${style(track).borderTopStyle} ${style(track).forcedColorAdjust}` : "none",
      fill: fill && track ? style(fill).backgroundColor !== style(track).backgroundColor : false,
    };
  });
  check("forced colours: no control at rest draws an outline of its own", r.outlined === 0, `${r.outlined} outlined`);
  check("…the chosen filter is outlined, and the others aren't", r.pressed.startsWith("solid") && r.apart, JSON.stringify(r));
  forcedCheck("…and a budget bar keeps its track and fill", r.track === "solid none" && r.fill === true, JSON.stringify(r));
  await pg.locator("fieldset.tabs button").first().focus();
  await pg.keyboard.press(TAB);
  const ring = await pg.evaluate(() => getComputedStyle(document.activeElement).outlineStyle);
  check("…while the keyboard's focus still shows", ring === "solid", ring);
  // Sidebar language/theme segments, Settings nav and Gå til palette options keep visible forced-colour indicators too.
  const seg = await pg.evaluate(() => {
    const pressed = [...document.querySelectorAll("aside fieldset button[aria-pressed=true]")];
    const unpressed = [...document.querySelectorAll("aside fieldset button[aria-pressed=false]")];
    return {
      pressed: pressed.length,
      pressedOutlined: pressed.every((b) => getComputedStyle(b).outlineStyle === "solid"),
      unpressedClean: unpressed.every((b) => getComputedStyle(b).outlineStyle === "none"),
    };
  });
  check(
    "…sidebar language and theme toggles outline the active choice",
    seg.pressed === 2 && seg.pressedOutlined && seg.unpressedClean,
    JSON.stringify(seg),
  );
  await pg.keyboard.press("Meta+k");
  await pg.locator("dialog.palette[open]").waitFor();
  const pal = await pg.evaluate(() => {
    const chosen = document.querySelector('dialog.palette [role="option"][aria-selected="true"]');
    const other = document.querySelector('dialog.palette [role="option"][aria-selected="false"]');
    return {
      chosen: chosen ? getComputedStyle(chosen).outlineStyle : "none",
      other: other ? getComputedStyle(other).outlineStyle : "none",
    };
  });
  check("…Gå til outlines the selected option", pal.chosen === "solid" && pal.other === "none", JSON.stringify(pal));
  await pg.keyboard.press("Escape");
  await pg
    .locator(".places")
    .getByRole("button", { name: /Indstillinger/ })
    .click();
  await pg.locator(".settings-view nav").waitFor();
  const setNav = await pg.evaluate(() => {
    const cur = document.querySelector('.settings-view nav button[aria-current="location"]');
    const rest = [...document.querySelectorAll('.settings-view nav button:not([aria-current="location"])')];
    return {
      cur: cur ? getComputedStyle(cur).outlineStyle : "none",
      restClean: rest.every((b) => getComputedStyle(b).outlineStyle === "none"),
    };
  });
  check("…Indstillinger nav outlines the current section", setNav.cur === "solid" && setNav.restClean, JSON.stringify(setNav));
  // Settings forced colours: Switch thumb & track, banner icon, and JSON/TOML active tab remain visible.
  await pg.getByRole("button", { name: "Opsætning til agenter" }).click();
  await pg.locator('[role="tablist"]').waitFor();
  const fcSettings = await pg.evaluate(() => {
    // The AI section's switch, as before Generelt had one (DESK-066's, on by default, so drawn checked).
    const sw = document.querySelector('#settings-ai [data-slot="switch"]');
    const thumb = document.querySelector('#settings-ai [data-slot="switch-thumb"]');
    const bannerBefore = document.querySelector(".banner") ? getComputedStyle(document.querySelector(".banner"), "::before") : null;
    const chevron = document.querySelector(".chevron-mask");
    const activeTab = document.querySelector('[data-slot="tabs-trigger"][data-state="active"]');
    const inactiveTab = document.querySelector('[data-slot="tabs-trigger"][data-state="inactive"]');
    const canvasText = getComputedStyle(document.body).color;
    return {
      swBorder: sw ? getComputedStyle(sw).borderTopStyle : "none",
      thumbAdjust: thumb ? getComputedStyle(thumb).forcedColorAdjust : "auto",
      thumbMatchesCanvasText: thumb ? getComputedStyle(thumb).backgroundColor === canvasText : false,
      bannerAdjust: bannerBefore?.forcedColorAdjust ?? "auto",
      chevronAdjust: chevron ? getComputedStyle(chevron).forcedColorAdjust : "auto",
      activeTab: activeTab ? getComputedStyle(activeTab).outlineStyle : "none",
      inactiveTab: inactiveTab ? getComputedStyle(inactiveTab).outlineStyle : "none",
    };
  });
  forcedCheck(
    "…Settings switches, banner icons, chevrons and JSON/TOML tabs stay visible in forced colours",
    fcSettings.swBorder === "solid" &&
      fcSettings.thumbAdjust === "none" &&
      fcSettings.thumbMatchesCanvasText &&
      fcSettings.bannerAdjust === "none" &&
      fcSettings.chevronAdjust === "none" &&
      fcSettings.activeTab === "solid" &&
      fcSettings.inactiveTab === "none",
    JSON.stringify(fcSettings),
  );
  // Timeline forced colours: hollow spans keep border, recorded blocks & month-chart bars keep forced-color-adjust: none.
  await pg
    .locator(".places")
    .getByRole("button", { name: /Tidslinje/ })
    .click();
  await pg.locator(".tl-track").first().waitFor();
  const fcTl = await pg.evaluate(() => {
    const span = document.querySelector(".tl-track > span:first-child");
    const block = document.querySelector(".tl-track > span:nth-child(2)");
    const bar = document.querySelector(".portfolio-months .bar");
    const zeroStubs = [...document.querySelectorAll(".portfolio-months .bar.invoiced")].filter(
      (b) => b.style.height === "0%" && b.getBoundingClientRect().height > 0.5,
    ).length;
    return {
      spanBorder: span ? getComputedStyle(span).borderTopStyle : "none",
      blockAdjust: block ? getComputedStyle(block).forcedColorAdjust : "auto",
      barAdjust: bar ? getComputedStyle(bar).forcedColorAdjust : "auto",
      zeroStubs,
    };
  });
  forcedCheck(
    "…Timeline spans/blocks and MonthChart bars stay visible in forced colours without zero-height border stubs",
    fcTl.spanBorder === "solid" && fcTl.blockAdjust === "none" && fcTl.barAdjust === "none" && fcTl.zeroStubs === 0,
    JSON.stringify(fcTl),
  );
  // A project's page, where the bar is 8px and its track carries the icon's halftone: under forced colours the
  // halftone goes, as the list's bar's light line does.
  await pg
    .locator(".places")
    .getByRole("button", { name: /Projekter/ })
    .click();
  await pg.getByRole("button", { name: "Strandvejen 12" }).click();
  await pg.locator(".track.dotted").first().waitFor();
  const dotted = await pg
    .locator(".track.dotted")
    .evaluateAll((els) => els.map((el) => ({ h: el.getBoundingClientRect().height, image: getComputedStyle(el).backgroundImage })));
  check(
    "…and a project's 8px bar draws no halftone in forced colours",
    dotted.length > 0 && dotted.some((d) => Math.round(d.h) === 8) && dotted.every((d) => d.image === "none"),
    JSON.stringify(dotted),
  );
  await close(pg);
}

// ExportButton (`below`) at 900px on Projects & Timeline stays inside <main> (never overlaps sidebar or KPIs).
for (const place of ["projects", "timeline"]) {
  const pg = await page({
    place,
    width: 900,
    height: 820,
    folder: "/Users/eksempel/Documents/Projects/2026/",
  });
  await pg.locator("main").getByRole("button", { name: "Eksportér" }).click();
  await pg.getByRole("menuitem", { name: "Excel-projektmappe (.xlsx)" }).click();
  await pg.getByText(/^Gemt som /).waitFor();
  const r = await pg.evaluate(() => {
    const said = document.querySelector(".export-said")?.getBoundingClientRect();
    const head = document.querySelector("header.view-head")?.getBoundingClientRect();
    const sidebar = document.querySelector("aside")?.getBoundingClientRect();
    const kpis = document.querySelector(".kpis")?.getBoundingClientRect();
    return {
      insideHead: said && head ? said.left >= head.left - 1 && said.right <= head.right + 1 : false,
      clearOfSidebar: said && sidebar ? said.left >= sidebar.right : false,
      clearOfKpis: said && kpis ? said.bottom <= kpis.top + 1 || said.top >= kpis.bottom - 1 : true,
      said: said ? { l: Math.round(said.left), r: Math.round(said.right), b: Math.round(said.bottom) } : null,
      sidebarR: sidebar ? Math.round(sidebar.right) : null,
      kpisT: kpis ? Math.round(kpis.top) : null,
    };
  });
  check(
    `Export below (${place}, 900px) stays inside main and clear of sidebar/KPIs`,
    r.insideHead && r.clearOfSidebar && r.clearOfKpis,
    JSON.stringify(r),
  );
  await close(pg);
}

{
  // (12) Bemanding's money per week is at one precision.
  const pg = await page({ place: "crew" });
  await pg.locator("ul.crew-cash.in").waitFor();
  const figures = await pg.locator("ul.crew-cash li.crew-free-week [aria-hidden=true]").allInnerTexts();
  const shown = figures.map((f) => f.trim()).filter((f) => f !== "–" && !f.startsWith("<"));
  check(
    "money per week is always to one decimal",
    shown.length > 0 && shown.every((f) => /^\d{1,3}(\.\d{3})*,\d$/.test(f)),
    shown.join(" "),
  );
  await close(pg);
}

for (const width of [1440, 1280, 1024, 820, 390]) {
  // The phase filter's code comes after the list. Its place is held at the size it has, so nothing under it moves when it
  // comes: the list jumped 40px, and a press on Ryd søgning in that moment missed the button (seen in CI, 2026-12-22).
  let letGo;
  const held = new Promise((r) => {
    letGo = r;
  });
  const pg = await page({
    width,
    hold: async (route) => {
      await held;
      await route.continue();
    },
  });
  await pg.locator(".list .toolbar-under .phase-filter").waitFor({ state: "attached" });
  // The toolbar's height, and the tabs' width beside it (at 1440px they share the row).
  const at = () =>
    pg.locator(".list .toolbar").evaluate((e) => {
      const size = [e.getBoundingClientRect().height, e.querySelector(".tabs").getBoundingClientRect().width];
      return size.map(Math.round);
    });
  const early = (await pg.locator(".phase-filter-trigger").count()) === 0;
  const before = await at();
  letGo();
  await pg.locator(".phase-filter-trigger").waitFor();
  const after = await at();
  check(
    `the list keeps its place when the phase filter comes (${width}px)`,
    early && before.every((v, i) => Math.abs(v - after[i]) <= 4),
    `${early} ${before} → ${after}`,
  );
  await close(pg);
}

for (const [lang, said, clear] of [
  ["da", "Intet projekt matcher »xyz«.", "Ryd søgning"],
  ["en", "No project matches “xyz”.", "Clear search"],
]) {
  // (13) The empty search quotes as its language does, and offers the way back (the audit of 2026-12-21, shell 11).
  const pg = await page({ lang });
  const search = pg.locator('input[type="search"]');
  await search.fill("xyz");
  const shown = await text(pg.locator(".list p.empty"));
  check(`the empty search quotes as ${lang} does, with ${clear}`, shown === `${said} ${clear}`, shown);
  // Without the button (as before the fix), the check below says so rather than the run stopping here.
  await pg
    .locator(".list p.empty")
    .getByRole("button", { name: clear })
    .click({ timeout: 5_000 })
    .catch(() => {});
  check(
    `${clear} empties the search, the list back, the keyboard in the search`,
    (await search.inputValue()) === "" &&
      (await pg.locator(".list p.empty").count()) === 0 &&
      (await search.evaluate((e) => e === document.activeElement)),
  );
  await close(pg);
}

for (const width of [1280, 900]) {
  // (15) Tidslinje's two month axes run over the same months, line up where the months fit, and no two labels run
  // together or are cut.
  const pg = await page({ place: "timeline", width, lang: "en" });
  await pg.locator(".tl-months").waitFor();
  await pg.waitForTimeout(200);
  const r = await pg.evaluate(() => {
    const top = [...document.querySelectorAll(".tl-months > span")];
    const bottom = [...document.querySelectorAll(".portfolio-months ul > li")];
    const scroller = document.querySelector(".timeline .tl-scroll");
    const boxes = (els) =>
      els
        .filter((e) => (e.textContent ?? "").trim())
        .map((e) => {
          const range = document.createRange();
          range.selectNodeContents(e);
          return range.getBoundingClientRect();
        });
    // Two names closer than 8px read as one ("Dec Jan"); before the fix they were 3 to 6px apart at 900px.
    const collide = (rs) => rs.filter((b, i) => i > 0 && b.left < (rs[i - 1]?.right ?? 0) + 8).length;
    const shorts = [...document.querySelectorAll(".portfolio-months .month-short")];
    return {
      months: [top.length, bottom.length],
      fits: scroller ? scroller.scrollWidth <= scroller.clientWidth + 1 : false,
      left: [top[0]?.getBoundingClientRect().left ?? 0, bottom[0]?.getBoundingClientRect().left ?? 0],
      right: [top.at(-1)?.getBoundingClientRect().right ?? 0, bottom.at(-1)?.getBoundingClientRect().right ?? 0],
      collide: collide(boxes(top.map((s) => s.firstElementChild))) + collide(boxes(shorts)),
      cut: shorts.filter((e) => e.scrollWidth > e.clientWidth && getComputedStyle(e).overflowX !== "visible").length,
      orphanedYears:
        top.filter((s) => !(s.firstElementChild?.textContent ?? "").trim() && (s.lastElementChild?.textContent ?? "").trim()).length +
        bottom.filter(
          (li) =>
            !(li.querySelector(".month-short")?.textContent ?? "").trim() && (li.querySelector(".month-year")?.textContent ?? "").trim(),
        ).length,
    };
  });
  check(`Tidslinje's two axes run over the same months (${width}px)`, r.months[0] === r.months[1] && r.months[0] > 0, JSON.stringify(r));
  if (r.fits) {
    check(
      `…and line up, each month over its own (${width}px)`,
      Math.abs(r.left[0] - r.left[1]) <= 1 && Math.abs(r.right[0] - r.right[1]) <= 1,
      JSON.stringify(r),
    );
  }
  check(
    `…with no axis label run into another, cut, or orphaned (${width}px)`,
    r.collide === 0 && r.cut === 0 && r.orphanedYears === 0,
    JSON.stringify(r),
  );
  await close(pg);
}

{
  // The audit of 2026-12-20 (S11): a search and Enter did nothing, and the one project found was 14 Tabs away. ArrowDown
  // goes to the first project found, and Enter opens it.
  const pg = await page();
  const search = pg.getByRole("searchbox", { name: "Søg projekt" });
  await search.fill("Amagerbrogade");
  await search.press("ArrowDown");
  const down = await pg.evaluate(() =>
    document.activeElement?.classList.contains("row-link") ? document.activeElement.textContent : document.activeElement?.tagName,
  );
  check("ArrowDown in the search goes to the first project found", down === "Amagerbrogade 140", String(down));
  await search.focus();
  await search.press("Enter");
  await pg
    .locator(".crumbs")
    .waitFor({ timeout: 5_000 })
    .catch(() => {});
  const opened = await pg
    .getByRole("heading", { level: 1 })
    .innerText()
    .catch(() => "");
  check("Enter in the search opens the first project found", opened === "Amagerbrogade 140", opened);
  await close(pg);
}

{
  // The QC of 2026-12-20: a search for "gade" showed fewer rows while the page still said every project, and Enter's
  // project wasn't marked. The search says how many it found of how many, and marks the row Enter opens.
  const pg = await page();
  const search = pg.getByRole("searchbox", { name: "Søg projekt" });
  const counter = pg.locator(".search [role=status]");
  check("no count while nothing is searched for", ((await counter.textContent().catch(() => "")) ?? "").trim() === "");
  await search.fill("gade");
  const rows = await pg.locator("tbody tr").count();
  // Every project, as the Alle projekter tab counts them (the page's head said it too until the list's answer took its place).
  const total = await pg.evaluate(() => Number(/(\d+)$/.exec(document.querySelector(".tabs .tab")?.textContent?.trim() ?? "")?.[1] ?? NaN));
  const said = ((await counter.textContent().catch(() => "")) ?? "").trim();
  check(
    "the search says how many it found, of how many",
    rows > 0 && rows < total && said === `${rows} af ${total}`,
    `${said} (${rows}/${total})`,
  );
  const marked = async () =>
    pg.evaluate(() =>
      [...document.querySelectorAll("tbody tr")].map((tr, i) => (tr.hasAttribute("data-enter") ? i : -1)).filter((i) => i >= 0),
    );
  check("the row Enter opens is marked, and only it", JSON.stringify(await marked()) === "[0]", JSON.stringify(await marked()));
  await search.press("Tab");
  check("…only while the search has the keyboard", JSON.stringify(await marked()) === "[]", JSON.stringify(await marked()));
  await close(pg);
}

check("no page errors", errors.length === 0, errors.join(" | "));
console.log(results.join("\n"));
await browser.close();
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
