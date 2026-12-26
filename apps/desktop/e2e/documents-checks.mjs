// A project's documents (ADR-0013) in the demo build: its contract, drawings and photos on Filer, added by file and by link,
// their kind guessed and shown first; what isn't taken is said and nothing is kept of it; a picture opens over the page and any
// other file is saved; one press shows a drawing to the crew, who find it under their hours, and nothing that isn't shown to
// them; one is erased only with a reason. The keyboard, a phone and a tablet, English, and axe-core's WCAG 2.2 A and AA rules,
// light and dark. Invented data only.
//
//   bunx vite --mode demo --port 4810 --strictPort     (in apps/desktop)
//   node apps/desktop/e2e/documents-checks.mjs http://127.0.0.1:4810/
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { ENGINE, launch } from "./browser.mjs";

const axe = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const url = process.argv[2] ?? "http://127.0.0.1:4810/";
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];
const flat = (s) => s.replace(/\s+/g, " ").trim();
const PDF = { mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n") };

async function open(
  browser,
  { width = 1280, height = 900, dark = false, touch = false, english = false, at = "projekter/036/kilder" } = {},
) {
  const ctx = await browser.newContext({ viewport: { width, height }, hasTouch: touch, acceptDownloads: true });
  const pg = await ctx.newPage();
  await pg.addInitScript(
    ([d, en]) => {
      // The browser's save dialog can't be answered here: without it, a file is downloaded.
      delete window.showSaveFilePicker;
      if (d) localStorage.setItem("omnie.theme.chosen", "dark");
      if (en) localStorage.setItem("omnie.lang", "en");
    },
    [dark, english],
  );
  pg.on("pageerror", (e) => errors.push(String(e)));
  await pg.goto(`${url}#/${at}`);
  await pg.locator(".documents .document").first().waitFor({ timeout: 30_000 });
  return pg;
}
const rows = (pg) => pg.locator(".documents .document");
const row = (pg, name) => rows(pg).filter({ hasText: name }).first();
const waits = (pg) => pg.locator(".documents-waits");
const audit = async (pg, where) => {
  // Evaluated, not put in the page: the built version's policy lets no script in, and these run there too.
  await pg.evaluate(axe);
  return pg.evaluate(async (at) => {
    const r = await window.axe.run(document.querySelector(at), {
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] },
    });
    return r.violations.map((v) => `${v.id}: ${v.nodes[0]?.target.join(" ")}`);
  }, where);
};
const give = (pg, files) => pg.locator(".documents input[type=file]").setInputFiles(files);
const asFitter = async (pg) => {
  await pg
    .getByRole("button", { name: /^Omnie/ })
    .first()
    .click();
  await pg.getByRole("menuitem", { name: "Se som montør" }).click();
  await pg.locator(".fitter-app").waitFor();
};

