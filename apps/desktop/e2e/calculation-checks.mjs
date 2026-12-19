// Kalkulationer (module 1) in the demo build (`vite --mode demo`): the demo's invented calculations, kept in the page's
// memory with the portal's rules (lib/demo/records.ts). A calculation opened, changed, undone, saved as a new version,
// its versions shown, approved with a reason and then read only; a new one and a copy; typing it fast (Enter down the
// lines and on into a new one, a line typed before brought back whole, a sum worked out in a field); a type removed and
// brought back by Undo; changes discarded; unsaved changes kept across the list and other places; English; a narrow
// window; and axe-core's WCAG 2.2 A and AA rules on the list and the editor, light and dark. Invented data only. Not part
// of run.mjs (the desktop's dev server has no records):
//
//   bunx vite --mode demo --port 4797 --strictPort     (in apps/desktop)
//   node apps/desktop/e2e/calculation-checks.mjs http://127.0.0.1:4797/
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { launch } from "./browser.mjs";

const axe = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const url = process.argv[2] ?? "http://127.0.0.1:4797/";
const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];

async function page(width = 1280) {
  const pg = await browser.newPage({ viewport: { width, height: 900 } });
  pg.on("pageerror", (e) => errors.push(String(e)));
  // A page closed with unsaved changes asks first: here, it is let go.
  pg.on("dialog", (d) => void d.accept());
  await pg.goto(url);
  await pg.getByRole("heading", { name: "Projekter" }).waitFor({ timeout: 30_000 });
  return pg;
}
const toCalculations = async (pg) => {
  await pg
    .getByRole("navigation")
    .getByRole("button", { name: /^Kalkulationer|^Estimates/ })
    .click();
  await pg.locator("table.calculations, .calculation-editor").first().waitFor();
};
const openDraft = async (pg) => {
  await pg.getByRole("button", { name: "Eksempelvej 7, tilbud" }).click();
  await pg.getByRole("heading", { name: "Eksempelvej 7, tilbud", level: 1 }).waitFor();
};
const kpis = (pg) =>
  pg
    .locator("dl.kpis")
    .innerText()
    .then((s) => s.replace(/\s+/g, " "));
const field = (pg, name) => pg.getByLabel(name, { exact: true });
const message = (pg) =>
  pg
    .locator(".calc-message")
    .innerText()
    .catch(() => "");
const listRows = (pg) => pg.locator("table.calculations tbody tr").allInnerTexts();

