// Indstillinger (DESK-057) against invented data: one page in five sections, reached by ⌘, as well as the sidebar.
// Generelt sets the language and the theme, remembered as the sidebar's; Omnie Connect waits for the list before it
// offers to connect; AI keeps the providers, their keys, the consents and the agents' setup (from Datakilder's Avanceret,
// which it replaces), with Cancel and Escape on a new provider and a question before one is removed; Om Omnie says the
// version and where things are kept. Invented data only; nothing is sent anywhere.
import { launch } from "./browser.mjs";
import { ai, p, settings } from "./tl-data.mjs";

const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];
const focused = (pg) => pg.evaluate(() => `${document.activeElement?.tagName}:${document.activeElement?.textContent?.trim()}`);

async function page({
  lang = "da",
  aiData = ai,
  settingsData = settings,
  context = null,
  slowPortfolio = false,
  failedRead = false,
  place = "settings",
  keptAfterSave = null,
} = {}) {
  const ctx = context ?? (await browser.newContext({ viewport: { width: 1280, height: 820 } }));
  const pg = await ctx.newPage();
  pg.on("pageerror", (e) => errors.push(String(e)));
  await pg.addInitScript(
    ([pf, s, a, language, slow, failed, at, keptAfter]) => {
      if (!localStorage.getItem("omnie.lang")) localStorage.setItem("omnie.lang", language);
      if (at) localStorage.setItem("omnie.place", at);
      let current = a;
      window.__saved = 0;
      window.__calls = [];
      const answers = {
        // Held back while `slow`, as a read of e-conomic that takes its time.
        portfolio: () => {
          // Or one that fails outright, as a folder that can't be read.
          if (failed) throw "unexpected";
          return slow ? new Promise(() => {}) : pf;
        },
        // As Rust answers once a save has moved settings that couldn't be read aside (`keptAfterSave`).
        settings: () => (keptAfter && window.__saved + window.__calls.length > 0 ? { ...s, unreadableSettings: { keptAs: keptAfter } } : s),
        ai_settings: () => current,
        // As Rust answers: the settings with the change in them.
        ai_save_provider: ({ input }) => {
          window.__saved++;
          current = {
            ...current,
            providers: [...current.providers, { ...input, id: `n${window.__saved}`, location: "internet", consented: false }],
          };
          return current;
        },
        ai_remove_provider: ({ id }) => {
          window.__calls.push({ cmd: "remove", id });
          current = { ...current, providers: current.providers.filter((x) => x.id !== id) };
          return current;
        },
        ai_set_consent: ({ target, given }) => {
          window.__calls.push({ cmd: "consent", target, given });
          current =
            target.recipient === "mcp"
              ? { ...current, mcpConsented: given }
              : { ...current, providers: current.providers.map((x) => (x.id === target.id ? { ...x, consented: given } : x)) };
          return current;
        },
      };
      window.__TAURI_INTERNALS__ = { invoke: async (cmd, args) => (answers[cmd] ? answers[cmd](args) : null), transformCallback: () => 0 };
    },
    [p, settingsData, aiData, lang, slowPortfolio, failedRead, place, keptAfterSave],
  );
  await pg.goto(process.argv[2]);
  return { pg, ctx };
}
const section = (pg, name) => pg.getByRole("region", { name, exact: true });

