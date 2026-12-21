// Disponeret on a project's page (commitments.rs): a commitment is added, edited and removed (after being asked), and Hvor ender
// vi? and the list's expected-loss line follow it, in Danish and in English. Invented data only (tl-data.mjs: 038 Østerbrogade 88
// ends at 1.657.477,75 kr. against a revenue of 2.310.000 kr., a contribution of 652.522,25 kr. Its line 8 has a budget of
// 52.105 kr. and has spent 49.900 kr., so 1.000.000 kr. ordered on it ends the line at 1.049.900 kr.: 997.795 kr. more, and a loss
// of 345.272,75 kr.; 750.000 kr. ends it at 799.900 kr.: 747.795 kr. more, and a loss of 95.272,75 kr.). The backend in the page
// keeps the commitments as commitments.rs does, revision and all; nothing is sent anywhere.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { launch, TAB } from "./browser.mjs";
import { ai, p as portfolio, settings } from "./tl-data.mjs";

const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];
const flat = (s) =>
  s
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .join(" | ")
    .replace(/[  ⁠]/g, " ");

const axe = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
/** axe's WCAG 2.2 A/AA rules over the panel, but colour contrast, which axe can't judge on the glass (axe-audit.mjs
 * measures it with the glass made solid, and audits the project's page as a whole). */
async function axeOnPanel(pg) {
  await pg.addScriptTag({ content: axe });
  return pg.evaluate(async () => {
    const r = await window.axe.run(
      { include: [[".commitments-panel"]] },
      {
        runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] },
        rules: { "color-contrast": { enabled: false } },
      },
    );
    return r.violations.map((v) => `${v.id}: ${v.nodes.length}`);
  });
}

const LINE_8 = { number: "8", name: "Container/Byggeplads/Skurvogn/Transport/Kran" };

/** The list, with a backend that keeps the commitments in the page as commitments.rs keeps them: a save names the revision it
 * was made from and is refused (`commitments-changed`) where the file has moved on; each save moves it on by one. */
async function open(lang = "da", start = { revision: 0, projects: {} }, pf = portfolio) {
  const pg = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  pg.on("pageerror", (e) => errors.push(String(e)));
  await pg.addInitScript(
    ([pf, s, a, l, kept]) => {
      localStorage.setItem("omnie.lang", l);
      localStorage.setItem("omnie.place", "projects");
      localStorage.removeItem("omnie.filter");
      window.__kept = kept;
      window.__saves = [];
      const answers = {
        portfolio: () => pf,
        settings: () => s,
        ai_settings: () => a,
        // "unreadable": a file the backend can't read, as commitments.rs answers one.
        commitments: () => {
          if (window.__kept === "unreadable") throw "commitments-unreadable";
          return structuredClone(window.__kept);
        },
        commitments_save: (args) => {
          window.__saves.push(structuredClone(args));
          // A save the check makes fail once, as one refused when another window has saved since.
          if (window.__failSave === window.__saves.length) throw "commitments-changed";
          if (args.base !== window.__kept.revision) throw "commitments-changed";
          const projects = { ...window.__kept.projects };
          if (args.commitments.length === 0) delete projects[args.project];
          else projects[args.project] = args.commitments;
          window.__kept = { revision: window.__kept.revision + 1, projects };
          return structuredClone(window.__kept);
        },
      };
      window.__TAURI_INTERNALS__ = {
        invoke: async (cmd, args) => (answers[cmd] ? answers[cmd](args) : null),
        transformCallback: () => 0,
      };
    },
    [pf, settings, ai, lang, start],
  );
  await pg.goto(process.argv[2]);
  await pg.locator("table.list-table tbody tr").first().waitFor();
  return pg;
}

/** The list's expected-loss line under 038's status, or "" where it has none. */
const lossOnList = async (pg) =>
  flat((await pg.locator("table.list-table tbody tr", { hasText: "038" }).locator(".status-forecast").allInnerTexts()).join(" "));
const toProject = async (pg) => {
  await pg.locator("table.list-table tbody tr", { hasText: "038" }).getByRole("button").first().click();
  await pg.locator(".commitments-panel").waitFor();
};
const toList = async (pg, name = "Projekter") => {
  await pg.locator("nav.crumbs").getByRole("button", { name }).click();
  await pg.locator("table.list-table tbody tr").first().waitFor();
};
/** Whether the focus comes to the element with this text, within a while. */
const waitForFocus = (pg, label) =>
  pg
    .waitForFunction((l) => document.activeElement?.textContent?.trim() === l, label, { timeout: 5000 })
    .then(() => true)
    .catch(() => false);
/** The panel, which the checks below act in: the page has other forms with a Gem. */
const cp = (pg) => pg.locator(".commitments-panel");
const ending = async (pg) => flat(await pg.locator(".ending").innerText());
const panel = async (pg) => flat(await pg.locator(".commitments-panel").innerText());

