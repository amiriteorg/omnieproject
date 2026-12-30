// A whole job through the portal, as a firm does it (`node apps/portal/e2e/company-e2e.mjs [--no-build]`): one invented firm, nobody's
// Budgetark and no e-conomic, and a person of each role in a browser of their own, against the real Worker and its store on this
// machine (portal.mjs). Sales prices a job, sends it and wins it; management approves it; the project manager makes the budget, the
// payment plan, the crew, the stade, a change order and a subcontract; the fitters write their hours on a phone; finance invoices,
// approves the subcontractor's invoice and closes the month; the auditor reads and can write nothing. Two people save the same plan at
// once, and someone is suspended while signed in. Each hands the job on to the next in I dag, so nobody is told by a colleague.
//
// Chromium only, as portal-e2e.mjs. Nothing leaves this machine: wrangler runs in local mode, every name and number is invented.
import { chromium } from "playwright-core";
import { AUTHENTICATOR, CHROME, startPortal } from "./portal.mjs";

let failed = 0;
const check = (ok, name, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok || !detail ? "" : `: ${detail}`}`);
  if (!ok) failed++;
};
const flat = (s) => s.replace(/\s+/g, " ").replace(/−/g, "-").trim();
const JOB = "Nyt tag, Strandgade 4";
const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 };
const PEOPLE = [
  ["director", "Dorthe Dam", "management"],
  ["finance", "Ole Friis", "finance"],
  ["manager", "Line Brandt", "project-manager"],
  ["sales", "Mette Krogh", "sales"],
  ["auditor", "Rikke Lund", "auditor"],
  ["fitter", "Mads Kjær", "fitter"],
  ["other", "Sara Lind", "fitter"],
];
/** Every place an office can open; each is opened by three roles and timed. */
const PLACES =
  "i-dag projekter tidslinje noegletal bemanding tillaeg regneark tilbud kalkulationer budgetter betalingsplaner stade timer underentreprenoerer historik indstillinger".split(
    " ",
  );

let stop = () => {};
let browser;
try {
  const it = await startPortal({ organization: "Nordhavn Byg ApS", email: "admin@nordhavn.test", connect: true });
  stop = it.stop;
  const { origin } = it;
  browser = await chromium.launch({ executablePath: CHROME, headless: true });
  /** What went wrong in anyone's browser: a page error, or an answer of 500 and up. */
  const broken = [];
  const enter = async (link, name, more = {}) => {
    const context = await browser.newContext({
      ignoreHTTPSErrors: true,
      locale: "da-DK",
      viewport: { width: 1440, height: 900 },
      ...more,
    });
    const page = await context.newPage();
    // A file is downloaded, not written through the browser's own dialog.
    await context.addInitScript(() => Reflect.deleteProperty(window, "showSaveFilePicker"));
    page.setDefaultTimeout(15_000);
    page.on("pageerror", (e) => broken.push(`${name}: ${e.message}`));
    page.on("response", (r) => {
      if (r.status() >= 500 && !r.url().includes("/connect/")) broken.push(`${name}: ${r.status()} ${new URL(r.url()).pathname}`);
    });
    const cdp = await context.newCDPSession(page);
    await cdp.send("WebAuthn.enable");
    await cdp.send("WebAuthn.addVirtualAuthenticator", { options: AUTHENTICATOR });
    await page.goto(link);
    await page.fill("#display-name", name);
    await page.click("#register-button");
    await page.waitForURL(`${origin}/`, { timeout: 30_000 });
    await page.locator("h1").first().waitFor({ timeout: 30_000 });
    return page;
  };
  const api = (page, method, path, body) =>
    page.evaluate(
      async ([m, p, b]) => {
        const r = await fetch(p, {
          method: m,
          headers: b ? { "content-type": "application/json" } : {},
          body: b ? JSON.stringify(b) : undefined,
        });
        return { status: r.status, body: await r.json().catch(() => null) };
      },
      [method, path, body],
    );
  const go = async (page, place) => {
    await page.evaluate((x) => {
      location.hash = `#/${x}`;
    }, place);
    await page.waitForTimeout(300);
  };
  const main = (page) => page.locator("main");
  const press = (page, name, exact = true) => main(page).getByRole("button", { name, exact }).first().click();
  const field = (page, label) => main(page).getByLabel(label, { exact: true }).first();
  const text = async (page) => flat(await main(page).innerText());
  /** Whether the page comes to say it, within ten seconds; its no-break spaces are read as spaces. */
  const says = async (page, words, within = 10_000) => {
    for (const until = Date.now() + within; Date.now() < until; await page.waitForTimeout(100))
      if (words.test(await text(page))) return true;
    return false;
  };
  const asked = (page) => page.getByRole("alertdialog").or(page.getByRole("dialog"));
  const save = async (page) => {
    const written = page.waitForResponse((r) => r.url().includes("/api/") && ["POST", "PUT"].includes(r.request().method()));
    await press(page, "Gem");
    return (await written).status();
  };
  /** Presses what I dag has for the person about `words`, once it is there: a colleague's work is heard of within a quarter of a minute. */
  const take = async (page, words, button) => {
    await go(page, "i-dag");
    await main(page).locator("li", { hasText: words }).getByRole("button", { name: button }).first().click({ timeout: 25_000 });
  };

  // ── Everyone in ─────────────────────────────────────────────────────────────────────────────────────────────────
  const admin = await enter(it.link, "Anna Admin");
  const org = (await api(admin, "GET", "/api/session")).body.organization.id;
  const p = {};
  for (const [key, name, role] of PEOPLE) {
    const invited = await api(admin, "POST", `/api/organizations/${org}/invitations`, { email: `${key}@nordhavn.test`, role });
    p[key] = await enter(invited.body.link, name, role === "fitter" ? PHONE : {});
  }
  check(true, `eight people are signed in, each in a browser of their own`);

  // ── Sales: priced, sent and won ─────────────────────────────────────────────────────────────────────────────────
  await go(p.sales, "tilbud");
  await press(p.sales, "Nyt tilbud");
  await field(p.sales, "Titel").fill(JOB);
  await field(p.sales, "Projekt").selectOption({ label: "Nyt projektnummer…" });
  await p.sales.keyboard.type("101");
  await p.sales.keyboard.press("Enter");
  await field(p.sales, "Typens navn").fill("Tag");
  await field(p.sales, "Beskrivelse, linje 1 i Tag").fill("Tegl og undertag");
  await field(p.sales, "Mængde, linje 1 i Tag").fill("240");
  await field(p.sales, "Enhedskost, linje 1 i Tag").fill("650");
  await field(p.sales, "Til").fill("Ejerforeningen Strandgade 4\nStrandgade 4\n1401 København K");
  const offer = p.sales.waitForEvent("download");
  await press(p.sales, "Gem og lav tilbud som PDF");
  const file = (await offer).suggestedFilename();
  check(/^tilbud-\d{4}-001-\d{4}-\d{2}-\d{2}\.pdf$/.test(file), "the offer is a PDF named by its number and date", file);
  // 240 × 650 at a DG of 25 %: 156,000 / 0.75.
  check((await text(p.sales)).includes("208.000,00 kr."), "the price is the cost at the DG asked for");
  await main(p.sales)
    .getByRole("button", { name: /^Sendt: / })
    .click();
  await main(p.sales)
    .getByRole("button", { name: /^Vundet: / })
    .click();
  check(await says(p.sales, /er vundet/), "sent and won, a press each");

  // ── Management: approves what was won, from I dag ──────────────────────────────────────────────────────────────────
  // On another page all the while: told by itself, beside I dag in the menu.
  const badge = p.director.locator("#places button").first();
  const told = await p.director
    .waitForFunction(() => /1/.test(document.querySelector("#places button")?.textContent ?? ""), null, { timeout: 30_000 })
    .then(
      () => true,
      () => false,
    );
  check(told, "management is told in the menu that something waits, with nothing pressed", flat(await badge.innerText()));
  await take(p.director, JOB, /godkend/i);
  await press(p.director, "Godkend");
  await asked(p.director).getByRole("button", { name: "Godkend", exact: true }).click();
  check(await says(p.director, /Godkendt .* af Dorthe Dam/), "management finds it in I dag and approves it");

  // ── The project manager: the budget, the payment plan, the crew, the stade ──────────────────────────────────────────
  await take(p.manager, JOB, /Lav budget/);
  await field(p.manager, "Omsætning").waitFor();
  check((await field(p.manager, "Omsætning").inputValue()) === "208.000", "the budget starts from the calculation, priced");
  check((await save(p.manager)) < 300, "the budget is saved");
  // Finance approves it: the project is one from then on.
  await take(p.finance, JOB, /godkend: .*budget/i);
  await press(p.finance, "Godkend");
  await asked(p.finance).getByRole("button", { name: "Godkend", exact: true }).click();
  check(await says(p.finance, /Godkendt .* af Ole Friis/), "finance finds the budget in I dag and approves it");
  await take(p.manager, JOB, /Lav betalingsplan/);
  const soon = (days) => new Date(Date.now() + days * 864e5).toISOString().slice(0, 10);
  await main(p.manager)
    .getByLabel(/^Dato, /)
    .first()
    .waitFor();
  const dates = await main(p.manager)
    .getByLabel(/^Dato, /)
    .all();
  for (const [i, d] of dates.entries()) await d.fill(soon(i * 30));
  check(dates.length >= 3 && (await save(p.manager)) < 300, "the payment plan is made from the budget and saved", `${dates.length} dates`);

  await go(p.manager, "projekter/101/hold");
  for (const name of ["Mads Kjær", "Sara Lind"]) {
    const who = p.manager.getByRole("combobox", { name: /^Montør/ });
    if ((await who.count()) === 0) await press(p.manager, "Sæt på");
    await who.selectOption({ label: name });
    await p.manager.locator("button[type=submit]", { hasText: "Sæt på" }).click();
    await main(p.manager)
      .getByText(new RegExp(`^${name} er sat på projektet`))
      .waitFor();
  }
  await go(p.manager, "projekter/101/stade");
  await press(p.manager, "Opret stade");
  await main(p.manager)
    .getByRole("button", { name: /^Tilføj .* \d{4}$/ })
    .first()
    .click();
  await main(p.manager)
    .getByLabel(/^Hele projektet, .*, procent færdig$/)
    .fill("15");
  check((await save(p.manager)) < 300, "the stade is made, 15 % done, and saved");

  // ── Signed out with something to save ─────────────────────────────────────────────────────────────────────────────
  // The session has run out under a page left open, as over night: the passkey is asked for where they are, and the save goes on.
  {
    const done = main(p.manager).getByLabel(/^Hele projektet, .*, procent færdig$/);
    const out = () => p.manager.context().clearCookies({ name: "__Host-omnie_session" });
    const here = await p.manager.evaluate(() => {
      window.notLoadedAgain = true;
      return location.hash;
    });
    await done.fill("16");
    await out();
    await press(p.manager, "Gem");
    const dialog = asked(p.manager);
    await dialog.waitFor();
    check(/logget ud/.test(await dialog.textContent()), "a save when the session has run out asks for the passkey over the page");
    await dialog.getByRole("button", { name: "Ikke nu" }).click();
    await dialog.waitFor({ state: "detached" });
    check(
      (await done.inputValue()) === "16" && (await says(p.manager, /Du er blevet logget ud/)),
      "not now: nothing is lost, and it says why",
    );
    await press(p.manager, "Gem");
    const sent = p.manager.waitForResponse((r) => r.request().method() === "PUT" && r.status() === 200);
    await dialog.getByRole("button", { name: "Log ind" }).click();
    await sent;
    await dialog.waitFor({ state: "detached" });
    check(
      (await p.manager.evaluate(() => window.notLoadedAgain === true && location.hash)) === here && (await done.inputValue()) === "16",
      "signed in there, what was being saved is saved, on the same page",
    );
    // Written, and the session gone before anything is pressed: told by itself, and asked once.
    await done.fill("15");
    await out();
    await dialog.waitFor({ timeout: 30_000 });
    await dialog.getByRole("button", { name: "Log ind" }).click();
    await dialog.waitFor({ state: "detached" });
    check((await save(p.manager)) === 200, "with something not saved yet, it is asked by itself, and then saved as ever");
  }

  // ── A change order, signed ──────────────────────────────────────────────────────────────────────────────────────
  await go(p.manager, "tillaeg");
  await press(p.manager, "Ny aftaleseddel");
  await main(p.manager)
    .getByRole("combobox", { name: /^Projekt/ })
    .selectOption("101");
  await field(p.manager, "Hvad der er aftalt").fill("Udskiftning af rådne spær, 6 stk.");
  await field(p.manager, "Pris for kunden").fill("36.000");
  check((await save(p.manager)) < 300, "a change order is written and saved");
  await press(p.manager, "Marker som underskrevet");
  await asked(p.manager).getByLabel("Hvordan kunden har skrevet under").fill("Mail fra formanden");
  await asked(p.manager).getByRole("button", { name: "Marker som underskrevet" }).click();
  await asked(p.manager).waitFor({ state: "detached" });
  await go(p.manager, "projekter/101");
  check(await says(p.manager, /\+36 t kr\./), "signed, it is on the project's own page", (await text(p.manager)).slice(0, 400));

  // ── A subcontractor's invoice, held up against the stade ───────────────────────────────────────────────────────────
  await go(p.manager, "underentreprenoerer");
  await main(p.manager)
    .getByRole("button", { name: /Ny underentreprise/ })
    .first()
    .click();
  await field(p.manager, "Projekt").selectOption("101");
  await main(p.manager).getByRole("textbox", { name: "Firma" }).fill("Tagdækker Syd ApS");
  await main(p.manager).getByRole("textbox", { name: "Fag" }).fill("Tagdækning");
  await main(p.manager).getByRole("textbox", { name: "Kontraktsum ekskl. moms" }).fill("120.000");
  await press(p.manager, "Opret");
  await says(p.manager, /Tagdækker Syd ApS/);
  await press(p.manager, "Ny faktura");
  const firm = main(p.manager).getByRole("combobox", { name: "Firma" });
  check(
    /Tagdækker Syd/.test(await firm.evaluate((e) => e.selectedOptions[0]?.text ?? "")),
    "the firm just made is chosen for its first invoice",
  );
  await main(p.manager).getByRole("textbox", { name: "Fakturanummer" }).fill("TS-1001");
  await main(p.manager).getByRole("textbox", { name: "Beløb ekskl. moms" }).fill("30.000");
  await press(p.manager, "Registrér");
  // 15 % of 120,000 is 18,000, less the 10 % held back.
  await take(p.finance, "TS-1001", /^Godkend 16\.200 kr\. af faktura TS-1001/);
  check(
    await says(p.finance, /Faktura TS-1001 .* er godkendt for 16\.200 kr\./),
    "finance approves in I dag what the stade justifies of it, less what is held back: 16.200 of 30.000",
  );

  // ── Finance invoices the first instalment ──────────────────────────────────────────────────────────────────────────
  await go(p.finance, "i-dag");
  await main(p.finance)
    .getByRole("button", { name: /faktureret/i })
    .last()
    .click({ timeout: 25_000 });
  await main(p.finance)
    .getByLabel(/^Fakturanummer/)
    .first()
    .fill("5001");
  await main(p.finance)
    .getByRole("button", { name: /^Markér som faktureret/ })
    .click();
  await go(p.finance, "projekter/101/betaling");
  check(await says(p.finance, /5001/), "the first instalment is invoiced, with its number", (await text(p.finance)).slice(0, 500));

  // ── The fitters, on a phone ─────────────────────────────────────────────────────────────────────────────────────────
  const hours = p.fitter.getByLabel(`Timer på 101 ${JOB}`);
  const heard = await hours.waitFor({ timeout: 25_000 }).then(
    () => true,
    () => false,
  );
  check(heard, "a fitter put on the job has it on their phone, with nothing pressed");
  if (!heard) await p.fitter.reload();
  await hours.fill("7,5");
  await press(p.fitter, "Gem");
  await p.fitter.waitForTimeout(800);
  await p.fitter.reload();
  await hours.waitFor();
  check((await hours.inputValue()) === "7,5", "their hours are kept");
  await p.other
    .getByLabel(`Timer på 101 ${JOB}`)
    .waitFor({ timeout: 25_000 })
    .catch(() => p.other.reload());
  await p.other.getByLabel(`Timer på 101 ${JOB}`).fill("8");
  // Put away with the hours just typed, and nothing pressed: as a locked phone leaves the page.
  const shown = (state) =>
    p.other.evaluate((to) => {
      Object.defineProperty(document, "visibilityState", { value: to, configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
    }, state);
  const kept = p.other.waitForResponse((r) => r.url().includes("/api/records/timesheet") && r.request().method() === "POST");
  await shown("hidden");
  check((await kept).status() < 300, "hours typed are saved as the phone is put away");
  await shown("visible");
  await go(p.manager, "timer");
  // A colleague's work: heard of within a quarter of a minute.
  check(await says(p.manager, /Mads Kjær.*7,5/, 25_000), "the project manager sees them in Timer", (await text(p.manager)).slice(0, 600));

  // ── Two people save the same payment plan at once ─────────────────────────────────────────────────────────────────────
  const plan = (await api(p.manager, "GET", "/api/records/payment-plan")).body.records[0].id;
  for (const who of [p.manager, p.finance]) {
    await go(who, `betalingsplaner/${plan}`);
    await main(who)
      .getByRole("textbox", { name: /^Rate, / })
      .first()
      .waitFor();
  }
  const second = (who) =>
    main(who)
      .getByRole("textbox", { name: /^Rate, / })
      .nth(1);
  await second(p.manager).fill("Opstart på plads");
  await second(p.finance).fill("Opstart, betales kontant");
  check((await save(p.manager)) < 300, "the first of two saves the plan");
  check((await save(p.finance)) === 409, "the second is told, and nothing is overwritten");
  check(await says(p.finance, /Line Brandt gemte version/), "with whose version it is", (await text(p.finance)).slice(0, 400));
  await press(p.finance, "Gem min som den nyeste");
  check(await says(p.finance, /Version \d+ · [^·]+ · Ole Friis/), "and theirs can be saved as the newest, a press away");

  // ── The month is closed ────────────────────────────────────────────────────────────────────────────────────────────
  await go(p.finance, "projekter");
  await press(p.finance, "Afslut måned");
  await asked(p.finance)
    .getByRole("button", { name: /^Afslut / })
    .click();
  check(await says(p.finance, /Afslutningen af .+ er gemt\./), "finance closes a month");

  // ── The auditor: reads everything, writes nothing ────────────────────────────────────────────────────────────────────
  await p.auditor.reload();
  await p.auditor.locator("h1").first().waitFor();
  const wrote = [];
  for (const place of ["tilbud", "kalkulationer", "budgetter", "betalingsplaner", "stade", "tillaeg", "underentreprenoerer", "timer"]) {
    await go(p.auditor, place);
    await p.auditor.waitForTimeout(700);
    const buttons = await main(p.auditor)
      .getByRole("button")
      .evaluateAll((l) => l.map((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim()));
    for (const b of buttons) if (/^(Ny|Nyt|Lav|Gem|Godkend|Slet|Hold|Registrér|Fjern|Sæt på)\b/.test(b)) wrote.push(`${place}: ${b}`);
  }
  check(wrote.length === 0, "no page offers the auditor anything to write", wrote.join(" | "));
  const refused = await api(p.auditor, "POST", "/api/records/budget", { title: "x", project: "101", body: {}, note: null });
  check(refused.status === 403, "and the portal refuses it if asked", String(refused.status));
  await go(p.auditor, "historik");
  check(await says(p.auditor, /Ole Friis/), "Historik says who did what", (await text(p.auditor)).slice(0, 300));
  const fitters = await api(p.fitter, "GET", "/api/records/budget");
  check(fitters.status === 403, "a fitter can't read a budget", String(fitters.status));

  // ── Every page opens at once, for each role ───────────────────────────────────────────────────────────────────────────
  const slow = [];
  for (const who of ["director", "manager", "sales"]) {
    for (const place of PLACES) {
      const from = Date.now();
      await p[who].evaluate((x) => {
        location.hash = `#/${x}`;
      }, place);
      await p[who].waitForFunction(() => document.querySelector("main h1") && !document.querySelector("main [aria-busy=true]"), null, {
        timeout: 10_000,
      });
      const took = Date.now() - from;
      if (took > 1500) slow.push(`${who} ${place} ${took} ms`);
    }
  }
  check(slow.length === 0, `${PLACES.length} pages for three roles, each there within 1.5 s`, slow.join(" | "));

  // ── Suspended while signed in, and let back ─────────────────────────────────────────────────────────────────────────────
  await go(admin, "indstillinger");
  const more = admin.getByRole("button", { name: "Mere om Mette Krogh" });
  await more.click();
  await admin.getByRole("menuitem", { name: "Suspendér" }).click();
  await asked(admin).getByRole("button", { name: "Suspendér" }).click();
  await admin.getByText("Suspenderet").first().waitFor();
  check((await api(p.sales, "GET", "/api/records/calculation")).status === 401, "someone suspended is shut out at once");
  await go(p.sales, "kalkulationer");
  const out = await p.sales.waitForSelector("#signin-button", { timeout: 20_000 }).then(
    () => true,
    () => false,
  );
  check(out, "and is at the sign-in page");
  await more.click();
  await admin.getByRole("menuitem", { name: "Ophæv suspendering" }).click();
  await admin.getByText("Suspenderet").first().waitFor({ state: "detached" });
  await p.sales.click("#signin-button");
  await p.sales.locator("#root h1").first().waitFor({ timeout: 20_000 });
  check(true, "let back, they sign in with the same passkey");

  check(broken.length === 0, "nothing broke in anyone's browser on the way", broken.join(" | "));
} catch (e) {
  failed++;
  console.log(`FAIL  it stopped: ${e.stack}`);
  for (const c of browser?.contexts() ?? [])
    for (const g of c.pages())
      console.log(
        "   at",
        g.url(),
        flat(
          await g
            .locator("main")
            .innerText()
            .catch(() => ""),
        ).slice(0, 300),
      );
} finally {
  await browser?.close();
  stop();
}
console.log(failed === 0 ? "\nall passed" : `\n${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
