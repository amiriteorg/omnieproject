// Kalkulationer (module 1) in the demo build (`vite --mode demo`): the demo's invented calculations, kept in the page's
// memory with the portal's rules (lib/demo/records.ts). A calculation opened, changed, undone, saved as a new version,
// its versions shown, approved with a reason and then read only; a new one and a copy; typing it fast (Enter down the
// lines and on into a new one, a line typed before brought back whole, a sum worked out in a field); a type removed and
// brought back by Undo; changes discarded; unsaved changes kept across the list and other places; English; a narrow
// window; to Excel and back (module 1c); the offer as a PDF (module 2); and axe-core's WCAG 2.2 A and AA rules on the list
// and the editor, light and dark. Invented data only. Not part
// of run.mjs (the desktop's dev server has no records):
//
//   bunx vite --mode demo --port 4797 --strictPort     (in apps/desktop)
//   node apps/desktop/e2e/calculation-checks.mjs http://127.0.0.1:4797/
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { crc32, deflateRawSync, inflateRawSync } from "node:zlib";
import { launch, pressButton } from "./browser.mjs";
import { fromMenu } from "./menu.mjs";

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

// A workbook's parts, and a workbook made of them again: what Excel does to a file the person changes, as far as this
// needs (a cell's value), with no library. Only the zip the writer makes (and this) is read.
function unzip(file) {
  const parts = new Map();
  const end = file.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  let at = file.readUInt32LE(end + 16);
  for (let n = file.readUInt16LE(end + 10); n > 0; n--) {
    const method = file.readUInt16LE(at + 10);
    const size = file.readUInt32LE(at + 20);
    const nameLength = file.readUInt16LE(at + 28);
    const name = file.subarray(at + 46, at + 46 + nameLength).toString("utf8");
    const local = file.readUInt32LE(at + 42);
    const start = local + 30 + file.readUInt16LE(local + 26) + file.readUInt16LE(local + 28);
    const data = file.subarray(start, start + size);
    parts.set(name, method === 8 ? inflateRawSync(data) : Buffer.from(data));
    at += 46 + nameLength + file.readUInt16LE(at + 30) + file.readUInt16LE(at + 32);
  }
  return parts;
}
function zip(parts) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, data] of parts) {
    const packed = deflateRawSync(data);
    const nameBytes = Buffer.from(name, "utf8");
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(20, 4);
    head.writeUInt16LE(8, 8);
    head.writeUInt16LE(0x21, 12);
    head.writeUInt32LE(crc32(data), 14);
    head.writeUInt32LE(packed.length, 18);
    head.writeUInt32LE(data.length, 22);
    head.writeUInt16LE(nameBytes.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(0x21, 14);
    central.writeUInt32LE(crc32(data), 16);
    central.writeUInt32LE(packed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(head, nameBytes, packed);
    centrals.push(central, nameBytes);
    offset += 30 + nameBytes.length + packed.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(parts.size, 8);
  end.writeUInt16LE(parts.size, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}
/** The workbook with its sheet changed as `edit` says. */
function edited(file, edit) {
  const parts = unzip(file);
  const sheet = "xl/worksheets/sheet1.xml";
  parts.set(sheet, Buffer.from(edit(parts.get(sheet).toString("utf8")), "utf8"));
  return zip(parts);
}
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const pick = (pg, name, buffer) => pg.locator('input[type="file"]').setInputFiles({ name, mimeType: XLSX, buffer });

{
  const pg = await page();
  await toCalculations(pg);
  // A calculation is found by its name, over its own list too, and a new one begun, from wherever one is.
  await pg.keyboard.press("Meta+k");
  await pg.keyboard.type("eksempelvej");
  const named = pg.getByRole("option", { name: /Eksempelvej 7, tilbud/ });
  await named.waitFor({ timeout: 10_000 });
  await pg.keyboard.press("Enter");
  await pg.getByRole("heading", { name: /Eksempelvej 7/, level: 1 }).waitFor({ timeout: 10_000 });
  check("Gå til finds a calculation by its name and opens it, over Kalkulationer itself", true);
  await pg.goto(`${url}#/tidslinje`);
  await pg.getByRole("heading", { name: "Tidslinje", level: 1 }).waitFor();
  await pg.keyboard.press("Meta+k");
  await pg.keyboard.type("nyt tilbud");
  await pg.keyboard.press("Enter");
  await pg.getByRole("heading", { name: /Ny kalkulation/, level: 1 }).waitFor({ timeout: 10_000 });
  check("Gå til begins a new one from another page", true);
  await pg.close();
}
{
  const pg = await page();
  // The place: in the sidebar without a ⌘ number (the numbers stay as they were), and in Gå til.
  const nav = pg.getByRole("navigation").getByRole("button", { name: /^Kalkulationer/ });
  check("the sidebar offers Kalkulationer, without a ⌘ number", (await nav.count()) === 1 && !/⌘/.test(await nav.innerText()));
  await pg.keyboard.press("Meta+k");
  check("Gå til offers it", (await pg.getByRole("option", { name: /Kalkulationer/ }).count()) === 1);
  // Chosen there, the place opens with the focus on its heading, not left on the page behind Gå til.
  await pg.keyboard.type("Kalkul");
  await pg.keyboard.press("Enter");
  await pg.getByRole("heading", { name: "Kalkulationer", level: 1 }).waitFor();
  await pg.waitForTimeout(200);
  check(
    "chosen in Gå til, Kalkulationer opens with the focus on its heading",
    await pg.locator("main h1").evaluate((e) => e === document.activeElement),
    await pg.evaluate(() => document.activeElement?.tagName ?? ""),
  );
  await toCalculations(pg);
  const rows = await listRows(pg);
  check(
    "the list: the demo's invented calculations, newest first, the sold one with its project",
    rows.length === 18 &&
      /Eksempelvej 7, tilbud.*394\.800.*Kladde/s.test(rows[0] ?? "") &&
      rows.some((r) => /Lyngby Hovedgade 22, solgt.*048.*Godkendt/s.test(r)),
    rows.join(" | "),
  );
  const says = (await pg.locator(".calculations-says").allInnerTexts()).join("|");
  check("the page says first what is being worked on, in kroner", /^\d+(,\d)?\s(mio\.|t)\skr\. under arbejde$/.test(says), says);
  check(
    "one sent or lost says so, and isn't counted as a draft",
    rows.some((r) => /Sendt/.test(r)) && rows.some((r) => /Tabt/.test(r)) && rows.filter((r) => /Kladde/.test(r)).length === 1,
    rows.join(" | "),
  );
  // How many there are of each is on Status, over the list; one chosen, the line says how many of them all are shown.
  const status = pg.locator('[data-facet="state"]');
  await status.click();
  const choices = pg.getByRole("dialog", { name: "Status" });
  await choices.waitFor();
  const counts = (await choices.locator("label").allInnerTexts()).map((c) => c.replace(/\s+/g, " ").trim());
  await choices.getByLabel(/^Kladde/).click();
  await pg.keyboard.press("Escape");
  const found = await pg.locator(".find-bar [role=status]").innerText();
  const drafts = await listRows(pg);
  check(
    "its filter counts them: 18 calculations, 1 of them a draft, and shows that one alone",
    counts.includes("Kladde 1") &&
      counts.reduce((n, c) => n + Number(/ (\d+)$/.exec(c)?.[1]), 0) === 18 &&
      found === "1 af 18" &&
      drafts.length === 1 &&
      /Eksempelvej 7, tilbud/.test(drafts[0]),
    `${counts.join(", ")} | ${found} | ${drafts.join(" | ")}`,
  );
  await pg.locator(".find-bar").getByRole("button", { name: "Ryd" }).click();

  // Opened from the keyboard, the calculation takes the focus on its heading: the row that had it is gone.
  await pg.getByRole("button", { name: "Eksempelvej 7, tilbud" }).focus();
  await pg.keyboard.press("Enter");
  await pg.getByRole("heading", { name: "Eksempelvej 7, tilbud", level: 1 }).waitFor();
  await pg.waitForTimeout(200);
  check(
    "opened from the list, the focus is on the calculation's heading",
    await pg.locator("main h1").evaluate((e) => e === document.activeElement),
    await pg.evaluate(() => document.activeElement?.tagName ?? ""),
  );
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
    /Version 2 · 15\. dec\. · Dorthe Dam/.test(await pg.locator(".view-head").innerText()) && (await pg.locator(".save-bar").count()) === 0,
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
    // Grouped, as a field not being typed in shows a number (the QC of 2026-12-20).
    unit === "m²" && cost === "1.450" && line === "14",
    `${unit} ${cost} ${line}`,
  );
  await field(pg, `Mængde, linje ${n} i Type A`).fill("2,4*3,1");
  check(
    "its quantity typed as a sum: the cost follows",
    (await pg.locator(`tr:has([aria-label="Mængde, linje ${n} i Type A"])`).innerText()).includes("10.788"),
  );

  // A DG of 100 % or more has no price: said in the field as it is typed, key by key, and the figures stay as they were
  // at the last DG that had one. (It once divided by zero and took the page, and the unsaved changes, with it.) The
  // discarding below takes it back.
  const dg = field(pg, "DG %");
  await dg.focus();
  await dg.press("Meta+a");
  for (const key of "10") await pg.keyboard.press(key);
  const atTen = await kpis(pg);
  await pg.keyboard.press("0");
  check(
    "a DG of 100 % is said to be out of range, and the page and its figures stay",
    (await dg.count()) === 1 &&
      (await dg.getAttribute("aria-invalid")) === "true" &&
      (await pg.getByText(/^Skriv et tal fra [-−]900 til 99,99\.$/).count()) === 1 &&
      (await pg.locator(".calculation-editor").count()) === 1 &&
      (await kpis(pg)) === atTen,
    await pg
      .locator("main")
      .innerText()
      .then((s) => s.replace(/\s+/g, " ").slice(0, 160)),
  );

  // Discarded: back to what is saved, with Undo beside it.
  await pg.getByRole("button", { name: "Kassér ændringer" }).click();
  check("discarding goes back to the saved version", (await lineCount()) === before && (await message(pg)).includes("kasseret"));
  await pg.locator(".calc-message").getByRole("button", { name: "Fortryd" }).click();
  check("and Undo brings the changes back", (await lineCount()) === before + 1);
  await pg.getByRole("button", { name: "Kassér ændringer" }).click();

  // A type removed at once, said, Undo beside it: no question first.
  await fromMenu(pg, "Fjern", "Mere om Fælles");
  const gone = (await pg.getByLabel("Typens navn", { exact: true }).count()) === 1;
  check("a type is removed at once, and said so", gone && (await message(pg)).includes("Fælles er fjernet."), await message(pg));
  await pg.locator(".calc-message").getByRole("button", { name: "Fortryd" }).click();
  check("Undo brings it back", (await pg.getByLabel("Typens navn", { exact: true }).count()) === 2);

  // Its versions, and an older one shown, read only.
  await fromMenu(pg, "Versioner");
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
  await pressButton(pg.getByRole("button", { name: "Godkend" }));
  const dialog = pg.getByRole("alertdialog");
  await dialog.waitFor();
  const reason = dialog.getByRole("textbox", { name: "Hvorfor den godkendes" });
  check("the dialog opens with the focus in its reason, ready to type", await reason.evaluate((e) => e === document.activeElement));
  await pg.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  // The dialog gives the focus back just after it is gone (Radix, in a timeout): waited for, at most 2 s.
  await pg
    .waitForFunction(() => document.activeElement?.textContent?.trim() === "Godkend", null, { timeout: 2_000 })
    .catch(() => undefined);
  const back = await pg.getByRole("button", { name: "Godkend" }).evaluate((e) => e === document.activeElement);
  check("Escape closes it, and the focus goes back to Godkend", back);
  if (back) await pg.keyboard.press("Enter");
  else await pg.getByRole("button", { name: "Godkend" }).click();
  await dialog.waitFor();
  check("a reason is written for them, to be written over", (await reason.inputValue()) === "Gennemgået og godkendt");
  await reason.fill("");
  await dialog.getByRole("button", { name: "Godkend" }).click();
  check(
    "approving without a reason is refused, said in the dialog",
    (await dialog.getByText("Skriv hvorfor den godkendes.").count()) === 1,
  );
  await reason.focus();
  await pg.keyboard.type("Accepteret af kunden");
  await pg.keyboard.press("Meta+Enter");
  const sent = await dialog.waitFor({ state: "detached", timeout: 5_000 }).then(
    () => true,
    () => false,
  );
  check("⌘Enter in the reason approves", sent);
  if (!sent) await dialog.getByRole("button", { name: "Godkend" }).click();
  await pg.locator(".calc-approved").waitFor();
  // Godkend goes once the approval is drawn, and the focus with it: waited for, at most 2 s.
  await pg
    .waitForFunction(() => document.activeElement === document.querySelector("main h1"), null, { timeout: 2_000 })
    .catch(() => undefined);
  check(
    "approved, the focus goes to the page's heading, as Godkend is gone",
    await pg.locator("main h1").evaluate((e) => e === document.activeElement),
    await pg.evaluate(() => `${document.activeElement?.tagName} ${document.activeElement?.textContent?.slice(0, 40)}`),
  );
  const approved = await pg.locator(".calc-approved").innerText();
  check(
    "approved: who, in which role, and why; nothing can be changed any more",
    /af Dorthe Dam som Ledelse: “Accepteret af kunden”/.test(approved) &&
      (await field(pg, "Antal, Type A").isDisabled()) &&
      (await pg.getByRole("button", { name: "Godkend" }).count()) === 0 &&
      (await pg.getByRole("button", { name: "Fortryd" }).count()) === 0,
    approved,
  );

  // A copy to work from: not saved until it is, the original as it was.
  await fromMenu(pg, "Kopiér som ny");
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
    kept.length === 19 && /\(kopi\).*Ny, ikke gemt/s.test(kept[0] ?? ""),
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
    saved.length === 19 && saved.filter((r) => /Ikke gemt/.test(r)).length === 0,
    saved.join(" | "),
  );

  // A new one: the newest calculation's budget lines, one type to start from.
  await pg.getByRole("button", { name: "Ny kalkulation" }).click();
  await pg.getByRole("heading", { name: "Ny kalkulation", level: 1 }).waitFor();
  await pg.waitForTimeout(200);
  // In its title, selected, ready to be named (the audit of 2026-12-20, Sales 5; the QC the same day: three Tabs away).
  const naming = await pg.evaluate(() => {
    const el = document.activeElement;
    return el instanceof HTMLInputElement
      ? {
          label: el.getAttribute("aria-label") ?? el.closest("label")?.textContent?.trim().split("\n")[0] ?? "",
          all: el.selectionStart === 0 && el.selectionEnd === el.value.length,
        }
      : { tag: el?.tagName ?? "" };
  });
  check("a new calculation opens in its title, selected", naming.label?.startsWith("Titel") && naming.all === true, JSON.stringify(naming));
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
    (await field(pg, "Enhedskost, linje 1 i Type A").inputValue()) === "1.000" && (await pg.locator(".save-bar").count()) === 1,
  );
  // The audit of 2026-12-21 (sales 4): a press between "18.500"'s digits and a 9 made "198500". A press that brings a
  // number field the focus chooses the whole number, so what is typed replaces it; a press once it has the focus puts
  // the caret, to change one digit.
  const unitCost = field(pg, "Enhedskost, linje 1 i Type A");
  const box = await unitCost.boundingBox();
  await pg.mouse.click(box.x + box.width - 18, box.y + box.height / 2);
  await pg.keyboard.type("9");
  const replaced = await unitCost.inputValue();
  // Read again: the figures the 9 changed may have moved the field.
  const again = await unitCost.boundingBox();
  await pg.mouse.click(again.x + again.width - 4, again.y + again.height / 2);
  await pg.keyboard.type("5");
  const inserted = await unitCost.inputValue();
  check(
    "pressed into, a number is chosen whole and replaced; pressed again, a digit goes in at the caret",
    replaced === "9" && inserted === "95",
    `${replaced} / ${inserted}`,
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

// Excel (module 1c): the calculation saved as a workbook with live formulas (the browser's save dialog stood in for, as in
// web-checks.mjs: a test can't press a system dialog), read back as it is, read back changed (the figures follow, Undo
// takes it back), a cell that can't be read said by its name, a file that isn't one refused, a file dropped on the page,
// and a new calculation from a file on the list. Written and read by the WebAssembly, as in the web build.
{
  const pg = await page();
  await pg.evaluate(() => {
    window.__saved = [];
    window.showSaveFilePicker = async (options) => ({
      name: options.suggestedName,
      createWritable: async () => ({
        write: async (blob) => {
          window.__saved.push({ name: options.suggestedName, bytes: [...new Uint8Array(await blob.arrayBuffer())] });
        },
        close: async () => {},
      }),
    });
  });
  await toCalculations(pg);
  await openDraft(pg);
  const before = await kpis(pg);
  await fromMenu(pg, "Eksportér til Excel");
  await pg.getByText(/^Gemt som .+\.xlsx\.$/).waitFor({ timeout: 15_000 });
  const saved = await pg.evaluate(() => window.__saved);
  // Type A's count, whichever style the file gives it.
  const SIX = /<c r="C10" s="(\d+)"><v>6<\/v><\/c>/;
  const file = Buffer.from(saved[0]?.bytes ?? []);
  const parts = file.length > 0 ? unzip(file) : new Map();
  const sheet = parts.get("xl/worksheets/sheet1.xml")?.toString("utf8") ?? "";
  check(
    "Eksportér til Excel: a workbook named after the calculation, its figures live formulas with Omnie's beside them",
    saved.length === 1 &&
      /^Eksempelvej-7-tilbud-\d{4}-\d{2}-\d{2}\.xlsx$/.test(saved[0].name) &&
      /<c r="J4" s="\d+"><f>SUM\(H10,H18\)<\/f><v>276504\.9<\/v><\/c>/.test(sheet) &&
      SIX.test(sheet) &&
      sheet.includes('hidden="1"') &&
      (parts.get("xl/workbook.xml")?.toString("utf8") ?? "").includes('fullCalcOnLoad="1"'),
    `${saved[0]?.name} ${file.length} bytes`,
  );

  await pick(pg, "kalkulation.xlsx", file);
  await pg.getByText("kalkulation.xlsx er som kalkulationen. Intet er ændret.").waitFor({ timeout: 15_000 });
  check("read back as it was saved: nothing changed", (await kpis(pg)) === before && !(await pg.locator(".save-bar").count()));

  // Type A counted 8 times rather than 6, in Excel.
  const eight = edited(file, (x) => x.replace(SIX, '<c r="C10" s="$1"><v>8</v></c>'));
  await pick(pg, "rettet.xlsx", eight);
  await pg.getByText("Indlæst fra rettet.xlsx. Gem for at beholde det.").waitFor({ timeout: 15_000 });
  const after = await kpis(pg);
  check(
    "read back changed: the count is 8, the figures follow, and it isn't saved yet",
    (await field(pg, "Antal, Type A").inputValue()) === "8" && after !== before && (await pg.locator(".save-bar").count()) === 1,
    after,
  );
  await pg.locator(".calc-message").getByRole("button", { name: "Fortryd" }).click();
  check("Undo takes the file back", (await kpis(pg)) === before && (await field(pg, "Antal, Type A").inputValue()) === "6");

  const unreadable = edited(file, (x) => x.replace(SIX, '<c r="C10" s="$1" t="inlineStr"><is><t>seks</t></is></c>'));
  await pick(pg, "seks.xlsx", unreadable);
  const said = await pg.getByRole("alert").filter({ hasText: "seks.xlsx" }).innerText({ timeout: 15_000 });
  check(
    "a cell that can't be read is said by its name, with the way to put it right, and nothing is changed",
    said === "seks.xlsx blev ikke indlæst: C10: ikke et tal.\nRet i regnearket" && (await kpis(pg)) === before,
    said,
  );
  const other = edited(file, (x) => x.replace("omnie-calculation:1", "Projekt"));
  await pick(pg, "andet.xlsx", other);
  const refused = await pg.getByRole("alert").filter({ hasText: "andet.xlsx" }).innerText({ timeout: 15_000 });
  check(
    "a workbook that isn't an Omnie calculation is refused, saying so",
    /^andet\.xlsx er ikke en kalkulation fra Omnie\./.test(refused),
    refused,
  );

  // Dropped anywhere on the window: said while it is dragged over, read when it is let go.
  const drag = (type) =>
    pg.evaluate(
      ([kind, bytes]) => {
        const data = new DataTransfer();
        data.items.add(new File([new Uint8Array(bytes)], "sluppet.xlsx", { type: "application/octet-stream" }));
        // Over the sidebar, outside the editor: the whole window takes the file.
        document.querySelector("nav")?.dispatchEvent(new DragEvent(kind, { dataTransfer: data, bubbles: true, cancelable: true }));
      },
      [type, [...eight]],
    );
  await drag("dragenter");
  await drag("dragover");
  const hint = await pg.locator(".drop-hint").innerText();
  await drag("drop");
  await pg.getByText("Indlæst fra sluppet.xlsx. Gem for at beholde det.").waitFor({ timeout: 15_000 });
  check(
    "a file dropped anywhere on the window (here the sidebar): the page says to let go, then reads it",
    hint === "Slip filen for at indlæse den" && (await pg.locator(".drop-hint").count()) === 0 && (await kpis(pg)) === after,
  );
  await pg.locator(".calc-message").getByRole("button", { name: "Fortryd" }).click();

  // On the list: a new calculation from a file, named as the file says, not saved yet.
  await pg.getByRole("button", { name: "Alle kalkulationer" }).click();
  await pick(pg, "fra-excel.xlsx", eight);
  await pg.getByRole("heading", { name: "Eksempelvej 7, tilbud", level: 1 }).waitFor({ timeout: 15_000 });
  check(
    "Ny fra Excel: a new calculation from the file, not saved yet",
    (await message(pg)) === "Indlæst fra fra-excel.xlsx: en ny kalkulation, ikke gemt endnu." &&
      (await kpis(pg)) === after &&
      (await pg.locator(".view-head").innerText()).split("Ikke gemt").length === 2 &&
      /Ikke gemt endnu/.test(await pg.locator(".view-head").innerText()),
    await message(pg),
  );
  await pg.close();
}

// Tilbud (module 2): the offer's panel on a saved calculation. What to look at first (nobody to send it to) with the way to
// it; the PDF, numbered by the record's version, with its prices and never its cost; a type's unit and its text for the
// offer; a draft without saving, then saved and made in one press; a typed number outside its range said; two types of
// one name told apart in one step, which Undo takes back; the recipient, which keeps itself and is blanked for good; and
// a new calculation starting from the newest one's words. Written by the WebAssembly, as in the web build.
{
  const pg = await page();
  await pg.evaluate(() => {
    window.__saved = [];
    window.showSaveFilePicker = async (options) => ({
      name: options.suggestedName,
      createWritable: async () => ({
        write: async (blob) => {
          window.__saved.push({ name: options.suggestedName, bytes: [...new Uint8Array(await blob.arrayBuffer())] });
        },
        close: async () => {},
      }),
    });
  });
  const lastPdf = async () => {
    const saved = await pg.evaluate(() => window.__saved.at(-1));
    return { name: saved?.name ?? "", text: Buffer.from(saved?.bytes ?? []).toString("latin1") };
  };
  const offer = pg.locator(".calc-offer");
  const flaws = () => offer.locator("[data-flaw]").evaluateAll((els) => els.map((e) => e.getAttribute("data-flaw")));
  const status = () => offer.getByRole("status").innerText();
  await toCalculations(pg);
  await openDraft(pg);

  check(
    "the panel: the offer's words start as the defaults, and what to look at is the type's name and who it is to",
    (await field(pg, "Gyldigt i dage").inputValue()) === "30" &&
      (await field(pg, "Moms %").inputValue()) === "25" &&
      JSON.stringify(await flaws()) === '["default-name","no-recipient"]',
    JSON.stringify(await flaws()),
  );
  await offer.getByRole("button", { name: "Skriv modtager" }).click();
  const focused = await pg.evaluate(() => document.activeElement?.classList.contains("calc-offer-to") === true);
  await pg.keyboard.type("Andelsboligforeningen Eksempelgården\nEksempelvej 7\n8000 Aarhus C");
  check(
    "Skriv modtager goes to the field; with a recipient only the name Omnie gave the type is left to look at",
    focused && (await flaws()).join() === "default-name",
  );

  // The audit of 2026-12-21: a DG of -50 showed its DB in plain ink, and one of 95 was said nowhere. At a loss DB and DG
  // say so with the icon and the word, and the offer has it to look at, with the way to the price; so has a DG that high.
  const dg = field(pg, "DG %");
  const dgWas = await dg.inputValue();
  const typeDg = async (value) => {
    await dg.focus();
    await dg.press("Meta+a");
    for (const key of value) await pg.keyboard.press(key);
  };
  await typeDg("-50");
  const db = pg.locator("dl.kpis .kpi").filter({ hasText: "Dækningsbidrag (DB)" });
  const said = await offer
    .locator('[data-flaw="loss"]')
    .innerText()
    .catch(() => "");
  check(
    "at a loss, DB says so with the icon and the word, and the offer has it to look at",
    (await db.locator("svg").count()) === 1 && (await db.innerText()).includes("Tab") && /^Prisen er [\d.,]+ under kostprisen\./.test(said),
    `${(await db.innerText()).replace(/\s+/g, " ")} | ${said}`,
  );
  // The DG field had the focus from typing: taken off it, so it is the button that brings it back. Where nothing is said,
  // there is no way to the price: the check below fails, and the rest still runs.
  await dg.blur();
  await pg
    .locator('[data-flaw="loss"]')
    .getByRole("button", { name: "Gå til prisen" })
    .click({ timeout: 5_000 })
    .catch(() => {});
  check("Gå til prisen goes to the DG", await dg.evaluate((e) => e === document.activeElement));
  await typeDg("95");
  const high = await offer
    .locator('[data-flaw="high-margin"]')
    .innerText()
    .catch(() => "");
  check(
    "a DG of 95 % is something to look at; nothing is a loss",
    high.replace(/\s+/g, " ").startsWith("DG 95,0 % er usædvanlig høj.") &&
      (await db.locator("svg").count()) === 0 &&
      !(await flaws()).includes("loss"),
    `${high} | ${await db.locator("svg").count()} icons | ${JSON.stringify(await flaws())}`,
  );
  await typeDg(dgWas);
  check("with the DG back, only the name is left to look at", (await flaws()).join() === "default-name", JSON.stringify(await flaws()));

  const cost = (await kpis(pg)).match(/Kostpris ([\d.,]+)/)?.[1] ?? "?";
  await offer.getByRole("button", { name: "Tilbud som PDF" }).click();
  await offer.getByText(/^Gemt som tilbud-.+\.pdf\.$/).waitFor({ timeout: 15_000 });
  const numbered = await lastPdf();
  const offerNr = numbered.name.slice(7, 15);
  check(
    "the panel says the number the offer was given",
    (await offer.getByText(`Tilbud nr. ${offerNr}`, { exact: true }).count()) === 1,
    offerNr,
  );
  check(
    "Tilbud som PDF: numbered in the year's own series, its prices and recipient, never its cost, no draft mark",
    /^tilbud-\d{4}-\d{3}-\d{4}-\d{2}-\d{2}\.pdf$/.test(numbered.name) &&
      numbered.text.includes(`(${offerNr}) Tj`) &&
      numbered.text.includes(`(Tilbud ${offerNr} \\267 v1) Tj`) &&
      numbered.text.startsWith("%PDF-1.") &&
      numbered.text.includes("(Tilbud nr.) Tj") &&
      numbered.text.includes("(Eksempelvej 7) Tj") &&
      numbered.text.includes("(I alt inkl. moms) Tj") &&
      numbered.text.includes("(F\\346lles) Tj") &&
      !numbered.text.includes(cost) &&
      !numbered.text.includes("UDKAST"),
    `${numbered.name}, cost ${cost}`,
  );

  // Any trade: Type A by the square metre, with a text for the offer; the payment written once.
  await field(pg, "Enhed, Type A").fill("m²");
  await field(pg, "Tekst til tilbuddet, Type A").fill("Galvaniseret stål, glasværn og bund i hårdtræ.");
  await field(pg, "Betaling").fill("Netto 8 dage.");
  await field(pg, "Moms %").fill("120");
  const range = await offer.getByText("Skriv et tal fra 0 til 100.").count();
  await field(pg, "Moms %").fill("25");
  check(
    "changed and not saved: the press saves first, a draft is offered beside it, never called ready, and 120 % VAT is said, not kept",
    range === 1 &&
      (await offer.getByRole("button", { name: "Gem og lav tilbud som PDF" }).count()) === 1 &&
      (await flaws()).includes("draft") &&
      (await offer.getByText("Intet at se på").count()) === 0,
  );
  await offer.getByRole("button", { name: "Lav et udkast uden at gemme" }).click();
  await offer.getByText(/^Gemt som tilbud-\d{4}-\d{2}-\d{2}\.pdf\.$/).waitFor({ timeout: 15_000 });
  const draft = await lastPdf();
  check(
    "a draft: no number, UDKAST across the page, the type counted in its own unit, and nothing saved",
    draft.text.includes("(UDKAST) Tj") &&
      draft.text.includes("(6 m\\262) Tj") &&
      !draft.text.includes("(Tilbud nr.) Tj") &&
      (await pg.locator(".save-bar").count()) === 1,
    draft.name,
  );
  await offer.getByRole("button", { name: "Gem og lav tilbud som PDF" }).click();
  await offer.getByText(/^Gemt som tilbud-\d{4}-\d{3}-\d{4}-\d{2}-\d{2}\.pdf\.$/).waitFor({ timeout: 15_000 });
  const second = await lastPdf();
  check(
    "Gem og lav tilbud som PDF: saved as version 2 and made from it with the same number, its text under the type's name",
    (await message(pg)) === "Gemt som version 2." &&
      (await pg.locator(".save-bar").count()) === 0 &&
      second.name === numbered.name &&
      second.text.includes(`(Tilbud ${offerNr} \\267 v2) Tj`) &&
      second.text.includes("(Galvaniseret st\\345l") &&
      second.text.includes("(Netto 8 dage.) Tj") &&
      !second.text.includes("UDKAST"),
    `${second.name}: ${await status()}`,
  );

  // Two types of one name: told apart in one step, which Undo takes back.
  await pg.getByLabel("Typens navn", { exact: true }).nth(1).fill("Type A");
  const same = await flaws();
  await offer.getByRole("button", { name: "Kald den Type A (2)" }).click();
  const renamed = await pg.getByLabel("Typens navn", { exact: true }).nth(1).inputValue();
  await pg.getByRole("button", { name: "Fortryd" }).first().click();
  check(
    "two types called Type A: found, told apart as Type A (2) in one step, and Undo takes it back",
    same.includes("same-name") &&
      renamed === "Type A (2)" &&
      (await pg.getByLabel("Typens navn", { exact: true }).nth(1).inputValue()) === "Type A",
    `${JSON.stringify(same)} ${renamed}`,
  );
  // The audit of 2026-12-21 (sales 9): the Enter hint stood under every type. Said once now, under the first.
  const types = await pg.getByLabel("Typens navn", { exact: true }).count();
  const hints = await pg.getByText("Enter går til linjen nedenunder; på den sidste starter den en ny.", { exact: true }).count();
  check("with two types, the Enter hint is said once", types >= 2 && hints === 1, `${types} types, ${hints} hints`);

  // A type without a name: Gå til typen puts the person in its name.
  await pg.getByLabel("Typens navn", { exact: true }).first().fill("");
  const unnamed = await flaws();
  await offer.locator('[data-flaw="unnamed"]').getByRole("button", { name: "Gå til typen" }).click();
  const inName = await pg.evaluate(() => document.activeElement === document.querySelector(".calc-group input"));
  await pg.getByRole("button", { name: "Fortryd" }).first().click();
  check(
    "a type without a name: found, and Gå til typen puts the person in its name",
    unnamed.includes("unnamed") && inName && (await pg.getByLabel("Typens navn", { exact: true }).first().inputValue()) === "Type A",
    JSON.stringify(unnamed),
  );

  // The recipient keeps itself, beside the calculation (ADR-0010 amendment 2): there again after the list.
  await pg.locator(".calc-offer-kept", { hasText: "Gemt på tilbuddet." }).waitFor({ timeout: 5_000 });
  await pg.getByRole("button", { name: "Alle kalkulationer" }).click();
  await openDraft(pg);
  check(
    "the recipient keeps itself, and is there again after the list",
    (await pg.locator(".calc-offer-to").inputValue()) === "Andelsboligforeningen Eksempelgården\nEksempelvej 7\n8000 Aarhus C",
  );
  await pg.getByRole("button", { name: "Slet for altid" }).click();
  await pg.getByRole("alertdialog").getByRole("button", { name: "Slet for altid" }).click();
  await pg.getByRole("alertdialog").waitFor({ state: "detached" });
  await pg.waitForFunction(() => document.querySelector(".calc-offer-to")?.value === "", null, { timeout: 5_000 }).catch(() => {});
  check(
    "blanked for good, after being asked",
    (await pg.locator(".calc-offer-to").inputValue()) === "" && (await pg.getByRole("button", { name: "Slet for altid" }).count()) === 0,
  );
  await pg
    .getByRole("button", { name: "Kassér ændringer" })
    .click()
    .catch(() => {});
  await pg.getByRole("button", { name: "Alle kalkulationer" }).click();
  await pg.getByRole("button", { name: "Ny kalkulation" }).click();
  await pg.getByRole("heading", { name: "Ny kalkulation", level: 1 }).waitFor();
  check(
    "a new calculation starts from the newest one's words: its payment, never its title, and no recipient",
    (await field(pg, "Betaling").inputValue()) === "Netto 8 dage." &&
      (await field(pg, "Overskrift").inputValue()) === "" &&
      (await pg.locator(".calc-offer-to").inputValue()) === "",
  );
  await pg.close();
}

// On a phone the lines' table scrolls inside its panel, the page doesn't (the QC of 2026-12-20: the hidden name of the actions'
// column was placed against the page, beyond the table, and widened it by 299px).
{
  const pg = await page();
  await toCalculations(pg);
  await openDraft(pg);
  await pg.setViewportSize({ width: 390, height: 844 });
  await pg.waitForTimeout(200);
  const wide = await pg.evaluate(() => document.documentElement.scrollWidth);
  check("a calculation on a phone: the page doesn't scroll sideways", wide <= 390, `${wide}px`);
  await pg.close();
}

// A sold (approved) calculation offers its budget in one press, rather than the way round by the sidebar and Budgetter's
// list (the QC of 2026-12-20).
{
  const pg = await page();
  await toCalculations(pg);
  await pg.getByRole("button", { name: "Lyngby Hovedgade 22, solgt" }).click();
  await pg.getByRole("heading", { name: "Lyngby Hovedgade 22, solgt", level: 1 }).waitFor();
  const offered = await pg.getByRole("button", { name: "Lav budget" }).count();
  check("an approved calculation offers Lav budget", offered === 1, `${offered}`);
  if (offered === 1) {
    await pg.getByRole("button", { name: "Lav budget" }).click();
    await pg.getByRole("heading", { name: "048 Lyngby Hovedgade 22: Oprindeligt budget", level: 1 }).waitFor({ timeout: 10_000 });
    const basis = await pg.locator(".budget-basis").innerText();
    check("…which makes it in Budgetter, from that calculation", basis === "Fra “Lyngby Hovedgade 22, solgt”, version 1", basis);
  }
  await pg.close();
}

// A job sold before e-conomic has its number (the usability test of 2026-12-22): its quote froze on no project, so no
// payment plan could be made from it, and no field took a number the page hadn't read.
{
  const pg = await page();
  await toCalculations(pg);
  await openDraft(pg);
  const project = pg.locator(".calculation-editor").getByLabel("Projekt", { exact: true });
  await project.selectOption({ label: "Nyt projektnummer…" });
  await pg.keyboard.type("051");
  await pg.keyboard.press("Meta+s");
  await pg
    .getByText("Version 2 er gemt", { exact: false })
    .waitFor({ timeout: 5_000 })
    .catch(() => {});
  check(
    "a number typed is saved by ⌘S from its field, and says how it joins up",
    (await project.inputValue()) === "051" &&
      (await pg.locator(".project-unknown").count()) === 1 &&
      (await pg.locator("main").innerText()).includes("Version 2"),
    `${await project.inputValue()} | ${await message(pg)}`,
  );
  await project.selectOption({ label: "Intet projekt" });
  await pg.keyboard.press("Meta+s");
  await pg
    .getByText("Version 3", { exact: false })
    .first()
    .waitFor({ timeout: 5_000 })
    .catch(() => {});

  await pg.getByRole("button", { name: "Godkend", exact: true }).click();
  const dialog = pg.getByRole("alertdialog");
  await dialog.waitFor();
  const number = dialog.getByLabel("Projekt", { exact: true });
  await number.selectOption({ label: "Nyt projektnummer…" });
  await pg.keyboard.press("Escape");
  check(
    "Escape leaves the number's field, not the dialog, and the focus stays on it",
    (await dialog.count()) === 1 && (await number.evaluate((e) => e.tagName === "SELECT" && e === document.activeElement)),
  );
  await number.selectOption({ label: "Nyt projektnummer…" });
  await pg.keyboard.type("052");
  await pg.keyboard.press("Enter");
  check(
    "a new number is taken with Enter, and nothing is approved yet",
    (await number.inputValue()) === "052" && (await dialog.count()) === 1 && (await dialog.getByRole("alert").count()) === 0,
    await number.inputValue(),
  );
  await dialog.getByRole("textbox", { name: "Hvorfor den godkendes" }).fill("Accepteret af kunden");
  await dialog.getByRole("button", { name: "Godkend" }).click();
  await pg.locator(".calc-approved").waitFor();
  check("sold with its project on it", (await project.inputValue()) === "052" && (await project.isDisabled()), await project.inputValue());
  await pg.getByRole("button", { name: "Lav budget" }).click();
  const made = await pg
    .getByRole("heading", { name: "052 Eksempelvej 7, tilbud: Oprindeligt budget", level: 1 })
    .waitFor({ timeout: 10_000 })
    .then(
      () => true,
      () => false,
    );
  check("…its budget is made for that project", made, await pg.locator("main h1").innerText());
  await pg.getByRole("button", { name: "Betalingsplaner" }).first().click();
  const waiting = pg.locator(".payment-plans-waiting");
  await waiting.waitFor();
  check("…and its payment plan can be made from it", (await waiting.innerText()).includes("052"), await waiting.innerText());
  await pg.close();
}

// The QC of 2026-12-20: amounts in the fields had no thousands separators ("2547200" under "2.547.200,00 kr."), and an
// approved calculation's fields were grey boxes at half opacity (about 3.2:1). A number field shows its number grouped
// when it isn't being typed in, and as typed while it is; an approved record's fields read as text, in ink.
{
  const pg = await page();
  await toCalculations(pg);
  await openDraft(pg);
  const numbers = pg.locator(".calculation-editor input[inputmode=decimal]");
  const values = await numbers.evaluateAll((is) => is.map((i) => i.value));
  const at = values.findIndex((v) => /^\d{1,3}(\.\d{3})+(,\d+)?$/.test(v));
  check("an amount not being typed in is grouped by thousands", at >= 0, values.slice(0, 10).join(" | "));
  if (at >= 0) {
    const one = numbers.nth(at);
    const shown = await one.inputValue();
    // Reached by Tab, as a person moving through the fields reaches it.
    await one.focus();
    await pg.keyboard.press("Shift+Tab");
    await pg.keyboard.press("Tab");
    const typing = await one.inputValue();
    const selected = await one.evaluate((i) => i.selectionStart === 0 && i.selectionEnd === i.value.length);
    check(
      "…and as typed while it has the focus, all of it selected, so typing replaces it",
      typing === shown.replaceAll(".", "") && selected,
      `${shown} → ${typing}, selected ${selected}`,
    );
    await one.fill("1234,5");
    await pg.keyboard.press("Tab");
    check("a number typed is grouped once the field is left", (await one.inputValue()) === "1.234,50", await one.inputValue());
    // Not focused, then all of it selected and typed over in one go (as Playwright's fill does): the marks go before the
    // selection is made, so the number is replaced, not added to (a stade's value read "31389003000000").
    await one.fill("2000000");
    await pg.keyboard.press("Tab");
    check("a grouped number selected and typed over is replaced", (await one.inputValue()) === "2.000.000", await one.inputValue());
    const caret = await one.evaluate(async (i) => {
      i.setSelectionRange(5, 5); // after "2.000"
      i.focus();
      await new Promise((done) => setTimeout(done, 0)); // the focus handled
      return { value: i.value, at: i.selectionStart };
    });
    check(
      "a caret in a grouped number stays by its digit when the marks go",
      caret.value === "2000000" && caret.at === 4,
      JSON.stringify(caret),
    );
  }
  await pg.close();
}
{
  const pg = await page();
  await toCalculations(pg);
  await pg.getByRole("button", { name: "Lyngby Hovedgade 22, solgt" }).click();
  await pg.getByRole("heading", { name: "Lyngby Hovedgade 22, solgt", level: 1 }).waitFor();
  const locked = await pg
    .locator(".calculation-editor input[inputmode=decimal]")
    .first()
    .evaluate((i) => {
      const probe = document.createElement("span");
      probe.style.color = "var(--ink)";
      document.body.append(probe);
      const ink = getComputedStyle(probe).color;
      probe.remove();
      const s = getComputedStyle(i);
      return { disabled: i.disabled, opacity: s.opacity, ink: s.color === ink, value: i.value };
    });
  check(
    "an approved calculation's numbers read as text, in ink, at full strength",
    locked.disabled && locked.opacity === "1" && locked.ink,
    JSON.stringify(locked),
  );
  await pg.close();
}

// The audit of 2026-12-21: with changes unsaved, the save bar sticks over the window's foot, and a field the keyboard
// reached could sit under it, out of sight (WCAG 2.4.11): 8 stops at 1280×800, 28 at 390×844. Every stop now scrolls
// clear of it.
for (const [width, height] of [
  [1280, 800],
  [390, 844],
]) {
  const pg = await page();
  await toCalculations(pg);
  await openDraft(pg);
  await pg.setViewportSize({ width, height });
  const title = field(pg, "Titel");
  await title.click();
  await pg.keyboard.press("End");
  await pg.keyboard.type(" x");
  await pg.locator(".save-bar").waitFor();
  await pg.evaluate(() => window.scrollTo(0, 0));
  await title.focus();
  let stops = 0;
  const under = [];
  for (let i = 0; i < 160; i++) {
    await pg.keyboard.press("Tab");
    const it = await pg.evaluate(async () => {
      // Where Tab doesn't heed the page's scroll-padding (Safari), it is brought clear on the next frame (lib/clear-of-bar.ts).
      await new Promise((drawn) => requestAnimationFrame(() => setTimeout(drawn)));
      const at = document.activeElement;
      const bar = document.querySelector(".save-bar");
      if (!at || at === document.body || !bar || bar.contains(at)) return null;
      const e = at.getBoundingClientRect();
      const b = bar.getBoundingClientRect();
      const high = Math.max(0, Math.min(e.bottom, b.bottom) - Math.max(e.top, b.top));
      const wide = Math.max(0, Math.min(e.right, b.right) - Math.max(e.left, b.left));
      return { covered: (high * wide) / (e.width * e.height || 1), name: at.getAttribute("aria-label") ?? at.tagName };
    });
    if (!it) continue;
    stops += 1;
    if (it.covered > 0.3) under.push(it.name);
  }
  check(
    `at ${width}×${height}, nothing the keyboard reaches is under the save bar`,
    stops > 100 && under.length === 0,
    `${stops} stops, under it: ${under.slice(0, 3).join(", ") || "none"}`,
  );
  await pg.close();
}

// ⌘Z takes the page's own steps back, one at a time, wherever the focus went (the audit of 2026-12-22: in a field the browser
// put the field's old text back, over what the page had).
{
  const pg = await page();
  await toCalculations(pg);
  await openDraft(pg);
  const costs = () => pg.locator('[aria-label^="Enhedskost, linje"]').evaluateAll((all) => all.map((e) => e.value).join("|"));
  const start = await costs();
  const first = field(pg, "Enhedskost, linje 1 i Type A");
  await first.fill("20.000");
  await first.press("Tab");
  const typed = await costs();
  await pg.getByRole("button", { name: "Fjern linje, linje 2 i Type A" }).click();
  const removed = await costs();
  await pg.keyboard.press("ControlOrMeta+z");
  const one = await costs();
  await pg.keyboard.press("ControlOrMeta+z");
  const two = await costs();
  check("⌘Z brings a removed line back, then the figure before it", removed !== typed && one === typed && two === start, `${one} · ${two}`);
  // While a field is being written in, it is the field's words that go back.
  await first.click();
  await pg.keyboard.press("ControlOrMeta+a");
  await pg.keyboard.type("7");
  await pg.keyboard.press("ControlOrMeta+z");
  await first.press("Tab");
  check("…and in a field being written in, its own words", (await costs()) === start, await costs());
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

// The audit of 2026-12-22: on a phone a line showed six letters of its name.
{
  const pg = await page(390);
  await pg.evaluate(() => {
    location.hash = "#/kalkulationer";
  });
  await openDraft(pg);
  const line = await pg.evaluate(() => {
    const text = document.querySelector('.calc-lines [aria-label^="Beskrivelse, linje 1"]');
    const row = text.closest("tr");
    const fields = [...row.querySelectorAll("input, select, .line-cost")].map((e) => e.getBoundingClientRect());
    return {
      name: Math.round(text.getBoundingClientRect().width),
      inside: fields.every((r) => r.left >= 0 && r.right <= innerWidth && r.width > 40),
      page: document.documentElement.scrollWidth,
    };
  });
  check(
    "on a phone a line has its name and every figure on the screen",
    line.name >= 200 && line.inside && line.page === 390,
    JSON.stringify(line),
  );
  await pg.close();
}

// 2026-12-29: on a phone the budget lines' sums stood past the edge, a type's menu alone on a row, and a new line's field
// didn't say what it was for.
for (const width of [320, 390]) {
  const pg = await page(width);
  await pg.evaluate(() => {
    location.hash = "#/kalkulationer";
  });
  await openDraft(pg);
  await pg
    .getByLabel(/^Mængde, linje 1/)
    .first()
    .fill("1250");
  await pg
    .getByLabel(/^Mængde, linje 1/)
    .first()
    .blur();
  await pg.getByRole("button", { name: "Tilføj linje" }).first().click();
  const got = await pg.evaluate(() => {
    const budget = document.querySelector('[aria-labelledby="calc-budget"] table');
    const right = budget.closest("section").getBoundingClientRect().right;
    const sums = [...budget.querySelectorAll("tbody td")].filter((e) => /\d/.test(e.innerText));
    const group = document.querySelector(".calc-group");
    const name = group.querySelector("input").getBoundingClientRect();
    const more = group.querySelector('button[aria-haspopup="menu"]').getBoundingClientRect();
    return {
      sums: sums.length,
      past: sums.filter((e) => e.getBoundingClientRect().right > right).map((e) => e.innerText),
      cut: [...document.querySelectorAll(".calc-lines input")]
        .filter((e) => /^[\d.,]+$/.test(e.value) && e.scrollWidth > e.clientWidth + 1)
        .map((e) => e.value),
      menu: Math.abs(more.top + more.height / 2 - name.top - name.height / 2) < 12,
      empty: [...group.querySelectorAll('.calc-lines [aria-label^="Beskrivelse, linje"]')].find((e) => e.value === "")?.placeholder,
    };
  });
  check(`the budget lines' sums are on a phone's screen (${width})`, got.sums > 8 && got.past.length === 0, JSON.stringify(got.past));
  check(`no figure of a line is cut on a phone (${width})`, got.cut.length === 0, got.cut.join(" | "));
  check(`a type's menu is beside its name (${width})`, got.menu);
  check(`an empty line says what it is for (${width})`, got.empty === "Beskrivelse", got.empty);
  await pg.close();
}

// 2026-12-29: a line's name longer than its field was cut, five of them in one estimate at 1280 px.
for (const width of [320, 390, 1280]) {
  const pg = await page(width);
  await pg.evaluate(() => {
    location.hash = "#/kalkulationer";
  });
  await openDraft(pg);
  const name = pg.locator(".calc-lines .line-text input").first();
  const long = "Stålkonstruktion, galvaniseret og pulverlakeret i RAL 7016";
  await name.fill(long);
  await name.blur();
  const read = () =>
    name.evaluate((input) => {
      const words = input.nextElementSibling;
      const row = input.closest("tr").querySelector(".line-text").getBoundingClientRect();
      const box = words?.getBoundingClientRect();
      return {
        words: words?.textContent,
        seen: words ? getComputedStyle(words).visibility === "visible" : false,
        whole: words ? words.scrollWidth <= words.clientWidth + 1 && box.top >= row.top - 1 && box.bottom <= row.bottom + 1 : false,
        own: getComputedStyle(input).webkitTextFillColor !== "rgba(0, 0, 0, 0)",
        height: Math.round(row.height),
      };
    });
  const still = await read();
  await name.focus();
  const written = await read();
  check(
    `a long name is read whole, and written in its own field (${width})`,
    still.words === long && still.seen && still.whole && !still.own && !written.seen && written.own && written.height === still.height,
    JSON.stringify({ still, written }),
  );
  await pg.close();
}

check("no errors in the page", errors.length === 0, errors.join(" | "));
await browser.close();
console.log(results.join("\n"));
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