{
  const pg = await open();
  check("before any commitment, 038 has no loss line on the list", (await lossOnList(pg)) === "", await lossOnList(pg));
  await toProject(pg);
  const before = await ending(pg);
  check(
    "its Hvor ender vi? ends at a contribution of 652.522,25 kr.",
    before.includes("Forventet dækningsbidrag | 652.522,25 kr."),
    before,
  );
  check("and says nothing of commitments", !before.includes("disponering"), before);
  const empty = await panel(pg);
  const kept = flat(await cp(pg).locator(".kept").innerText());
  check(
    "the panel says that it is kept on this computer, and that there are none",
    empty.startsWith("Disponeret") && kept === "Kun på denne computer" && empty.includes("Der er ingen disponeringer på projektet."),
    `${kept} // ${empty}`,
  );
  const about = cp(pg).getByRole("button", { name: "Forklaring Disponeret", exact: true });
  await about.click();
  const told = await panel(pg);
  await about.click();
  check(
    "and what it is, behind its ⓘ",
    !empty.includes("Det, der er bestilt og endnu ikke faktureret.") && told.includes("Det, der er bestilt og endnu ikke faktureret."),
    told,
  );
  check(
    "it is offered in the section bar",
    (await pg.locator("nav.section-bar").getByRole("button", { name: "Disponeret" }).count()) === 1,
  );

  // Add one, by the keyboard: the panel's button, then the form's labelled fields.
  const add = cp(pg).getByRole("button", { name: "Tilføj disponering", exact: true });
  await add.focus();
  await pg.keyboard.press("Enter");
  const description = cp(pg).getByLabel("Hvad er bestilt, og hos hvem");
  await description.waitFor();
  check("the form opens with the focus in its first field", await description.evaluate((el) => el === document.activeElement));
  const amount = cp(pg).getByLabel("Beløb (kr. ekskl. moms)");
  const openForm = await axeOnPanel(pg);
  check("axe finds nothing in the panel with its form open", openForm.length === 0, openForm.join(", "));
  const line = cp(pg).getByLabel("Omkostningslinje");
  const month = cp(pg).getByLabel("Forventes faktureret");
  check("every field is labelled", (await amount.count()) === 1 && (await line.count()) === 1 && (await month.count()) === 1);

  // A save with nothing in it, then a wrong amount: each said in words, beside the field, and nothing saved.
  await cp(pg).getByRole("button", { name: "Gem", exact: true }).click();
  const noDescription = flat(await pg.locator(".commitment-problem").innerText());
  check(
    "a commitment without a description is refused in words",
    noDescription === "Skriv, hvad der er bestilt, og hos hvem.",
    noDescription,
  );
  await description.fill("Kran, Eksempel Kran A/S");
  await amount.fill("1.000.000 kroner");
  await pg.keyboard.press("Enter");
  const wrong = flat(await pg.locator(".commitment-problem").innerText());
  check("a wrong amount gets an error in words", wrong === "Det er ikke et beløb. Skriv det som 1.234,50.", wrong);
  check(
    "the amount field is marked invalid and described by the error, and the focus is on it",
    (await amount.getAttribute("aria-invalid")) === "true" &&
      ((await amount.getAttribute("aria-describedby")) ?? "").includes(
        (await pg.locator(".commitment-problem").getAttribute("id")) ?? "-",
      ) &&
      (await amount.evaluate((el) => el === document.activeElement)),
  );
  await amount.fill("0");
  await cp(pg).getByRole("button", { name: "Gem", exact: true }).click();
  const zero = flat(await pg.locator(".commitment-problem").innerText());
  check("so is nothing", zero === "En disponering skal være over 0 kr.", zero);
  check("nothing was sent while the form was wrong", (await pg.evaluate(() => window.__saves.length)) === 0);

  await amount.fill("1.000.000");
  await line.selectOption({ label: `${LINE_8.number} ${LINE_8.name}` });
  await month.selectOption({ label: "januar 2027" });
  // The line select, then the month, then Gem, by Tab.
  await month.focus();
  await pg.keyboard.press(TAB);
  await pg.keyboard.press("Enter");
  await pg.locator(".commitment-row").first().waitFor();
  const saved = await pg.evaluate(() => window.__saves);
  check(
    "it is saved exactly, as a decimal string, on its line and month, from the revision read",
    saved.length === 1 &&
      saved[0].project === "plan:038" &&
      saved[0].base === 0 &&
      saved[0].commitments.length === 1 &&
      saved[0].commitments[0].amount === "1000000" &&
      saved[0].commitments[0].description === "Kran, Eksempel Kran A/S" &&
      JSON.stringify(saved[0].commitments[0].line) === JSON.stringify(LINE_8) &&
      saved[0].commitments[0].month === "2027-01",
    JSON.stringify(saved),
  );
  const listed1 = await axeOnPanel(pg);
  check("nor with a commitment in it", listed1.length === 0, listed1.join(", "));
  const one = await panel(pg);
  check(
    "the panel shows it, with its line and month, and the total of open commitments",
    one.includes("Kran, Eksempel Kran A/S") &&
      one.includes(`Omkostningslinje: ${LINE_8.number} ${LINE_8.name} · Faktureres: januar 2027`) &&
      one.includes("Åbne disponeringer i alt | 1.000.000,00 kr.") &&
      one.includes("»Kran, Eksempel Kran A/S« er gemt."),
    one,
  );
  const after = await ending(pg);
  check("Hvor ender vi? now ends at a loss of 345.272,75 kr.", after.includes("Forventet tab | 345.272,75 kr."), after);
  check(
    // A step of the bridge "Fra budget til forventet", which Hvorfor no longer says again (the QC of 2026-12-20).
    "and says why, with the amount the commitments take off the DB",
    after.includes("Åbne disponeringer | −997.795,00 kr."),
    after,
  );
  check("the expected cost says it counts what is on order", after.includes("Pr. linje: revideret budget, eller brugt + bestilt"), after);
  await toList(pg);
  const listed = await lossOnList(pg);
  check("the list's loss line for 038 says the same loss", listed.endsWith("Forventet tab 345.272,75 kr."), listed);

  // Edit it.
  await toProject(pg);
  await cp(pg).getByRole("button", { name: "Redigér Kran, Eksempel Kran A/S" }).click();
  const editing = cp(pg).getByLabel("Beløb (kr. ekskl. moms)");
  // As a budget edit's: no thousands separators, the øre only where there are some.
  check("editing, the form holds the amount kept", (await editing.inputValue()) === "1000000", await editing.inputValue());
  check(
    "and its line and month",
    (await cp(pg).getByLabel("Omkostningslinje").inputValue()) === `${LINE_8.number}\u0000${LINE_8.name}` &&
      (await cp(pg).getByLabel("Forventes faktureret").inputValue()) === "2027-01",
  );
  await editing.fill("750.000");
  await cp(pg).getByRole("button", { name: "Gem", exact: true }).click();
  await pg.locator(".commitment-form").waitFor({ state: "detached" });
  const edited = await panel(pg);
  check("the edit is kept, and the total follows", edited.includes("Åbne disponeringer i alt | 750.000,00 kr."), edited);
  check(
    "it was saved in place, from the revision the first save left",
    await pg.evaluate(() => window.__saves.length === 2 && window.__saves[1].base === 1 && window.__saves[1].commitments.length === 1),
  );
  const afterEdit = await ending(pg);
  check(
    "Hvor ender vi? follows the edit: a loss of 95.272,75 kr., 747.795,00 kr. from the commitments",
    afterEdit.includes("Forventet tab | 95.272,75 kr.") && afterEdit.includes("Åbne disponeringer | −747.795,00 kr."),
    afterEdit,
  );
  await toList(pg);
  check("so does the list", (await lossOnList(pg)).endsWith("Forventet tab 95.272,75 kr."), await lossOnList(pg));

  // Remove it: at once, said, with Fortryd beside it (the audit of 2026-12-21, money 12: it asked first, with no way back).
  await toProject(pg);
  const remove = cp(pg).getByRole("button", { name: "Fjern Kran, Eksempel Kran A/S" });
  await remove.click();
  await pg
    .locator(".commitment-row")
    .waitFor({ state: "detached", timeout: 5_000 })
    .catch(() => {});
  // Before the fix a question came first: answered, so the rest runs and says what differs, rather than the run stopping.
  const asked = (await pg.getByRole("alertdialog").count()) > 0;
  if (asked) await pg.getByRole("alertdialog").getByRole("button", { name: "Fjern" }).click();
  await pg.locator(".commitment-row").waitFor({ state: "detached" });
  const gone = await panel(pg);
  check(
    "Fjern removes it at once, no question first, and says so with Fortryd",
    !asked && gone.includes("Der er ingen disponeringer på projektet.") && gone.includes("»Kran, Eksempel Kran A/S« er fjernet. Fortryd"),
    gone,
  );
  // The audit of 2026-12-21 (money 4): the line and its Fjern gone, the keyboard was on the page itself.
  await pg.waitForTimeout(150);
  check(
    "removed, the keyboard is on the panel's Tilføj disponering",
    await pg.evaluate(() => document.activeElement?.classList.contains("commitment-add") === true),
    await pg.evaluate(() => `${document.activeElement?.tagName} ${document.activeElement?.textContent?.slice(0, 40)}`),
  );
  check(
    "the project is taken out of the file",
    await pg.evaluate(
      () => window.__saves.length === 3 && window.__saves[2].commitments.length === 0 && !("plan:038" in window.__kept.projects),
    ),
  );
  await cp(pg)
    .getByRole("button", { name: "Fortryd", exact: true })
    .click({ timeout: 5_000 })
    .catch(() => {});
  await pg
    .locator(".commitment-row")
    .waitFor({ timeout: 5_000 })
    .catch(() => {});
  const undone = await panel(pg);
  check(
    "Fortryd puts it back as it was, saved, and says so",
    undone.includes("Kran, Eksempel Kran A/S") &&
      undone.includes("Fortrudt: »Kran, Eksempel Kran A/S« er tilbage.") &&
      !undone.includes("Fortrudt: »Kran, Eksempel Kran A/S« er tilbage. Fortryd") &&
      (await pg.evaluate(
        () =>
          window.__saves.length === 4 &&
          window.__saves[3].commitments.length === 1 &&
          window.__saves[3].commitments[0].description === "Kran, Eksempel Kran A/S" &&
          window.__saves[3].commitments[0].amount === window.__saves[1].commitments[0].amount,
      )),
    undone,
  );
  // Removed again, for what follows.
  if ((await pg.locator(".commitment-row").count()) > 0) {
    await remove.click();
    await pg.locator(".commitment-row").waitFor({ state: "detached" });
  }
  const back = await ending(pg);
  check(
    "Hvor ender vi? is as it was before",
    back.includes("Forventet dækningsbidrag | 652.522,25 kr.") && !back.includes("disponering"),
    back,
  );
  await toList(pg);
  check("and the list's loss line is gone", (await lossOnList(pg)) === "", await lossOnList(pg));

  // Another window saved in between: the save is refused in words, and the commitments read again.
  await toProject(pg);
  await pg.evaluate(() => {
    window.__kept = { revision: window.__kept.revision + 1, projects: window.__kept.projects };
  });
  await cp(pg).getByRole("button", { name: "Tilføj disponering", exact: true }).click();
  await cp(pg).getByLabel("Hvad er bestilt, og hos hvem").fill("Glas, Eksempel Glas ApS");
  await cp(pg).getByLabel("Beløb (kr. ekskl. moms)").fill("12.000");
  await cp(pg).getByRole("button", { name: "Gem", exact: true }).click();
  await pg.locator(".commitment-problem").waitFor();
  const conflict = flat(await pg.locator(".commitment-problem").innerText());
  check(
    "a save made from an older revision is refused in words, and nothing is kept",
    conflict === "Disponeringerne er ændret i et andet vindue. De er hentet igen: prøv igen." &&
      (await pg.evaluate(() => Object.keys(window.__kept.projects).length)) === 0,
    conflict,
  );
  await cp(pg).getByRole("button", { name: "Gem", exact: true }).click();
  await pg.locator(".commitment-row").waitFor();
  check(
    "saved again, it goes through from the revision read since",
    await pg.evaluate(() => window.__kept.projects["plan:038"]?.length === 1 && window.__saves.at(-1).base === window.__kept.revision - 1),
  );
  // Escape closes the form, and the focus goes back to Tilføj disponering.
  await cp(pg).getByRole("button", { name: "Tilføj disponering", exact: true }).click();
  await cp(pg).getByLabel("Hvad er bestilt, og hos hvem").waitFor();
  await pg.keyboard.press("Escape");
  await pg.locator(".commitment-form").waitFor({ state: "detached" });
  check(
    "Escape closes the form, and the focus goes back to the panel's button",
    await pg.evaluate(() => document.activeElement?.textContent === "Tilføj disponering"),
    await pg.evaluate(() => document.activeElement?.outerHTML.slice(0, 160) ?? "none"),
  );
  await pg.close();
}

