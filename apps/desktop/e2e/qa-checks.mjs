// Fixes from the QA run of 2026-12-08, each kept: a read that failed isn't an empty list; Hvor ender vi? says when
// e-conomic wasn't read; Spørg AI starts on a provider with consent and says which have none; a share past its
// budget shows in the status colour; English says "1 needs attention". Invented data only; nothing is sent anywhere.
import { launch } from "./browser.mjs";
import { ai, p, settings } from "./tl-data.mjs";

const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];
const text = (l) => l.innerText().then((s) => s.replace(/\s+/g, " ").trim());

async function page({ lang = "da", portfolio = () => p, aiSettings = ai } = {}) {
  const pg = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  pg.on("pageerror", (e) => errors.push(String(e)));
  await pg.addInitScript(
    ([pf, s, a, language, failing]) => {
      localStorage.setItem("omnie.lang", language);
      const answers = {
        portfolio: () => {
          if (failing) throw "unexpected";
          return pf;
        },
        settings: () => s,
        ai_settings: () => a,
        crew: () => ({ people: [], assignments: [] }),
      };
      window.__TAURI_INTERNALS__ = { invoke: async (cmd, args) => (answers[cmd] ? answers[cmd](args) : null), transformCallback: () => 0 };
    },
    [portfolio(), settings, aiSettings, lang, portfolio === FAIL],
  );
  await pg.goto(process.argv[2]);
  return pg;
}
const FAIL = () => p;

{
  // (1) A read that failed has its banner, and isn't told as "no projects yet".
  const pg = await page({ portfolio: FAIL });
  await pg.locator(".banner.critical").first().waitFor();
  check("a failed read isn't called an empty list", (await pg.locator("p.empty").count()) === 0);
  await pg.close();
}

{
  // (3) Not read from e-conomic, Hvor ender vi? says the booked cost isn't counted, so it may end higher.
  const pg = await page();
  await pg.getByRole("button", { name: "Vesterbrogade 21" }).click();
  await pg.locator(".ending").waitFor();
  const cost = await text(pg.locator(".ending-figures .kpi").first());
  check("an unread e-conomic is said under the expected cost", cost.includes("e-conomic blev ikke læst denne gang"), cost);
  await pg.close();
  // …and not where it was read.
  const read = await page();
  await read.getByRole("button", { name: "Strandvejen 12" }).click();
  await read.locator(".ending").waitFor();
  check("…and not where it was read", !(await text(read.locator(".ending-figures .kpi").first())).includes("ikke læst"));
  // (7) Past its budget, a cost line's share is in the status colour, not the quiet grey.
  const over = read.locator(".meter-value.neg").first();
  const colour = await over.evaluate((el) => getComputedStyle(el).color);
  const bad = await read.evaluate(() => {
    const probe = document.createElement("span");
    probe.style.color = "var(--bad)";
    document.body.append(probe);
    const c = getComputedStyle(probe).color;
    probe.remove();
    return c;
  });
  check("a share past its budget shows in the status colour", colour === bad, `${colour} vs ${bad}`);
  await read.close();
}

{
  // (5) Spørg AI starts on a provider the organization has consented to, and says which have none.
  const pg = await page();
  await pg.getByRole("button", { name: "Spørg AI" }).first().click();
  const select = pg.locator(".ask select").first();
  await select.waitFor();
  check("it starts on the provider with consent", (await select.inputValue()) === "p2", await select.inputValue());
  const options = await select.locator("option").allInnerTexts();
  check(
    "a provider without consent is said to be so",
    options.some((o) => o.includes("uden samtykke")) && options.filter((o) => o.includes("uden samtykke")).length === 1,
    options.join(" | "),
  );
  await pg.close();
}

{
  // (8) English: one project needing attention is "1 needs attention".
  const pg = await page({ lang: "en" });
  await pg.getByRole("heading", { name: "Projects", level: 1 }).waitFor();
  // The heading stands while the projects are read.
  await pg
    .locator("main")
    .getByText("needs attention")
    .first()
    .waitFor({ state: "attached", timeout: 10_000 })
    .catch(() => {});
  const body = await text(pg.locator("main"));
  check(
    "English says one needs attention, not need",
    body.includes("1 of them needs attention") && !body.includes("1 of them need attention"),
    "",
  );
  await pg.close();
}

{
  // (9) A project's row of sections says there is more past its edge only while there is: its words are first drawn in
  // another font, and wider where the computer has none like it (the audit's run in CI, 2026-12-29).
  const pg = await page();
  const wide = await pg.addStyleTag({ content: ".section-link{padding-inline:40px!important}" });
  await pg.evaluate(() => {
    location.hash = "#/projekter/036/alt";
  });
  const fade = pg.locator(".section-bar .section-more");
  await fade.waitFor({ state: "attached" });
  await wide.evaluate((style) => style.remove());
  const gone = await fade.waitFor({ state: "detached", timeout: 2000 }).then(
    () => true,
    () => false,
  );
  check("a row that has come to fit loses the fade over its last word", gone);
  await pg.close();
}

check("no page errors", errors.length === 0, errors.join(" | "));
console.log(results.join("\n"));
await browser.close();
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