{
  const { pg, ctx } = await page({ place: "projects" });
  await pg.getByRole("heading", { name: "Projekter", level: 1 }).waitFor();
  await pg.keyboard.press("Meta+Comma");
  await pg.getByRole("heading", { name: "Indstillinger", level: 1 }).waitFor();
  check("⌘, opens Indstillinger, the keyboard on its heading", (await focused(pg)) === "H1:Indstillinger", await focused(pg));
  const headings = await pg.locator("main h2").allInnerTexts();
  check("one page, five sections", headings.join(" | ") === "Generelt | e-conomic | Budgetark | AI | Om Omnie", headings.join(" | "));
  const nav = pg.getByRole("navigation", { name: "Afsnit" });
  await nav.getByRole("button", { name: "Om Omnie" }).click();
  await pg.waitForTimeout(600);
  check(
    "the section list goes to a section, the keyboard on its heading, and says which",
    (await focused(pg)) === "H2:Om Omnie" &&
      (await nav.getByRole("button", { name: "Om Omnie" }).getAttribute("aria-current")) === "location",
    await focused(pg),
  );
  const about = await section(pg, "Om Omnie").innerText();
  check(
    "Om Omnie says the version and where things are kept",
    /Omnie Project \d+\.\d+\.\d+/.test(about) &&
      about.includes("/Users/eksempel/.config/omnieproject") &&
      about.includes("Kun på denne computer. Aldrig til AI."),
    about.replaceAll("\n", " | "),
  );
  // The audit of 2026-12-21 (shell 7): every row had a sentence under it, most restating its name. What restated is gone;
  // what promises (where it is kept) stays, with the rest of what is kept (28 December 2026).
  const general = await section(pg, "Generelt").innerText();
  check(
    "no subtitle under Indstillinger, Generelt says nothing its controls do, and Om Omnie where language and theme are kept",
    (await pg.locator(".view-head .subtitle").count()) === 0 &&
      about.includes("sprog og tema gemmes i appens indstillinger på denne computer") &&
      !general.includes("Dansk eller engelsk") &&
      !general.includes("Lys som udgangspunkt"),
    general.replaceAll("\n", " | "),
  );
  // Generelt: the language and the theme, as the sidebar's. The audit of 2026-12-21 (shell 10): they were lists to open
  // here and segments there; now both are segments, both choices in sight and one press.
  const segments = (pg, area, name) =>
    section(pg, area)
      .getByRole("group", { name })
      .getByRole("button")
      .evaluateAll((bs) => bs.map((b) => `${b.textContent.trim()}:${b.getAttribute("aria-pressed")}`));
  // Tolerant, so a build without the segments says FAIL below rather than stopping here.
  const choose = (pg, area, group, name) =>
    section(pg, area)
      .getByRole("group", { name: group })
      .getByRole("button", { name, exact: true })
      .click({ timeout: 2000 })
      .then(
        () => true,
        () => false,
      );
  const heading = (pg, name) =>
    pg
      .getByRole("heading", { name, level: 1 })
      .waitFor({ timeout: 5000 })
      .catch(() => {});
  const language = await segments(pg, "Generelt", "Sprog");
  const look = await segments(pg, "Generelt", "Udseende");
  check(
    "Sprog and Udseende are the sidebar's segments: both choices in sight, the chosen one pressed, no list to open",
    (await section(pg, "Generelt").getByRole("combobox").count()) === 0 &&
      language.join() === "Dansk:true,English:false" &&
      look.length === 2 &&
      look[0].startsWith("Mørk:") &&
      look[1].startsWith("Lys:") &&
      look.filter((l) => l.endsWith(":true")).length === 1,
    `${language.join()} | ${look.join()}`,
  );
  // English is a chunk loaded when it is chosen (desktop-lang.ts): the page changes language in place, with no reload.
  await pg.evaluate(() => {
    window.__sameDocument = true;
  });
  await choose(pg, "Generelt", "Sprog", "English");
  await heading(pg, "Settings");
  check(
    "choosing English at run time shows English strings without a reload, and remembers it",
    (await pg.evaluate(() => window.__sameDocument === true && localStorage.getItem("omnie.lang") === "en")) &&
      (await pg.getByRole("navigation", { name: "Sections" }).count()) === 1,
  );
  check(
    "the language is set here with one press, and the sidebar agrees",
    (await pg.locator("html").getAttribute("lang")) === "en" &&
      (await segments(pg, "General", "Language")).join() === "Dansk:false,English:true" &&
      (await pg.locator("aside").getByRole("button", { name: "EN", exact: true }).getAttribute("aria-pressed")) === "true",
  );
  await choose(pg, "General", "Language", "Dansk");
  await heading(pg, "Indstillinger");
  check(
    "and back to Danish the same way",
    (await pg.evaluate(() => window.__sameDocument === true)) && (await pg.locator("html").getAttribute("lang")) === "da",
  );
  await choose(pg, "Generelt", "Sprog", "English");
  await heading(pg, "Settings");
  await choose(pg, "General", "Appearance", "Dark");
  await pg.waitForTimeout(100);
  check(
    "the theme too, with one press, remembered as the sidebar remembers it",
    (await pg.locator("html").getAttribute("data-theme")) === "dark" &&
      (await segments(pg, "General", "Appearance")).join() === "Dark:true,Light:false" &&
      (await pg.locator("aside").getByRole("button", { name: "Dark", exact: true }).getAttribute("aria-pressed")) === "true" &&
      (await pg.evaluate(() => localStorage.getItem("omnie.theme.chosen"))) === "dark",
  );
  await pg.close();
  const again = await page({ context: ctx, place: null });
  await heading(again.pg, "Settings");
  check(
    "reopened, it opens where it was left, in the language and theme chosen",
    (await again.pg.getByRole("heading", { name: "Settings", level: 1 }).count()) === 1 &&
      (await again.pg.locator("html").getAttribute("data-theme")) === "dark",
  );
  await ctx.close();
}

