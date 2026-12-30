// The list and a project's page on the new system (DESK-059) against invented data: a loading state while the list,
// Fra e-conomic and Bemanding are read; "Se Datakilder" on Fejl i Budgetark goes to Datakilder; Solgt and Faktureret show at 1280px
// and give way in turn at 1024 and 900px; the filter tabs keep to one row at 900px, as Bemanding's week bar does; and
// the sidebar's current place has its bar. Invented data only; nothing is sent anywhere.
import { launch, opened } from "./browser.mjs";
import { ai, p, settings } from "./tl-data.mjs";

const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];

const crew = (role = "Murer") => ({
  people: [
    { id: "00000000-0000-4000-8000-000000000001", name: "Ida Holm", role: "Tømrer" },
    { id: "00000000-0000-4000-8000-000000000002", name: "Bo Lind", role },
  ],
  assignments: [
    {
      id: "00000000-0000-4000-8000-0000000000a1",
      person: "00000000-0000-4000-8000-000000000001",
      project: "036",
      projectName: "Strandvejen 12",
      from: "2026-12-14",
      weeks: 3,
    },
  ],
});

/** A page whose backend holds back what `hold` names (it never answers), so its loading state stays to be seen. */
async function page({ width = 1280, place = "projects", lang = "da", hold = [], data = p, plan = crew() } = {}) {
  const pg = await browser.newPage({ viewport: { width, height: 900 } });
  pg.on("pageerror", (e) => errors.push(String(e)));
  await pg.addInitScript(
    ([pf, s, a, c, held, pl, l]) => {
      localStorage.setItem("omnie.place", pl);
      localStorage.setItem("omnie.lang", l);
      const answers = {
        portfolio: () => pf,
        settings: () => s,
        ai_settings: () => a,
        crew: () => c,
        economic_project: () => ({
          currency: "DKK",
          lines: [{ number: "1", name: "Materialer", amount: "1000" }],
          total: "1000",
          netInvoiced: "500",
          invoiceCount: 1,
          retrievedAt: "2026-12-15T10:59:00Z",
          to: "2026-12-15",
        }),
      };
      window.__TAURI_INTERNALS__ = {
        invoke: async (cmd) => (held.includes(cmd) ? new Promise(() => {}) : answers[cmd] ? answers[cmd]() : null),
        transformCallback: () => 0,
      };
    },
    [data, settings, ai, plan, hold, place, lang],
  );
  await pg.goto(process.argv[2]);
  if (hold.length === 0) await opened(pg);
  await pg.locator("main h1").waitFor();
  return pg;
}

// Loading states.
{
  const pg = await page({ hold: ["portfolio"] });
  const loading = pg.locator('.list-loading[aria-busy="true"]');
  await loading.waitFor({ timeout: 3000 }).catch(() => {});
  const status = pg.locator(".list-loading [role=status]");
  check(
    "while the list is first read, its place is held and it says it is reading",
    (await loading.isVisible()) && (await status.innerText()).trim() === "Læser projekterne…",
    (await loading.count()) ? await status.innerText() : "no loading state",
  );
  check("and it doesn't say there are no projects", (await pg.getByText("Ingen projekter endnu").count()) === 0);
  await pg.close();
}
{
  const pg = await page({ hold: ["economic_project"] });
  await pg.getByRole("button", { name: "Strandvejen 12" }).click();
  await pg.locator(".crumbs").waitFor();
  await pg.getByRole("button", { name: "Hent fra e-conomic" }).click();
  const panel = pg.locator("section.economic-costs");
  await panel
    .locator(".economic-loading")
    .waitFor({ timeout: 3000 })
    .catch(() => {});
  check(
    "while Fra e-conomic reads, its table's place is held and the panel is busy",
    (await panel.locator(".economic-loading").isVisible()) && (await panel.getAttribute("aria-busy")) === "true",
  );
  await pg.close();
}
{
  const pg = await page({ hold: ["crew"] });
  await pg.getByRole("button", { name: "Strandvejen 12" }).click();
  await pg.locator(".crumbs").waitFor();
  const held = pg.locator('.panel-loading[aria-busy="true"]');
  await held.waitFor({ timeout: 3000 }).catch(() => {});
  check(
    "while Bemanding's plan is read, its panel's place says so",
    (await held.isVisible()) && (await held.getByRole("status").innerText()).trim() === "Læser…",
  );
  await pg.close();
}
{
  // Read at once: no placeholder flashes, and the panel is there.
  const pg = await page();
  await pg.getByRole("button", { name: "Strandvejen 12" }).click();
  await pg.locator("section.crew-on").waitFor();
  check("read at once, Bemanding shows no placeholder", (await pg.locator(".panel-loading").count()) === 0);
  await pg.close();
}

