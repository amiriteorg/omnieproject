// The note under Solgt on a project's page: the unsigned changes approved revenue leaves out. Invented data only.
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
function withUnsigned(unsigned, change = () => {}) {
  const d = structuredClone(p);
  const row = d.projects.find((r) => r.number === "036");
  if (unsigned) row.plan.unsigned = unsigned;
  change(row);
  return d;
}
async function project(data, { lang = "da", width = 1280, shot } = {}) {
  const pg = await browser.newPage({ viewport: { width, height: 900 } });
  pg.on("pageerror", (e) => errors.push(String(e)));
  await pg.addInitScript(
    ([pf, s, a, l]) => {
      localStorage.setItem("omnie.lang", l);
      const answers = { portfolio: () => pf, settings: () => s, ai_settings: () => a };
      window.__TAURI_INTERNALS__ = { invoke: async (cmd) => (answers[cmd] ? answers[cmd]() : null), transformCallback: () => 0 };
    },
    [data, settings, ai, lang],
  );
  await pg.goto(process.argv[2]);
  await pg.getByRole("button", { name: "Strandvejen 12" }).click();
  // The list stays, with its own .kpis, until the project's page is ready.
  await pg.getByRole("heading", { name: "Strandvejen 12", level: 1 }).waitFor();
  await pg.locator(".kpis").waitFor();
  const kpi = flat(await pg.locator(".kpis .kpi").first().innerText());
  // No KPI's content leaves its box, and the strip keeps one line per note where it can.
  const overflow = await pg.$$eval(".kpi, .kpi *", (els) =>
    els.filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.className || e.tagName),
  );
  if (shot) await pg.screenshot({ path: shot, clip: await pg.locator(".kpis").boundingBox() });
  await pg.close();
  return { kpi, overflow };
}
let r = await project(withUnsigned({ count: 1, revenue: "34000" }));
check(
  "one unsigned change: how many and how much, above the source",
  r.kpi.includes("Ikke medregnet: 1 ikke underskrevet ændring på 34.000,00 kr. | Fra Budgetark") ||
    /Ikke medregnet: 1 ikke underskrevet ændring på 34\.000,00 kr\. \| .*Budgetark/.test(r.kpi),
  r.kpi,
);
r = await project(withUnsigned({ count: 2, revenue: "50000.5" }));
check("two: plural, to the øre", r.kpi.includes("Ikke medregnet: 2 ikke underskrevne ændringer på i alt 50.000,50 kr."), r.kpi);
r = await project(withUnsigned({ count: 2, revenue: null }));
check(
  "an amount that isn't one: unknown, never 0",
  r.kpi.includes("Ikke medregnet: 2 ikke underskrevne ændringer, beløb ukendt") && !r.kpi.includes("på 0,00"),
  r.kpi,
);
r = await project(withUnsigned({ count: 0, revenue: null }));
check("none left out: no note", !r.kpi.includes("Ikke medregnet"), r.kpi);
r = await project(withUnsigned(null));
check("a Plan from before this was sent: no note, no error", !r.kpi.includes("Ikke medregnet"), r.kpi);
r = await project(
  withUnsigned({ count: 1, revenue: "34000" }, (row) => {
    row.revenue = { state: "missing", reason: "incomplete" };
  }),
);
check("Solgt unknown: its reason only", !r.kpi.includes("Ikke medregnet") && r.kpi.includes("–"), r.kpi);
r = await project(withUnsigned({ count: 1, revenue: "34000" }), { lang: "en" });
check("in English", r.kpi.includes("Not counted: 1 unsigned change of DKK 34,000.00"), r.kpi);
const dir = process.argv[3];
for (const [lang, width] of [
  ["da", 900],
  ["da", 1280],
  ["en", 900],
  ["da", 1920],
]) {
  r = await project(withUnsigned({ count: 12, revenue: "123456789012.25" }), {
    lang,
    width,
    shot: dir ? `${dir}/kpis-${lang}-${width}.png` : undefined,
  });
  check(`a long note fits its box (${lang}, ${width}px)`, r.overflow.length === 0, r.overflow.join(",") || r.kpi);
}
check("no page errors", errors.length === 0, errors.join(" | "));
console.log(results.join("\n"));
await browser.close();
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