{
  // AI: what may leave said first, the providers, a new one behind its button.
  const { pg, ctx } = await page();
  await pg.getByRole("heading", { name: "Indstillinger", level: 1 }).waitFor();
  const ais = section(pg, "AI");
  const status = await ais.locator(".advanced-status").innerText();
  check("it says who has consent", status === "AI-udbydere: 2, med samtykke: 1. Agenter får intet.", status);
  check("the form for a new provider waits behind its button", (await pg.locator("form.add-provider").count()) === 0);
  const open = ais.getByRole("button", { name: "Tilføj en udbyder…" });
  await open.focus();
  await pg.keyboard.press("Enter");
  check(
    "which opens it, with the focus on its first field rather than lost",
    (await pg.locator("form.add-provider").count()) === 1 &&
      (await pg.evaluate(() => document.activeElement?.getAttribute("role"))) === "combobox",
  );
  // Cancel and Escape close it unsaved, the focus back on its button (QA, 2026-12-08).
  await pg.locator("form.add-provider").getByRole("button", { name: "Annullér" }).click();
  check(
    "Cancel closes it, the focus back on its button",
    (await pg.locator("form.add-provider").count()) === 0 && (await focused(pg)) === "BUTTON:Tilføj en udbyder…",
    await focused(pg),
  );
  await open.click();
  await pg.locator("form.add-provider input").nth(0).focus();
  await pg.keyboard.press("Escape");
  check(
    "so does Escape",
    (await pg.locator("form.add-provider").count()) === 0 && (await focused(pg)) === "BUTTON:Tilføj en udbyder…",
    await focused(pg),
  );
  // Escape that closes the preset's list only closes the list.
  await open.click();
  await pg.locator("form.add-provider").getByRole("combobox").click();
  await pg.getByRole("listbox").waitFor();
  await pg.keyboard.press("Escape");
  await pg.waitForTimeout(100);
  check("Escape in the preset's list closes only the list", (await pg.locator("form.add-provider").count()) === 1);
  await pg.locator("form.add-provider").getByRole("combobox").click();
  await pg.getByRole("option", { name: "Mistral" }).click();
  check(
    "a preset fills in its address",
    (await pg.locator("form.add-provider").getByLabel("Adresse").inputValue()) === "https://api.mistral.ai/v1",
  );
  await pg.locator("form.add-provider").getByLabel("Model").fill("en-model");
  await pg.locator("form.add-provider").getByRole("button", { name: "Tilføj", exact: true }).click();
  await pg.locator("form.add-provider").waitFor({ state: "detached" });
  const after = await pg.evaluate(() => ({ saved: window.__saved, focus: document.activeElement?.textContent?.trim() }));
  check(
    "saved, the form closes and the focus goes to the providers",
    after.saved === 1 && after.focus === "Udbydere",
    JSON.stringify(after),
  );
  // Consent is a switch with its words as its name.
  const consent = ais
    .getByRole("switch", { name: "Organisationen giver samtykke til at sende Budgetarkets tal til denne udbyder" })
    .first();
  check("consent is a switch, off where it isn't given", (await consent.getAttribute("aria-checked")) === "false");
  await consent.click();
  await pg.waitForTimeout(100);
  const sent = (await pg.evaluate(() => window.__calls)).filter((c) => c.cmd === "consent");
  check(
    "switched on, it gives the consent for that provider",
    sent.length === 1 && sent[0].given === true && sent[0].target.id === "p1" && (await consent.getAttribute("aria-checked")) === "true",
    JSON.stringify(sent),
  );
  // Removing a provider is asked first (QA, 2026-12-08).
  await ais.getByRole("button", { name: "Fjern Anthropic · claude-opus-5-5" }).click();
  const ask = pg.getByRole("alertdialog", { name: "Fjern udbyderen?" });
  await ask.waitFor();
  check(
    "removing a provider asks first, naming it, and removes nothing yet",
    (await ask.innerText()).includes("Anthropic · claude-opus-5-5") &&
      (await pg.evaluate(() => window.__calls.filter((c) => c.cmd === "remove").length)) === 0,
  );
  await ask.getByRole("button", { name: "Annullér" }).click();
  await ask.waitFor({ state: "detached" });
  check("cancelled, it stays", (await ais.getByRole("button", { name: "Fjern Anthropic · claude-opus-5-5" }).count()) === 1);
  await ais.getByRole("button", { name: "Fjern Anthropic · claude-opus-5-5" }).click();
  await ask.getByRole("button", { name: "Fjern", exact: true }).click();
  await ask.waitFor({ state: "detached" });
  await pg.waitForTimeout(100);
  check(
    "confirmed, it is removed, and the focus goes to the providers",
    (await ais.getByRole("button", { name: "Fjern Anthropic · claude-opus-5-5" }).count()) === 0 && (await focused(pg)) === "H3:Udbydere",
    await focused(pg),
  );
  // The agents: consent, and the setup behind its own button, one format per tab.
  check("the agents' setup waits behind its own button", (await pg.locator("pre.payload").count()) === 0);
  const setup = ais.getByRole("button", { name: "Opsætning til agenter" });
  await setup.click();
  const json = await pg.locator("pre.payload").innerText();
  await ais.getByRole("tab", { name: "TOML (Codex)" }).click();
  const toml = await pg.locator("pre.payload").innerText();
  check(
    "which shows both formats, one tab each",
    (await setup.getAttribute("aria-expanded")) === "true" &&
      json.includes('"mcpServers"') &&
      toml.startsWith("[mcp_servers.omnie-project]") &&
      toml.includes('args = ["--mcp"]'),
    `${json.slice(0, 30)} / ${toml.slice(0, 30)}`,
  );
  await ais.getByRole("switch", { name: "Organisationen giver samtykke til, at agenter læser Budgetarkets tal" }).click();
  await pg.waitForTimeout(100);
  const mcp = (await pg.evaluate(() => window.__calls)).filter((c) => c.cmd === "consent" && c.target.recipient === "mcp");
  check("the agents' consent is its own switch", mcp.length === 1 && mcp[0].given === true, JSON.stringify(mcp));
  await ctx.close();
}