// "Se Datakilder" on Fejl i Budgetark.
for (const [lang, words, heading] of [
  ["da", "Se Datakilder", "Datakilder"],
  ["en", "See Data sources", "Data sources"],
]) {
  const data = structuredClone(p);
  data.files = { read: 6, problems: [{ file: "Gammel kalkule.xlsx", code: "not-a-budgetark" }] };
  const pg = await page({ place: "toFix", lang, data });
  const link = pg.locator("main footer").getByRole("button", { name: words, exact: true });
  const ok = (await link.count()) === 1;
  check(`"${words}" under the sheets is a button (${lang})`, ok);
  if (ok) {
    await link.click();
    await pg
      .getByRole("heading", { name: heading, level: 1 })
      .waitFor({ timeout: 3000 })
      .catch(() => {});
    const current = await pg.locator('.places button[aria-current="page"]').innerText();
    check(
      `and it goes to ${heading}, which the sidebar says (${lang})`,
      (await pg.getByRole("heading", { name: heading, level: 1 }).count()) === 1 && current.trim().startsWith(heading),
      current,
    );
  }
  await pg.close();
}

// The list's columns at 1280, 1024 and 900px.
for (const [width, solgt, faktureret] of [
  [1280, true, true],
  [1440, true, true],
  [1024, true, false],
  [900, false, false],
]) {
  const pg = await page({ width });
  await pg.locator("table.list-table").waitFor();
  const r = await pg.evaluate(() => {
    const shown = (name) =>
      [...document.querySelectorAll("table.list-table thead th")].some(
        (th) => th.textContent.trim().startsWith(name) && getComputedStyle(th).display !== "none",
      );
    const panel = document.querySelector(".list").getBoundingClientRect();
    const table = document.querySelector("table.list-table").getBoundingClientRect();
    return {
      solgt: shown("Solgt"),
      faktureret: shown("Faktureret"),
      fits: table.right <= panel.right + 1 && document.documentElement.scrollWidth <= innerWidth,
      name: Math.round([...document.querySelectorAll("table.list-table thead th")][1].getBoundingClientRect().width),
    };
  });
  check(
    `at ${width}px: Solgt ${solgt ? "shows" : "gives way"}, Faktureret ${faktureret ? "shows" : "gives way"}, and the list fits`,
    r.solgt === solgt && r.faktureret === faktureret && r.fits && r.name >= 200,
    JSON.stringify(r),
  );
  await pg.close();
}

// One row of filter tabs at 900px, in both languages; they scroll rather than wrap.
for (const lang of ["da", "en"]) {
  const pg = await page({ width: 900, lang });
  await pg.locator(".tabs").waitFor();
  const r = await pg.evaluate(() => {
    const tabs = [...document.querySelectorAll(".tabs .tab")];
    const tops = new Set(tabs.map((t) => Math.round(t.getBoundingClientRect().top)));
    const row = document.querySelector(".tabs");
    return { tabs: tabs.length, lines: tops.size, wrap: getComputedStyle(row).flexWrap, scrolls: row.scrollWidth > row.clientWidth };
  });
  check(`the filter tabs keep to one row at 900px (${lang})`, r.tabs >= 5 && r.lines === 1 && r.wrap === "nowrap", JSON.stringify(r));
  await pg.close();
}

