// What is typed while a save is on its way, in the demo build (`vite --mode demo`) with its answers held back as on a slow
// connection: it stays on the page, still to be saved, in each of the five editors and in Mine timer. Left while it is being
// saved, a new one is there once, saved, and not again as a draft. And without a connection, a fitter's hours are said to
// wait, and are saved by themselves when there is one. Invented data only. Not part of run.mjs:
//
//   bunx vite --mode demo --port 4797 --strictPort     (in apps/desktop)
//   node apps/desktop/e2e/typed-while-saving-checks.mjs http://127.0.0.1:4797/
import { launch, opened } from "./browser.mjs";
import { seeAs } from "./menu.mjs";

const url = process.argv[2] ?? "http://127.0.0.1:4797/";
const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];

/** The demo's records, answering as `window.saves` says: at once, when let go of, not at all, or saved and the answer lost. */
const slowed = async (route) => {
  const response = await route.fetch();
  let text = await response.text();
  const put = (from, to) => {
    if (!text.includes(from)) throw new Error(`the demo's records no longer say: ${from}`);
    text = text.replaceAll(from, to);
  };
  const wait =
    "globalThis.savesAsked = (globalThis.savesAsked ?? 0) + 1; await globalThis.savesHeld?.promise;" +
    " if (globalThis.saves === 'offline') return { ok: false, failure: { code: 'network' } };";
  put("async create(kind, draft) {", `async create(kind, draft) { ${wait}`);
  put("async save(kind, id, version, draft) {", `async save(kind, id, version, draft) { ${wait}`);
  put(
    "return ok({",
    "return globalThis.saves === 'lost' && globalThis.savesAsked > 0 ? { ok: false, failure: { code: 'network' } } : ok({",
  );
  await route.fulfill({ response, body: text });
};
async function open(place, options = { viewport: { width: 1440, height: 900 } }) {
  const context = await browser.newContext(options);
  const pg = await context.newPage();
  pg.setDefaultTimeout(8_000);
  pg.on("pageerror", (e) => errors.push(`${place}: ${e}`));
  await pg.route("**/src/lib/demo/records.ts*", slowed);
  await pg.goto(`${url}#/${place}`);
  await opened(pg);
  return pg;
}
const go = async (pg, place, title) => {
  await pg.evaluate((p) => {
    location.hash = `#/${p}`;
  }, place);
  await pg.getByRole("heading", { level: 1, name: title }).waitFor();
  await opened(pg);
};
const hold = (pg) =>
  pg.evaluate(() => {
    globalThis.savesHeld = Promise.withResolvers();
    globalThis.savesAsked = 0;
  });
const letGo = (pg) =>
  pg.evaluate(() => {
    globalThis.savesHeld?.resolve();
    globalThis.savesHeld = undefined;
  });
const asked = (pg) => pg.waitForFunction(() => globalThis.savesAsked > 0);
const press = (pg) => pg.keyboard.press(process.platform === "darwin" ? "Meta+s" : "Control+s");
const saves = (pg, how) =>
  pg.evaluate((h) => {
    globalThis.saves = h;
  }, how);
/** Each part on its own: one that can't be done is a failure, not the end of the rest. */
async function part(name, work) {
  try {
    await work();
  } catch (error) {
    check(name, false, String(error).split("\n").slice(0, 2).join(" "));
  }
}

const box = (pg, name) => pg.getByLabel(name, { exact: true });
const EDITORS = [
  {
    what: "a calculation",
    open: () => open("kalkulationer/00000000-0000-4000-8000-000000000002"),
    first: "Titel",
    second: "Beskrivelse, linje 1 i Type A",
  },
  {
    what: "a budget",
    open: async () => {
      const pg = await open("budgetter");
      await pg
        .getByRole("button", { name: /^Lav budget/ })
        .first()
        .click();
      return pg;
    },
    first: "Budgetlinje, 2",
    second: "Budgetlinje, 4",
  },
  {
    what: "a payment plan",
    open: () => open("betalingsplaner/00000000-0000-4000-8000-000000000050"),
    first: "Rate, rate 1",
    second: "Rate, rate 2",
  },
  {
    what: "a stade",
    open: () => open("stade/00000000-0000-4000-8000-000000000046"),
    first: "Note for april 2026",
    second: "Note for maj 2026",
  },
  {
    what: "a change order",
    open: async () => {
      const pg = await open("tillaeg");
      await pg.getByRole("button", { name: "Ny aftaleseddel" }).click();
      await box(pg, "Projekt").selectOption({ label: "036 Strandvejen 12" });
      return pg;
    },
    first: "Pris for kunden",
    second: "Hvad der er aftalt",
    typed: ["12000", "Ekstra gelænder"],
  },
];

