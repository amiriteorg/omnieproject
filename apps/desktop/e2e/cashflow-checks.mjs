// Penge pr. uge on Bemanding, against invented projects and crew: what is still to invoice and to spend, spread over
// the weeks the crew is planned, under who is free; what falls after the weeks shown; and the projects that couldn't be
// placed, named. The page lives in the week of Monday 14 December 2026, week 51 (NOW in browser.mjs). Invented data
// only; nothing is sent anywhere.
import { launch } from "./browser.mjs";
import { ai, p, settings } from "./tl-data.mjs";

const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];
const text = (l) => l.innerText().then((s) => s.replace(/\s+/g, " ").trim());

const people = [
  { id: "p1", name: "Ida Holm", role: "Tømrer" },
  { id: "p2", name: "Bo Lund", role: "Murer" },
];
const a = (id, person, project, projectName, from, weeks) => ({ id, person, project, projectName, from, weeks });
const plan = {
  people,
  assignments: [
    // 038: 930.000 in and 830.000 out over four weeks from this one.
    a("a1", "p1", "038", "Østerbrogade 88", "2026-12-14", 4),
    // 036: over its budget in all, yet its lines under budget still have money to spend, over two weeks from next week.
    a("a2", "p2", "036", "Strandvejen 12", "2026-12-21", 2),
    // 045: its figures aren't read, so it's named, not counted.
    a("a3", "p2", "045", "Vesterbrogade 21", "2026-12-14", 1),
    // 039: twenty weeks from week 3, thirteen of them after the twelve shown; week 2 has nothing.
    a("a4", "p1", "039", "Amagerbrogade 140", "2027-01-18", 20),
  ],
};

async function page({ lang = "da", crew = plan, width = 1400 } = {}) {
  const pg = await browser.newPage({ viewport: { width, height: 900 } });
  pg.on("pageerror", (e) => errors.push(String(e)));
  await pg.addInitScript(
    ([pf, s, ai_, start, language]) => {
      localStorage.setItem("omnie.lang", language);
      localStorage.setItem("omnie.place", "crew");
      // The update check (DESK-066, update-checks.mjs) has had its answer today, so launch asks the updater nothing
      // and what is counted below is what this page asks for.
      localStorage.setItem("omnie.updates.checked", "2026-12-15T11:00:00.000Z");
      window.__asked = [];
      const answers = { portfolio: () => pf, settings: () => s, ai_settings: () => ai_, crew: () => start };
      window.__TAURI_INTERNALS__ = {
        invoke: async (cmd, args) => {
          window.__asked.push(cmd);
          return answers[cmd] ? answers[cmd](args) : null;
        },
        transformCallback: () => 0,
      };
    },
    [p, settings, ai, crew, lang],
  );
  await pg.goto(process.argv[2]);
  await pg.getByRole("heading", { name: lang === "da" ? "Bemanding" : "Crew", level: 1 }).waitFor();
  return pg;
}

const said = (pg, side) =>
  pg
    .locator(`ul.crew-cash.${side} li.crew-free-week .sr-only`)
    .evaluateAll((els) => els.map((e) => e.textContent.replace(/\s+/g, " ").trim()));

