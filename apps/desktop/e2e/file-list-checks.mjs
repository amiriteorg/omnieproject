// Indstillinger → Budgetark's file list against invented data: each Budgetark with the project it is read as and its
// e-conomic project, paired and changed in place, the files that aren't used and why, and no way to delete a chosen
// folder's files (the desktop reads a folder). Removing a copy the browser keeps is in web-checks.mjs, against the real
// worker. Invented data only; nothing is sent anywhere.
import { launch } from "./browser.mjs";
import { ai, p, settings } from "./tl-data.mjs";

const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];

async function page({ lang = "da", data = p, viewport = { width: 1280, height: 820 } } = {}) {
  const pg = await browser.newPage({ viewport });
  pg.on("pageerror", (e) => errors.push(String(e)));
  await pg.addInitScript(
    ([pf, s, a, language]) => {
      localStorage.setItem("omnie.lang", language);
      localStorage.setItem("omnie.place", "settings");
      window.__calls = [];
      const answers = {
        portfolio: () => pf,
        settings: () => s,
        ai_settings: () => a,
        pair: (args) => {
          window.__calls.push({ cmd: "pair", ...args });
          return { outcome: "paired" };
        },
        unpair: (args) => {
          window.__calls.push({ cmd: "unpair", ...args });
          return null;
        },
      };
      window.__TAURI_INTERNALS__ = { invoke: async (cmd, args) => (answers[cmd] ? answers[cmd](args) : null), transformCallback: () => 0 };
    },
    [data, settings, ai, lang],
  );
  await pg.goto(process.argv[2]);
  await pg.getByTestId("file-list").waitFor();
  return pg;
}
const lines = (pg) => pg.getByTestId("file-list").locator("li[data-file]");
const line = (pg, file) => pg.getByTestId("file-list").locator(`li[data-file="${file}"]`);

{
  const pg = await page();
  const list = pg.getByRole("region", { name: "Filerne", exact: true });
  check("the list is its own region in Budgetark, named by its heading", (await list.count()) === 1);
  const files = await lines(pg).evaluateAll((els) => els.map((el) => el.getAttribute("data-file")));
  check(
    "every file, sorted by name: the six read and the one that isn't used",
    files.join(" | ") ===
      "036 - Strandvejen 12.xlsx | 038 - Østerbrogade 88.xlsx | 039 - Amagerbrogade 140.xlsx | 041 - Frederiksberg Allé 3, bagbygning.xlsx | 044 - Nørre Allé 7.xlsx | 045 - Vesterbrogade 21.xlsx | Gammel kalkule.xlsx",
    files.join(" | "),
  );
  // The QC of 2026-12-20: each file said its project three times, as its name, "Projekt 036 Strandvejen 12" and
  // "e-conomic-projekt 36 Strandvejen 12". Now its name, and its e-conomic project in short, on one line.
  // What the line shows, its buttons left out: they carry the file's name for a screen reader.
  const shown = (file) =>
    line(pg, file).evaluate((li) => {
      const copy = li.cloneNode(true);
      for (const b of copy.querySelectorAll("button")) b.remove();
      return copy.textContent;
    });
  const paired = await shown("036 - Strandvejen 12.xlsx");
  check(
    "a paired file says its e-conomic project in short, and its project's name once, in the file's",
    paired.includes("e-conomic 36") && paired.split("Strandvejen 12").length === 2 && !paired.includes("Projekt 036"),
    JSON.stringify(paired),
  );
  check(
    "the e-conomic project in full where the pointer rests",
    (await line(pg, "036 - Strandvejen 12.xlsx")
      .locator(".paired")
      .getAttribute("title", { timeout: 2000 })
      .catch(() => null)) === "e-conomic-projekt 36 Strandvejen 12",
  );
  const named = await line(pg, "041 - Frederiksberg Allé 3, bagbygning.xlsx")
    .locator(".paired")
    .innerText({ timeout: 2000 })
    .catch(() => "");
  check(
    "an e-conomic project named otherwise says its name",
    named.includes("e-conomic 41") && named.includes("· Frederiksberg Allé 3"),
    named,
  );
  // As tall as its button and the room round it (32 + 20 + the line between two: the 4px step of 28 December 2026), its
  // name, its e-conomic project and its button side by side, and no word on a second line.
  const rows = await lines(pg).evaluateAll((els) =>
    els.slice(0, 4).map((el) => {
      const parts = [...el.firstElementChild.children].map((c) => c.getBoundingClientRect());
      const beside = parts.slice(1).every((c, i) => c.left >= parts[i].right && c.top < parts[i].bottom && c.bottom > parts[i].top);
      const words = [...el.querySelectorAll("span:not(.sr-only)")].filter((s) => s.children.length === 0);
      const single = words.every((s) => {
        const range = document.createRange();
        range.selectNodeContents(s);
        return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size === 1;
      });
      return { height: Math.round(el.getBoundingClientRect().height), parts: parts.length, beside, single };
    }),
  );
  check(
    "a paired file's line is one line at 1280 px",
    rows.length === 4 && rows.every((r) => r.height <= 53 && r.parts === 3 && r.beside && r.single),
    JSON.stringify(rows),
  );
  const unpaired = line(pg, "044 - Nørre Allé 7.xlsx").locator(".not-paired");
  check(
    "an unpaired file says so, in short, with the sentence where the pointer rests",
    (await unpaired.innerText({ timeout: 2000 }).catch(() => "")).trim() === "Ikke parret" &&
      (await unpaired.getAttribute("title", { timeout: 2000 }).catch(() => null)) === "Ikke parret med et e-conomic-projekt",
  );
  const unused = await line(pg, "Gammel kalkule.xlsx").innerText();
  check(
    "a file that isn't used says why, and has nothing to pair",
    unused.includes("Bruges ikke: Intet Budgetark-ark i filen") &&
      (await line(pg, "Gammel kalkule.xlsx").getByRole("button").count()) === 0,
    unused,
  );
  check(
    "a chosen folder's files can't be removed here: no Fjern, and it says how instead",
    (await pg
      .getByTestId("file-list")
      .getByRole("button", { name: /^Fjern/ })
      .count()) === 0 && (await list.innerText()).includes("flyt en fil ud af mappen"),
  );
  const pairButton = pg.getByRole("button", { name: "Par 044 - Nørre Allé 7.xlsx", exact: true });
  check("each button is named with its file", (await pairButton.count()) === 1);
  check("closed until asked", (await pairButton.getAttribute("aria-expanded")) === "false");

  // Pairing in place: the same pairing as the project page's.
  await pairButton.click();
  check(
    "open: the button says Færdig",
    (await line(pg, "044 - Nørre Allé 7.xlsx")
      .getByRole("button", { name: /^Færdig/ })
      .getAttribute("aria-expanded")) === "true",
  );
  await line(pg, "044 - Nørre Allé 7.xlsx").locator("select").selectOption({ label: "47 · Valby Langgade 60" });
  await line(pg, "044 - Nørre Allé 7.xlsx").getByRole("button", { name: "Par", exact: true }).click();
  await pg.waitForFunction(() => window.__calls.length > 0);
  const calls = await pg.evaluate(() => window.__calls);
  check(
    "pairing a file pairs its project",
    JSON.stringify(calls) ===
      JSON.stringify([{ cmd: "pair", number: "044", connectionId: "e-conomic-1", sourceProjectId: "47", replaces: null }]),
    JSON.stringify(calls),
  );
  check(
    "a pairing whose numbers differ is said before it is made",
    (await line(pg, "044 - Nørre Allé 7.xlsx").getByRole("status").first().innerText()).includes("47"),
  );

  // Changing one: the pairing is taken off first, asked once more.
  await pg.getByRole("button", { name: "Skift 036 - Strandvejen 12.xlsx", exact: true }).click();
  await line(pg, "036 - Strandvejen 12.xlsx").getByRole("button", { name: "Fjern parring" }).click();
  await pg.getByRole("alertdialog").getByRole("button", { name: "Fjern parring" }).click();
  await pg.waitForFunction(() => window.__calls.length > 1);
  const unpairCall = (await pg.evaluate(() => window.__calls))[1];
  check(
    "changing one starts by taking its pairing off",
    JSON.stringify(unpairCall) === JSON.stringify({ cmd: "unpair", number: "036", forget: false }),
    JSON.stringify(unpairCall),
  );
  check("only one file's pairing is open at a time", (await pg.getByTestId("file-list").locator(".pairing").count()) === 1);
  await pg.close();
}

