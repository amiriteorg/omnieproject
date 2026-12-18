// Datakilder against invented data: the sources at a glance (the e-conomic connections, the Budgetark folder and its
// files, the pairings, and pairings that point nowhere), each with its way to Indstillinger, where they are set up
// since DESK-057; the AI providers and agents moved there too (settings-checks.mjs). Invented data only; nothing is
// sent anywhere.
import { launch } from "./browser.mjs";
import { ai, p, settings } from "./tl-data.mjs";

const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];

async function page({ lang = "da", data = p, viewport = { width: 1280, height: 820 } } = {}) {
  const pg = await browser.newPage({ viewport });
  pg.on("pageerror", (e) => errors.push(String(e)));
  await pg.addInitScript(
    ([pf, s, a, language]) => {
      localStorage.setItem("omnie.lang", language);
      localStorage.setItem("omnie.place", "sources");
      window.__calls = [];
      const answers = {
        portfolio: () => pf,
        settings: () => s,
        ai_settings: () => a,
        unpair: (args) => {
          window.__calls.push({ cmd: "unpair", ...args });
          return null;
        },
      };
      window.__TAURI_INTERNALS__ = { invoke: async (cmd, args) => (answers[cmd] ? answers[cmd](args) : null), transformCallback: () => 0 };
    },
    [data, settings, ai, lang],
  );
  await pg.goto(process.argv[2]);
  await pg.getByRole("heading", { name: lang === "da" ? "Datakilder" : "Data sources", level: 1 }).waitFor();
  return pg;
}

{
  const pg = await page();
  const headings = await pg.locator("main h2").allInnerTexts();
  check(
    "it shows the sources, and no setup: Connect, the folder, the pairings, the outdated ones",
    headings.join(" | ") === "Omnie Connect | Budgetark-mappe | Parringer | Forældede parringer",
    headings.join(" | "),
  );
  check(
    "the setup moved to Indstillinger: no setup code, no connect form, no AI here",
    (await pg.locator("form.setup-code").count()) === 0 &&
      (await pg.getByRole("button", { name: "Forbind e-conomic" }).count()) === 0 &&
      (await pg.getByRole("button", { name: /Avanceret/ }).count()) === 0,
  );
  const connection = await pg.locator(".connection").innerText();
  check(
    "each connection with its state, in a word",
    connection.includes("Eksempel Altaner A/S") && connection.includes("Kan læses"),
    connection,
  );
  const pairings = await pg.getByRole("region", { name: "Parringer", exact: true }).innerText();
  check(
    "the pairings, counted",
    pairings.includes("4 projekter har både et Budgetark og et e-conomic-projekt.") &&
      pairings.includes("1 e-conomic-projekt har intet Budgetark."),
    pairings.replaceAll("\n", " | "),
  );
  const files = await pg.getByRole("region", { name: "Budgetark-mappe", exact: true }).innerText();
  check(
    "the files that couldn't be used, each with why",
    files.includes("Gammel kalkule.xlsx") && files.includes("Intet Budgetark-ark i filen"),
  );
  // Each source's way to its setup lands on its section in Indstillinger, the keyboard on its heading.
  await pg.getByRole("region", { name: "Budgetark-mappe", exact: true }).getByRole("button", { name: "Skift i Indstillinger" }).click();
  await pg.getByRole("heading", { name: "Indstillinger", level: 1 }).waitFor();
  await pg.waitForTimeout(150);
  const at = await pg.evaluate(() => `${document.activeElement?.tagName}:${document.activeElement?.textContent}`);
  check("its setup is one click away, on its own section", at === "H2:Budgetark", at);
  check(
    "and the sidebar says where you are",
    (await pg.locator('.places button[aria-current="page"]').innerText()).includes("Indstillinger"),
  );
  await pg.close();
}

{
  // A pairing that points nowhere is removed only once asked (QA, 2026-12-08).
  const pg = await page();
  const remove = pg.getByRole("button", { name: "Fjern 031" });
  await remove.click();
  const ask = pg.getByRole("alertdialog", { name: "Fjern den forældede parring?" });
  await ask.waitFor();
  check(
    "removing an outdated pairing asks first, and removes nothing yet",
    (await ask.innerText()).includes("031") && (await pg.evaluate(() => window.__calls.length)) === 0,
  );
  await pg.keyboard.press("Escape");
  await ask.waitFor({ state: "detached" });
  await pg.waitForTimeout(100);
  const back = await pg.evaluate(
    () => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.outerHTML.slice(0, 80),
  );
  check(
    "Escape leaves it, the focus back on its button",
    (await pg.evaluate(() => window.__calls.length)) === 0 && back === "Fjern 031",
    back,
  );
  await remove.click();
  await ask.getByRole("button", { name: "Fjern", exact: true }).click();
  await ask.waitFor({ state: "detached" });
  await pg.waitForTimeout(100);
  const calls = await pg.evaluate(() => window.__calls);
  check("confirmed, it is removed", calls.length === 1 && calls[0].number === "031", JSON.stringify(calls));
  await pg.close();
}

{
  // e-conomic not read this time: the connection doesn't say it can be read while the page says it couldn't be (QA,
  // 2026-12-08).
  const notRead = structuredClone(p);
  notRead.readProblem = "unavailable";
  const pg = await page({ data: notRead });
  const text = await pg.locator("main").innerText();
  const connection = await pg.locator(".connection").innerText();
  check(
    "not read, the page and the connection agree",
    text.includes("e-conomic kunne ikke læses") && !connection.includes("Kan læses") && connection.includes("Ikke læst"),
    connection,
  );
  check("and the connection's state has its icon", (await pg.locator(".connection .status svg").count()) === 1);
  await pg.close();
}

{
  // Not set up: no connection to show, and the way in is Indstillinger.
  const none = structuredClone(p);
  none.liveProblem = "not-configured";
  none.connections = [];
  const pg = await page({ data: none });
  check(
    "not set up, it says so and points to Indstillinger",
    (await pg.getByRole("button", { name: "Opsæt i Indstillinger" }).count()) >= 1,
  );
  await pg.close();
}

{
  const pg = await page({ lang: "en", viewport: { width: 900, height: 820 } });
  check(
    "in English",
    (await pg.getByRole("heading", { name: "Outdated pairings" }).count()) === 1 &&
      (await pg.getByRole("heading", { name: "Pairings", exact: true }).count()) === 1,
  );
  check("at 900px it fits", (await pg.evaluate(() => document.documentElement.scrollWidth)) === 900);
  await pg.close();
}

check("no page errors", errors.length === 0, errors.join(" | "));
console.log(results.join("\n"));
await browser.close();
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