{
  // In English, with one already kept: the panel, Hvor ender vi? and the list, in the language's own figures.
  const kept = {
    revision: 4,
    projects: {
      "plan:038": [{ id: "c-1", description: "Crane, Example Cranes Ltd", amount: "1000000", line: LINE_8, month: "2027-01" }],
    },
  };
  const pg = await open("en", kept);
  const listed = await lossOnList(pg);
  check("in English, the list's loss line follows what is kept", listed.endsWith("Expected loss DKK 345,272.75"), listed);
  await toProject(pg);
  const text = await panel(pg);
  check(
    "the panel in English, with its line, month and total",
    text.startsWith("Committed") &&
      flat(await cp(pg).locator(".kept").innerText()) === "On this computer only" &&
      text.includes(`Cost line: ${LINE_8.number} ${LINE_8.name} · To be invoiced: January 2027`) &&
      text.includes("Open commitments in all | DKK 1,000,000.00"),
    text,
  );
  const end = await ending(pg);
  check(
    "Hvor ender vi? in English",
    end.includes("Expected loss | DKK 345,272.75") && end.includes("Open commitments | −DKK 997,795.00"),
    end,
  );
  await cp(pg).getByRole("button", { name: "Add commitment", exact: true }).click();
  await cp(pg).getByLabel("What was ordered, and from whom").fill("Glass");
  await cp(pg).getByLabel("Amount (DKK excl. VAT)").fill("1.000,50");
  await cp(pg).getByRole("button", { name: "Save", exact: true }).click();
  const wrong = flat(await pg.locator(".commitment-problem").innerText());
  check("a wrong amount in English is said in English", wrong === "That isn't an amount. Write it as 1,234.50.", wrong);
  await cp(pg).getByRole("button", { name: "Cancel", exact: true }).click();
  await cp(pg).getByRole("button", { name: "Remove Crane, Example Cranes Ltd" }).click();
  await pg
    .locator(".commitment-row")
    .waitFor({ state: "detached", timeout: 5_000 })
    .catch(() => {});
  const removedEn = await panel(pg);
  check("and its removal is said in English, with Undo", removedEn.includes("“Crane, Example Cranes Ltd” is removed. Undo"), removedEn);
  await cp(pg)
    .getByRole("button", { name: "Undo", exact: true })
    .click({ timeout: 5_000 })
    .catch(() => {});
  await pg
    .locator(".commitment-row")
    .waitFor({ timeout: 5_000 })
    .catch(() => {});
  const undoneEn = await panel(pg);
  check("…and Undo puts it back", undoneEn.includes("Undone: “Crane, Example Cranes Ltd” is back."), undoneEn);
  await pg.close();
}

