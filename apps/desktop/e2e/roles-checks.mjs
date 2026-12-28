// The demo seen as each of its eight people, one for every role (lib/demo-people.ts), in the demo build (`vite --mode demo`): what
// the menu offers each, where each starts, that nothing they come to asks for what their role may not, and a place that
// isn't theirs saying so; Historik; Brugere, as the administrator; on a phone too, in English, and axe-core's WCAG 2.2 A and AA rules,
// light and dark. Invented data only. Not part of run.mjs (the desktop's dev server has no records):
//
//   bunx vite --mode demo --port 4810 --strictPort     (in apps/desktop)
//   node apps/desktop/e2e/roles-checks.mjs http://127.0.0.1:4810/
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { answered, launch } from "./browser.mjs";
import { seeAs } from "./menu.mjs";

const axe = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const url = process.argv[2] ?? "http://127.0.0.1:4810/";
const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];
const flat = (s) => s.replace(/\s+/g, " ").trim();
const open = async (options = {}) => {
  const pg = await browser.newPage({ viewport: { width: 1280, height: 900 }, ...options });
  pg.on("pageerror", (e) => errors.push(String(e)));
  await pg.goto(url);
  await pg.locator(".demo-as").waitFor({ timeout: 30_000 });
  return pg;
};
const goTo = async (pg, at) => {
  await pg.evaluate((to) => {
    location.hash = `#/${to}`;
  }, at);
  await pg.waitForTimeout(400);
};
const heading = async (pg) => flat(await pg.locator("main h1").first().innerText());
const audit = async (pg) => {
  await pg.evaluate(axe);
  return pg.evaluate(async () => {
    const r = await window.axe.run(document.querySelector("main") ?? document.body, {
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] },
    });
    return r.violations.map((v) => `${v.id}: ${v.nodes[0]?.target.join(" ")}`);
  });
};
/** The other theme, once its colours have faded over. */
const theme = async (pg, to) => {
  await pg.evaluate((x) => document.documentElement.setAttribute("data-theme", x), to);
  await pg.waitForTimeout(400);
};

// ── Each of the office's seven, on a computer ───────────────────────────────────────────────────────────────────────
const OFFICE = ["Tilbud", "Kalkulationer", "Budgetter", "Betalingsplaner", "Stade", "Underentreprenører", "Regneark"];
// I dag is for the four office roles, who have something to do there: the others start at Projekter.
const PEOPLE = [
  { id: "demo", first: "Dorthe", role: "Ledelse", has: [...OFFICE, "I dag", "Bemanding", "Timer", "Historik"], not: ["Brugere"] },
  { id: "demo-ole", first: "Ole", role: "Økonomi", has: [...OFFICE, "I dag", "Bemanding", "Timer", "Historik"], not: ["Brugere"] },
  { id: "demo-line", first: "Line", role: "Projektleder", has: [...OFFICE, "I dag", "Bemanding", "Timer"], not: ["Historik", "Brugere"] },
  { id: "demo-mette", first: "Mette", role: "Salg", has: [...OFFICE, "I dag", "Bemanding"], not: ["Timer", "Historik", "Brugere"] },
  {
    id: "demo-rikke",
    first: "Rikke",
    role: "Revisor",
    has: [...OFFICE, "Projekter", "Timer", "Historik"],
    not: ["I dag", "Bemanding", "Brugere"],
    starts: "Projekter",
  },
  {
    id: "demo-anna",
    first: "Anna",
    role: "Administrator",
    has: [...OFFICE, "Projekter", "Historik", "Brugere"],
    not: ["I dag", "Timer", "Bemanding"],
    starts: "Projekter",
  },
  {
    id: "demo-ivan",
    first: "Ivan",
    role: "Integrationsadministrator",
    has: ["Projekter", "Datakilder"],
    not: [...OFFICE, "I dag", "Bemanding", "Timer", "Historik", "Brugere"],
    starts: "Projekter",
  },
];
/** Every place of the menu with an address, by its name there. */
const ADDRESS = {
  "I dag": "i-dag",
  Projekter: "projekter",
  Tidslinje: "tidslinje",
  Nøgletal: "noegletal",
  "Fejl i Budgetark": "fejl-i-budgetark",
  Bemanding: "bemanding",
  Tillæg: "tillaeg",
  Regneark: "regneark",
  Tilbud: "tilbud",
  Kalkulationer: "kalkulationer",
  Budgetter: "budgetter",
  Betalingsplaner: "betalingsplaner",
  Stade: "stade",
  Timer: "timer",
  Underentreprenører: "underentreprenoerer",
  Historik: "historik",
  Datakilder: "datakilder",
};
{
  const pg = await open();
  for (const person of PEOPLE) {
    await seeAs(pg, person.id);
    await pg.waitForTimeout(500);
    const side = pg.locator("aside");
    const signedIn = flat(await side.locator(".signed-in").innerText()).replace(/^, /, "");
    check(
      `${person.role}: the menu says who is signed in, and as what`,
      signedIn === `${person.first} · ${person.role}` && (await pg.locator(".demo-as").inputValue()) === person.id,
      signedIn,
    );
    const offered = (await side.locator("nav button").allInnerTexts()).map((x) => flat(x).replace(/ \d+$/, ""));
    const missing = person.has.filter((p) => !offered.includes(p));
    const extra = person.not.filter((p) => offered.includes(p));
    check(
      `${person.role}: the menu has the places of the role, and none that aren't`,
      missing.length === 0 && extra.length === 0,
      `missing ${missing.join()}, extra ${extra.join()}`,
    );
    const starts = person.starts ?? "I dag";
    check(`${person.role}: starts at ${starts}`, (await heading(pg)) === starts, await heading(pg));
    // Every place they have opens without being refused anything; every other says it isn't theirs, and asks nothing.
    const wrong = [];
    for (const [name, at] of Object.entries(ADDRESS)) {
      await goTo(pg, at);
      const main = flat(await pg.locator("main").innerText());
      const denied = main.includes("Din rolle har ikke adgang til");
      if (person.not.includes(name) ? !denied : denied) wrong.push(`${name}: ${denied ? "refused" : "open"}`);
      if (/Din rolle kan ikke|Det må din rolle ikke|kunne ikke hentes/.test(main)) wrong.push(`${name}: an error`);
      if (person.not.includes(name) && !/Kun for |ser dem|ser den/.test(main)) wrong.push(`${name}: doesn't say whose it is`);
    }
    check(`${person.role}: every place they have opens, every other says whose it is`, wrong.length === 0, wrong.join("; "));
  }
  // By the keyboard: the choice keeps it, so the arrows go on.
  await pg.locator(".demo-as").focus();
  await seeAs(pg, "demo-ole");
  await pg.waitForTimeout(500);
  check(
    "choosing another person leaves the keyboard on the choice",
    await pg.evaluate(() => document.activeElement?.matches(".demo-as") ?? false),
  );
  await goTo(pg, "budgetter");
  await seeAs(pg, "demo-ivan");
  await goTo(pg, "budgetter");
  check("axe: a place that isn't theirs", (await audit(pg)).length === 0, (await audit(pg)).join("; "));
  await pg.close();
}