{
  // With no provider yet, the form is there at once, with nothing to cancel to.
  const { pg, ctx } = await page({ aiData: { ...structuredClone(ai), providers: [] } });
  await pg.getByRole("heading", { name: "Indstillinger", level: 1 }).waitFor();
  check(
    "with no provider yet, the form is shown at once, and says there are none",
    (await pg.locator("form.add-provider").count()) === 1 &&
      (await pg.locator("form.add-provider").getByRole("button", { name: "Annullér" }).count()) === 0 &&
      (await section(pg, "AI").innerText()).includes("Ingen udbydere endnu."),
  );
  await ctx.close();
}

{
  // Before the list has been read, connecting isn't offered as the thing to do (QA, 2026-12-08).
  const { pg, ctx } = await page({ slowPortfolio: true });
  await pg.getByRole("heading", { name: "Indstillinger", level: 1 }).waitFor();
  await pg.waitForTimeout(200);
  const connect = section(pg, "e-conomic");
  check(
    "while e-conomic is read, it says so, and offers no connecting",
    (await connect.getByRole("button", { name: "Forbind e-conomic" }).count()) === 0 && (await connect.innerText()).includes("Læser…"),
  );
  await ctx.close();
}

{
  // The read failed: whether e-conomic is connected is still unknown, but connecting stays possible (review of #100).
  const { pg, ctx } = await page({ failedRead: true });
  await pg.getByRole("heading", { name: "Indstillinger", level: 1 }).waitFor();
  const connect = section(pg, "e-conomic");
  await connect.getByText("Om e-conomic er forbundet, ses, når listen er læst.", { exact: false }).waitFor();
  check(
    "a failed read says it is unknown, and still offers connecting",
    (await connect.getByRole("button", { name: "Forbind e-conomic" }).count()) === 1,
  );
  await ctx.close();
}