// The review of #47, each on invented data (tl-data.mjs's 038 as above: its lines come to 1.657.477,75 kr., the sheet has spent
// 1.610.450,50 kr. and e-conomic has booked 1.120.000 kr., against a revenue of 2.310.000 kr.).
const kept038 = (...list) => ({ revision: 2, projects: { "plan:038": list } });
const one = (id, description, amount, line = null, month = null) => ({ id, description, amount, line, month });

{
  // 1. A commitment on a line the sheet no longer has (renamed here) is added in full on top, and said on the panel and under
  // Hvorfor: 1.657.477,75 + 50.000 = 1.707.477,75 kr., a contribution of 602.522,25 kr.
  const pg = await open("da", kept038(one("c1", "Kran, Eksempel Kran A/S", "50000", { number: "8", name: "Kran (gammelt navn)" })));
  await toProject(pg);
  const p = await panel(pg);
  check(
    "a commitment on a line the Budgetark no longer has is marked on the panel",
    p.includes("Linjen findes ikke længere i Budgetarket (eller findes to gange): beløbet lægges fuldt oven i prognosen"),
    p,
  );
  const e = await ending(pg);
  check(
    "and Hvor ender vi? adds it in full on top, and says so under Hvorfor",
    e.includes("Forventet omkostning | 1.707.477,75 kr.") &&
      e.includes("Forventet dækningsbidrag | 602.522,25 kr.") &&
      e.includes(
        "Heraf er 50.000,00 kr. bestilt på omkostningslinjer, Budgetarket ikke længere har (eller har to gange), og lagt fuldt oven i",
      ),
    e,
  );
  await pg.close();
}