{
  const pg = await page();
  await pg.locator("ul.crew-cash.in").waitFor();
  const ins = await said(pg, "in");
  const outs = await said(pg, "out");
  check("a row in and a row out, a cell for each week shown", ins.length === 12 && outs.length === 12, `${ins.length}/${outs.length}`);
  check("this week: 038's quarter of what it has to invoice", ins[0] === "232.500,00 kr. ind i uge 51", ins[0]);
  check("next week: 038's quarter and 036's half added up", ins[1] === "552.500,00 kr. ind i uge 52", ins[1]);
  check(
    "out: what each project's own forecast still expects (Hvor ender vi?), so 036, over budget in all, still spends what its lines under budget have left",
    outs[0] === "134.369,44 kr. ud i uge 51" && outs[1] === "157.883,07 kr. ud i uge 52",
    `${outs[0]} | ${outs[1]}`,
  );
  check(
    "a week with nothing planned shows a dash",
    (await pg.locator("ul.crew-cash.in li.crew-free-week").nth(4).locator("[aria-hidden=true]").innerText()).trim() === "–",
  );
  check(
    "the eye reads it in thousands, the unit in the row's label",
    (await pg.locator("ul.crew-cash.in li.crew-free-week").nth(0).locator("[aria-hidden=true]").innerText()).trim() === "232,5" &&
      (await pg.locator("ul.crew-cash.in .crew-free-name").innerText()).trim() === "Ind (t kr.)",
    await pg.locator("ul.crew-cash.in li.crew-free-week").nth(0).locator("[aria-hidden=true]").innerText(),
  );

  // The design review of 2026-12-21: the rows were bare numbers. Under each figure a bar of it, on one scale for both
  // rows and every week, in Ind og ud's colours; a week with nothing has none.
  const bars = await pg.evaluate(() => {
    const tone = (cls) => {
      const probe = Object.assign(document.createElement("i"), { className: cls });
      document.body.append(probe);
      const c = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return c;
    };
    const amount = (li) => {
      const m = li.querySelector(".sr-only").textContent.match(/^([\d.]+),(\d\d)/);
      return m ? Number(m[1].replaceAll(".", "")) + Number(m[2]) / 100 : 0;
    };
    const rows = ["in", "out"].map((side) =>
      [...document.querySelectorAll(`ul.crew-cash.${side} li.crew-free-week`)].map((li) => {
        const bar = li.querySelector(".cash-bar");
        const fill = bar?.querySelector(".cash-fill");
        return {
          amount: amount(li),
          share: fill ? fill.getBoundingClientRect().width / bar.getBoundingClientRect().width : null,
          colour: fill ? getComputedStyle(fill).backgroundColor : null,
        };
      }),
    );
    return { rows, invoiced: tone("bg-series-invoiced"), cost: tone("bg-series-cost") };
  });
  const most = Math.max(...bars.rows.flat().map((c) => c.amount));
  const wrong = bars.rows.flatMap((row, i) =>
    row.filter((c) =>
      c.amount === 0
        ? c.share !== null
        : c.share === null || Math.abs(c.share - c.amount / most) > 0.02 || c.colour !== (i === 0 ? bars.invoiced : bars.cost),
    ),
  );
  check(
    "under each week's figure a bar of it, one scale for in and out, in Ind og ud's colours; none for nothing",
    bars.rows[0].length === 12 && bars.rows[1].length === 12 && wrong.length === 0 && bars.rows.flat().some((c) => (c.share ?? 0) > 0.99),
    JSON.stringify(wrong.slice(0, 3)),
  );

  const foot = pg.locator("footer.crew-cash-foot");
  // How it is worked out waits behind the ⓘ beside the title (the QC of 2026-12-20: three lines always there).
  const before = await text(foot);
  await foot.getByRole("button", { expanded: false }).first().click();
  const body = await text(foot);
  check(
    "it says how it is worked out, and that it stays here, behind the ⓘ beside its title",
    !before.includes("fordelt ligeligt") && body.includes("fordelt ligeligt") && body.includes("sendes ikke videre"),
    body,
  );
  check("what falls after the weeks shown is said", body.includes("Efter de viste uger: 793.000,00 kr. ind, 0,00 kr. ud."), body);
  check(
    "projects with money to come but no crew are named",
    body.includes(
      // Up to the next note, so the list is these three and no more.
      "Uden hold: 041 Frederiksberg Allé 3, bagbygning, 044 Nørre Allé 7, 47 Valby Langgade 60 Tal mangler",
    ),
    body,
  );
  check(
    "a planned project without figures is named, not counted",
    body.includes("Tal mangler, så ikke talt med: 045 Vesterbrogade 21."),
    body,
  );
  check("it says it follows each project's own forecast", body.includes("efter samme prognose som hvert projekts egen side"), body);
  check(
    "a planned project already past its forecast is named, so its weeks' zero going out is explained, not called done",
    body.includes(
      "Allerede forbi prognosen, så det vides ikke, hvad der mangler at blive brugt, og ugernes netto er for højt: 039 Amagerbrogade 140.",
    ) && !body.includes("Ventes ikke at bruge mere"),
    body,
  );
  const asked = await pg.evaluate(() => window.__asked);
  check(
    "nothing beyond the list, the plan, the budget edits, the phases, the commitments and the monthly closes (all on this computer), and e-conomic's booked costs, was asked for",
    asked.every((c) =>
      ["portfolio", "settings", "ai_settings", "crew", "budget_edits", "phases", "commitments", "closes", "economic_project"].includes(c),
    ),
    asked.join(","),
  );

  // Choosing a trade narrows the crew, not the money.
  await pg.getByRole("combobox", { name: "Fag" }).selectOption({ label: "Murer" });
  check("a trade chosen leaves the money as it was", (await said(pg, "in"))[0] === ins[0]);
  check("and says that every trade counts", (await text(foot)).includes("Penge pr. uge tæller alle fag med."));
  await pg.close();
}

{
  const pg = await page({ lang: "en" });
  await pg.locator("ul.crew-cash.in").waitFor();
  const ins = await said(pg, "in");
  check("in English", ins[0] === "DKK 232,500.00 to come in, week 51", ins[0]);
  await pg.close();
}

{
  // Moved on two weeks: what falls between this week and the weeks shown is said, not dropped.
  const pg = await page();
  await pg.locator("ul.crew-cash.in").waitFor();
  await pg.getByRole("button", { name: "Senere" }).click();
  const foot = pg.locator("footer.crew-cash-foot");
  check(
    "moved on, what falls before the weeks shown is said",
    (await text(foot)).includes("Før de viste uger, fra og med denne uge:"),
    await text(foot),
  );
  await pg.close();
}

// At the narrowest window the app allows, every week's figure fits its column, in both languages (the review of #79:
// the figures with their currency ran into each other).
for (const lang of ["da", "en"]) {
  const pg = await page({ lang, width: 900 });
  await pg.locator("ul.crew-cash.in").waitFor();
  const over = await pg
    .locator("ul.crew-cash li.crew-free-week")
    .evaluateAll(
      (lis) =>
        lis.filter((li) => (li.querySelector("[aria-hidden]")?.getBoundingClientRect().width ?? 0) > li.getBoundingClientRect().width)
          .length,
    );
  check(`at 900px every figure fits its week (${lang})`, over === 0, `${over} too wide`);
  await pg.close();
}

check("no page errors", errors.length === 0, errors.join(" | "));
console.log(results.join("\n"));
await browser.close();
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
