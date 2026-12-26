// Hvor ender vi? on a project's page, against invented figures: the expected cost and contribution, said to be a
// forecast and how it is made; Hvorfor, the lines furthest past their budget, each leading to its row; and the bar of
// the page's sections. Invented data only; nothing is sent anywhere.
import { launch } from "./browser.mjs";
import { ai, p, settings } from "./tl-data.mjs";

const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];
const text = (l) => l.innerText().then((s) => s.replace(/\s+/g, " ").trim());

async function page({ lang = "da", project = "Strandvejen 12", height = 820, data = p } = {}) {
  const pg = await browser.newPage({ viewport: { width: 1280, height } });
  pg.on("pageerror", (e) => errors.push(String(e)));
  await pg.addInitScript(
    ([pf, s, a, language]) => {
      localStorage.setItem("omnie.lang", language);
      // The update check (DESK-066, update-checks.mjs) has had its answer today, so launch asks the updater nothing
      // and what is counted below is what this page asks for.
      localStorage.setItem("omnie.updates.checked", "2026-12-15T11:00:00.000Z");
      window.__asked = [];
      const answers = {
        portfolio: () => pf,
        settings: () => s,
        ai_settings: () => a,
        crew: () => ({
          people: [{ id: "p1", name: "Ida Holm", role: "Tømrer" }],
          assignments: [{ id: "a1", person: "p1", project: "036", projectName: "Strandvejen 12", from: "2026-12-14", weeks: 3 }],
        }),
      };
      window.__TAURI_INTERNALS__ = {
        invoke: async (cmd, args) => {
          window.__asked.push(cmd);
          return answers[cmd] ? answers[cmd](args) : null;
        },
        transformCallback: () => 0,
      };
    },
    [data, settings, ai, lang],
  );
  await pg.goto(process.argv[2]);
  await pg.getByRole("heading", { name: lang === "da" ? "Projekter" : "Projects", level: 1 }).waitFor();
  await pg.getByRole("button", { name: project }).click();
  await pg.locator(".crumbs").waitFor();
  return pg;
}