{
  // The option the keyboard is on is easy to find: a stronger tint than a hovered row, and an ink ring (review of #100).
  const { pg, ctx } = await page();
  await pg.getByRole("heading", { name: "Indstillinger", level: 1 }).waitFor();
  // A new provider's "Start fra" (the language and the theme are segments since the audit of 2026-12-21, shell 10).
  await section(pg, "AI").getByRole("button", { name: "Tilføj en udbyder…" }).click();
  await pg.locator("form.add-provider").getByRole("combobox", { name: "Start fra" }).focus();
  await pg.keyboard.press("Enter");
  await pg.getByRole("listbox").waitFor();
  await pg.keyboard.press("ArrowDown");
  await pg.waitForTimeout(100);
  const look = await pg.evaluate(() => {
    const el = document.activeElement;
    const cs = getComputedStyle(el);
    return { role: el?.getAttribute("role"), shadow: cs.boxShadow, bg: cs.backgroundColor };
  });
  const alpha = Number(/rgba?\([^)]*,\s*([\d.]+)\)/.exec(look.bg)?.[1] ?? (look.bg.startsWith("rgb(") ? 1 : 0));
  check(
    "the option the keyboard is on has an ink ring and a tint to see",
    look.role === "option" && look.shadow !== "none" && alpha >= 0.15,
    JSON.stringify(look),
  );
  await pg.keyboard.press("Escape");
  await ctx.close();
}

{
  // Read and connected, its state in a word with its icon; connecting another agreement waits behind its own button.
  const { pg, ctx } = await page({ lang: "en" });
  await pg.getByRole("heading", { name: "Settings", level: 1 }).waitFor();
  const connect = section(pg, "e-conomic");
  const state = await connect.locator("[data-slot=badge]").innerText();
  check(
    "connected, it says so in words, with an icon",
    state === "e-conomic connected" && (await connect.locator("[data-slot=badge] svg").count()) === 1,
    state,
  );
  check("in English", (await pg.getByRole("navigation", { name: "Sections" }).count()) === 1);
  await ctx.close();
}