{
  const pg = await page();
  // The place: in the sidebar without a ⌘ number (the numbers stay as they were), and in Gå til.
  const nav = pg.getByRole("navigation").getByRole("button", { name: /^Kalkulationer/ });
  check("the sidebar offers Kalkulationer, without a ⌘ number", (await nav.count()) === 1 && !/⌘/.test(await nav.innerText()));
  await pg.keyboard.press("Meta+k");
  check("Gå til offers it", (await pg.getByRole("option", { name: /Kalkulationer/ }).count()) === 1);
  await pg.keyboard.press("Escape");

  await toCalculations(pg);
  const rows = await listRows(pg);
  check(
    "the list: the demo's two invented calculations, newest first, one approved",
    rows.length === 2 &&
      /Eksempelvej 7, tilbud.*Kladde/s.test(rows[0] ?? "") &&
      /Lyngby Hovedgade 22, solgt.*048.*Godkendt/s.test(rows[1] ?? ""),
    rows.join(" | "),
  );
  check("its summary counts them", /2 kalkulationer · 1 som kladde/.test(await pg.locator(".view-head").innerText()));

  await openDraft(pg);
  const start = await kpis(pg);
  check(
    "opened: the figures worked out by @omnie/finance",
    start.includes("276.504,90 kr.") && start.includes("394.800,00 kr.") && start.includes("30,0 %"),
    start,
  );

  // A change: the figures follow as it is typed.
  await field(pg, "Antal, Type A").fill("7");
  const seven = await kpis(pg);
  check("a type's count changed: cost and price follow", seven.includes("315.589,05 kr.") && seven.includes("450.600,00 kr."), seven);
  check(
    "unsaved: said beside the title, with a bar to save it",
    (await pg.locator(".calc-state").innerText()).includes("Ikke gemt") && (await pg.locator(".save-bar").count()) === 1,
  );

  // Something that isn't a number: said why, the figures as they were.
  const qty = field(pg, "Mængde, linje 1 i Type A");
  await qty.fill("1,2,3");
  check(
    "a quantity that isn't a number is said so, and changes nothing",
    (await qty.getAttribute("aria-invalid")) === "true" &&
      (await pg.getByText("Det er ikke et tal.").count()) === 1 &&
      (await kpis(pg)) === seven,
  );
  // A sum is worked out as it is typed, the result beside it, and shown in the field once left.
  await qty.fill("2*0,5");
  const sum = await pg.locator("text== 1").count();
  await qty.press("Tab");
  check(
    "a sum in a field is worked out: 2*0,5 is 1, said beside it, then shown",
    sum === 1 && (await qty.inputValue()) === "1" && (await kpis(pg)) === seven,
  );

  // Undo takes the count back (typed as one step).
  await pg.getByRole("button", { name: "Fortryd" }).first().click();
  check("Undo takes the count back", (await field(pg, "Antal, Type A").inputValue()) === "6" && (await kpis(pg)) === start, await kpis(pg));

  // Saved with a note: a new version, said; ⌘S as anywhere.
  await field(pg, "Antal, Type A").fill("8");
  await field(pg, "Hvad er ændret (valgfrit)").fill("Kunden vil have otte");
  await pg.keyboard.press("Meta+s");
  await pg.getByText("Gemt som version 2.").waitFor();
  check(
    "⌘S saves it as version 2, and the bar goes",
    /Version 2, gemt/.test(await pg.locator(".view-head").innerText()) && (await pg.locator(".save-bar").count()) === 0,
  );

  // Typing it fast: Enter goes down a column, and on the last line starts a new one as the one above, the focus in it.
  const lineCount = () => pg.locator("[aria-labelledby^=calc-group-]").first().locator("tbody tr").count();
  const before = await lineCount();
  await field(pg, "Beskrivelse, linje 1 i Type A").focus();
  await pg.keyboard.press("Enter");
  const down = await pg.evaluate(() => document.activeElement?.getAttribute("aria-label"));
  check("Enter in a description goes to the description below", down === "Beskrivelse, linje 2 i Type A", String(down));
  for (let i = 2; i < before; i++) await pg.keyboard.press("Enter");
  await pg.keyboard.press("Enter");
  const added = await pg.evaluate(() => document.activeElement?.getAttribute("aria-label"));
  check(
    "Enter on the last line starts a new one, the focus in its description",
    (await lineCount()) === before + 1 && added === `Beskrivelse, linje ${before + 1} i Type A`,
    `${await lineCount()} lines, ${added}`,
  );
  // A line typed before comes back whole: its unit, unit cost and budget line.
  await pg.keyboard.type("Glasværn");
  const n = before + 1;
  const unit = await field(pg, `Enhed, linje ${n} i Type A`).inputValue();
  const cost = await field(pg, `Enhedskost, linje ${n} i Type A`).inputValue();
  const line = await field(pg, `Budgetlinje, linje ${n} i Type A`).inputValue();
  check(
    "a description typed before brings its unit, cost and budget line",
    unit === "m²" && cost === "1450" && line === "14",
    `${unit} ${cost} ${line}`,
  );
  await field(pg, `Mængde, linje ${n} i Type A`).fill("2,4*3,1");
  check(
    "its quantity typed as a sum: the cost follows",
    (await pg.locator(`tr:has([aria-label="Mængde, linje ${n} i Type A"])`).innerText()).includes("10.788"),
  );

  // Discarded: back to what is saved, with Undo beside it.
  await pg.getByRole("button", { name: "Kassér ændringer" }).click();
  check("discarding goes back to the saved version", (await lineCount()) === before && (await message(pg)).includes("kasseret"));
  await pg.locator(".calc-message").getByRole("button", { name: "Fortryd" }).click();
  check("and Undo brings the changes back", (await lineCount()) === before + 1);
  await pg.getByRole("button", { name: "Kassér ændringer" }).click();

  // A type removed at once, said, Undo beside it: no question first.
  await pg.getByRole("button", { name: "Fjern: Fælles" }).click();
  const gone = (await pg.getByLabel("Typens navn", { exact: true }).count()) === 1;
  check("a type is removed at once, and said so", gone && (await message(pg)).includes("Fælles er fjernet."), await message(pg));
  await pg.locator(".calc-message").getByRole("button", { name: "Fortryd" }).click();
  check("Undo brings it back", (await pg.getByLabel("Typens navn", { exact: true }).count()) === 2);

  // Its versions, and an older one shown, read only.
  await pg.getByRole("button", { name: "Versioner" }).click();
  const history = pg.locator("section[aria-labelledby=calc-history]");
  const versions = await history.locator("li").allInnerTexts();
  check(
    "its versions, newest first, with the note",
    versions.length === 2 && /Version 2.*Kunden vil have otte/s.test(versions[0] ?? "") && /Version 1/.test(versions[1] ?? ""),
    versions.join(" | "),
  );
  await history.getByRole("button", { name: "Vis" }).click();
  await pg.getByText("Du ser version 1, ikke den nyeste.").waitFor();
  check(
    "version 1 shown: its figures, and nothing can be changed",
    (await kpis(pg)) === start &&
      (await field(pg, "Antal, Type A").isDisabled()) &&
      (await pg.getByRole("button", { name: "Godkend" }).count()) === 0,
  );
  await pg.getByRole("button", { name: "Tilbage til den nyeste" }).click();
  await pg.getByText("Du ser version 1").waitFor({ state: "detached" });

  // Approving: a reason is required; then it is frozen.
  await pg.getByRole("button", { name: "Godkend" }).click();
  const dialog = pg.getByRole("alertdialog");
  await dialog.waitFor();
  await dialog.getByRole("button", { name: "Godkend" }).click();
  check(
    "approving without a reason is refused, said in the dialog",
    (await dialog.getByText("Skriv hvorfor den godkendes.").count()) === 1,
  );
  await dialog.getByRole("textbox", { name: "Hvorfor den godkendes" }).fill("Accepteret af kunden");
  await dialog.getByRole("button", { name: "Godkend" }).click();
  await pg.locator(".calc-approved").waitFor();
  const approved = await pg.locator(".calc-approved").innerText();
  check(
    "approved: who, in which role, and why; nothing can be changed any more",
    /af Demo som Økonomi: “Accepteret af kunden”/.test(approved) &&
      (await field(pg, "Antal, Type A").isDisabled()) &&
      (await pg.getByRole("button", { name: "Godkend" }).count()) === 0 &&
      (await pg.getByRole("button", { name: "Fortryd" }).count()) === 0,
    approved,
  );

  // A copy to work from: not saved until it is, the original as it was.
  await pg.getByRole("button", { name: "Kopiér som ny" }).click();
  await pg.getByText("En kopi, ikke gemt endnu.").waitFor();
  check(
    "copied as new: its title says so, it can be changed, nothing saved yet",
    (await field(pg, "Titel").inputValue()) === "Eksempelvej 7, tilbud (kopi)" &&
      !(await field(pg, "Antal, Type A").isDisabled()) &&
      /Ikke gemt endnu/.test(await pg.locator(".view-head").innerText()),
  );
  // Back to the list without saving: kept, and said, not asked about.
  await pg.getByRole("button", { name: "Alle kalkulationer" }).click();
  await pg.locator("table.calculations").waitFor();
  const kept = await listRows(pg);
  check(
    "back to the list unsaved: the copy is kept, at the top, said not saved",
    kept.length === 3 && /\(kopi\).*Ny, ikke gemt/s.test(kept[0] ?? ""),
    kept.join(" | "),
  );
  await pg.getByRole("button", { name: "Eksempelvej 7, tilbud (kopi)" }).click();
  await pg.getByText("Dine ændringer, der ikke er gemt, er her stadig.").waitFor();
  await pg.getByRole("button", { name: "Gem", exact: true }).click();
  await pg.getByText("Gemt. Det er version 1.").waitFor();
  await pg.getByRole("button", { name: "Alle kalkulationer" }).click();
  await pg.locator("table.calculations").waitFor();
  const saved = await listRows(pg);
  check(
    "saved, the copy is on the list as a draft",
    saved.length === 3 && saved.filter((r) => /Ikke gemt/.test(r)).length === 0,
    saved.join(" | "),
  );

  // A new one: the newest calculation's budget lines, one type to start from.
  await pg.getByRole("button", { name: "Ny kalkulation" }).click();
  await pg.getByRole("heading", { name: "Ny kalkulation", level: 1 }).waitFor();
  const budget = await pg.locator("section[aria-labelledby=calc-budget] tbody tr").count();
  check("a new calculation starts with the newest one's budget lines", budget === 9, `${budget} rows`);
  await field(pg, "Enhedskost, linje 1 i Type A").fill("1000");
  check("its line priced: the cost is its unit cost", (await kpis(pg)).includes("1.000,00 kr."), await kpis(pg));

  // Gone to another place and back: the same calculation open, as it was left.
  await pg
    .getByRole("navigation")
    .getByRole("button", { name: /^Projekter/ })
    .click();
  await pg.getByRole("heading", { name: "Projekter" }).waitFor();
  await toCalculations(pg);
  check(
    "another place and back: the calculation open as it was left, not saved",
    (await field(pg, "Enhedskost, linje 1 i Type A").inputValue()) === "1000" && (await pg.locator(".save-bar").count()) === 1,
  );
  await pg.close();
}