{
  const pg = await page();
  const panel = pg.locator("section.ending");
  await panel.waitFor();
  check(
    "under the key figures, Hvor ender vi?, marked as a forecast",
    (await panel.getByRole("heading", { name: "Hvor ender vi?", level: 2 }).count()) === 1 &&
      (await text(panel.locator(".tag"))) === "Prognose",
  );
  const figures = await panel.locator(".ending-figures .kpi").evaluateAll((ks) => ks.map((k) => k.innerText.replace(/\s+/g, " ").trim()));
  check(
    "the expected cost: the budget plus each line's overrun so far",
    figures[0]?.startsWith("Forventet omkostning 1.657.477,75 kr.") && figures[0].includes("Pr. linje") === false,
    figures[0],
  );
  check(
    "the expected contribution and its ratio",
    figures[1]?.startsWith("Forventet dækningsbidrag 182.522,25 kr. Dækningsgrad (DG) 9,9 %"),
    figures[1],
  );
  // How the forecast is made waits behind its own disclosure, closed until asked for.
  const method = panel.locator(".ending-rule details.ending-method");
  check("how the forecast is made is folded away at first", (await method.getAttribute("open")) === null);
  await method.locator("summary", { hasText: "Sådan laves prognosen" }).click();
  check(
    "opened, it says the rule and what it leaves out",
    (await text(panel.locator(".ending-rule"))).includes("Ikke medregnet: omkostninger, der ikke er bogført"),
  );

  // The audit of 2026-12-22: what moved it was the fifth thing said, under two figures and the stade.
  const order = await panel.evaluate((e) =>
    [".ending-says", ".ending-bridge", ".ending-figures"].map((s) => Math.round(e.querySelector(s)?.getBoundingClientRect().top ?? -1)),
  );
  check(
    "the picture of what moved it stands right under the answer",
    order[0] > 0 && order[0] < order[1] && order[1] < order[2],
    order.join(),
  );

  // Place 2 of docs/plans/thinking-out-loud.md: the answer first, in one sentence, said to a screen reader as it changes.
  const says = panel.locator(".ending-says");
  check(
    "the answer first: where the DG ends against the original budget's, and the cost type that moved it most",
    (await text(says)) === "Ender på 9,9 % DG: 7,5 procentpoint under budget. Mest flyttet af Egen montage: −70.440 kr." &&
      (await says.getAttribute("aria-live")) === "polite",
    await text(says),
  );
  // The QC of 2026-12-20: Hvorfor said the bridge again in sentences. The bridge steps by cost type, the one that moves
  // the DB most first; each is pressed for its lines, each a way to its row; Hvorfor says only what the bridge doesn't.
  const types = panel.locator(".ending-bridge .bridge-type");
  const named = (await types.locator(".bridge-label").allInnerTexts()).map((s) => s.replace(/\s+/g, " "));
  check(
    "the bridge's cost types past their budget, the one that moves it most first, each to be pressed",
    named.join(" | ") ===
      "Egen montage over budget | Altaner over budget | Øvrige eksterne omkostninger over budget | Ekstern håndværker over budget" &&
      (await types.evaluateAll((bs) => bs.every((b) => b.getAttribute("aria-expanded") === "false"))),
    named.join(" | "),
  );
  check("Hvorfor doesn't say the bridge again: here it has nothing more to say", (await panel.locator(".ending-why").count()) === 0);
  // Each type pressed in turn: its lines, as many in all as the cost table counts over.
  let counted = 0;
  for (let i = 0; i < named.length; i++) {
    await types.nth(i).click();
    counted += await panel.locator(".bridge-lines [data-kind=line], .bridge-lines [data-kind=lines]").count();
  }
  await types.last().click();
  const overInTable = await pg.locator(".finance-summary").innerText();
  check(
    "the types' lines are as many as the cost table counts over",
    counted === 7 && overInTable.includes("7 af"),
    `${counted} | ${overInTable}`,
  );

  const altaner = panel.getByRole("button", { name: "Altaner over budget" });
  await altaner.click();
  const opened = (await panel.locator(".bridge-lines .bridge-label").allInnerTexts()).map((s) => s.replace(/\s+/g, " "));
  check(
    "pressed, a type opens its lines, the furthest first, and the sentence says the type",
    (await altaner.getAttribute("aria-expanded")) === "true" &&
      opened.join(" | ") === "14 Glas over budget | 2 Stål over budget | 11 iBond over budget | 13 Håndliste over budget" &&
      (await text(says)) === "Altaner: 4 linjer over budget, −65.535 kr.",
    `${opened.join(" | ")} | ${await text(says)}`,
  );
  // The Same Marks Rule: its lines are drawn out of its bar, each its share of it, side by side and adding up to it.
  const marks = await panel.evaluate(() => {
    const box = (e) => e?.getBoundingClientRect();
    const type = box(document.querySelector("[data-kind=type] .bridge-bar[class]:not(.opacity-70)")) ?? null;
    const typeRow = [...document.querySelectorAll(".ending-bridge [data-kind=type]")].find(
      (r) => r.querySelector(".bridge-type")?.getAttribute("aria-expanded") === "true",
    );
    const bar = box(typeRow?.querySelector(".bridge-bar"));
    const lines = [...document.querySelectorAll(".bridge-lines .bridge-bar")].map(box);
    return { bar: bar && { left: bar.left, right: bar.right }, lines: lines.map((l) => ({ left: l.left, right: l.right })), type: !!type };
  });
  const inside =
    marks.bar !== null &&
    marks.lines.length === 4 &&
    marks.lines.every((l) => l.left >= marks.bar.left - 1 && l.right <= marks.bar.right + 1) &&
    Math.abs(marks.lines[0].right - marks.bar.right) <= 1 &&
    marks.lines.slice(1).every((l, i) => Math.abs(l.right - marks.lines[i].left) <= 1);
  check("its lines are drawn out of its bar: inside it, side by side from where it starts", inside, JSON.stringify(marks));
  // Escape puts them back, and the focus on the type.
  await panel.getByRole("button", { name: /^2 Stål over budget/ }).focus();
  await pg.keyboard.press("Escape");
  check(
    "Escape puts the lines back, the focus on the type, and the sentence back to the answer",
    (await panel.locator(".bridge-lines").count()) === 0 &&
      (await altaner.getAttribute("aria-expanded")) === "false" &&
      (await pg.evaluate(() => document.activeElement?.textContent?.replace(/\s+/g, " ").trim())) === "Altaner over budget" &&
      (await text(says)).startsWith("Ender på 9,9 % DG"),
  );
  await altaner.press("Enter");
  check(
    "Enter on a type opens it as a press does, the focus staying on it",
    (await altaner.getAttribute("aria-expanded")) === "true" &&
      (await pg.evaluate(() => document.activeElement?.textContent?.replace(/\s+/g, " ").trim())) === "Altaner over budget",
  );

  await panel.getByRole("button", { name: /^14 Glas over budget\s*\.\s*Vis linjen i omkostningstabellen$/ }).click();
  const focused = await pg.evaluate(() => {
    const el = document.activeElement;
    return { tag: el?.tagName, name: el?.querySelector(".line-name")?.textContent, top: el?.getBoundingClientRect().top };
  });
  check(
    "a line leads to its row among the costs, in view, with the focus",
    focused.tag === "TR" && focused.name === "Glas" && focused.top > 60 && focused.top < 760,
    JSON.stringify(focused),
  );

  const bar = pg.getByRole("navigation", { name: "Afsnit" });
  const links = await bar.getByRole("button").allInnerTexts();
  // Every section the page has, by its heading's name: it left out Hvor ender vi? and Måned for måned, and said Kilder
  // for Datakilder (the audit of 2026-12-21, shell 9).
  check(
    "the sections bar names every section the page has, Fase after the money",
    links.join(",") === "Hvor ender vi?,Økonomi,Måned for måned,Tal,e-conomic,Disponeret,Fase,Bemanding,Datakilder",
    links.join(","),
  );
  // In the order the page has them: the bar reads as the page does.
  const onPage = await pg.evaluate(() =>
    ["ending-title", "finances-title", "months-title", "figures-title", "economic-costs", "commitments-title", "crew-on", "sources-title"]
      .map((id) => [id, document.getElementById(id)?.getBoundingClientRect().top ?? Number.NaN])
      .sort((x, y) => x[1] - y[1])
      .map(([id]) => id)
      .join(","),
  );
  check(
    "in the order the page has them",
    onPage === "ending-title,finances-title,months-title,figures-title,economic-costs,commitments-title,crew-on,sources-title",
    onPage,
  );
  check(
    "where the sheet and e-conomic agree on the cost to date, no note of a difference",
    !(await panel.locator(".ending-rule").textContent()).includes("Brugt i alt"),
  );
  // A section well above the page's end, from the keyboard: its heading comes to just below the bar, with the focus.
  await pg.evaluate(() => window.scrollTo(0, 0));
  await bar.getByRole("button", { name: "Økonomi" }).focus();
  await pg.keyboard.press("Enter");
  await pg.waitForTimeout(200);
  const at = await pg.evaluate(() => ({
    heading: Math.round(document.getElementById("finances-title")?.getBoundingClientRect().top ?? -1),
    bar: document.querySelector(".section-bar")?.getBoundingClientRect(),
    head: document.querySelector(".page-bar")?.getBoundingClientRect().bottom,
    focus: document.activeElement?.id,
  }));
  check(
    "Økonomi brings its heading just below the bar, which stays at the top, and the focus with it",
    Math.abs(at.bar.top - at.head) <= 1 && at.heading >= at.bar.bottom && at.heading <= at.bar.bottom + 30 && at.focus === "finances-title",
    JSON.stringify(at),
  );
  // Near the page's end, a section may not come all the way up: it comes to just below the bar, or as near as the page goes, with the focus.
  for (const [name, id] of [
    ["e-conomic", "economic-costs"],
    ["Bemanding", "crew-on"],
  ]) {
    await pg.evaluate(() => window.scrollTo(0, 0));
    await bar.getByRole("button", { name, exact: true }).focus();
    await pg.keyboard.press("Enter");
    await pg.waitForTimeout(200);
    const end = await pg.evaluate(
      (target) => ({
        heading: Math.round(document.getElementById(target)?.getBoundingClientRect().top ?? -1),
        bar: Math.round(document.querySelector(".section-bar")?.getBoundingClientRect().bottom ?? -1),
        focus: document.activeElement?.id,
        // Scrolled all the way, not stopped part way: as far up as the page lets the heading come.
        atEnd:
          Math.abs(
            document.scrollingElement.scrollTop - (document.scrollingElement.scrollHeight - document.scrollingElement.clientHeight),
          ) <= 1,
        inView: (document.getElementById(target)?.getBoundingClientRect().bottom ?? Number.POSITIVE_INFINITY) <= window.innerHeight,
      }),
      id,
    );
    check(
      `${name}, near the end, comes into view below the bar with the focus`,
      end.heading >= end.bar && end.inView && (end.atEnd || end.heading <= end.bar + 30) && end.focus === id,
      JSON.stringify(end),
    );
  }
  // Clicked with the mouse, a cost row takes no focus of its own (the review of #76).
  await pg.locator(".costs tbody tr").nth(2).locator("td.num").first().click();
  check("a cost row clicked with the mouse takes no focus", (await pg.evaluate(() => document.activeElement?.tagName)) !== "TR");
  const asked = await pg.evaluate(() => window.__asked);
  check(
    "nothing beyond the list, the settings, the plan, the budget edits, the phases, the commitments and the monthly closes (all on this computer), and e-conomic's booked costs, was asked for",
    asked.every((c) =>
      ["portfolio", "settings", "ai_settings", "crew", "budget_edits", "phases", "commitments", "closes", "economic_project"].includes(c),
    ),
    asked.join(","),
  );
  await pg.close();
}

