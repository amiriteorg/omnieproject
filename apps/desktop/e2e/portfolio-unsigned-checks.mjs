// The portfolio's Solgt says the unsigned changes its total leaves out. Invented data only.
import { launch } from "./browser.mjs";
import { ai, p, settings } from "./tl-data.mjs";

const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];
const flat = (s) =>
  s
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .join(" | ")
    .replace(/[  ]/g, " ");
function data(set) {
  const d = structuredClone(p);
  set(d.projects);
  return d;
}
async function portfolio(d, { lang = "da", width = 1280, shot } = {}) {
  const pg = await browser.newPage({ viewport: { width, height: 900 } });
  pg.on("pageerror", (e) => errors.push(String(e)));
  await pg.addInitScript(
    ([pf, s, a, l]) => {
      localStorage.setItem("omnie.lang", l);
      const answers = { portfolio: () => pf, settings: () => s, ai_settings: () => a };
      window.__TAURI_INTERNALS__ = { invoke: async (cmd) => (answers[cmd] ? answers[cmd]() : null), transformCallback: () => 0 };
    },
    [d, settings, ai, lang],
  );
  await pg.goto(process.argv[2]);
  await pg.locator(".kpis").waitFor();
  const kpi = flat(await pg.locator(".kpi").first().innerText());
  // Each note as said (a short one's sentence is its tooltip, and what a screen reader hears) and as drawn.
  const notes = await pg
    .locator(".kpi")
    .first()
    .locator(".kpi-note")
    .evaluateAll((ds) =>
      ds.map((d) => ({
        said: (d.title || d.innerText).replace(/[\u00a0\u202f]/g, " ").trim(),
        shown: (d.querySelector('[aria-hidden="true"]')?.innerText ?? d.innerText)
          .replace(/[\u00a0\u202f]/g, " ")
          .replace(/\s+/g, " ")
          .trim(),
      })),
    );
  const overflow = await pg.$$eval(".kpi, .kpi *", (els) =>
    // What a person sees: text kept for a screen reader is clipped to a pixel on purpose.
    els.filter((e) => !e.closest(".sr-only") && e.scrollWidth > e.clientWidth + 1).map((e) => e.className || e.tagName),
  );
  if (shot) await pg.screenshot({ path: shot, clip: await pg.locator(".kpis").boundingBox() });
  await pg.close();
  return { kpi, notes, overflow };
}
const budgetark = (rows) => rows.filter((r) => r.plan && r.revenue.state === "known" && r.revenue.source === "budgetark");
const two = data((rows) => {
  const [a, b] = budgetark(rows);
  a.plan.unsigned = { count: 1, revenue: "34000" };
  b.plan.unsigned = { count: 2, revenue: "16000.5" };
});
let r = await portfolio(two);
const said = (r) => r.notes.map((n) => n.said);
// Its sources are a tip on the figure and said to a screen reader, not a line (the audit of 2026-12-21, shell 7).
check(
  "the portfolio's Solgt adds up every project's unsigned changes, after what it covers; its sources said with the figure",
  r.notes.length === 2 &&
    r.notes[1].said === "Ikke medregnet: 3 ikke underskrevne ændringer på i alt 50.000,50 kr." &&
    /\d fra Budgetark/.test(r.kpi),
  `${said(r).join(" | ")} || ${r.kpi}`,
);
check(
  "drawn short: the pen, their count and the amount left out",
  r.notes[1]?.shown === "3 50.000,50 kr. ikke medregnet",
  r.notes.map((n) => n.shown).join(" | "),
);
r = await portfolio(two, { lang: "en" });
check("in English", r.notes[1]?.said === "Not counted: 3 unsigned changes totalling DKK 50,000.50", said(r).join(" | "));
r = await portfolio(
  data((rows) => {
    const [a, b] = budgetark(rows);
    a.plan.unsigned = { count: 1, revenue: "34000" };
    b.plan.unsigned = { count: 1, revenue: null };
  }),
);
check(
  "one project's sum unknown: the whole unknown, never short",
  r.notes[1]?.said === "Ikke medregnet: 2 ikke underskrevne ændringer, beløb ukendt" && r.notes[1]?.shown === "2 ikke medregnet",
  r.notes.map((n) => `${n.said} / ${n.shown}`).join(" | "),
);
r = await portfolio(p);
check("nothing unsigned: no note", !r.kpi.includes("Ikke medregnet") && !r.kpi.includes("ikke medregnet"), r.kpi);
const dir = process.argv[3];
for (const [lang, width] of [
  ["da", 900],
  ["da", 1280],
  ["en", 900],
  ["da", 1920],
]) {
  r = await portfolio(two, { lang, width, shot: dir ? `${dir}/portfolio-${lang}-${width}.png` : undefined });
  check(`it fits its box (${lang}, ${width}px)`, r.overflow.length === 0, r.overflow.join(",") || r.kpi);
}
check("no page errors", errors.length === 0, errors.join(" | "));
console.log(results.join("\n"));
await browser.close();
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