{
  // English, a narrow window: the editor's tables scroll inside their panels, the page doesn't.
  const pg = await page(700);
  await pg
    .getByRole("button", { name: "Open menu" })
    .or(pg.getByRole("button", { name: "Åbn menu" }))
    .first()
    .click();
  await pg.getByRole("button", { name: "EN", exact: true }).click();
  await toCalculations(pg);
  await pg.getByRole("heading", { name: "Estimates", level: 1 }).waitFor();
  await openDraft(pg);
  const text = await kpis(pg);
  check("in English", text.includes("Contribution ratio (DG)") && text.includes("DKK"), text);
  const wide = await pg.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check("700px wide: nothing runs off the page", wide <= 0, `${wide}px`);
  await pg.close();
}

// axe-core's WCAG 2.2 A and AA rules on the list and the editor, light and dark.
for (const theme of ["light", "dark"]) {
  const pg = await page();
  if (theme === "dark") await pg.getByRole("button", { name: "Mørk" }).click();
  await toCalculations(pg);
  await pg.addScriptTag({ content: axe });
  const audit = () =>
    pg.evaluate(async () => {
      const r = await window.axe.run(document, {
        runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] },
      });
      return r.violations.map(
        (v) =>
          `${v.id}: ${v.nodes
            .map((n) => n.target.join(" "))
            .slice(0, 3)
            .join("; ")}`,
      );
    });
  const list = await audit();
  check(`axe, the list (${theme})`, list.length === 0, list.join(", "));
  await openDraft(pg);
  const editor = await audit();
  check(`axe, the editor (${theme})`, editor.length === 0, editor.join(", "));
  await pg.close();
}

check("no errors in the page", errors.length === 0, errors.join(" | "));
await browser.close();
console.log(results.join("\n"));
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