{
  // A file whose name doesn't say its project: the project it is read as is said.
  const renamed = structuredClone(p);
  renamed.projects.find((r) => r.plan?.number === "036").plan.file = "Tilbud, ny.xlsx";
  const pg = await page({ data: renamed });
  const said = await line(pg, "Tilbud, ny.xlsx").innerText();
  check("a file named otherwise says the project it is read as", said.includes("Projekt 036 Strandvejen 12"), JSON.stringify(said));
  await pg.close();
}

{
  const pg = await page({ lang: "en" });
  const list = await pg.getByRole("region", { name: "The files", exact: true }).innerText();
  check("in English", list.includes("e-conomic 36") && list.includes("Not paired") && list.includes("Not used: "), list.slice(0, 200));
  check("its buttons in English", (await pg.getByRole("button", { name: "Change 036 - Strandvejen 12.xlsx", exact: true }).count()) === 1);
  await pg.close();
}

{
  const pg = await page({ viewport: { width: 390, height: 844 } });
  await pg.getByRole("button", { name: "Par 044 - Nørre Allé 7.xlsx", exact: true }).click();
  const overflow = await pg.getByTestId("file-list").evaluate((el) => el.scrollWidth - el.clientWidth);
  const wide = await lines(pg).evaluateAll((els) => els.filter((el) => el.getBoundingClientRect().right > window.innerWidth + 1).length);
  check("on a phone, with a pairing open, nothing runs off the side", overflow <= 0 && wide === 0, `overflow ${overflow}, wide ${wide}`);
  await pg.close();
}

{
  const off = structuredClone(p);
  off.liveProblem = "not-configured";
  const pg = await page({ data: off });
  check(
    "with e-conomic off, the files are listed with nothing to pair, and it says why",
    (await lines(pg).count()) === 7 &&
      (await pg.getByTestId("file-list").getByRole("button").count()) === 0 &&
      (await pg.getByTestId("file-list").innerText()).includes("e-conomic er ikke tilgængeligt"),
  );
  await pg.close();
}

{
  const none = structuredClone(p);
  none.projects = none.projects.filter((r) => !r.plan);
  none.files = { read: 0, problems: [] };
  none.budgetFolder = null;
  const pg = await page({ data: none });
  check("with no files yet, it says so", (await pg.getByTestId("file-list").innerText()).includes("Ingen filer endnu."));
  await pg.close();
}

check("no page errors", errors.length === 0, errors.join(" | "));
await browser.close();
console.log(results.join("\n"));
const failed = results.filter((r) => r.startsWith("FAIL")).length;
console.log(`\n${results.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