{
  // 6. Where the floor of what is booked plus every commitment sets the expected cost, the note under it says that rule: one of
  // 100.000 kr. without a line, 1.610.450,50 + 100.000 = 1.710.450,50 kr., past the lines' 1.657.477,75 kr.
  const pg = await open("da", kept038(one("c1", "Stillads, Eksempel Stillads I/S", "100000")));
  await toProject(pg);
  const e = await ending(pg);
  check(
    "where the floor sets the expected cost, the note under it says the floor's rule, not the lines'",
    e.includes("Forventet omkostning | 1.710.450,50 kr. | Brugt til dato (e-conomic, eller arket, hvis mere) + åbne disponeringer") &&
      !e.includes("Pr. linje: revideret budget"),
    e,
  );
  await pg.close();
}

{
  // 7. A commitment whose month to be invoiced has passed (October, in a December 2026 page) asks whether its invoice is booked.
  const pg = await open("da", kept038(one("c1", "Glas, Eksempel Glas ApS", "1000", null, "2026-10")));
  await toProject(pg);
  const p = await panel(pg);
  check(
    "a commitment whose month has passed asks whether its invoice is booked, since it would then count twice",
    p.includes("Forventet faktureret i oktober 2026: er fakturaen bogført? Så fjern den her, ellers tælles den to gange."),
    p,
  );
  await pg.close();
}

{
  // 2. Commitments that can't be read: no forecast is shown as complete. The list gives no loss figure (tl-data.mjs's 041, 044
  // and 045 have one otherwise); every project with a Budgetark says, under its status, that its forecast is unknown and why
  // (the second review of #47); and Hvor ender vi? is missing, with why in words, and no rule under the dash.
  const pg = await open("da", "unreadable");
  await pg.getByText("Disponeringerne kunne ikke læses").first().waitFor();
  const lines = await pg.locator("table.list-table .status-forecast").count();
  check(
    "with the commitments unreadable, the list gives no expected loss figure rather than one without them",
    lines === 0,
    `${lines} lines`,
  );
  const unknownLines = await pg.locator("table.list-table .status-forecast-unknown").allInnerTexts();
  const withSheets = portfolio.projects.filter((r) => r.plan).length;
  check(
    "each project with a Budgetark says under its status that its forecast is unknown, and why",
    unknownLines.length === withSheets && unknownLines.every((l) => flat(l).endsWith("Prognose ukendt: disponeringerne kan ikke læses")),
    `${unknownLines.length} of ${withSheets}: ${unknownLines.map(flat).join(" / ")}`,
  );
  await pg.locator("table.list-table tbody tr", { hasText: "041" }).getByRole("button").first().click();
  await pg.locator(".ending").waitFor();
  const e = await ending(pg);
  check(
    "and Hvor ender vi? is missing, saying why in words",
    e.includes("Forventet omkostning | –") && e.includes("Disponeringerne kan ikke læses, så prognosen kan ikke regnes"),
    e,
  );
  check("with no rule said under the missing cost", !e.includes("Pr. linje: revideret budget") && !e.includes("Brugt til dato"), e);
  await pg.close();
}