// ── Historik ────────────────────────────────────────────────────────────────────────────────────────────────────────
{
  const pg = await open();
  await goTo(pg, "historik");
  await pg.locator(".history-line").first().waitFor({ timeout: 15_000 });
  const lines = () => pg.locator(".history-line").count();
  const all = await lines();
  await pg.getByRole("button", { name: "Godkendt", exact: true }).click();
  const approved = await pg.locator(".history-line").allInnerTexts();
  check(
    "Godkendt leaves the approvals alone",
    approved.length > 0 && approved.length < all && approved.every((x) => flat(x).includes("· Godkendt")),
    `${approved.length} of ${all}`,
  );
  await pg.getByRole("button", { name: "Alt", exact: true }).click();
  await pg.getByLabel("Hvem", { exact: true }).selectOption({ label: "Mette Krogh" });
  const hers = await pg.locator(".history-line").allInnerTexts();
  check("one person's alone", hers.length > 0 && hers.length < all && hers.every((x) => x.includes("Mette Krogh")), `${hers.length}`);
  await pg.getByLabel("Søg", { exact: true }).fill("findes slet ikke");
  check("a search that finds nothing says so", (await pg.getByText("Intet passer.").count()) === 1 && (await lines()) === 0);
  await pg.getByLabel("Søg", { exact: true }).fill("");
  await pg.getByLabel("Hvem", { exact: true }).selectOption({ label: "Alle" });
  check("and cleared, all of it is back", (await lines()) === all);
  for (const to of ["light", "dark"]) {
    await theme(pg, to);
    check(`axe: Historik, ${to}`, (await audit(pg)).length === 0, (await audit(pg)).join("; "));
  }
  await theme(pg, "light");
  const first = pg.locator(".history-line button").first();
  await first.click();
  await pg.waitForTimeout(600);
  check(
    "a line leads to its record",
    !(await pg.evaluate(() => location.hash)).includes("historik"),
    await pg.evaluate(() => location.hash),
  );
  await pg.goBack();
  await pg.locator(".history-line").first().waitFor({ timeout: 15_000 });
  check("and back is Historik again", (await heading(pg)) === "Historik");
  await pg.close();
}