{
  // Østerbrogade 88 with every line on its budget, as spent as planned and no further.
  const onBudget = structuredClone(p);
  for (const g of onBudget.projects.find((r) => r.name === "Østerbrogade 88").plan.finances.groups) {
    for (const l of g.lines) {
      if (l.figures.budget.state === "amount")
        l.figures = { budget: l.figures.budget, toDate: l.figures.budget, left: { state: "amount", amount: "0" } };
    }
  }
  const pg = await page({ project: "Østerbrogade 88", data: onBudget });
  const panel = pg.locator("section.ending");
  await panel.waitFor();
  check(
    "a project with no line over budget says so",
    (await text(panel.locator(".ending-why"))).includes("Ingen omkostningslinjer er over budget."),
    await text(panel.locator(".ending-why")),
  );
  await pg.close();
}

{
  // FIN-004: Strandvejen 12's Budgetark marks two changes unsigned. The expected result counts the contract and its
  // signed changes only, and Hvorfor says what it leaves out.
  const { p: unsigned } = await import("./tl-data-unsigned.mjs");
  const result = async (pg) => text(pg.locator("section.ending .ending-figures .kpi").nth(1));
  const plain = await page();
  await plain.locator("section.ending").waitFor();
  const before = await result(plain);
  check("without unsigned changes, Hvorfor has no such line", (await plain.locator(".ending-unsigned").count()) === 0);
  await plain.close();
  const pg = await page({ data: unsigned });
  await pg.locator("section.ending").waitFor();
  check(
    "with two unsigned changes, Hvorfor says what the expected result leaves out",
    (await text(pg.locator(".ending-unsigned"))) === "Ikke medregnet: 2 ikke underskrevne ændringer på i alt 50.000,50 kr.",
    await text(pg.locator(".ending-why")),
  );
  check("and the expected result is the same: they aren't counted", (await result(pg)) === before, `${await result(pg)} vs ${before}`);
  await pg.close();
  const en = await page({ data: unsigned, lang: "en" });
  await en.locator("section.ending").waitFor();
  check(
    "in English",
    (await text(en.locator(".ending-unsigned"))) === "Not counted: 2 unsigned changes totalling DKK 50,000.50",
    await text(en.locator(".ending-unsigned")),
  );
  await en.close();
}