{
  // 3. A project known from e-conomic alone (47) has no forecast, and its key changes once a Budgetark is found: no panel.
  const pg = await open("da", { revision: 3, projects: { "plan:999": [one("c9", "Tag, Eksempel Tag ApS", "2500")] } });
  await pg.locator("table.list-table tbody tr", { hasText: "Valby Langgade 60" }).getByRole("button").first().click();
  await pg.locator(".ending, .kpis").first().waitFor();
  await pg.locator("h1", { hasText: "Valby Langgade 60" }).waitFor();
  check("a project known from e-conomic alone has no Disponeret panel", (await pg.locator(".commitments-panel").count()) === 0);
  // Commitments under a key no project in the list has: said, with their count and total, and listed in Indstillinger to remove.
  const banner = flat(await pg.locator(".commitments-orphans").innerText());
  check(
    "commitments under a project not in the list are said, with how many and their total",
    banner.startsWith("1 disponering på 2.500,00 kr. hører til et projekt, der ikke er på listen nu."),
    banner,
  );
  await pg.locator(".commitments-orphans").getByRole("button", { name: "Se dem i Indstillinger" }).click();
  const section = pg.locator(".orphan-commitments");
  await section.waitFor();
  const listed = flat(await section.innerText());
  check(
    "Indstillinger lists them by project, each with what it is",
    listed.includes("Disponeringer for projekter, der ikke er på listen") &&
      listed.includes("999: 2.500,00 kr. i alt (1)") &&
      listed.includes("Tag, Eksempel Tag ApS · 2.500,00 kr."),
    listed,
  );
  await section.getByRole("button", { name: "Fjern dem" }).click();
  const asked = flat(await pg.getByRole("alertdialog").innerText());
  check("removing them is asked first", asked.includes("Fjern disponeringerne for 999?"), asked);
  await pg.getByRole("alertdialog").getByRole("button", { name: "Fjern dem" }).click();
  await pg.locator(".commitments-orphans").waitFor({ state: "detached" });
  check(
    "and then they are gone from the file, and the notice with them",
    await pg.evaluate(
      () => window.__saves.length === 1 && window.__saves[0].project === "plan:999" && !("plan:999" in window.__kept.projects),
    ),
  );
  await pg.close();
}

{
  // 4. An edit to a commitment another window has removed: after the refused save and the read again, the next save says it was
  // removed and keeps what was written, never "gemt".
  const pg = await open("da", kept038(one("c1", "Kran, Eksempel Kran A/S", "50000")));
  await toProject(pg);
  await cp(pg).getByRole("button", { name: "Redigér Kran, Eksempel Kran A/S" }).click();
  await cp(pg).getByLabel("Beløb (kr. ekskl. moms)").fill("60.000");
  // Another window removes it.
  await pg.evaluate(() => {
    window.__kept = { revision: window.__kept.revision + 1, projects: {} };
  });
  await cp(pg).getByRole("button", { name: "Gem", exact: true }).click();
  await cp(pg).locator(".commitment-problem").waitFor();
  await pg.waitForFunction(() => document.querySelectorAll(".commitments-panel .commitment-row").length === 0);
  await cp(pg).getByRole("button", { name: "Gem", exact: true }).click();
  await pg.waitForFunction(() =>
    document.querySelector(".commitments-panel .commitment-problem")?.textContent?.includes("fjernet i et andet"),
  );
  const said = flat(await cp(pg).locator(".commitment-problem").innerText());
  const kept = await pg.evaluate(() => window.__kept);
  check(
    "a save of one removed in another window says so, and saves nothing",
    said ===
      "Disponeringen er fjernet i et andet vindue, så den blev ikke gemt. Det, du skrev, er her stadig: gem for at tilføje den som ny." &&
      Object.keys(kept.projects).length === 0 &&
      !(await panel(pg)).includes("er gemt"),
    `${said} | ${JSON.stringify(kept)}`,
  );
  check(
    "and keeps what was written",
    (await cp(pg).getByLabel("Beløb (kr. ekskl. moms)").inputValue()) === "60.000" &&
      (await cp(pg).getByLabel("Hvad er bestilt, og hos hvem").inputValue()) === "Kran, Eksempel Kran A/S",
  );
  await cp(pg).getByRole("button", { name: "Gem", exact: true }).click();
  await cp(pg).locator(".commitment-row").waitFor();
  const saved = await pg.evaluate(() => window.__kept.projects["plan:038"] ?? []);
  check(
    "saved again, it is added as a new one",
    saved.length === 1 && saved[0].amount === "60000" && saved[0].id !== "c1",
    JSON.stringify(saved),
  );
  await pg.close();
}