// The review of #64: settings on the computer that couldn't be read are never written over, and the page says so: the
// defaults are in use until a change, which keeps the file aside, unchanged, under the name it says.
{
  const notice = (pg) => pg.getByRole("status").filter({ hasText: "settings.json" });
  const { pg, ctx } = await page();
  await pg.getByRole("heading", { name: "Indstillinger", level: 1 }).waitFor();
  check("read settings: no word of unreadable settings", (await notice(pg).count()) === 0);
  await ctx.close();
  for (const [lang, keptAs, words] of [
    ["da", null, ["kunne ikke læses", "standardindstillingerne bruges", "Filen er ikke ændret", "settings.json.unreadable-"]],
    ["en", null, ["couldn't be read", "the defaults are in use", "hasn't been changed", "settings.json.unreadable-"]],
    [
      "da",
      "/Users/eksempel/Library/Application Support/dk.omnie.project/settings.json.unreadable-1797158412",
      [
        "kunne ikke læses",
        "flyttet uændret til /Users/eksempel/Library/Application Support/dk.omnie.project/settings.json.unreadable-1797158412",
      ],
    ],
    [
      "en",
      "/Users/eksempel/Library/Application Support/dk.omnie.project/settings.json.unreadable-1797158412",
      [
        "couldn't be read",
        "moved, unchanged, to /Users/eksempel/Library/Application Support/dk.omnie.project/settings.json.unreadable-1797158412",
      ],
    ],
  ]) {
    const { pg, ctx } = await page({ lang, settingsData: { ...settings, unreadableSettings: { keptAs } } });
    await pg.getByRole("heading", { name: lang === "da" ? "Indstillinger" : "Settings", level: 1 }).waitFor();
    await notice(pg)
      .first()
      .waitFor({ timeout: 5000 })
      .catch(() => {});
    const text = (await notice(pg).count()) === 1 ? await notice(pg).innerText() : "";
    check(
      `unreadable settings (${lang}, ${keptAs ? "set aside" : "not yet"}): the page says so, in words`,
      words.every((w) => text.includes(w)),
      text,
    );
    await ctx.close();
  }
  // The review of #66: the first save is often in AI (a consent, a provider), which saves the settings without the rest of
  // the page reading them again. The notice follows: it names where the file went, never still "hasn't been changed".
  {
    const kept = "/Users/eksempel/Library/Application Support/dk.omnie.project/settings.json.unreadable-1797158412";
    const { pg, ctx } = await page({ settingsData: { ...settings, unreadableSettings: { keptAs: null } }, keptAfterSave: kept });
    await pg.getByRole("heading", { name: "Indstillinger", level: 1 }).waitFor();
    await notice(pg).first().waitFor();
    const before = await notice(pg).innerText();
    await section(pg, "AI").getByRole("switch", { name: "Organisationen giver samtykke til, at agenter læser Budgetarkets tal" }).click();
    await pg
      .waitForFunction((at) => document.body.innerText.includes(`flyttet uændret til ${at}`), kept, { timeout: 5000 })
      .catch(() => {});
    const after = (await notice(pg).count()) === 1 ? await notice(pg).innerText() : "";
    check(
      "a save from AI: the notice then names where the settings were moved, not that the file is unchanged",
      before.includes("Filen er ikke ændret") && after.includes(`flyttet uændret til ${kept}`) && !after.includes("ikke ændret"),
      after,
    );
    await ctx.close();
  }
}

for (const w of [900, 1440]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: 900 } });
  const { pg } = await page({ context: ctx });
  await pg.getByRole("heading", { name: "Indstillinger", level: 1 }).waitFor();
  check(`at ${w}px it fits`, (await pg.evaluate(() => document.documentElement.scrollWidth)) === w);
  await ctx.close();
}

{
  // The QC of 2026-12-20: Om Omnie's mark, the bare hook, read as a broken corner. It is the ⓘ, a closed circle.
  const { pg, ctx } = await page();
  const about = pg.getByRole("navigation", { name: "Afsnit" }).getByRole("button", { name: "Om Omnie" });
  await about.waitFor();
  const d = await about.locator("svg path").first().getAttribute("d");
  check("Om Omnie has the ⓘ in the sections", (d ?? "").startsWith("M12 21a9 9 0 1 0 0-18"), d ?? "no mark");
  await ctx.close();
}

check("no page errors", errors.length === 0, errors.join(" | "));
console.log(results.join("\n"));
await browser.close();
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