// Bemanding's week bar keeps to one row at 900px, a long trade included.
for (const lang of ["da", "en"]) {
  const pg = await page({ width: 900, lang, place: "crew", plan: crew("Ventilationsmontør og blikkenslager") });
  await pg.locator(".crew-nav").waitFor();
  const r = await pg.evaluate(() => {
    const kids = [...document.querySelector(".crew-nav").children].filter((k) => k.getBoundingClientRect().width > 0);
    const boxes = kids.map((k) => k.getBoundingClientRect());
    return {
      wrapped: boxes.some((b, i) => boxes.slice(0, i).some((a) => b.top >= a.bottom - 1)),
      fits: document.documentElement.scrollWidth <= innerWidth,
    };
  });
  check(`Bemanding's week bar keeps to one row at 900px (${lang})`, !r.wrapped && r.fits, JSON.stringify(r));
  await pg.close();
}

// The current place is marked by its own ground, on its item and inside the window, and by its ink (DESIGN.md: structure
// felt, not drawn).
{
  const pg = await page();
  const r = await pg.evaluate(() => {
    const row = document.querySelector("nav.places");
    const mark = getComputedStyle(row, "::before");
    const m = new DOMMatrix(mark.transform);
    const item = row.querySelector('button[aria-current="page"]').getBoundingClientRect();
    const box = row.getBoundingClientRect();
    const current = row.querySelector('button[aria-current="page"]');
    const other = row.querySelector("button:not([aria-current])");
    return {
      left: box.left + m.e,
      top: box.top + m.f - row.scrollTop,
      item: [item.left, item.top],
      ground: mark.backgroundColor,
      inks: [getComputedStyle(current).color, getComputedStyle(other).color],
    };
  });
  check(
    "the current place's ground is on its item, clear of the window's edge, and its ink its own",
    r.left >= 3 &&
      Math.abs(r.left - r.item[0]) < 1 &&
      Math.abs(r.top - r.item[1]) < 1 &&
      !/rgba\(.*, 0\)/.test(r.ground) &&
      r.inks[0] !== r.inks[1],
    JSON.stringify(r),
  );
  await pg.close();
}

// From the review of #101.
{
  // An empty list is said to be empty, not held as loading.
  const empty = structuredClone(p);
  empty.projects = [];
  const pg = await page({ data: empty });
  await pg
    .getByText("Ingen projekter endnu")
    .waitFor({ timeout: 3000 })
    .catch(() => {});
  check(
    "a list read and empty says so, with no loading state over it",
    (await pg.getByText("Ingen projekter endnu").count()) === 1 && (await pg.locator(".list-loading").count()) === 0,
  );
  await pg.close();
}
{
  // At 1280px, with Solgt and Faktureret shown, a long name is read whole: on two lines, not cut.
  const pg = await page();
  const name = pg.getByRole("button", { name: "Frederiksberg Allé 3, bagbygning" });
  await name.waitFor();
  const cut = await name.evaluate((el) => el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1);
  check("at 1280px a long name isn't cut", !cut);
  await pg.close();
}
{
  // On Fejl i Budgetark a project's number sits beside its name, not over it: the old tables' .grid rules no longer reach
  // the shell's Tailwind grid.
  const pg = await page({ place: "toFix" });
  const number = pg.locator(".sheet-title .number").first();
  await number.waitFor();
  const box = await number.evaluate((el) => ({ width: el.getBoundingClientRect().width, needs: el.scrollWidth }));
  check("Fejl i Budgetark's project number has its own room", box.width >= box.needs && box.width > 10, JSON.stringify(box));
  await pg.close();
}

check("no page errors", errors.length === 0, errors.join(" | "));
console.log(results.join("\n"));
await browser.close();
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