{
  const pg = await page({ project: "Valby Langgade 60" });
  await pg.waitForTimeout(200);
  check("a project without a Budgetark has no forecast", (await pg.locator("section.ending").count()) === 0);
  await pg.close();
}

{
  const pg = await page({ lang: "en" });
  const panel = pg.locator("section.ending");
  await panel.waitFor();
  await panel.getByRole("button", { name: "In-house labour over budget" }).click();
  check(
    "in English",
    (await panel.getByRole("heading", { name: "Where will we end up?" }).count()) === 1 &&
      (await text(panel.locator(".ending-says"))) === "In-house labour: 1 line over budget, −DKK 70,440" &&
      (await panel
        .getByRole("button", { name: /^Montage altaner \(Timeløn\) over budget\s*\.\s*Show the line in the cost table$/ })
        .count()) === 1,
    await text(panel.locator(".ending-bridge .bridge-link").first()),
  );
  await pg.close();
}

/** Strandvejen 12 in a copy of the invented data, changed by `change`. */
function changed(change) {
  const data = structuredClone(p);
  change(data.projects.find((r) => r.name === "Strandvejen 12"));
  return data;
}

{
  // e-conomic has booked more than the sheet's lines come to: the job ends no lower than that (the review of #76).
  const data = changed((r) => {
    r.costToDate = { state: "known", amount: "2500000", source: "economic" };
  });
  const pg = await page({ data });
  const panel = pg.locator("section.ending");
  await panel.waitFor();
  const figures = await panel.locator(".ending-figures .kpi").evaluateAll((ks) => ks.map((k) => k.innerText.replace(/\s+/g, " ").trim()));
  check(
    "where e-conomic has booked more, the expected cost is at least that, and says so",
    figures[0] === "Forventet omkostning 2.500.000,00 kr. Mindst det, e-conomic har bogført til dato",
    figures[0],
  );
  check("and the result is the loss it makes", figures[1]?.startsWith("Forventet tab 660.000,00 kr."), figures[1]);
  await panel.locator(".ending-rule summary").click();
  check(
    "and how the forecast is made says the sheet's own cost to date beside e-conomic's, as the cost table says it",
    (await text(panel.locator(".ending-rule"))).includes("Brugt i alt: 1.610.450,50 kr. ifølge arket, 2.500.000,00 kr. ifølge e-conomic."),
    await text(panel.locator(".ending-rule")),
  );
  await pg.close();
}

