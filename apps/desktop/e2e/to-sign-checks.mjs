// Til underskrift on a project's page: each unsigned change by name, figure and cell. Invented data only.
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
const changes = [
  { label: "Tillægsaftale nr. 2 Radiator (ikke underskrevet)", revenue: "34000", cell: "B5" },
  { label: "Tillægsaftale nr. 3 (ikke underskrevet)", revenue: null, cell: "B6" },
];
function data(unsigned) {
  const d = structuredClone(p);
  const row = d.projects.find((r) => r.number === "036");
  if (unsigned) row.plan.unsigned = unsigned;
  return d;
}
async function project(d, { lang = "da", width = 1280, shot, theme = "dark" } = {}) {
  const pg = await browser.newPage({ viewport: { width, height: 1000 } });
  pg.on("pageerror", (e) => errors.push(String(e)));
  await pg.addInitScript(
    ([pf, s, a, l, th]) => {
      localStorage.setItem("omnie.lang", l);
      localStorage.setItem("omnie.theme.chosen", th);
      const answers = { portfolio: () => pf, settings: () => s, ai_settings: () => a };
      window.__TAURI_INTERNALS__ = { invoke: async (cmd) => (answers[cmd] ? answers[cmd]() : null), transformCallback: () => 0 };
    },
    [d, settings, ai, lang, theme],
  );
  await pg.goto(process.argv[2]);
  await pg.getByRole("button", { name: "Strandvejen 12" }).click();
  await pg.locator(".stands").waitFor();
  const panel = pg.locator(".to-sign");
  const shown = (await panel.count()) > 0;
  const text = shown ? flat(await panel.innerText()) : "";
  // What the panel is waits behind its ⓘ: pressed, it says it; pressed again, it is gone.
  let about = "";
  if (shown) {
    const button = panel.locator("button.about");
    await button.click();
    about = flat(await panel.locator(`[id="${await button.getAttribute("aria-controls")}"]`).innerText());
    await button.click();
  }
  const overflow = shown
    ? await pg.$$eval(".to-sign, .to-sign *", (els) =>
        els.filter((e) => !e.classList.contains("sr-only") && e.scrollWidth > e.clientWidth + 1).map((e) => e.className || e.tagName),
      )
    : [];
  const name = shown ? await pg.getByRole("region", { name: lang === "da" ? "Til underskrift" : "To be signed" }).count() : 0;
  const order = shown
    ? await pg.evaluate(() => {
        const a = document.querySelector(".finances"),
          b = document.querySelector(".stands"),
          c = document.querySelector(".to-sign"),
          d = document.getElementById("sources-title");
        const under = (x, y) => (x.compareDocumentPosition(y) & 4) !== 0;
        return !!(a && b && c && d && under(a, b) && under(b, c) && under(c, d));
      })
    : false;
  if (shot && shown) await panel.screenshot({ path: shot });
  await pg.close();
  return { shown, text, about, overflow, name, order };
}
let r = await project(data({ count: 2, revenue: null, changes }));
check(
  "each change by its words, figure and cell",
  r.text.includes("Tillægsaftale nr. 2 Radiator (ikke underskrevet) | 34.000,00 kr. | celle B5"),
  r.text,
);
check(
  "a broken figure is a ?, never 0",
  r.text.includes("Tillægsaftale nr. 3 (ikke underskrevet) | ? | Cellen i arket er ikke et tal") ||
    /Tillægsaftale nr\. 3 \(ikke underskrevet\) \| \?/.test(r.text),
  r.text,
);
check(
  "headed Til underskrift, a named region, with what it is behind its ⓘ",
  r.name === 1 &&
    r.text.startsWith("Til underskrift | Tillægsaftale nr. 2 Radiator") &&
    r.about.startsWith("Ændringer, arket markerer som ikke underskrevet."),
  `${r.text} // ${r.about}`,
);
check("under Økonomi and Tal, above Datakilder", r.order);
r = await project(
  data({
    count: 23,
    revenue: "23",
    changes: Array.from({ length: 20 }, (_, i) => ({ label: `Tilvalg ${i} (ikke underskrevet)`, revenue: "1", cell: `B${5 + i}` })),
  }),
);
check("more than it names: says how many more", r.text.includes("… og 3 flere i arket."), r.text.slice(-60));
r = await project(data({ count: 0, revenue: null, changes: [] }));
check("none: no panel", !r.shown);
r = await project(data({ count: 1, revenue: "34000" }));
check("a Plan from before they were named: no panel, no error", !r.shown);
r = await project(data({ count: 2, revenue: null, changes }), { lang: "en" });
check(
  "in English",
  r.text.startsWith("To be signed | Tillægsaftale nr. 2 Radiator") &&
    r.about.startsWith("Changes the sheet marks unsigned.") &&
    r.text.includes("DKK 34,000.00 | cell B5"),
  `${r.text} // ${r.about}`,
);
const dir = process.argv[3];
const long = [
  {
    label: "Tillægsaftale nr. 14 vedrørende ekstra altaner på østfacaden inkl. stillads og afdækning (ikke underskrevet)",
    revenue: "123456789012.25",
    cell: "AB1234",
  },
  ...changes,
];
for (const [lang, width, theme] of [
  ["da", 900, "dark"],
  ["da", 1280, "dark"],
  ["en", 900, "light"],
  ["da", 1920, "light"],
]) {
  r = await project(data({ count: 3, revenue: null, changes: long }), {
    lang,
    width,
    theme,
    shot: dir ? `${dir}/to-sign-${lang}-${width}-${theme}.png` : undefined,
  });
  check(`a long label and amount fit (${lang}, ${width}px, ${theme})`, r.overflow.length === 0, r.overflow.join(","));
}
check("no page errors", errors.length === 0, errors.join(" | "));
console.log(results.join("\n"));
await browser.close();
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
