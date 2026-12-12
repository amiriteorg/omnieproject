// "Spørg AI" on a project's page: the question carries that project alone. Invented data only.
import { launch, OUT } from "./browser.mjs";
import { ai, p, settings } from "./tl-data.mjs";

const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];
async function page(width = 1280, aiData = ai) {
  const pg = await browser.newPage({ viewport: { width, height: 820 } });
  pg.on("pageerror", (e) => errors.push(String(e)));
  await pg.addInitScript(
    ([pf, s, a]) => {
      window.__prepared = [];
      const answers = {
        portfolio: () => pf,
        settings: () => s,
        ai_settings: () => a,
        ai_send: () => new Promise((done) => setTimeout(() => done({ text: "Et opfundet svar.", stop: "complete" }), 800)),
        ai_prepare: (args) => {
          window.__prepared.push(args);
          // As Rust refuses: a project only in e-conomic has nothing to send; "fail" in a question fails it.
          if (args.project?.startsWith("economic:")) return Promise.reject("nothing-of-project");
          if (args.question.includes("fail")) return Promise.reject("unavailable");
          return {
            id: 1,
            provider: args.providerId,
            model: "llama4",
            location: "this-machine",
            destination: "http://localhost:11434/v1/chat/completions",
            headers: ["content-type"],
            keyHeader: null,
            question: args.question,
            figures: "{}",
            body: "{}",
          };
        },
      };
      window.__TAURI_INTERNALS__ = { invoke: async (cmd, args) => (answers[cmd] ? answers[cmd](args) : null), transformCallback: () => 0 };
    },
    [p, settings, aiData],
  );
  await pg.goto(process.argv[2]);
  await pg.getByRole("heading", { name: "Projekter" }).waitFor();
  return pg;
}
async function ask(pg, scope, question) {
  await scope.getByRole("button", { name: "Spørg AI" }).click();
  const panel = pg.locator(".ask");
  await panel.waitFor();
  await panel.locator("select").selectOption("p2");
  await panel.locator("textarea").fill(question);
  await panel.getByRole("button", { name: /Vis hvad der sendes/ }).click();
  await pg.waitForFunction(() => window.__prepared.length > 0);
  return { panel, sent: (await pg.evaluate(() => window.__prepared)).at(-1) };
}
{
  const pg = await page();
  await pg.getByRole("button", { name: "Strandvejen 12" }).click();
  await pg.getByRole("heading", { name: "Økonomi" }).waitFor();
  const box = (sel) => pg.evaluate((q) => JSON.stringify(document.querySelector(q)?.getBoundingClientRect()), sel);
  const before = { kpis: await box(".kpis"), head: await box(".view-head") };
  const { panel, sent } = await ask(pg, pg.locator(".view-actions"), "Hvorfor er vi over budget?");
  const title = await panel.locator("h2").innerText();
  const note = await panel.innerText();
  check("on a project's page it asks about that project, by name", title === "Spørg til 036 Strandvejen 12", title);
  check("it says only this project's figures are sent", note.includes("Kun dette projekts tal sendes"), "");
  check("the question carries that project's key", sent.project === "plan:036" && sent.providerId === "p2", JSON.stringify(sent));
  check(
    "a drawer over the page, which keeps its width",
    (await pg.evaluate(() => document.documentElement.scrollWidth)) === 1280 && (await pg.locator(".view.asking").count()) === 1,
  );
  // The UI/UX critique of 2026-12-08: asking moved the figures it was about. Now nothing on the page moves.
  const after = { kpis: await box(".kpis"), head: await box(".view-head") };
  check("opening it moves nothing on the page", after.kpis === before.kpis && after.head === before.head, `${before.kpis} → ${after.kpis}`);
  const drawer = await panel.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { top: r.top, right: r.right, height: r.height, parent: el.parentElement?.tagName };
  });
  check(
    "at the window's right edge, the window's full height",
    drawer.top === 0 && drawer.right === 1280 && drawer.height === 820 && drawer.parent === "BODY",
    JSON.stringify(drawer),
  );
  await pg.screenshot({
    path: `${OUT}/ask-project-1280.png`,
  });
  await panel
    .getByRole("button", { name: "Annullér" })
    .first()
    .click()
    .catch(() => {});
  await pg.close();
}
{
  // From the list, every project, as before.
  const pg = await page();
  const { panel, sent } = await ask(pg, pg.locator(".view-actions"), "Hvilke projekter er over budget?");
  check(
    "from the list it asks about the projects, with no key",
    (await panel.locator("h2").innerText()) === "Spørg til projekterne" &&
      sent.project === null &&
      !(await panel.innerText()).includes("Kun dette projekts"),
    JSON.stringify(sent),
  );
  await pg.close();
}
{
  const pg = await page(900);
  await pg.getByRole("button", { name: "Strandvejen 12" }).click();
  await pg.getByRole("heading", { name: "Økonomi" }).waitFor();
  await pg.locator(".view-actions").getByRole("button", { name: "Spørg AI" }).click();
  await pg.locator(".ask").waitFor();
  check("at 900px nothing runs past the window", (await pg.evaluate(() => document.documentElement.scrollWidth)) === 900);
  await pg.screenshot({
    path: `${OUT}/ask-project-900.png`,
    fullPage: false,
  });
  await pg.close();
}
{
  // The review of #37: gone to another project with the panel open, nothing of the first one stays.
  const pg = await page();
  await pg.getByRole("button", { name: "Strandvejen 12" }).click();
  await pg.getByRole("heading", { name: "Økonomi" }).waitFor();
  await ask(pg, pg.locator(".view-actions"), "Hvorfor er vi over budget?");
  await pg.locator(".ask .preview").waitFor();
  await pg.keyboard.press("Meta+k");
  await pg.keyboard.type("038");
  await pg.keyboard.press("Enter");
  await pg.getByRole("heading", { name: /Østerbrogade 88/, level: 1 }).waitFor();
  const stale =
    (await pg.locator(".ask .preview").count()) +
    (await pg.locator(".ask textarea").evaluateAll((els) => els.filter((e) => e.value !== "").length));
  check("another project starts afresh: no preview or question of the first", stale === 0, `${stale} left`);
  const focused = await pg.evaluate(() => `${document.activeElement?.tagName}:${document.activeElement?.textContent}`);
  check("and the keyboard starts on its heading", focused === "H1:Østerbrogade 88", focused);
  await pg.close();
}
{
  // Nothing of a project only in e-conomic can go: said in words.
  const pg = await page();
  await pg.getByRole("button", { name: "Valby Langgade 60" }).click();
  await pg.getByRole("heading", { name: /Valby Langgade 60/, level: 1 }).waitFor();
  const { panel } = await ask(pg, pg.locator(".view-actions"), "Hvordan går det?");
  await pg.getByText(/Intet af projektet kan sendes/).waitFor();
  check("a project with nothing to send says so, and shows no preview", (await panel.locator(".preview").count()) === 0);
  await pg.close();
}
{
  // Focus: into the question on open, back to the button on Escape or ✕; a failed request leaves no older preview.
  const pg = await page();
  await pg.getByRole("button", { name: "Strandvejen 12" }).click();
  await pg.getByRole("heading", { name: "Økonomi" }).waitFor();
  const button = pg.locator(".view-actions").getByRole("button", { name: "Spørg AI" });
  await button.click();
  await pg.locator(".ask textarea").waitFor();
  await pg.waitForTimeout(100);
  const inQuestion = await pg.evaluate(() => document.activeElement?.tagName);
  check("opened, the focus is in the question", inQuestion === "TEXTAREA", inQuestion);
  check(
    "its placeholder asks about the project",
    (await pg.locator(".ask textarea").getAttribute("placeholder")) === "Hvor står projektet i forhold til sit budget?",
  );
  await pg.keyboard.press("Escape");
  check(
    "Escape closes it, the focus back on Spørg AI",
    (await pg.locator(".ask").count()) === 0 && (await pg.evaluate(() => document.activeElement?.textContent?.trim())) === "Spørg AI",
  );
  await button.click();
  await pg.locator(".ask").getByRole("button", { name: "Annullér" }).first().click();
  check(
    "✕ closes it, the focus back on Spørg AI",
    (await pg.locator(".ask").count()) === 0 && (await pg.evaluate(() => document.activeElement?.textContent?.trim())) === "Spørg AI",
  );
  const { panel } = await ask(pg, pg.locator(".view-actions"), "Hvorfor?");
  await panel.locator(".preview").waitFor();
  await panel.locator("textarea").fill("fail now");
  await panel.getByRole("button", { name: /Vis hvad der sendes/ }).click();
  await pg.waitForTimeout(200);
  check("a failed request leaves no older preview to send", (await panel.locator(".preview").count()) === 0);
  await pg.close();
}
{
  // The review of #40: an answer that takes a while doesn't pull the focus back from where the person went.
  const pg = await page();
  const { panel } = await ask(pg, pg.locator(".view-actions"), "Hvorfor?");
  await panel.locator(".preview").waitFor();
  await panel.getByRole("button", { name: "Send", exact: true }).click();
  await pg.getByRole("button", { name: /^Alle projekter/ }).focus();
  await panel.locator(".answer").waitFor();
  const at = await pg.evaluate(() => document.activeElement?.textContent?.trim().slice(0, 14));
  check("a slow answer leaves the focus where the person went", at === "Alle projekter", at);
  // Staying in the panel, it goes to the answer.
  await panel.getByRole("button", { name: /Vis hvad der sendes/ }).click();
  await panel.locator(".preview").waitFor();
  await panel.getByRole("button", { name: "Send", exact: true }).click();
  await panel.locator(".answer").waitFor();
  await pg.waitForTimeout(100);
  const there = await pg.evaluate(() => document.activeElement?.textContent?.trim());
  check("staying in the panel, the answer takes the focus", there === "Svar", there);
  await pg.close();
}
{
  // It covers part of the page, so Escape puts it away from anywhere there, not only from inside it (the review of #77).
  const pg = await page(900);
  await pg.getByRole("button", { name: "Strandvejen 12" }).click();
  await pg.getByRole("heading", { name: "Økonomi" }).waitFor();
  await pg.locator(".view-actions").getByRole("button", { name: "Spørg AI" }).click();
  await pg.locator(".ask").waitFor();
  await pg.locator(".crumbs .crumb").focus();
  await pg.keyboard.press("Escape");
  check("Escape on the page, outside the drawer, closes it", (await pg.locator(".ask").count()) === 0);
  // Left open, it is closed by its own ✕, so the checks after this one still run.
  if ((await pg.locator(".ask").count()) > 0) await pg.locator(".ask .icon-button").click();
  // Gå til open over it: Escape is the palette's, which closes, and the drawer stays.
  await pg.locator(".view-actions").getByRole("button", { name: "Spørg AI" }).click();
  await pg.locator(".ask textarea").waitFor();
  await pg.keyboard.press("Meta+k");
  await pg.locator("dialog[open]").waitFor();
  await pg.keyboard.press("Escape");
  await pg
    .locator("dialog[open]")
    .waitFor({ state: "detached" })
    .catch(() => {});
  check(
    "with Gå til open over it, Escape closes Gå til and leaves the drawer",
    (await pg.locator(".ask").count()) === 1 && (await pg.locator("dialog[open]").count()) === 0,
  );
  await pg.close();
}

{
  // With no provider to ask, the focus goes to the drawer's heading, which says so; never left on the covered button.
  const pg = await page(1280, { ...structuredClone(ai), providers: [] });
  await pg.locator(".view-actions").getByRole("button", { name: "Spørg AI" }).click();
  await pg.locator(".ask").waitFor();
  await pg.waitForTimeout(200);
  const at = await pg.evaluate(() => ({ tag: document.activeElement?.tagName, inside: Boolean(document.activeElement?.closest(".ask")) }));
  check("with no provider, the focus goes into the drawer, on its heading", at.tag === "H2" && at.inside, JSON.stringify(at));
  await pg.close();
}

check("no page errors", errors.length === 0, errors.join(" | "));
console.log(results.join("\n"));
await browser.close();
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