for (const { what, open: begin, first, second, typed = ["Skrevet først", "Skrevet imens"] } of EDITORS)
  await part(what, async () => {
    const pg = await begin();
    const bar = pg.locator(".save-bar");
    await box(pg, first).fill(typed[0]);
    await bar.waitFor();
    await hold(pg);
    await press(pg);
    await asked(pg);
    await box(pg, second).fill(typed[1]);
    await letGo(pg);
    await pg.waitForTimeout(400);
    const now = await box(pg, second).inputValue();
    const number = (text) => text.replace(/\D/g, "");
    const kept = await box(pg, first).inputValue();
    check(
      `${what}: what is typed while it is being saved is still there, and still to be saved`,
      now === typed[1] && (kept === typed[0] || (number(kept) !== "" && number(kept) === number(typed[0]))) && (await bar.count()) === 1,
      `${kept} | ${now} | bar ${await bar.count()}`,
    );
    await press(pg);
    await bar.waitFor({ state: "detached" });
    check(`${what}: saved again, that is saved too`, (await box(pg, second).inputValue()) === typed[1]);
    await pg.context().close();
  });

await part("left while it is being saved", async () => {
  const pg = await open("kalkulationer");
  await pg.getByRole("button", { name: "Ny kalkulation" }).click();
  await box(pg, "Titel").fill("Forladt undervejs");
  await hold(pg);
  await press(pg);
  await asked(pg);
  await go(pg, "projekter", "Projekter");
  await letGo(pg);
  await pg.waitForTimeout(300);
  await go(pg, "kalkulationer", "Forladt undervejs");
  const unsaved = await pg.locator(".save-bar").count();
  await pg.getByRole("button", { name: "Alle kalkulationer" }).click();
  await pg.getByRole("heading", { level: 1, name: "Kalkulationer" }).waitFor();
  await opened(pg);
  const list = pg.locator("main");
  const rows = await list.getByText("Forladt undervejs").count();
  const said = await list.getByText(/ikke gemt/i).count();
  check(
    "a new calculation left while it is being saved is there again, saved, and once in the list",
    unsaved === 0 && rows === 1 && said === 0,
    `save bar ${unsaved}, ${rows} rows, ${said} not saved`,
  );
  await pg.context().close();
});

await part("changed again and left while it is being saved", async () => {
  const pg = await open("kalkulationer/00000000-0000-4000-8000-000000000002");
  await box(pg, "Titel").fill("Skrevet først");
  await hold(pg);
  await press(pg);
  await asked(pg);
  await box(pg, "Titel").fill("Skrevet imens");
  await go(pg, "projekter", "Projekter");
  await letGo(pg);
  await pg.waitForTimeout(300);
  await go(pg, "kalkulationer/00000000-0000-4000-8000-000000000002", /Skrevet/);
  const title = await box(pg, "Titel").inputValue();
  const alert = await pg.locator("main [role=alert]").allInnerTexts();
  await press(pg);
  await pg.waitForTimeout(500);
  check(
    "typed on and left while it is being saved, it is there again, and saves without having met itself",
    title === "Skrevet imens" && (await pg.locator(".save-bar").count()) === 0 && alert.length === 0,
    `${title} | ${alert.join(" ")}`,
  );
  await pg.context().close();
});

// A column of figures typed as in Excel, each with Enter, faster than they are saved.
const LINES = ["2 Stål", "11 iBond"];
await part("figures typed down Kalkyle", async () => {
  const pg = await open("projekter/036/kalkyle");
  await pg.locator(".kalkyle-sheet").waitFor();
  const cell = (line) => pg.getByRole("button", { name: new RegExp(`^Ret Revideret, ${line}`) });
  await cell(LINES[0]).click();
  await hold(pg);
  await pg.keyboard.type("111000");
  await pg.keyboard.press("Enter");
  await pg.keyboard.type("222000");
  await pg.keyboard.press("Enter");
  await pg.keyboard.press("Escape");
  const before = await Promise.all(LINES.map((l) => cell(l).innerText()));
  await letGo(pg);
  await pg.waitForTimeout(600);
  const after = await Promise.all(LINES.map((l) => cell(l).innerText()));
  check(
    "figures typed down a column faster than they are saved each stand in their own cell, at once",
    before[0]?.endsWith("111.000") && before[1]?.endsWith("222.000"),
    before.join(" | "),
  );
  check("and are saved there", after[0]?.endsWith("111.000") && after[1]?.endsWith("222.000"), after.join(" | "));

  await saves(pg, "offline");
  await cell(LINES[0]).click();
  await pg.keyboard.type("333000");
  await pg.keyboard.press("Enter");
  await pg.keyboard.press("Escape");
  await pg.waitForTimeout(400);
  const row = pg.locator(".kalkyle tr", { has: cell(LINES[0]) });
  const why = await row.getByRole("alert").allInnerTexts();
  check(
    "one that isn't saved says so in its cell, with what was typed",
    why.length === 1 && (await cell(LINES[0]).innerText()).includes("333.000"),
    why.join(" "),
  );
  // Escape lets go of one that couldn't be saved.
  await cell(LINES[1]).click();
  await pg.keyboard.type("444000");
  await pg.keyboard.press("Enter");
  await pg.keyboard.press("Escape");
  await pg.waitForTimeout(400);
  await cell(LINES[1]).click();
  await pg.keyboard.press("Escape");
  await pg.waitForTimeout(100);
  check(
    "Escape lets go of one that couldn't be saved",
    (await cell(LINES[1]).innerText()).endsWith("222.000"),
    await cell(LINES[1]).innerText(),
  );
  await saves(pg, undefined);
  await cell(LINES[0]).click();
  const typed = await pg.locator(".edit-field input").inputValue();
  await pg.keyboard.press("Enter");
  await pg.keyboard.press("Escape");
  await pg.waitForTimeout(400);
  check(
    "opened, it has what was typed, and Enter saves it",
    typed === "333000" && (await row.getByRole("alert").count()) === 0 && (await cell(LINES[0]).innerText()).endsWith("333.000"),
    typed,
  );
  await pg.context().close();
});

