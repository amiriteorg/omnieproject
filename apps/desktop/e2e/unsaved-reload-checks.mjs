// A place whose file can't be loaded, while work not yet saved is held, in the demo build (`vite --mode demo`). The page
// reloads once for a stale file after a deploy (components/load-boundary.tsx, chunk-failure.mjs), but a reload would lose
// what is held: the demo's records, kept in the page, and an editor's changes. So while any is held it doesn't: it says
// the place couldn't be loaded, and what is held is still there (lib/unsaved.ts; the audit of 2026-12-21, shell 6). With
// nothing held it still reloads once. Invented data only. Not part of run.mjs (the desktop's dev server has no records):
//
//   bunx vite --mode demo --port 4797 --strictPort     (in apps/desktop)
//   node apps/desktop/e2e/unsaved-reload-checks.mjs http://127.0.0.1:4797/
import { launch } from "./browser.mjs";

const url = process.argv[2] ?? "http://127.0.0.1:4797/";
const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, ms = 15_000) => {
  for (let waited = 0; waited < ms; waited += 100) {
    if (await what()) return true;
    await sleep(100);
  }
  return false;
};

// Tidslinje's file, as the dev server serves it and as the built page names it.
const TIMELINE = /(\/src\/views\/timeline\.tsx|\/assets\/timeline-[^/]*\.js)(\?|$)/;

/** A page whose Tidslinje file is refused from the start, counting the documents it loads. */
async function refusing() {
  const pg = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const state = { loads: 0, errors: [] };
  pg.on("domcontentloaded", () => {
    state.loads += 1;
  });
  pg.on("pageerror", (e) => state.errors.push(String(e)));
  await pg.addInitScript(() => localStorage.setItem("omnie.place", "projects"));
  await pg.route(TIMELINE, (route) => route.fulfill({ status: 404, contentType: "text/plain", body: "gone" }));
  await pg.goto(url);
  await pg.getByRole("heading", { name: "Projekter", level: 1 }).waitFor({ timeout: 30_000 });
  return { pg, state };
}
const toPlace = (pg, name) => pg.getByRole("navigation").getByRole("button", { name }).first().click();
const failed = (pg) => pg.getByRole("alert").filter({ hasText: "Siden kunne ikke indlæses." });
/** Tidslinje asked for: what the page did, a reload or the message, once it has settled. */
async function askTimeline(pg, state) {
  await toPlace(pg, /^Tidslinje/);
  await until(async () => state.loads > 1 || (await failed(pg).count()) > 0);
  await sleep(1500);
  return { loads: state.loads, said: (await failed(pg).count()) === 1 };
}

// ── Nothing held: the page reloads once, for the files a deploy replaced ─────────────────────────────────────────────
{
  const { pg, state } = await refusing();
  const got = await askTimeline(pg, state);
  check("nothing unsaved: a refused file still reloads the page once", got.loads === 2, `${got.loads} loads`);
  check("no page errors from it", state.errors.length === 0, state.errors.join(" | "));
  await pg.close();
}

// ── The demo's records changed: a setting chosen in Arbejdsgang ──────────────────────────────────────────────────────
{
  const { pg, state } = await refusing();
  await toPlace(pg, /^Indstillinger/);
  await pg.locator(".workflow").waitFor({ timeout: 15_000 });
  await pg.locator("nav[aria-label]").last().getByRole("button", { name: "Arbejdsgang", exact: true }).click();
  const hours = pg.getByRole("group", { name: "Timer godkendes" });
  await hours.getByRole("button", { name: "Ugentlig" }).click();
  await pg.getByText("Timer godkendes nu hver uge.").waitFor({ timeout: 15_000 });
  const got = await askTimeline(pg, state);
  check(
    "a setting changed in the demo: no reload, the place says it couldn't be loaded, with Genindlæs",
    got.loads === 1 && got.said && (await failed(pg).getByRole("button", { name: "Genindlæs" }).count()) === 1,
    `${got.loads} loads, message ${got.said}`,
  );
  await toPlace(pg, /^Indstillinger/);
  await pg.locator(".workflow").waitFor({ timeout: 15_000 });
  await pg.locator("nav[aria-label]").last().getByRole("button", { name: "Arbejdsgang", exact: true }).click();
  const now = await hours
    .locator("[aria-pressed=true]")
    .innerText()
    .then((s) => s.trim())
    .catch(() => "");
  check("and the setting is still Ugentlig", now === "Ugentlig", now);
  check("no page errors from it", state.errors.length === 0, state.errors.join(" | "));
  await pg.close();
}

// ── An editor's changes, not saved: a payment plan made and changed ─────────────────────────────────────────────────
{
  const { pg, state } = await refusing();
  await toPlace(pg, /^Betalingsplaner/);
  await pg.getByRole("button", { name: "Lav betalingsplan: Lyngby Hovedgade 22, solgt" }).click();
  await pg.getByRole("heading", { name: "048 Lyngby Hovedgade 22: betalingsplan", level: 1 }).waitFor();
  const share = pg.getByLabel("Andel af kontraktsummen, Solgt", { exact: true });
  await share.fill("23");
  await share.blur();
  await pg.locator(".save-bar").waitFor();
  const got = await askTimeline(pg, state);
  check(
    "a payment plan not saved: no reload, the place says it couldn't be loaded",
    got.loads === 1 && got.said,
    `${got.loads} loads, message ${got.said}`,
  );
  await toPlace(pg, /^Betalingsplaner/);
  // Where the page reloaded, the plan is gone and its editor doesn't open: the check below says so.
  await pg
    .getByRole("heading", { name: "048 Lyngby Hovedgade 22: betalingsplan", level: 1 })
    .waitFor({ timeout: 15_000 })
    .catch(() => {});
  const kept = await pg
    .locator(".payment-plan-message")
    .innerText()
    .catch(() => "");
  check(
    "and the plan's changes are still there",
    kept.includes("ikke er gemt, er her stadig") && (await share.inputValue()).startsWith("23"),
    `${kept.replace(/\s+/g, " ")} | ${await share.inputValue().catch(() => "")}`,
  );
  check("no page errors from it", state.errors.length === 0, state.errors.join(" | "));
  await pg.close();
}

await browser.close();
console.log(results.join("\n"));
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
