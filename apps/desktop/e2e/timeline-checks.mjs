// Behaviour of the timeline against invented data.
import { launch, opened, SHIFT_TAB, TAB } from "./browser.mjs";
import { ai, p, settings } from "./tl-data.mjs";

const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
async function page(portfolio = p) {
  const pg = await browser.newPage({ viewport: { width: 1280, height: 820 } });
  const errors = [];
  pg.on("pageerror", (e) => errors.push(String(e)));
  await pg.addInitScript(
    ([pf, s, a]) => {
      const answers = { portfolio: () => pf, settings: () => s, ai_settings: () => a };
      window.__TAURI_INTERNALS__ = { invoke: async (cmd) => (answers[cmd] ? answers[cmd]() : null), transformCallback: () => 0 };
    },
    [portfolio, settings, ai],
  );
  await pg.goto(process.argv[2]);
  await opened(pg);
  return { pg, errors };
}
{
  const { pg, errors } = await page();
  await pg.locator(".places").getByRole("button", { name: "Tidslinje" }).click();
  await pg.getByRole("heading", { name: "Tidslinje", level: 1 }).waitFor();
  await pg.locator(".tl-rows").waitFor();
  // The audit of 2026-12-22: the page had no answer. Of the projects under way, the one whose sheet ends first.
  const says = (await pg.locator(".timeline-says").innerText()).trim();
  check("the page says first which project ends first, and when", /^Slutter: .+, [a-zæøå]+ \d{4}$/.test(says), says);
  check(
    "the timeline is the current place in the sidebar",
    (await pg.locator(".places").getByRole("button", { name: "Tidslinje" }).getAttribute("aria-current")) === "page",
  );
  const names = await pg.locator(".tl-row .tl-number").allInnerTexts();
  check("projects run earliest start first", names.join(",") === "039,036,038,041,044", names.join(","));
  // How far along each is, beside when it runs: the share of its cost budget spent, over it in red.
  const used = await pg.locator(".tl-row").evaluateAll((l) =>
    l.map((e) => {
      const v = e.querySelector(".meter-value");
      return {
        text: v?.textContent.replace(/\s/g, " ") ?? null,
        red: v?.classList.contains("neg") ?? false,
        label: e.getAttribute("aria-label").replace(/\s/g, " "),
      };
    }),
  );
  check(
    "each project says how much of its budget is spent, in red over it, and its name says so too",
    used.some((u) => u.text !== null) &&
      used.every((u) => u.text === null || (u.label.includes(`${u.text} af budget`) && u.red === Number.parseInt(u.text, 10) > 100)),
    JSON.stringify(used.map((u) => [u.text, u.red])),
  );
  const label = (await pg.locator(".tl-row").first().getAttribute("aria-label"))?.replaceAll(" ", " ") ?? "";
  check(
    "a row says its months, how many have figures, the last, and its status",
    label.replace(/\s/g, " ") ===
      "039 Amagerbrogade 140 78 % af budget: oktober 2025 til december 2026, tal i 14 af 15 måneder, sidst i november 2026, Kræver handling",
    label,
  );
  await pg.getByRole("button", { name: /Kun i gang/ }).click();
  check(
    "under way only leaves out what starts later",
    (await pg.locator(".tl-row").count()) === 4 &&
      (await pg.getByRole("button", { name: /Kun i gang/ }).getAttribute("aria-pressed")) === "true",
  );
  await pg.getByRole("button", { name: /Kun i gang/ }).click();
  // Opening a project from the timeline, and back.
  await pg.locator(".tl-row", { hasText: "Strandvejen 12" }).click();
  await pg.getByRole("heading", { name: "Strandvejen 12", level: 1 }).waitFor();
  check("a row opens its project", true);
  check(
    "and the timeline stays the current place",
    (await pg.locator(".places").getByRole("button", { name: "Tidslinje" }).getAttribute("aria-current")) === "page",
  );
  await pg.locator(".crumb", { hasText: "Tidslinje" }).click();
  await pg.locator(".tl-rows").waitFor();
  check("the breadcrumb leads back to the timeline", (await pg.locator(".tl-rows").count()) === 1);
  // The keyboard: Tab reaches a row, Enter opens it.
  await pg.locator(".tl-row").nth(2).focus();
  await pg.keyboard.press("Enter");
  await pg.getByRole("heading", { name: "Østerbrogade 88", level: 1 }).waitFor();
  check("Enter on a row opens its project", true);
  // From the list, the breadcrumb still says Projekter.
  await pg.getByRole("button", { name: /^Projekter/ }).click();
  await pg.getByRole("button", { name: "Strandvejen 12" }).click();
  check("opened from the list, the breadcrumb leads to the list", (await pg.locator(".crumb").innerText()) === "Projekter");
  check("no page errors", errors.length === 0, errors.join(" | "));
  await pg.close();
}
{
  const { pg } = await page();
  await pg.getByRole("button", { name: "EN", exact: true }).click();
  await pg.getByRole("button", { name: "Timeline" }).click();
  await pg.locator(".tl-rows").waitFor();
  const text = await pg.locator(".view").innerText();
  const danish = ["måneder", "projekter", "Tidslinje", "Kun i gang", "Arkets"].filter((w) => text.includes(w));
  check("in English, no Danish words", danish.length === 0, danish.join(", "));
  check("English singular notes", text.includes("1 Budgetark has months without a year") && text.includes("1 without a Budgetark"));
  await pg.close();
}
{
  // Budgetarks without month columns: says so, not "put them in the folder" (the review of #28).
  const empty = structuredClone(p);
  for (const r of empty.projects) if (r.plan) r.plan.finances.months = [];
  const { pg } = await page(empty);
  await pg.locator(".places").getByRole("button", { name: "Tidslinje" }).click();
  await pg.getByRole("heading", { name: "Tidslinje", level: 1 }).waitFor();
  await pg.getByText("Intet Budgetark kan lægges ud efter måned endnu.").waitFor();
  check(
    "sheets without month columns are said to be so",
    (await pg.getByText("6 Budgetark har ingen månedskolonner at lægge ud.").count()) === 1 &&
      (await pg.getByText("Læg Budgetarkene i mappen").count()) === 0,
  );
  await pg.close();
}
{
  // No Budgetark at all: then the folder is the answer.
  const none = structuredClone(p);
  for (const r of none.projects) r.plan = null;
  const { pg } = await page(none);
  await pg.locator(".places").getByRole("button", { name: "Tidslinje" }).click();
  await pg.getByRole("heading", { name: "Tidslinje", level: 1 }).waitFor();
  check(
    "with no Budgetark at all, it says where Budgetarks go",
    (await pg.getByText("tilføj et Budgetark").count()) === 1 && (await pg.getByRole("button", { name: "Tilføj Budgetark" }).count()) === 1,
  );
  await pg.close();
}
{
  // Nothing under way: the filter says so, without a lone month line.
  const later = structuredClone(p);
  for (const r of later.projects) if (r.plan) for (const m of r.plan.finances.months) if (m.month) m.month = `2031-${m.month.slice(5)}`;
  const { pg } = await page(later);
  await pg.locator(".places").getByRole("button", { name: "Tidslinje" }).click();
  await pg.getByRole("heading", { name: "Tidslinje", level: 1 }).waitFor();
  await pg.getByRole("button", { name: /Kun i gang/ }).click();
  check(
    "the filter with nothing under way says so, with no header or line",
    (await pg.getByText("Intet projekt er i gang denne måned.").count()) === 1 && (await pg.locator(".tl-head, .tl-now").count()) === 0,
  );
  await pg.close();
}
{
  // Focus: the ring shows round the whole row, the pinned name cell too.
  const { pg } = await page();
  await pg.locator(".places").getByRole("button", { name: "Tidslinje" }).click();
  await pg.getByRole("heading", { name: "Tidslinje", level: 1 }).waitFor();
  await pg.locator(".tl-rows").waitFor();
  await pg.locator(".tl-row").first().focus();
  await pg.keyboard.press(TAB);
  await pg.keyboard.press(SHIFT_TAB);
  const ring = await pg
    .locator(".tl-row")
    .first()
    .evaluate((b) => [getComputedStyle(b).boxShadow, getComputedStyle(b.querySelector(".tl-name")).boxShadow]);
  check(
    "a focused row's ring shows in the name cell as well as the track",
    ring.every((x) => x !== "none" && x.includes("inset")),
    ring.join(" | "),
  );
  await pg.close();
}
for (const width of [760, 390]) {
  // Narrow: nothing shows to the left of the pinned names when the months are scrolled, and this month opens two thirds
  // across the months in sight (the review of 2026-12-21 found it a fifth across at 390: two thirds of the scroll area,
  // the names over its left part).
  const pg = await browser.newPage({ viewport: { width, height: 820 } });
  await pg.addInitScript(
    ([pf, s, a]) => {
      const answers = { portfolio: () => pf, settings: () => s, ai_settings: () => a };
      window.__TAURI_INTERNALS__ = { invoke: async (cmd) => (answers[cmd] ? answers[cmd]() : null), transformCallback: () => 0 };
    },
    [p, settings, ai],
  );
  await pg.goto(process.argv[2]);
  await opened(pg);
  // Below 900px the places are in a drawer, opened from the menu button of the bar at its foot (components/shell/topbar.tsx).
  await pg.getByRole("button", { name: "Åbn menuen" }).click();
  await pg.locator(".places").getByRole("button", { name: "Tidslinje" }).click();
  await pg.getByRole("heading", { name: "Tidslinje", level: 1 }).waitFor();
  await pg.locator(".tl-rows").waitFor();
  const r = await pg.evaluate(() => {
    const scroll = document.querySelector(".tl-scroll");
    const box = scroll.getBoundingClientRect();
    const name = document.querySelector(".tl-name").getBoundingClientRect();
    const row = document.querySelector(".tl-row").getBoundingClientRect();
    const hit = document.elementFromPoint(box.left + 3, row.top + row.height / 2);
    return {
      room: scroll.scrollWidth - scroll.clientWidth,
      scrolled: scroll.scrollLeft,
      nameLeft: Math.round(name.left),
      scrollLeft: Math.round(box.left),
      hit: hit?.className ?? "",
    };
  });
  check(
    `${width}px: scrolled, the names sit at the scroll area's edge with nothing left of them`,
    // On a phone, under their names, the months all have room, and nothing scrolls.
    (width === 390 ? r.room <= 0 : r.scrolled > 0) &&
      r.nameLeft === r.scrollLeft &&
      !String(r.hit).includes("tl-on") &&
      !String(r.hit).includes("tl-span"),
    JSON.stringify(r),
  );
  const at = await pg.evaluate(() => {
    const scroll = document.querySelector(".tl-scroll");
    const left = scroll.getBoundingClientRect().left;
    const names = document.querySelector(".tl-name").getBoundingClientRect().right;
    const now = document.querySelector(".tl-now").getBoundingClientRect().left;
    const end = scroll.scrollLeft >= scroll.scrollWidth - scroll.clientWidth - 1;
    const start = scroll.scrollLeft <= 0;
    return { share: Math.round(((now - names) / (left + scroll.clientWidth - names)) * 1000) / 1000, end, start };
  });
  check(
    `${width}px: this month opens two thirds across the months in sight, right of the pinned names`,
    // Where the months run out first, the scroll stops at its end (this month further right) or start (further left).
    Math.abs(at.share - 2 / 3) < 0.04 || (at.end && at.share > 2 / 3) || (at.start && at.share < 2 / 3),
    JSON.stringify(at),
  );
  await pg.close();
}
{
  // A closed project isn't under way.
  const closed = structuredClone(p);
  closed.projects.find((r) => r.number === "038").status = "closed";
  const { pg } = await page(closed);
  await pg.locator(".places").getByRole("button", { name: "Tidslinje" }).click();
  await pg.getByRole("heading", { name: "Tidslinje", level: 1 }).waitFor();
  await pg.getByRole("button", { name: /Kun i gang/ }).click();
  const shown = await pg.locator(".tl-row .tl-number").allInnerTexts();
  check("a closed project isn't under way", !shown.includes("038") && shown.length === 3, shown.join(","));
  await pg.close();
}
{
  // A failed "Hent nyeste" after a good read keeps the timeline under the banner; the scroll still follows this month.
  const pg = await browser.newPage({ viewport: { width: 1000, height: 820 } });
  await pg.addInitScript(
    ([pf, st, a]) => {
      window.__reads = 0;
      window.__failNext = false;
      const answers = {
        portfolio: () => {
          window.__reads += 1;
          if (window.__failNext) {
            window.__failNext = false;
            return Promise.reject("network");
          }
          return pf;
        },
        settings: () => st,
        ai_settings: () => a,
      };
      window.__TAURI_INTERNALS__ = { invoke: async (cmd) => (answers[cmd] ? answers[cmd]() : null), transformCallback: () => 0 };
    },
    [p, settings, ai],
  );
  await pg.goto(process.argv[2]);
  await opened(pg);
  await pg.locator(".places").getByRole("button", { name: "Tidslinje" }).click();
  await pg.getByRole("heading", { name: "Tidslinje", level: 1 }).waitFor();
  await pg.locator(".tl-rows").waitFor();
  await pg.evaluate(() => {
    window.__failNext = true;
  });
  await pg.locator("main").getByRole("button", { name: "Hent nyeste" }).click();
  await pg.locator(".banner.critical").waitFor();
  check("a failed read keeps the rows under the banner", (await pg.locator(".tl-row").count()) === 5);
  await pg.getByRole("button", { name: "Prøv igen" }).click();
  await pg.waitForTimeout(300);
  await pg.setViewportSize({ width: 700, height: 820 });
  await pg.waitForTimeout(300);
  const inView = await pg.evaluate(() => {
    const scroll = document.querySelector(".tl-scroll").getBoundingClientRect();
    const names = document.querySelector(".tl-name-head").getBoundingClientRect();
    const now = document.querySelector(".tl-now").getBoundingClientRect();
    return now.left >= names.right && now.left <= scroll.right;
  });
  check("after an error and a retry, narrowing still brings this month into view", inView);
  // The window drawn narrow in one go, another width every frame: each scroll is told of a frame late, at a width that is
  // no longer the one it was made at, and was taken for the person's own (2026-12-25: the months stood at next autumn).
  await pg.setViewportSize({ width: 1440, height: 820 });
  await pg.waitForTimeout(200);
  const seen = await pg.evaluate(async () => {
    const scroll = document.querySelector(".tl-scroll");
    // Between two frames, as a window's own resizing is: before the scroll of the frame past is told of.
    const frame = () =>
      new Promise((r) => {
        const after = new MessageChannel();
        after.port1.onmessage = r;
        requestAnimationFrame(() => after.port2.postMessage(0));
      });
    for (const width of [700, 620, 540, 460, 380, 330]) {
      scroll.style.width = `${width}px`;
      await frame();
    }
    for (let i = 0; i < 10; i++) await frame();
    const now = document.querySelector(".tl-now").getBoundingClientRect().left;
    const ok = now >= document.querySelector(".tl-name-head").getBoundingClientRect().right && now <= scroll.getBoundingClientRect().right;
    const at = `scrolled ${Math.round(scroll.scrollLeft)}`;
    scroll.style.width = "";
    return [ok, at];
  });
  check("resized frame after frame, this month is still in view", seen[0], seen[1]);
  await pg.setViewportSize({ width: 700, height: 820 });
  await pg.waitForTimeout(300);
  // Scrolled away on purpose, a small resize leaves it alone.
  await pg.evaluate(() => {
    document.querySelector(".tl-scroll").scrollLeft = 0;
  });
  await pg.waitForTimeout(100);
  await pg.setViewportSize({ width: 702, height: 820 });
  await pg.waitForTimeout(300);
  check("a scroll made on purpose survives a resize", (await pg.evaluate(() => document.querySelector(".tl-scroll").scrollLeft)) === 0);
  await pg.close();
}
{
  // The look of 2026-12-22: each project's track in its own colour, by its number; and on a phone no name is cut.
  const { pg } = await page(p);
  await pg.locator(".places").getByRole("button", { name: "Tidslinje" }).click();
  await pg.locator(".tl-rows").waitFor();
  const tracks = await pg.locator(".tl-row").evaluateAll((l) =>
    l.map((r) => {
      const [span, block] = r.querySelectorAll(".tl-track > span");
      return {
        colour: r.querySelector(".tl-track").dataset.colour,
        block: block && getComputedStyle(block).backgroundColor,
        span: getComputedStyle(span).backgroundColor,
      };
    }),
  );
  const seen = tracks.filter((x) => x.block);
  check(
    "each project's track is in its own colour, its months without figures in a tint of it",
    new Set(tracks.map((x) => x.colour)).size === tracks.length &&
      seen.length > 1 &&
      new Set(seen.map((x) => x.block)).size === seen.length &&
      seen.every((x) => x.block !== x.span),
    JSON.stringify(tracks),
  );
  await pg.setViewportSize({ width: 390, height: 844 });
  await pg.waitForTimeout(200);
  const names = await pg.locator(".tl-row").evaluateAll((l) =>
    l.map((r) => {
      const title = r.querySelector(".tl-title");
      const number = r.querySelector(".tl-number").getBoundingClientRect();
      return {
        name: title.textContent,
        cut: title.scrollHeight > title.clientHeight + 1,
        apart: title.getBoundingClientRect().left - number.right,
      };
    }),
  );
  // Over its months, not beside them: a year and a half beside a name was a sliver (the review of 2026-12-26).
  const wide = await pg.locator(".tl-row").evaluateAll((l) => {
    const panel = document.querySelector(".timeline").getBoundingClientRect();
    return l.map((r) => {
      const [name, track] = [r.querySelector(".tl-name"), r.querySelector(".tl-track")].map((e) => e.getBoundingClientRect());
      return {
        over: name.bottom <= track.top + 0.5,
        share: Math.round((track.width / panel.width) * 100),
        inside: name.right <= panel.right,
      };
    });
  });
  check(
    "on a phone each project's months have the width of the panel, its name over them",
    wide.length > 1 && wide.every((w) => w.over && w.inside && w.share >= 85),
    JSON.stringify(wide),
  );
  const scale = await pg.locator(".portfolio-months").evaluate((e) => {
    const panel = e.getBoundingClientRect();
    return [...e.querySelectorAll("*")]
      .filter((x) => {
        const r = x.getBoundingClientRect();
        return x.children.length === 0 && x.textContent.trim() && r.width > 2 && r.left < panel.left && !x.closest(".sr-only");
      })
      .map((x) => x.textContent);
  });
  check("and the months added up under them keep their scale inside the panel", scale.length === 0, scale.join(" | "));
  check(
    "on a phone no project's name is cut, nor runs into its number",
    names.length > 1 && names.every((n) => !n.cut && n.apart >= 4),
    JSON.stringify(names),
  );
  await pg.close();
}
{
  // A project without a name reads by its number, once.
  const nameless = structuredClone(p);
  const r = nameless.projects.find((x) => x.number === "036");
  r.name = "";
  r.plan.name = "";
  const { pg } = await page(nameless);
  await pg.locator(".places").getByRole("button", { name: "Tidslinje" }).click();
  await pg.getByRole("heading", { name: "Tidslinje", level: 1 }).waitFor();
  await pg.locator(".tl-rows").waitFor();
  const row = pg.locator(".tl-row", { has: pg.locator(".tl-number", { hasText: "036" }) });
  const label = (await row.getAttribute("aria-label")) ?? "";
  check(
    "a nameless project reads its number once",
    /^036 106\s% af budget: /.test(label) && (await row.innerText()).replace(/\s+/g, " ").trim() === "036 106 %",
    label,
  );
  await pg.close();
}
{
  // Nothing under way: the message sits in from the panel's edge, as the key does.
  const later = structuredClone(p);
  for (const r of later.projects) if (r.plan) for (const m of r.plan.finances.months) if (m.month) m.month = `2031-${m.month.slice(5)}`;
  const { pg } = await page(later);
  await pg.locator(".places").getByRole("button", { name: "Tidslinje" }).click();
  await pg.getByRole("heading", { name: "Tidslinje", level: 1 }).waitFor();
  await pg.getByRole("button", { name: /Kun i gang/ }).click();
  const x = await pg.evaluate(() => [
    document.querySelector(".tl-none").getBoundingClientRect().left +
      Number.parseFloat(getComputedStyle(document.querySelector(".tl-none")).paddingLeft),
    document.querySelector(".tl-key").getBoundingClientRect().left +
      Number.parseFloat(getComputedStyle(document.querySelector(".tl-key")).paddingLeft),
  ]);
  check("the nothing-under-way message lines up with the key", Math.abs(x[0] - x[1]) < 1, x.join(" vs "));
  await pg.close();
}
console.log(results.join("\n"));
await browser.close();
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