// ── Brugere, as the administrator ───────────────────────────────────────────────────────────────────────────────────
{
  const pg = await open();
  const said = () => pg.locator(".portal-people [role=status]").innerText();
  await seeAs(pg, "demo-anna");
  await pg.locator("aside").getByRole("button", { name: "Brugere", exact: true }).click();
  await pg.locator(".member").first().waitFor({ timeout: 15_000 });
  check("Brugere has the demo's people", (await pg.locator(".member").count()) === 9, `${await pg.locator(".member").count()}`);
  const says = () => pg.locator(".role-says").innerText();
  const before = await says();
  await pg.getByLabel("Rolle", { exact: true }).click();
  await pg.getByRole("option", { name: "Montør", exact: true }).click();
  await pg.waitForTimeout(200);
  check("the role chosen says what it may", before !== (await says()) && (await says()).includes("Ser kun de projekter"), await says());
  // Several at once, as they come out of a mail or a column in Excel.
  const field = pg.getByLabel("E-mailadresse");
  await field.focus();
  await pg.evaluate(() => {
    const data = new DataTransfer();
    data.setData("text", "ida@eksempel.example\nbo@eksempel.example; carl@eksempel.example");
    document.activeElement?.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  });
  check(
    "a pasted column of addresses comes apart",
    (await field.inputValue()).replaceAll(" ", "") === "ida@eksempel.example,bo@eksempel.example,carl@eksempel.example",
    await field.inputValue(),
  );
  await pg.getByRole("button", { name: "Send invitation", exact: true }).click();
  await pg.getByText("3 invitationer er sendt.", { exact: false }).waitFor({ timeout: 10_000 });
  await pg.waitForTimeout(200);
  check(
    "three are invited in one press, and wait on the list as fitters",
    (await pg.locator(".pending").filter({ hasText: "eksempel.example" }).filter({ hasText: "Montør" }).count()) === 3 &&
      (await field.inputValue()) === "",
  );
  const choose = async (name, what, asks = true) => {
    await pg.getByRole("button", { name: `Mere om ${name}`, exact: true }).click();
    await pg.getByRole("menuitem", { name: what }).click();
    if (asks) await answered(pg, true);
    await pg.waitForTimeout(400);
  };
  await choose("Mette Krogh", "Suspendér");
  const row = pg.locator(".member").filter({ hasText: "Mette Krogh" });
  check("a member suspended is said to be", (await row.innerText()).includes("Suspenderet"), await said());
  await choose("Mette Krogh", "Ophæv suspendering", false);
  check("and lifted, not", !(await row.innerText()).includes("Suspenderet"), await said());
  await choose("Karen Holm", /^Fjern Karen Holm/);
  check(
    "one of two administrators can't be removed, and the page says why",
    (await said()).includes("mindst to administratorer") && (await pg.locator(".member").filter({ hasText: "Karen Holm" }).count()) === 1,
    await said(),
  );
  for (const to of ["light", "dark"]) {
    await theme(pg, to);
    check(`axe: Brugere, ${to}`, (await audit(pg)).length === 0, (await audit(pg)).join("; "));
  }
  await pg.close();
}

// ── On a phone, and in English ──────────────────────────────────────────────────────────────────────────────────────
{
  const pg = await open({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const fits = () => pg.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
  const wide = [];
  for (const id of ["demo", "demo-mette", "demo-rikke", "demo-anna", "demo-ivan", "demo-fitter"]) {
    await seeAs(pg, id);
    await pg.waitForTimeout(500);
    if (!(await fits())) wide.push(id);
  }
  check("on a phone, no one's first page is wider than the screen", wide.length === 0, wide.join());
  check(
    "a fitter's projects have their whole names",
    await pg
      .locator(".day-card .row .font-medium")
      .evaluateAll((es) => es.length > 0 && es.every((e) => e.scrollHeight <= e.clientHeight + 1)),
  );
  await seeAs(pg, "demo");
  await goTo(pg, "historik");
  await pg.locator(".history-line").first().waitFor({ timeout: 15_000 });
  check("Historik fits a phone", await fits());
  check("axe: Historik on a phone", (await audit(pg)).length === 0, (await audit(pg)).join("; "));
  await seeAs(pg, "demo-anna");
  await goTo(pg, "indstillinger");
  await pg.getByRole("button", { name: "Brugere" }).first().click();
  await pg.locator(".member").first().waitFor({ timeout: 15_000 });
  check("Brugere fits a phone", await fits());
  await pg.close();
  const en = await open();
  await en.locator("aside").getByRole("button", { name: "EN", exact: true }).click();
  await seeAs(en, "demo-ole");
  await en.waitForTimeout(400);
  check(
    "in English, the roles are English",
    flat(await en.locator("aside .signed-in").innerText()).includes("Ole · Finance"),
    await en.locator("aside .signed-in").innerText(),
  );
  await goTo(en, "historik");
  await en.locator(".history-line").first().waitFor({ timeout: 15_000 });
  // A note is the person's own words, in the language they were written in.
  check(
    "and Historik is History",
    (await heading(en)) === "History" && !/· (Oprettet|Godkendt|Ændret)/.test(await en.locator("main").innerText()),
  );
  await en.close();
}

check("no page errors", errors.length === 0, errors.join(" | "));
await browser.close();
console.log(results.join("\n"));
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
