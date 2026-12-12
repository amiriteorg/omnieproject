// Setting Omnie Connect up with a code in Indstillinger (in Kilder until DESK-057), against a fake backend: offered where Connect isn't set up yet, the
// code hidden as it is typed, checked first with where it points shown (host and organization, never the key), set
// up only once the person says so, settings already there replaced only through their own button, cancel emptying
// the field, and a code that isn't one said in words. Invented codes only; nothing is sent anywhere.
import { launch } from "./browser.mjs";
import { ai, p, settings } from "./tl-data.mjs";

const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];
const CODE = "omnie-connect-1.invented-code-for-the-checks";

async function page({ configured = false, lang = "da" } = {}) {
  const pg = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  pg.on("pageerror", (e) => errors.push(String(e)));
  const before = { data: structuredClone(p), settings: structuredClone(settings) };
  before.data.liveProblem = "not-configured";
  before.data.connections = [];
  before.settings.liveProblem = "not-configured";
  await pg.addInitScript(
    ([pf, st, notYet, a, language, isSet]) => {
      localStorage.setItem("omnie.lang", language);
      localStorage.setItem("omnie.place", "settings");
      window.__calls = [];
      let present = isSet;
      const valid = (code) => {
        if (!code.startsWith("omnie-connect-1.")) throw "setup-code-invalid";
      };
      const answers = {
        // Until it is set up, Connect isn't configured; afterwards it is.
        portfolio: () => (present ? pf : notYet.data),
        settings: () => (present ? st : notYet.settings),
        ai_settings: () => a,
        // As setup.rs answers: where a code points, writing nothing; then a write, refused over settings already
        // there unless replacing.
        connect_setup_check: ({ code }) => {
          window.__calls.push({ cmd: "check", code });
          valid(code);
          return {
            host: "e-conomic.omnie.dk",
            organizationId: "00000000-0000-4000-8000-000000000001",
            organizationName: "Eksempel ApS",
            replaces: present,
          };
        },
        connect_setup: ({ code, replace }) => {
          window.__calls.push({ cmd: "setup", code, replace });
          valid(code);
          if (present && !replace) throw "setup-exists";
          present = true;
          return null;
        },
      };
      window.__TAURI_INTERNALS__ = { invoke: async (cmd, args) => (answers[cmd] ? answers[cmd](args) : null), transformCallback: () => 0 };
    },
    [p, settings, before, ai, lang, configured],
  );
  await pg.goto(process.argv[2]);
  await pg.getByRole("heading", { name: lang === "da" ? "Indstillinger" : "Settings", level: 1 }).waitFor();
  return pg;
}
const calls = (pg) => pg.evaluate(() => window.__calls);

{
  const pg = await page();
  const form = pg.locator("form.setup-code");
  check("where Connect isn't set up, the code is offered in the Connect section", (await form.count()) === 1);
  // The first run's word points at the code, here, not at files to place by hand (QA, 2026-12-08).
  const first = await pg.locator(".banner.warning").first().innerText();
  check(
    "not set up, the banner says to set it up with a code under Indstillinger",
    first.includes("Sæt det op med den kode, du har fået, under Indstillinger") && !first.includes("connect.json"),
    first,
  );
  const field = form.getByLabel("Opsætningskode");
  check("the code is hidden as it is typed", (await field.getAttribute("type")) === "password");
  const tjek = form.getByRole("button", { name: "Tjek koden" });
  check("nothing to check until something is pasted", await tjek.isDisabled());
  await field.fill("not a code");
  await tjek.click();
  await form.locator(".banner.critical").waitFor();
  check(
    "a code that isn't one is said in words",
    (await form.locator(".banner.critical").innerText()).startsWith("Det er ikke en opsætningskode til Omnie Connect"),
  );
  await field.fill(CODE);
  await tjek.click();
  const confirm = form.locator(".setup-confirm");
  await confirm.waitFor();
  const said = await confirm.innerText();
  check(
    "checked, it says where the code points before anything is written",
    said.includes("e-conomic.omnie.dk") && said.includes("Eksempel ApS") && (await calls(pg)).every((c) => c.cmd === "check"),
    said,
  );
  check("a code that replaces nothing doesn't say it does", !said.includes("erstatter"));
  await confirm.getByRole("button", { name: "Sæt op" }).click();
  const card = pg.getByRole("region", { name: "Omnie Connect", exact: true });
  await card.locator(".banner.ok").waitFor();
  const sent = (await calls(pg)).filter((c) => c.cmd === "setup");
  check(
    "set up once, not replacing anything",
    sent.length === 1 && sent[0].code === CODE && sent[0].replace === false,
    JSON.stringify(sent),
  );
  check(
    "set up, the form closes and the card says so",
    (await card.locator(".banner.ok").innerText()) === "Omnie Connect er sat op." && !(await pg.locator("form.setup-code").isVisible()),
  );
  await pg.close();
}

{
  const pg = await page({ configured: true });
  check("set up already, the code waits behind its own button", (await pg.locator("form.setup-code").isVisible()) === false);
  await pg.getByText("Sæt op med en ny kode…").click();
  const form = pg.locator("form.setup-code");
  const field = form.getByLabel("Opsætningskode");
  await field.fill(CODE);
  await form.getByRole("button", { name: "Tjek koden" }).click();
  const confirm = form.locator(".setup-confirm");
  await confirm.waitFor();
  check("a code that replaces the setup says so", (await confirm.innerText()).includes("Den erstatter opsætningen på denne computer nu."));
  await confirm.getByRole("button", { name: "Annullér" }).click();
  check(
    "cancelled, the field is emptied and nothing is written",
    (await field.inputValue()) === "" && (await calls(pg)).every((c) => c.cmd === "check"),
  );
  await field.fill(CODE);
  await form.getByRole("button", { name: "Tjek koden" }).click();
  await confirm.getByRole("button", { name: "Erstat" }).click();
  await pg.locator(".banner.ok").waitFor();
  const sent = (await calls(pg)).filter((c) => c.cmd === "setup");
  check("…and replaced only through its own button", sent.length === 1 && sent[0].replace === true, JSON.stringify(sent));
  // Replaced, the setup folds away, emptied, and the word that it is set up goes after a while (QA, 2026-12-08).
  const again = pg.locator("details.more", { has: pg.getByText("Sæt op med en ny kode…") });
  check(
    "replaced, the setup folds away with its field emptied",
    (await again.evaluate((d) => d.open)) === false && (await field.inputValue()) === "",
  );
  await pg.locator(".banner.ok").waitFor({ state: "detached", timeout: 10_000 });
  check("and the word that it is set up goes", (await pg.locator(".banner.ok").count()) === 0);
  await pg.close();
}

{
  const pg = await page({ lang: "en" });
  check("in English", (await pg.locator("form.setup-code").getByRole("button", { name: "Check the code" }).count()) === 1);
  await pg.close();
}

check("no page errors", errors.length === 0, errors.join(" | "));
console.log(results.join("\n"));
await browser.close();
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