{
  // The revised budget is above the original the job was sold against: said as a reason of its own.
  const data = changed((r) => {
    r.plan.costBudgetProject = "1420000";
  });
  const pg = await page({ data });
  const bridge = pg.locator("section.ending .ending-bridge");
  await bridge.waitFor();
  // Drawn as the bridge's first step, so Hvorfor doesn't say it again (the QC of 2026-12-20).
  check(
    "a regulated cost budget is the bridge's first step",
    (await text(bridge.locator("li").nth(1))) === "Budgettet reguleret i Budgetarket −100.000 kr.",
    await text(bridge.locator("li").nth(1)),
  );
  check("and Hvorfor doesn't say it again", (await pg.locator("section.ending .ending-why").count()) === 0);
  await pg.close();
}

{
  // A line that can't be read: the forecast is missing, not counted, and Hvorfor doesn't say none are over.
  const data = changed((r) => {
    const l = r.plan.finances.groups[0].lines[0];
    l.figures = { budget: l.figures.budget, toDate: { state: "error" }, left: { state: "error" } };
  });
  const pg = await page({ data });
  const panel = pg.locator("section.ending");
  await panel.waitFor();
  const cost = await text(panel.locator(".ending-figures .kpi").first());
  check("with a line that can't be read, the expected cost is a dash, not a figure", cost.startsWith("Forventet omkostning –"), cost);
  const why = await text(panel.locator(".ending-why"));
  check(
    "and Hvorfor names it rather than say none are over",
    why.includes("1 linje kan ikke læses") && !why.includes("Ingen omkostningslinjer"),
    why,
  );
  await pg.close();
}

{
  // The verdict: the expected contribution against Budget PROJEKT's, said as a status in words, not colour alone.
  const kr = (t) =>
    Number(
      t
        .replace(/[^0-9,−-]/g, "")
        .replace(",", ".")
        .replace("−", "-"),
    );
  const pg = await page();
  const verdict = pg.locator(".ending-verdict");
  const line = await text(verdict.locator(".verdict-line"));
  check("worse than the original budget, it says so in words", line === "DB ender 137.478 kr. under det oprindelige budget", line);
  check("with the warning icon and its colour", (await verdict.locator(".verdict-line.worse svg").count()) === 1);
  check(
    "with the picture above it saying the original DB, not said again under it",
    (await verdict.locator(".verdict-original").count()) === 0,
  );
  await pg.locator(".ending-rule summary").click();
  const original = await text(pg.locator(".ending-rule .verdict-original"));
  check(
    "how the forecast is made says the original DB and DG it is measured from",
    original === "Oprindeligt budget (Budget PROJEKT): DB 320.000 kr., DG 17,4 %.",
    original,
  );
  // The original less the shortfall is the expected contribution the page shows under it, to the øre.
  const expected = await text(pg.locator(".ending-figures .kpi").nth(1).locator(".kpi-value"));
  check(
    "the original less the shortfall is the expected contribution under it, to the krone",
    Math.abs(320000 - 137478 - kr(expected)) <= 0.5,
    expected,
  );
  await pg.close();
}

{
  const pg = await page({ project: "Amagerbrogade 140" });
  const line = await text(pg.locator(".ending-verdict .verdict-line"));
  check("better than the original budget, it says so", line === "DB ender 590.000 kr. over det oprindelige budget", line);
  check("with the on-track icon", (await pg.locator(".ending-verdict .verdict-line.better svg").count()) === 1);
  await pg.close();
}

{
  const pg = await page({ lang: "en" });
  const line = await text(pg.locator(".ending-verdict .verdict-line"));
  check("in English", line === "Contribution ends DKK 137,478 below the original budget", line);
  await pg.close();
}