{
  // The second review of #47: 038's Budgetark can't be read this time, so its row is e-conomic's and plan:038 is in no row. Its
  // commitments are kept for a live project: no notice that they are on no project, and Indstillinger lists them, says why
  // removal isn't offered, and offers none.
  const locked = structuredClone(portfolio);
  const r038 = locked.projects.find((r) => r.number === "038");
  r038.plan = null;
  r038.key = "economic:e-conomic-1/38";
  locked.files = { read: 5, problems: [{ file: "038 - Østerbrogade 88.xlsx", code: "unreadable" }] };
  const pg = await open("da", kept038(one("c1", "Kran, Eksempel Kran A/S", "50000")), locked);
  await pg.getByRole("button", { name: "Indstillinger" }).first().click();
  const section = pg.locator(".orphan-commitments");
  // Listed in Indstillinger: the commitments are read, so the notice's absence below says something.
  await section.waitFor();
  check(
    "a project whose Budgetark can't be read this time isn't said to be gone",
    (await pg.locator(".commitments-orphans").count()) === 0,
  );
  const listed = flat(await section.innerText());
  check(
    "Indstillinger lists its commitments, says why removal isn't offered, and offers none",
    listed.includes("038: 50.000,00 kr. i alt (1)") &&
      listed.includes("Ikke alle Budgetark kan læses nu, eller to har samme nummer, så det vides ikke, om projektet er der.") &&
      (await section.getByRole("button", { name: "Fjern dem" }).count()) === 0,
    listed,
  );
  await pg.close();
}

{
  // The third review of #47: the reader says "not a Budgetark" also of a file it couldn't read whole (a sheet too large or
  // corrupt, a header gone). 038's file so said: its name has the number, so its commitments may be the project's.
  const damaged = structuredClone(portfolio);
  damaged.projects = damaged.projects.filter((r) => r.number !== "038");
  damaged.files = { read: 6, problems: [{ file: "038 - Østerbrogade 88.xlsx", code: "not-a-budgetark" }] };
  const pg = await open("da", kept038(one("c1", "Kran, Eksempel Kran A/S", "50000")), damaged);
  await pg.getByRole("button", { name: "Indstillinger" }).first().click();
  const section = pg.locator(".orphan-commitments");
  await section.waitFor();
  const listed = flat(await section.innerText());
  check(
    "a file said not to be a Budgetark, named with the project's number, keeps its commitments from being called gone",
    (await pg.locator(".commitments-orphans").count()) === 0 &&
      listed.includes("038 - Østerbrogade 88.xlsx kunne ikke læses som et Budgetark, men navnet har projektets nummer") &&
      !listed.includes("Fjern dem kun") &&
      (await section.getByRole("button", { name: "Fjern dem" }).count()) === 0,
    listed,
  );
  await pg.close();
}

{
  // The third review of #47: the sheet renumbers 038 to 38, so its key is plan:38 and the commitments are under plan:038. The
  // project's page says so, with what they are, and moves them when asked; Indstillinger says the number changed.
  const renumbered = structuredClone(portfolio);
  const r = renumbered.projects.find((x) => x.number === "038");
  r.number = "38";
  r.key = "plan:38";
  r.plan.number = "38";
  const pg = await open("da", kept038(one("c1", "Kran, Eksempel Kran A/S", "50000", LINE_8)), renumbered);
  await pg.getByRole("button", { name: "Indstillinger" }).first().click();
  const section = pg.locator(".orphan-commitments");
  await section.waitFor();
  const listed = flat(await section.innerText());
  check(
    "a renumbered project isn't said to be gone, and Indstillinger says its number changed, offering no removal",
    (await pg.locator(".commitments-orphans").count()) === 0 &&
      listed.includes("Projektet har nu nummeret 38 i Budgetarket, så disponeringerne står under det tidligere nummer") &&
      (await section.getByRole("button", { name: "Fjern dem" }).count()) === 0,
    listed,
  );
  // The fourth review of #47: the list, Penge pr. uge and the page don't count them until they are moved: said wherever the person
  // is, with the way to the project.
  await pg.getByRole("button", { name: "Projekter" }).first().click();
  await pg.locator("table.list-table tbody tr").first().waitFor();
  const everywhere = flat(await pg.locator(".commitments-renumbered-banner").innerText());
  check(
    "the list says commitments are kept under the project's earlier number and not counted in its forecast",
    everywhere.startsWith(
      "1 disponering på 50.000,00 kr. står under 038, det tidligere nummer for projekt 38, og regnes ikke med i dets prognose.",
    ),
    everywhere,
  );
  await pg.locator(".commitments-renumbered-banner").getByRole("button", { name: "Gå til projekt 38" }).click();
  await pg.locator(".commitments-renumbered").waitFor();
  const notice = flat(await pg.locator(".commitments-renumbered").innerText());
  check(
    "the project's page says they are under its earlier number and not counted, with what they are",
    notice.includes("1 disponering på 50.000,00 kr. står under projektets tidligere nummer 038 og regnes ikke med.") &&
      notice.includes("Kran, Eksempel Kran A/S · 50.000,00 kr.") &&
      !(await ending(pg)).includes("disponeringer hæver"),
    notice,
  );
  // The move's second save fails once (another window saved): the copy is kept, and what is left is to take it from 038.
  await pg.evaluate(() => {
    window.__failSave = window.__saves.length + 2;
  });
  await pg.locator(".commitments-renumbered").getByRole("button", { name: "Flyt den til 38" }).click();
  await pg.locator(".commitments-renumbered").getByRole("button", { name: "Fjern den fra 038" }).waitFor();
  const halfway = flat(await pg.locator(".commitments-renumbered").innerText());
  check(
    "a move whose second save failed says the copy is made and counted, and offers only taking it from the earlier number",
    halfway.includes(
      "Disponeringen under det tidligere nummer 038 er allerede flyttet til 38 og regnes med dér; den står bare stadig også under 038.",
    ) && (await pg.locator(".commitments-renumbered-banner").count()) === 0,
    halfway,
  );
  await pg.locator(".commitments-renumbered").getByRole("button", { name: "Fjern den fra 038" }).click();
  await pg.locator(".commitments-renumbered").waitFor({ state: "detached" });
  const kept = await pg.evaluate(() => window.__kept.projects);
  check(
    "moved when asked, once: under the project's key now, with an id of its own, and gone from the old one",
    !("plan:038" in kept) && kept["plan:38"]?.length === 1 && kept["plan:38"][0].id !== "c1" && kept["plan:38"][0].amount === "50000",
    JSON.stringify(kept),
  );
  check(
    "and the focus isn't lost with the button: it is on the panel's Tilføj disponering",
    await waitForFocus(pg, "Tilføj disponering"),
    await pg.evaluate(() => document.activeElement?.outerHTML.slice(0, 120) ?? "none"),
  );
  // Line 8: 49.900 spent + 50.000 ordered = 99.900 against 52.105: 47.795 more.
  check(
    "and counted: Hvor ender vi? says what they add",
    (await ending(pg)).includes("Åbne disponeringer | −47.795,00 kr.") &&
      (await panel(pg)).includes("Disponeringen er flyttet fra 038 til 38."),
    await ending(pg),
  );
  await pg.close();
}