const browser = await launch();
{
  const pg = await open(browser);
  const before = await rows(pg).count();
  check("the project's documents are there, a line each, and no other project's", before === 4, `${before}`);

  // Added: seen before it is kept.
  await give(pg, [
    { name: "Kontrakt, tillæg.pdf", ...PDF },
    { name: "Snit B.pdf", ...PDF },
    { name: "side.html", mimeType: "text/html", buffer: Buffer.from("<script>1</script>") },
  ]);
  await waits(pg).waitFor();
  const kinds = await waits(pg)
    .locator("select")
    .evaluateAll((l) => l.map((s) => s.value));
  check("their kinds are guessed by their names", kinds.join() === "contract,drawing,other", kinds.join());
  check("what isn't taken is said", (await waits(pg).locator("[role=alert]").count()) === 1);
  check(
    "and nothing is shown to the crew unless it is said to be",
    (await waits(pg).locator("[role=switch][aria-checked=true]").count()) === 0,
  );
  const found = await audit(pg, ".documents");
  check("axe finds nothing, in the light", found.length === 0, found.join("; "));
  await waits(pg).locator("[type=submit]").click();
  check("one that isn't taken keeps the rest from being sent", (await rows(pg).count()) === before);
  await pg.getByRole("button", { name: "Tag side.html fra" }).click();
  await waits(pg).getByRole("switch", { name: "Vis Snit B.pdf til holdet" }).click();
  await waits(pg).locator("[type=submit]").click();
  await waits(pg).waitFor({ state: "detached" });
  check(
    "the two are kept, the newest first",
    (await rows(pg).count()) === before + 2 && /Snit B|Kontrakt/.test(await rows(pg).first().innerText()),
  );
  check("and it is said", flat(await pg.locator(".documents-said").innerText()) === "2 dokumenter er lagt på projektet.");
  check("and every one is listed", (await rows(pg).count()) === 6);

  // A link, by the keyboard alone.
  await pg.getByRole("button", { name: "Tilføj link" }).press("Enter");
  await waits(pg).waitFor();
  check("a link's address has the focus", await pg.evaluate(() => document.activeElement?.type === "url"));
  await pg.keyboard.type("javascript:alert(1)");
  await pg.keyboard.press("Enter");
  check("an address that isn't one is said to be", flat(await waits(pg).locator("[role=alert]").innerText()).startsWith("Adressen skal"));
  await pg.keyboard.press("ControlOrMeta+a");
  await pg.keyboard.type("https://tegninger.example.com/036/Snit%20C.pdf");
  await pg.keyboard.press("Enter");
  await waits(pg).waitFor({ state: "detached" });
  const link = row(pg, "Snit C.pdf").locator("a");
  check(
    "a link is called by the end of its address, and opens elsewhere without telling where from",
    (await link.getAttribute("href")) === "https://tegninger.example.com/036/Snit%20C.pdf" &&
      (await link.getAttribute("target")) === "_blank" &&
      (await link.getAttribute("rel")) === "noopener noreferrer",
  );
  const filter = pg.locator(".documents").getByRole("button", { name: /^Kontrakt \d$/ });
  await filter.click();
  check("with many, one kind is a press away", (await rows(pg).count()) === 2, `${await rows(pg).count()}`);
  await filter.click();
  check("and all of them again", (await rows(pg).count()) === 7);

  // Opened: a picture here, any other file saved.
  const picture = row(pg, "Facade mod gården.png").getByRole("button").first();
  await picture.click();
  const view = pg.locator(".picture-view img");
  await view.waitFor();
  await pg.waitForFunction(() => document.querySelector(".picture-view img")?.naturalWidth > 0);
  check("a picture opens over the page, from its own bytes", (await view.getAttribute("src")).startsWith("data:image/png;base64,"));
  await pg.keyboard.press("Escape");
  await view.waitFor({ state: "detached" });
  // The dialog hands the focus back once it is gone.
  await pg.waitForTimeout(200);
  check(
    "Escape closes it, and the focus is where it was",
    await picture.evaluate((e) => e === document.activeElement),
    await pg.evaluate(() => document.activeElement?.outerHTML.slice(0, 120)),
  );
  const [download] = await Promise.all([
    pg.waitForEvent("download"),
    row(pg, "Altan type A, snit.pdf").getByRole("button").first().click(),
  ]);
  check("any other file is saved under its name", download.suggestedFilename() === "Altan type A, snit.pdf", download.suggestedFilename());
  const saved = readFileSync(await download.path());
  check("as it came", saved.subarray(0, 5).toString() === "%PDF-");

  // Shown to the crew, or not.
  await pg.getByRole("button", { name: "Mere med Altan type A, snit.pdf" }).click();
  await pg.getByRole("menuitem", { name: "Skjul for holdet" }).click();
  await pg.waitForFunction(() => document.querySelector(".documents-said")?.textContent.includes("ikke længere"));
  check("hidden from the crew, its mark is gone", !(await row(pg, "Altan type A, snit.pdf").innerText()).includes("Holdet"));

  // Erased, with a reason only.
  await pg.getByRole("button", { name: "Mere med Kontrakt, tillæg.pdf" }).click();
  await pg.getByRole("menuitem", { name: "Slet…" }).click();
  const dialog = pg.getByRole("alertdialog");
  await dialog.getByRole("button", { name: "Slet for alle" }).click();
  check("without a reason it isn't erased", (await dialog.locator("[role=alert]").innerText()) === "Skriv hvorfor.");
  await dialog.locator("textarea").fill("Forkert projekt");
  await dialog.getByRole("button", { name: "Slet for alle" }).click();
  await dialog.waitFor({ state: "detached" });
  check("with one it is", (await rows(pg).filter({ hasText: "Kontrakt, tillæg.pdf" }).count()) === 0);
  const trail = pg.locator(".documents details");
  await trail.locator("summary").click();
  check("who and why stays, not what it was", /Forkert projekt/.test(await trail.innerText()) && !/tillæg/.test(await trail.innerText()));

  // The fitter's own page.
  await asFitter(pg);
  const theirs = pg.locator(".crew-documents");
  await theirs.waitFor();
  const text = flat(await theirs.innerText());
  check(
    "a fitter finds what is shown to their crews, by project",
    ["Strandvejen 12", "Snit B.pdf", "Facade mod gården.png", "Østerbrogade 88", "Altan type B, snit.pdf"].every((x) => text.includes(x)),
    text,
  );
  check("and nothing else: no contract, nothing hidden, no name of who put it there", !/kontrakt|type A|Demo/i.test(text), text);
  check("nor anything to change them with", (await theirs.getByRole("button", { name: /Mere med|Slet|Tilføj/ }).count()) === 0);
  const f = await audit(pg, ".crew-documents");
  check("axe finds nothing on the fitter's either", f.length === 0, f.join("; "));
  await pg.context().close();

  const dark = await open(browser, { dark: true });
  await give(dark, [{ name: "Snit.pdf", ...PDF }]);
  await waits(dark).waitFor();
  const inDark = await audit(dark, ".documents");
  check("nor in the dark", inDark.length === 0, inDark.join("; "));
  await dark.context().close();

  const en = await open(browser, { english: true });
  await give(en, [{ name: "a.html", mimeType: "text/html", buffer: Buffer.from("<p>") }]);
  await waits(en).waitFor();
  const words = flat(await en.locator(".documents").innerText());
  check(
    "in English every word is English",
    words.includes("Add files") && !/Tilføj|holdet|Slags|Navn|Kontrakt\b|Billede/.test(words),
    words,
  );
  await en.context().close();
}
await browser.close();