// ── From the original DB to the expected one, drawn ──────────────────────────────────────────────────────────────────
// The audit of 2026-12-20: Hvor ender vi? was all words. The bridge draws each step from the original budget's DB to the
// expected one, by the forecast's own rule, in whole kroner that add up to the expected DB.
{
  const pg = await page();
  const bridge = pg.locator("section.ending .ending-bridge");
  await bridge.waitFor({ timeout: 5_000 }).catch(() => {});
  const rows = await bridge.locator("li").evaluateAll((ls) =>
    ls.map((l) => {
      const bar = l.querySelector(".bridge-bar")?.getBoundingClientRect();
      return {
        label: l.querySelector(".bridge-label")?.textContent?.replace(/\s+/g, " ").trim(),
        amount: l.querySelector(".bridge-amount")?.textContent?.replace(/\s+/g, " ").trim(),
        kind: l.getAttribute("data-kind"),
        bar: bar ? { left: bar.left, right: bar.right, width: bar.width } : null,
      };
    }),
  );
  const said = rows.map((r) => `${r.label} ${r.amount}`);
  check(
    "Hvor ender vi? draws the way from the original budget's DB to the expected one",
    (await bridge.getByRole("heading", { name: "Fra budget til forventet" }).count()) === 1 &&
      said[0] === "DB i det oprindelige budget 320.000 kr." &&
      said.at(-1) === "Forventet DB 182.522 kr.",
    said.join(" | "),
  );
  check(
    "its steps: the cost types past their budget, the one that moves it most first",
    said[1] === "Egen montage over budget −70.440 kr." &&
      said[2] === "Altaner over budget −65.535 kr." &&
      said[3] === "Øvrige eksterne omkostninger over budget −872 kr." &&
      said[4] === "Ekstern håndværker over budget −631 kr.",
    said.join(" | "),
  );
  const ore = (t) =>
    Math.round(
      Number(
        (t ?? "")
          .replace(/[^0-9,−-]/g, "")
          .replace(",", ".")
          .replace("−", "-"),
      ) * 100,
    );
  const reached = rows.slice(1, -1).reduce((n, r) => n + ore(r.amount), ore(rows[0]?.amount));
  check("the steps as shown add up to the expected DB as shown", rows.length > 2 && reached === ore(rows.at(-1)?.amount), `${reached}`);
  // A step's bar starts where the one before it ended; the totals stand on the same line.
  const joined =
    rows.length > 2 &&
    rows.slice(1).every((r, i) => {
      const before = rows[i].bar;
      const lowered =
        r.kind === "total"
          ? Math.abs(r.bar.left - rows[0].bar.left) <= 1
          : Math.abs(r.bar.right - (i === 0 ? before.right : before.left)) <= 1;
      return r.bar !== null && before !== null && lowered;
    });
  // The picture as a verdict (the look of 2026-12-22): what lowered the DB is red where the DG fell far, and the expected
  // DB's row outlines what is gone, from where its bar ends to where the original's did.
  const looks = await bridge.evaluate((e) => {
    const probe = document.createElement("span");
    probe.style.color = "var(--bad)";
    e.append(probe);
    const bad = getComputedStyle(probe).color;
    probe.remove();
    const gone = e.querySelector(".bridge-gone")?.getBoundingClientRect();
    return {
      red: [...e.querySelectorAll("li:not([data-kind=total]) .bridge-bar")].every((b) => getComputedStyle(b).backgroundColor === bad),
      gone: gone ? { left: gone.left, right: gone.right } : null,
    };
  });
  check(
    "the steps are red, the DG having fallen far, and what is gone is outlined on the expected DB's row",
    looks.red &&
      looks.gone !== null &&
      Math.abs(looks.gone.left - rows.at(-1).bar.right) <= 1 &&
      Math.abs(looks.gone.right - rows[0].bar.right) <= 1,
    JSON.stringify(looks),
  );
  check("each step's bar starts where the one before it ended, the totals on one line", joined, JSON.stringify(rows.map((r) => r.bar)));
  check(
    "its bars are drawn, not said: a screen reader hears the words",
    rows.length > 2 && (await bridge.locator(".bridge-track[aria-hidden=true]").count()) === rows.length,
  );
  // On a phone: each bar below its words, the page not wider than the window.
  await pg.setViewportSize({ width: 390, height: 820 });
  await pg.waitForTimeout(200);
  const narrow = await bridge.locator(".bridge-bar").evaluateAll((bs) => bs.map((b) => b.getBoundingClientRect().width));
  const wide = await pg.evaluate(() => document.documentElement.scrollWidth);
  check(
    "at 390 px every bar is drawn, and the page doesn't scroll sideways",
    narrow.length > 2 && narrow.every((w) => w >= 2) && wide <= 390,
    `${narrow.join()} | ${wide}`,
  );
  // …and what is wider than the window says so: the sections bar fades at its right edge (the QC of 2026-12-20: "Stade"
  // was cut at the bar's edge, and the cost table's Tilbage out of sight, with no hint). The cost table fits since the
  // audit of 2026-12-22: every line's Tilbage stands inside the window.
  const hints = await pg.evaluate(() => {
    const bar = document.querySelector(".section-bar");
    const table = document.querySelector(".scroll-x");
    const left = [...document.querySelectorAll("table.costs .cost-left")].filter((c) => c.getClientRects().length > 0);
    return {
      left: left.length > 5 && left.every((c) => c.getBoundingClientRect().right <= innerWidth),
      bar: bar ? bar.scrollWidth > bar.clientWidth : null,
      barFades: document.querySelector(".section-bar .section-more") !== null,
      table: table ? table.scrollWidth > table.clientWidth : null,
      tableFades: table?.classList.contains("more") ?? false,
    };
  });
  check(
    "at 390 px, the sections bar fades at its edge while there is more, and the cost table needs no scrolling",
    hints.bar === true && hints.barFades && hints.table === false && !hints.tableFades && hints.left,
    JSON.stringify(hints),
  );
  await pg.close();
}