const fitter = async () => {
  const pg = await open("projekter", { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await seeAs(pg, "demo-fitter");
  await pg.locator(".day-card").waitFor();
  return pg;
};
const hours = (pg, project) => pg.getByRole("textbox", { name: `Timer på ${project}` });
const S036 = "036 Strandvejen 12";
const S038 = "038 Østerbrogade 88";
const write = async (pg, project, text) => {
  await hours(pg, project).fill(text);
  await hours(pg, project).blur();
};
const gem = (pg) => pg.locator(".save-bar").getByRole("button", { name: "Gem", exact: true });

await part("Mine timer, typed while it is being saved", async () => {
  const pg = await fitter();
  await write(pg, S036, "4");
  await hold(pg);
  await gem(pg).click();
  await asked(pg);
  await write(pg, S038, "3,5");
  await letGo(pg);
  await pg.waitForTimeout(400);
  check(
    "a fitter's hours written while the others are being saved are still there, and still to be saved",
    (await hours(pg, S036).inputValue()) === "4" && (await hours(pg, S038).inputValue()) === "3,5" && (await gem(pg).count()) === 1,
    `${await hours(pg, S036).inputValue()} | ${await hours(pg, S038).inputValue()}`,
  );
  // Fortryd takes back what was written since, and no more.
  await pg.locator(".save-bar").getByRole("button", { name: "Fortryd" }).click();
  check(
    "Fortryd takes those back, and what was saved stays, with nothing left to save",
    (await hours(pg, S036).inputValue()) === "4" && (await hours(pg, S038).inputValue()) === "" && (await gem(pg).count()) === 0,
    `${await hours(pg, S036).inputValue()} | ${await hours(pg, S038).inputValue()} | ${await gem(pg).count()}`,
  );
  await pg.context().close();
});

await part("Mine timer, without a connection", async () => {
  const pg = await fitter();
  const bar = () =>
    pg
      .locator(".save-bar")
      .innerText()
      .catch(() => "");
  await saves(pg, "offline");
  await write(pg, S036, "4");
  await gem(pg).click();
  await pg.waitForTimeout(200);
  check(
    "without a connection, it says the hours wait and will be saved by themselves",
    /Gemmes, når der er forbindelse/.test(await bar()),
    await bar(),
  );
  await write(pg, S038, "3,5");
  check("hours written meanwhile wait with them", /Gemmes, når der er forbindelse/.test(await bar()), await bar());
  await saves(pg, undefined);
  await pg.evaluate(() => window.dispatchEvent(new Event("online")));
  await pg.getByText(/^Gemt kl\./).waitFor({ timeout: 3_000 });
  check(
    "the connection back, they are saved without a press",
    (await gem(pg).count()) === 0 && (await hours(pg, S036).inputValue()) === "4" && (await hours(pg, S038).inputValue()) === "3,5",
  );

  // A phone that never says it is back: tried again by itself.
  await saves(pg, "offline");
  await write(pg, S036, "4,5");
  await gem(pg).click();
  await pg.waitForTimeout(200);
  await saves(pg, undefined);
  await pg.getByText(/^Gemt kl\./).waitFor({ timeout: 9_000 });
  check("nor does it wait for the phone to say so", (await gem(pg).count()) === 0);

  // Saved, but the answer never came back: the next try finds its own hours there, and says they are saved.
  await saves(pg, "lost");
  await write(pg, S036, "5");
  await gem(pg).click();
  await pg.waitForTimeout(200);
  await saves(pg, undefined);
  await pg.evaluate(() => window.dispatchEvent(new Event("online")));
  await pg.waitForTimeout(500);
  check(
    "saved, but the answer lost: said to be saved, and not that the office changed the month",
    /^Gemt kl\./.test(await bar()) && (await hours(pg, S036).inputValue()) === "5",
    await bar(),
  );
  await pg.context().close();
});

check("no page errors", errors.length === 0, errors.slice(0, 3).join(" | "));
await browser.close();
console.log(results.join("\n"));
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