// ── On the tiles, on a phone and a tablet ───────────────────────────────────────────────────────────────────────────
{
  const tiles = await launch({ tiles: true });
  for (const [width, height] of [
    [320, 640],
    [390, 844],
    [834, 1194],
  ]) {
    const pg = await open(tiles, { width, height, touch: ENGINE !== "webkit" });
    const first = await pg.locator(".sections .panel:visible").first().getAttribute("aria-labelledby");
    check(`at ${width}px the documents are the first on Filer`, first === "documents-title", first ?? "");
    await give(pg, [{ name: "Entreprisekontrakt med et langt navn, tillæg nummer to.pdf", ...PDF }]);
    await waits(pg).waitFor();
    const seen = await pg.evaluate(() => {
      const low = [...document.querySelectorAll(".documents :is(button, a, select, input:not([type=file]))")]
        .filter((e) => !e.matches('[role="switch"], [aria-hidden="true"]') && e.getClientRects().length > 0)
        .map((e) => [e.getBoundingClientRect().height, e.textContent.slice(0, 30)])
        .filter(([h]) => h < 44);
      return { low, wide: document.documentElement.scrollWidth - innerWidth };
    });
    check(
      `at ${width}px each has a finger's room and the page is no wider`,
      (ENGINE === "webkit" || seen.low.length === 0) && seen.wide <= 0,
      JSON.stringify(seen),
    );
    if (width === 390) {
      await row(pg, "Facade mod gården.png").getByRole("button").first().click();
      await pg.locator(".picture-view img").waitFor();
      const over = await pg.evaluate(() => document.elementFromPoint(innerWidth / 2, innerHeight - 40)?.closest(".picture-view") !== null);
      check("a picture covers a phone, its bar of places too", over);
    }
    await pg.context().close();
  }
  await tiles.close();
}

for (const r of results) console.log(r);
if (errors.length) console.log(`FAIL  no page errors  (${errors.join(" | ")})`);
const failed = results.filter((r) => r.startsWith("FAIL")).length + (errors.length ? 1 : 0);
console.log(`\n${results.length - failed + (errors.length ? 1 : 0)} pass, ${failed} fail`);
process.exit(failed ? 1 : 0);
