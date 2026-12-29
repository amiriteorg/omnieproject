// "Gå til" (⌘K) against invented data: a project or a place from the keyboard. Invented data only.
import { launch, OUT, pressButton } from "./browser.mjs";
import { ai, p, settings } from "./tl-data.mjs";

const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];
const out = OUT;
async function page(width = 1280, data = p, late = 0) {
  const pg = await browser.newPage({ viewport: { width, height: 820 } });
  pg.on("pageerror", (e) => errors.push(String(e)));
  await pg.addInitScript(
    ([pf, s, a, ms]) => {
      const answers = {
        portfolio: () => (ms ? new Promise((r) => setTimeout(() => r(pf), ms)) : pf),
        settings: () => s,
        ai_settings: () => a,
      };
      window.__TAURI_INTERNALS__ = { invoke: async (cmd) => (answers[cmd] ? answers[cmd]() : null), transformCallback: () => 0 };
    },
    [data, settings, ai, late],
  );
  await pg.goto(process.argv[2]);
  await pg.getByRole("heading", { name: "Projekter" }).waitFor();
  // The heading stands before the projects are read: on a slow computer Gå til was asked for projects not in yet.
  if (!late) await pg.getByText(data.projects[0].name).first().waitFor();
  return pg;
}
const dialog = (pg) => pg.getByRole("dialog", { name: "Gå til et projekt eller et sted" });
const options = (pg) => dialog(pg).getByRole("option").allInnerTexts();
const active = (pg) =>
  pg.evaluate(() => {
    const input = document.querySelector(".palette input");
    const id = input?.getAttribute("aria-activedescendant");
    return id ? document.getElementById(id)?.innerText.replaceAll("\n", " ") : null;
  });
{
  const pg = await page();
  const goto = pg.getByRole("button", { name: /Søg eller gå til/ });
  check(
    "the sidebar offers it, with its shortcut",
    (await goto.innerText()).replace(/\s+/g, " ").trim() === "Søg eller gå til… ⌘K" &&
      (await goto.getAttribute("aria-label")) === null &&
      (await goto.getAttribute("aria-keyshortcuts")) === "Meta+K",
    await goto.innerText(),
  );
  await pg.keyboard.press("Meta+k");
  await dialog(pg).waitFor();
  const focused = await pg.evaluate(() => document.activeElement?.getAttribute("role"));
  const all = await options(pg);
  check(
    "⌘K opens it on the field, the places, Hent nyeste, Afslut måned, then every project",
    focused === "combobox" &&
      all.length === 10 + p.projects.length &&
      all[0].startsWith("Projekter") &&
      all[4].startsWith("Nøgletal") &&
      all[2].startsWith("Bemanding") &&
      all[3].startsWith("Tillæg") &&
      all[7].startsWith("Indstillinger") &&
      all[8] === "Hent nyeste" &&
      all[9] === "Afslut måned" &&
      all[10].startsWith("036"),
    `${all.length}: ${all.slice(0, 10).join(" / ").replaceAll("\n", " ")}`,
  );
  await pg.keyboard.press("ArrowUp");
  const wrapped = await active(pg);
  await pg.keyboard.press("ArrowDown");
  check(
    "the arrows move the choice, and wrap",
    wrapped?.startsWith("47") && (await active(pg))?.startsWith("Projekter"),
    `${wrapped} / ${await active(pg)}`,
  );
  await pg.keyboard.type("amager");
  const amager = await options(pg);
  check(
    "typing narrows it to what fits",
    amager.length === 1 && amager[0].includes("039") && amager[0].includes("Amagerbrogade 140"),
    amager.join(" / ").replaceAll("\n", " "),
  );
  await pg.keyboard.press("Enter");
  await pg.getByRole("heading", { name: /Amagerbrogade 140/, level: 1 }).waitFor();
  check("Enter opens the project, and the dialog closes", (await dialog(pg).count()) === 0 || !(await dialog(pg).isVisible()));
  check("its way back is the place it was opened over", (await pg.locator(".crumbs .crumb").innerText()) === "Projekter");
  const focusAt = () => pg.evaluate(() => `${document.activeElement?.tagName}:${document.activeElement?.textContent?.trim() ?? ""}`);
  check("the keyboard starts on the project's heading", (await focusAt()) === "H1:Amagerbrogade 140", await focusAt());
  // From one project's page to another's: the new page's heading has the focus, not the body.
  await pg.keyboard.press("Meta+k");
  await pg.keyboard.type("østerbro");
  await pg.keyboard.press("Enter");
  await pg.getByRole("heading", { name: /Østerbrogade 88/, level: 1 }).waitFor();
  check("from one project to another, the keyboard starts on the new heading", (await focusAt()) === "H1:Østerbrogade 88", await focusAt());
  // From the timeline, by number: leading zeros aside.
  await pg
    .locator(".places")
    .getByRole("button", { name: /Tidslinje/ })
    .click();
  // The place before stays until Tidslinje is ready, and a project opened from Gå til is opened over the place that is shown.
  await pg.getByRole("heading", { name: "Tidslinje", level: 1 }).waitFor();
  await pg.keyboard.press("Meta+k");
  await pg.keyboard.type("36");
  const first = await active(pg);
  await pg.keyboard.press("Enter");
  await pg.getByRole("heading", { name: /Strandvejen 12/, level: 1 }).waitFor();
  check(
    "a number finds its project first, and the way back is Tidslinje",
    first?.startsWith("036") && (await pg.locator(".crumbs .crumb").innerText()) === "Tidslinje",
    first,
  );
  // A place by name.
  await pg.keyboard.press("Meta+k");
  await pg.keyboard.type("fejl i budget");
  const place = await options(pg);
  await pg.keyboard.press("Enter");
  await pg.getByRole("heading", { name: "Fejl i Budgetark", level: 1 }).waitFor();
  check("a place by its name", place.length === 1 && place[0].startsWith("Fejl i Budgetark"), place.join(" / ").replaceAll("\n", " "));
  // A place by a word it is also known by, and the field says it finds both (the audit of 2026-12-21).
  await pg.keyboard.press("Meta+k");
  const placeholder = await pg.locator(".palette input").getAttribute("placeholder");
  await pg.keyboard.type("sprog");
  const known = await options(pg);
  await pg.keyboard.press("Enter");
  await pg.getByRole("heading", { name: "Indstillinger", level: 1 }).waitFor();
  check(
    "a place by a word it is also known by, the field asking for a project or a place",
    known[0]?.startsWith("Indstillinger") && placeholder === "Projekt eller sted",
    `${placeholder}: ${known.join(" / ").replaceAll("\n", " ")}`,
  );
  // Nothing fits.
  await pg.keyboard.press("Meta+k");
  await pg.keyboard.type("zzz");
  const none = await dialog(pg).innerText();
  await pg.keyboard.press("Enter");
  check(
    "nothing fits: it says so, and Enter does nothing",
    none.includes("Intet passer.") && (await dialog(pg).isVisible()),
    none.replaceAll("\n", " | "),
  );
  // Tab stays in it: the page behind can't be reached.
  await pg.keyboard.press("Tab");
  const inside = await pg.evaluate(() => !!document.activeElement?.closest("dialog") || document.activeElement === document.body);
  check("the page behind can't be reached", inside);
  await pg.keyboard.press("Escape");
  check("Escape closes it", !(await dialog(pg).isVisible()));
  // Opened from its button: Escape gives the focus back to it; a press outside closes it; ⌘K again closes it.
  await pressButton(pg.getByRole("button", { name: /Søg eller gå til/ }));
  await dialog(pg).waitFor();
  await pg.keyboard.press("Escape");
  check("the focus goes back where it was", (await pg.evaluate(() => document.activeElement?.classList.contains("goto"))) === true);
  // Opened from its button, a choice lands on the place's heading, not back on the button (the audit of 2026-12-21, shell
  // 4), the place shown chosen again included.
  for (const round of ["a place", "the same place again"]) {
    await pressButton(pg.getByRole("button", { name: /Søg eller gå til/ }));
    await dialog(pg).waitFor();
    await pg.keyboard.type("tidslinje");
    await pg.keyboard.press("Enter");
    await pg.getByRole("heading", { name: "Tidslinje", level: 1 }).waitFor();
    await pg.waitForTimeout(150);
    check(`opened from its button, ${round} chosen: the keyboard is on its heading`, (await focusAt()) === "H1:Tidslinje", await focusAt());
  }
  await pg.keyboard.press("Meta+k");
  await dialog(pg).waitFor();
  await pg.mouse.click(8, 8);
  check("a press outside closes it", !(await dialog(pg).isVisible()));
  await pg.keyboard.press("Meta+k");
  await dialog(pg).waitFor();
  await pg.keyboard.press("Meta+k");
  check("⌘K again closes it", !(await dialog(pg).isVisible()));
  // Opened again: nothing typed.
  await pg.keyboard.press("Meta+k");
  check("it opens afresh", (await pg.locator(".palette input").inputValue()) === "");
  await pg.keyboard.press("Escape");
  await pg.close();
}
{
  // The review of #36.
  const pg = await page();
  const focusedRole = () => pg.evaluate(() => document.activeElement?.getAttribute("role"));
  await pg.keyboard.press("Meta+k");
  await pg.keyboard.type("strand");
  // A drag from the field's text out onto the backdrop selects; it doesn't close.
  const box = await pg.locator(".palette input").boundingBox();
  await pg.mouse.move(box.x + 20, box.y + box.height / 2);
  await pg.mouse.down();
  await pg.mouse.move(8, 8, { steps: 5 });
  await pg.mouse.up();
  check("a drag that ends on the backdrop doesn't close it", await dialog(pg).isVisible());
  // Nor one that starts there and ends on an option.
  const first = await dialog(pg).getByRole("option").first().boundingBox();
  await pg.mouse.move(8, 8);
  await pg.mouse.down();
  await pg.mouse.move(first.x + 10, first.y + 5, { steps: 5 });
  await pg.mouse.up();
  check("a drag that starts on the backdrop doesn't close it", await dialog(pg).isVisible());
  // A press on an option that isn't let go there, or on the status line, keeps the focus in the field.
  const option = await dialog(pg).getByRole("option").first().boundingBox();
  await pg.mouse.move(option.x + 10, option.y + 5);
  await pg.mouse.down();
  await pg.mouse.move(option.x + 10, option.y - 40, { steps: 3 });
  await pg.mouse.up();
  check(
    "a press in it keeps the focus in the field",
    (await focusedRole()) === "combobox" && (await dialog(pg).isVisible()),
    await focusedRole(),
  );
  // The drag selected some of the field's text; past it, typing goes on. The caret is put at the end directly: ⌘→ is
  // the Mac's own editing key, which Chromium on Linux (CI) doesn't take.
  await pg.locator(".palette input").evaluate((el) => el.setSelectionRange(el.value.length, el.value.length));
  await pg.keyboard.type(" 12");
  check("and typing goes on", (await pg.locator(".palette input").inputValue()) === "strand 12");
  // What was found is said to a screen reader.
  const status = await dialog(pg).getByRole("status").innerText();
  check("what was found is said", status.includes("1 valg"), status);
  // A project's status is its drawn icon in the status's colour beside the word, as in the list and on Tidslinje (the
  // review of 2026-12-21 found the word alone, in grey).
  const side = await pg.evaluate(() => {
    const row = document.querySelector('.palette [aria-selected="true"]');
    const icon = row?.querySelector(".option-status svg");
    // The colours the status classes give (STATUS_TONE) on Gå til's glass, which deepens them, read off probes of them
    // put in the palette.
    const tones = ["text-bad", "text-warn", "text-good", "text-ink-2"].map((c) => {
      const probe = document.createElement("i");
      probe.className = c;
      document.querySelector(".palette").append(probe);
      const tone = getComputedStyle(probe).color;
      probe.remove();
      return tone;
    });
    return {
      icon: Boolean(icon),
      hidden: icon?.closest("[aria-hidden='true']") !== null,
      tone: icon ? getComputedStyle(icon).color : "",
      tones,
      word: row?.querySelector(".option-side")?.textContent?.trim() ?? "",
    };
  });
  check(
    "a project's status is its icon, in the status's colour, beside its word",
    side.icon && side.hidden && side.tones.includes(side.tone) && side.word.length > 0,
    JSON.stringify(side),
  );
  const color = await pg.evaluate(() => {
    const n = document.querySelector('.palette [aria-selected="true"] .option-number');
    const probe = document.createElement("span");
    probe.style.color = "var(--ink-2)";
    document.body.append(probe);
    const ink2 = getComputedStyle(probe).color;
    probe.remove();
    return [getComputedStyle(n).color, ink2];
  });
  // Secondary Ink, by its own token.
  check("the chosen row's number in Secondary Ink", color[0] === color[1], color.join(" / "));
  await pg.keyboard.press("Escape");
  // On a Mac, Ctrl K is a field's own key (delete to the end of the line): it doesn't open it. Held, ⌘K acts once.
  await pg.keyboard.press("Control+k");
  check("Ctrl K on a Mac doesn't open it", !(await dialog(pg).isVisible()));
  await pg.evaluate(() => {
    for (const repeat of [false, true, true])
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", metaKey: true, repeat, bubbles: true }));
  });
  await pg.waitForTimeout(100);
  check("held, ⌘K acts once", await dialog(pg).isVisible());
  // Enter that ends a composition isn't a choice.
  await pg.locator(".palette input").fill("strand");
  await pg.evaluate(() =>
    document
      .querySelector(".palette input")
      .dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", isComposing: true, bubbles: true })),
  );
  await pg.waitForTimeout(100);
  check("Enter in a composition isn't a choice", await dialog(pg).isVisible());
  await pg.keyboard.press("Escape");
  await pg.close();
}
{
  // Many projects: 50 shown, the rest said in the singular for one; reopened, the list is at the top.
  const many = structuredClone(p);
  const base = many.projects[0];
  many.projects = Array.from({ length: 51 }, (_, i) => ({
    ...structuredClone(base),
    key: `plan:${100 + i}`,
    number: String(100 + i),
    name: `Projekt ${100 + i}`,
  }));
  const pg = await page(1280, many);
  await pg.keyboard.press("Meta+k");
  await pg.keyboard.type("projekt");
  const said = await dialog(pg).getByRole("status").innerText();
  // "projekt" fits the place Projekter too: it and 50 projects.
  check(
    '51 found: 50 shown, "1 til"',
    (await dialog(pg).getByRole("option").count()) === 1 + 50 && said.includes("1 til: skriv mere"),
    said.replaceAll("\n", " | "),
  );
  for (let i = 0; i < 30; i++) await pg.keyboard.press("ArrowDown");
  await pg.keyboard.press("Escape");
  await pg.keyboard.press("Meta+k");
  await dialog(pg).waitFor();
  check("reopened, the list is at the top", (await pg.locator(".palette-list").evaluate((el) => el.scrollTop)) === 0);
  await pg.close();
}
{
  // Asked before the projects are in: it says it is still reading, not that nothing fits, and finds them as they come.
  const pg = await page(1280, p, 3000);
  await pg.keyboard.press("Meta+k");
  await pg.keyboard.type("036");
  const status = dialog(pg).getByRole("status");
  const early = await status.innerText();
  await dialog(pg).getByRole("option").first().waitFor();
  const then = await options(pg);
  const after = await status.innerText();
  check(
    "before the projects are in: Indlæser…, then what fits",
    early.trim() === "Indlæser…" && then.length === 1 && then[0].startsWith("036") && !after.includes("Indlæser"),
    `${early.trim()} / ${then.join(" / ").replaceAll("\n", " ")} / ${after.trim()}`,
  );
  await pg.close();
}
for (const [w, theme] of [
  [1280, "dark"],
  [900, "light"],
]) {
  const pg = await page(w);
  await pg.evaluate((th) => document.documentElement.setAttribute("data-theme", th), theme);
  await pg.keyboard.press("Meta+k");
  await pg.keyboard.type("brogade");
  await pg.screenshot({ path: `${out}/palette-${w}-${theme}.png` });
  check(`at ${w}px it fits`, (await pg.evaluate(() => document.documentElement.scrollWidth)) === w);
  await pg.close();
}
{
  // Afslut måned from Gå til (the QA run of 2026-12-18 looked for it there): to Projekter, with its dialog open.
  const pg = await page();
  await pg.getByRole("button", { name: "Tidslinje", exact: true }).first().click();
  await pg.getByRole("heading", { name: "Tidslinje", level: 1 }).waitFor();
  await pg.keyboard.press("Meta+k");
  await pg.keyboard.type("afslut");
  check("Afslut måned by its name", (await options(pg)).join(" / ") === "Afslut måned", (await options(pg)).join(" / "));
  await pg.keyboard.press("Enter");
  const close = pg.getByRole("alertdialog", { name: "Afslut en måned" });
  await close.waitFor({ timeout: 5000 }).catch(() => {});
  check(
    "…chosen, it opens Afslut en måned over Projekter",
    // The modal hides the page from the accessibility tree, so the page's heading is read from the DOM.
    (await close.isVisible()) && (await pg.locator("main h1").innerText()) === "Projekter",
    await pg.locator("main h1").innerText(),
  );
  await pg.close();
}
{
  // Each place says its own shortcut, where each once said "Sted" (the UI/UX critique of 2026-12-08); Indstillinger's
  // is ⌘, (DESK-057).
  const pg = await page();
  await pg.keyboard.press("Meta+k");
  const sides = await dialog(pg).locator('[role="option"] .option-key').allInnerTexts();
  // In the menu's order; the numbers stay as people learned them.
  check("each place shows its shortcut, ⌘1 to ⌘6 and ⌘,", sides.join(" ") === "⌘1 ⌘2 ⌘4 ⌘5 ⌘3 ⌘6 ⌘,", sides.join(" "));
  await pg.keyboard.type("indstil");
  await pg.keyboard.press("Enter");
  await pg.getByRole("heading", { name: "Indstillinger", level: 1 }).waitFor();
  check("Indstillinger by its name", (await pg.locator("h1").first().innerText()) === "Indstillinger");
  await pg.close();
}

check("no page errors", errors.length === 0, errors.join(" | "));
console.log(results.join("\n"));
await browser.close();
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