{
  const pg = await page({ lang: "en" });
  const bridge = pg.locator("section.ending .ending-bridge");
  await bridge.waitFor({ timeout: 5_000 }).catch(() => {});
  const first = await bridge
    .locator("li")
    .first()
    .innerText()
    .catch(() => "");
  check(
    "the bridge in English",
    (await bridge.getByRole("heading", { name: "From budget to expected" }).count()) === 1 &&
      first.replace(/\s+/g, " ").trim() === "Contribution in the original budget DKK 320,000",
    first,
  );
  await pg.close();
}

{
  // Budget PROJEKT's cost not known: no verdict, rather than one against a guess.
  const data = structuredClone(p);
  data.projects.find((r) => r.name === "Strandvejen 12").plan.costBudgetProject = null;
  const pg = await page({ data });
  await pg.locator(".ending").waitFor();
  check("where the original budget isn't known, no verdict is said", (await pg.locator(".ending-verdict").count()) === 0);
  // The answer, still first: the expected DB, with no DG to measure from and no bridge to name a cost type by.
  check(
    "and the answer says where the DB ends, without a comparison it can't make",
    (await text(pg.locator(".ending-says"))) === "Ender på 182.522 kr. i DB",
    await text(pg.locator(".ending-says")),
  );
  await pg.close();
}

// Strandvejen 12's Budgetark, varied: sold 1.840.000, expected cost 1.657.477,75 (expected DB 182.522,25).
const varied = (change) => {
  const data = structuredClone(p);
  change(data.projects.find((r) => r.name === "Strandvejen 12").plan);
  return data;
};
const verdictOf = async (data, lang = "da") => {
  const pg = await page({ data, lang });
  await pg.locator(".ending").waitFor();
  const v = pg.locator(".ending-verdict");
  const said = {
    head: (await pg.locator(".ending-says").count()) ? await text(pg.locator(".ending-says")) : null,
    line: (await v.locator(".verdict-line").count()) ? await text(v.locator(".verdict-line")) : null,
    // Neither red nor green: not marked worse or better, and drawn in ink, not a status colour (its class list carries
    // its utilities since the redraw, DESK-060, so the colour itself is compared).
    colour: await v
      .locator(".verdict-line")
      .evaluate((el) => {
        const probe = (name) => {
          const span = document.createElement("span");
          span.style.color = `var(${name})`;
          el.append(span);
          const c = getComputedStyle(span).color;
          span.remove();
          return c;
        };
        const marked = el.classList.contains("worse") || el.classList.contains("better");
        const color = getComputedStyle(el).color;
        return !marked && color === probe("--ink") && color !== probe("--bad") && color !== probe("--good")
          ? "ink"
          : `${el.className} ${color}`;
      })
      .catch(() => null),
    // Under the verdict, or with how the forecast is made where the bridge is drawn.
    original: (await pg.locator(".ending .verdict-original").textContent()).replace(/\s+/g, " ").trim(),
  };
  await pg.close();
  return said;
};

{
  const same = await verdictOf(varied((plan) => (plan.costBudgetProject = "1657477.75")));
  check(
    "as the original budget, the answer says so, and no verdict says it again",
    same.head?.startsWith("Ender på 9,9 % DG, som budgettet") && same.line === null,
    JSON.stringify(same),
  );
  // Under half a krone apart: shown as 0 kr., so judged as the same.
  const nearly = await verdictOf(varied((plan) => (plan.costBudgetProject = "1657477.26")));
  check(
    "under half a krone apart is as the original, never '0 kr. under'",
    nearly.head?.startsWith("Ender på 9,9 % DG, som budgettet") && nearly.line === null,
    JSON.stringify(nearly),
  );
  const oneKrone = await verdictOf(varied((plan) => (plan.costBudgetProject = "1657477.25")));
  check("…and from half a krone it is a whole one", oneKrone.line === "DB ender 1 kr. under det oprindelige budget", oneKrone.line);
  // The QC of 2026-12-20: "DB ender 706,00 kr. under" in red, with ⚠, beside a green "På sporet". Red only where the DG
  // fell more than Nøgletal's 2 points since it was sold (FELL_POINTS), the rule Nøgletal flags a project by.
  check("a fall of a krone is said in ink, not red", oneKrone.colour === "ink", JSON.stringify(oneKrone));
  // Revenue 1.840.000: 36.800 kr. is DG 11,9 % to 9,9 %, 2,0 points; 38.800 kr. is 12,0 % to 9,9 %, 2,1 points.
  const twoPoints = await verdictOf(varied((plan) => (plan.costBudgetProject = "1620677.75")));
  check(
    "a DG 2,0 points down is said in words and ink, not red",
    twoPoints.line === "DB ender 36.800 kr. under det oprindelige budget" && twoPoints.colour === "ink",
    JSON.stringify(twoPoints),
  );
  const pastTwo = await verdictOf(varied((plan) => (plan.costBudgetProject = "1618677.75")));
  check(
    "2,1 points down is red, marked worse",
    pastTwo.line === "DB ender 38.800 kr. under det oprindelige budget" && /\bworse\b/.test(pastTwo.colour ?? ""),
    JSON.stringify(pastTwo),
  );
}