{
  // The fourth review of #47: two commitments moved from Indstillinger, with the plural, and the focus on what is said of it.
  const renumbered = structuredClone(portfolio);
  const r = renumbered.projects.find((x) => x.number === "038");
  r.number = "38";
  r.key = "plan:38";
  r.plan.number = "38";
  const pg = await open("da", kept038(one("c1", "Kran", "50000"), one("c2", "Glas", "1000")), renumbered);
  await pg.getByRole("button", { name: "Indstillinger" }).first().click();
  const section = pg.locator(".orphan-commitments");
  await section.waitFor();
  await section.getByRole("button", { name: "Flyt dem til 38" }).click();
  await pg.locator(".orphan-commitments-status", { hasText: "Disponeringerne er flyttet fra 038 til 38." }).waitFor();
  check(
    "moved from Indstillinger, the focus is on what is said of it",
    await pg
      .waitForFunction(() => document.activeElement?.classList.contains("orphan-commitments-status"), null, { timeout: 5000 })
      .then(() => true)
      .catch(() => false),
    await pg.evaluate(() => document.activeElement?.outerHTML.slice(0, 120) ?? "none"),
  );
  check(
    "and both are under 38 once",
    await pg.evaluate(() => window.__kept.projects["plan:38"]?.length === 2 && !("plan:038" in window.__kept.projects)),
  );
  await pg.close();
}

{
  // The fifth review of #47: after a move whose second save failed, Indstillinger says the copies are counted under 38 and
  // offers only taking them from 038, not that they aren't counted.
  const renumbered = structuredClone(portfolio);
  const r = renumbered.projects.find((x) => x.number === "038");
  r.number = "38";
  r.key = "plan:38";
  r.plan.number = "38";
  const halfway = {
    revision: 3,
    projects: {
      "plan:038": [one("c1", "Kran", "50000"), one("c2", "Glas", "1000")],
      "plan:38": [one("c1-m", "Kran", "50000"), one("c2-m", "Glas", "1000")],
    },
  };
  const pg = await open("da", halfway, renumbered);
  await pg.getByRole("button", { name: "Indstillinger" }).first().click();
  const section = pg.locator(".orphan-commitments");
  await section.waitFor();
  const said = flat(await section.innerText());
  check(
    "after a half-finished move, Indstillinger says they are counted under 38 and offers taking them from 038",
    said.includes("Disponeringerne under det tidligere nummer 038 er allerede flyttet til 38 og regnes med dér") &&
      !said.includes("regnes ikke med, før de flyttes") &&
      (await section.getByRole("button", { name: "Fjern dem fra 038" }).count()) === 1,
    said,
  );
  await pg.close();
}

check("no page errors", errors.length === 0, errors.slice(0, 3).join(" | "));
await browser.close();
console.log(results.join("\n"));
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