{
  const loss = await verdictOf(varied((plan) => (plan.costBudgetProject = "1845000")));
  check(
    "an original loss is said as a loss, with its DG below zero",
    loss.original === "Oprindeligt budget (Budget PROJEKT): tab 5.000 kr., DG −0,3 %.",
    loss.original,
  );
  check("and the expected measured from it", loss.line === "DB ender 187.522 kr. over det oprindelige budget", loss.line);
  const unsold = await verdictOf(varied((plan) => (plan.revenue = "0")));
  check(
    "nothing sold: a loss with no DG",
    unsold.original === "Oprindeligt budget (Budget PROJEKT): tab 1.520.000 kr.; ingen DG, da intet er solgt.",
    unsold.original,
  );
  check(
    "an expected loss is still measured from the original",
    unsold.line === "DB ender 137.478 kr. under det oprindelige budget",
    unsold.line,
  );
}

{
  const noForecast = await verdictOf(varied((plan) => (plan.finances.moreLines = 1)));
  check(
    "where the expected isn't known, only the original is said",
    noForecast.line === null && noForecast.original.startsWith("Oprindeligt budget"),
    JSON.stringify(noForecast),
  );
  const english = await verdictOf(p, "en");
  check(
    "the original in English",
    english.original === "Original budget (Budget PROJEKT): contribution DKK 320,000, ratio 17.4%.",
    english.original,
  );
}

{
  // Invoicing against progress, under the verdict: said as an estimate, with how; nothing where a figure is missing.
  const line = async (project, lang = "da") => {
    const pg = await page({ project, lang });
    await pg.locator(".ending").waitFor();
    const said = (await pg.locator(".ending-pace .pace-line").count()) ? await text(pg.locator(".ending-pace .pace-line")) : null;
    // How it is worked out is behind "Sådan regnes det"; opened, it says it.
    const disclosure = pg.locator(".ending-pace details.ending-method");
    let how = null;
    if (await disclosure.count()) {
      await disclosure.locator("summary").click();
      how = await text(disclosure.locator(".ending-method-text"));
    }
    await pg.close();
    return { said, how };
  };
  const under = await line("Strandvejen 12");
  check(
    "invoiced behind the work: by cost, named so, what the work is worth past what is invoiced, as an estimate, and not what may be invoiced",
    under.said === "Efter omkostning: ca. 587.794 kr. udført, ikke faktureret (brugt 97 %, faktureret 65 %)." &&
      (under.how ?? "").startsWith("Et skøn:") &&
      (under.how ?? "").includes("Det siger ikke, hvad der må faktureres"),
    JSON.stringify(under),
  );
  // Stade gives its own not-invoiced amount, by the percent done set in it (audit C12): the how says the two differ.
  check(
    "the how says Stade goes by the percent done set in it, and can give another figure",
    (under.how ?? "").includes("Stade regner med den procent udført, der er sat i stadet, og kan give et andet tal."),
    under.how,
  );
  const ahead = await line("Frederiksberg Allé 3, bagbygning");
  check(
    "invoiced ahead of the work: said so",
    (ahead.said ?? "").startsWith("Efter omkostning: ca. 323.695 kr. faktureret forud ("),
    ahead.said,
  );
  check("nothing said where what is invoiced isn't known", (await line("Vesterbrogade 21")).said === null);
  const withInvoiced = async (amount) => {
    const data = structuredClone(p);
    data.projects.find((r) => r.name === "Strandvejen 12").invoiced.amount = amount;
    const pg = await page({ data });
    await pg.locator(".ending").waitFor();
    const said = (await pg.locator(".ending-pace .pace-line").count()) ? await text(pg.locator(".ending-pace .pace-line")) : null;
    await pg.close();
    return said;
  };
  // Strandvejen 12's work so far is worth about 1.783.794 of its 1.840.000 contract.
  const even = await withInvoiced("1783794");
  check(
    "within 1 % of the contract: invoicing keeps pace",
    (even ?? "").startsWith("Efter omkostning: faktureringen følger arbejdet ("),
    even,
  );
  check("invoiced past the contract (changes not yet signed may be billed): nothing said", (await withInvoiced("2000000")) === null);
  const english = await line("Strandvejen 12", "en");
  check("in English", english.said === "By cost: about DKK 587,794 done, not invoiced (spent 97%, invoiced 65%).", english.said);
}

check("no page errors", errors.length === 0, errors.join(" | "));
console.log(results.join("\n"));
await browser.close();
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
