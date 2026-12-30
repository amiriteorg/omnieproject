// Every browser check against the running webview (`bun run --cwd apps/desktop dev`, port 4795), two at a time (one after
// another took CI to its 20 minutes; OMNIE_E2E_AT_ONCE sets another number), those that time a press alone first, told in
// the same order each time:
// each suite's passes and failures, and an exit code that is 1 if any suite failed. Invented data only, through a
// fake backend in the page (window.__TAURI_INTERNALS__); nothing is sent anywhere.
import { spawn } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const dir = fileURLToPath(new URL(".", import.meta.url));
const url = process.argv[2] ?? "http://127.0.0.1:4795/";
// The web build's checks (web-checks.mjs) need a built web version and its own server, not the dev server: `bun run
// check:web:e2e` runs them, so this run, which is the desktop's, leaves them out.
// Kalkulationer's, Budgetter's, Aftalesedler's, Betalingsplaner's, Stade's, Mine timer's and Timer's checks
// (calculation-checks.mjs, budget-checks.mjs, change-order-record-checks.mjs, payment-plan-checks.mjs, stade-checks.mjs,
// my-hours-checks.mjs, team-hours-checks.mjs), Indstillinger › Arbejdsgang's (workflow-checks.mjs, hours-period-checks.mjs),
// and that a new record once saved reopens as itself (reopen-checks.mjs), need the demo build (`vite --mode demo`), whose
// records are the demo's: the desktop's dev server has none.
const WEB_BUILD_ONLY = [
  "web-checks.mjs",
  "address-checks.mjs",
  // What Gå til finds besides the projects: the demo's firms, invoices and crew.
  "find-checks.mjs",
  // A project's page as it first is, its sections folded: the demo's projects.
  "fold-checks.mjs",
  // Projekter and a project as they first open, tiles, and a phone's bar of places.
  "tiles-checks.mjs",
  // The records as a sheet, on a computer.
  "grid-checks.mjs",
  // Every page measured against the others.
  "consistent-checks.mjs",
  "frame-checks.mjs",
  "workbook-checks.mjs",
  "workbook-shared-checks.mjs",
  "sheet-back-checks.mjs",
  "calculation-checks.mjs",
  "quotes-checks.mjs",
  "budget-checks.mjs",
  "change-order-record-checks.mjs",
  "payment-plan-checks.mjs",
  "stade-checks.mjs",
  "my-hours-checks.mjs",
  "install-checks.mjs",
  "typed-while-saving-checks.mjs",
  // Everyone in the demo, one for each role, with Historik and Brugere.
  "roles-checks.mjs",
  "team-hours-checks.mjs",
  "crew-shared-checks.mjs",
  "fitters-checks.mjs",
  "subcontracts-checks.mjs",
  "today-checks.mjs",
  "key-figures-checks.mjs",
  // Nøgletal's Ordrebogen: the demo's projects, too.
  "order-book-checks.mjs",
  "money-flow-checks.mjs",
  "accuracy-checks.mjs",
  // The orders, phases and closes the office shares: the demo's.
  "shared-checks.mjs",
  // A project's documents, and what a fitter sees of them.
  "documents-checks.mjs",
  // A project's five columns, changed in their cells.
  "kalkyle-checks.mjs",
  "workflow-checks.mjs",
  "reopen-checks.mjs",
  "hours-period-checks.mjs",
  // What the audit of 2026-12-21 found cut at 320px: the demo's projects and hours.
  "narrow-checks.mjs",
  // Afslut måned and Sammenlign med e-conomic, with the demo's e-conomic that takes its time.
  "close-focus-checks.mjs",
  // What moves while a place loads: the demo's records.
  "still-checks.mjs",
  // A refused file with unsaved work held: the demo's records, and its payment plans.
  "unsaved-reload-checks.mjs",
  // What is typed, pasted or begun and must not go missing: the demo's records and sheets.
  "nothing-lost-checks.mjs",
  // What is marked invoiced, and which projects a figure is of: the demo's plans and stades.
  "marked-checks.mjs",
  // The everyday steps of the demo: approving, ⌘Z, Gå til, Bemanding, filters.
  "everyday-checks.mjs",
  // Several rows at once: the demo's projects, quotes and invoices.
  "picking-checks.mjs",
  // A page on paper: the demo's pages.
  "print-checks.mjs",
  // How much there is to read: the demo's pages.
  "words-checks.mjs",
];
const OTHERS = ["list-sweep2.mjs", "axe-audit.mjs", "axe-unsigned.mjs", "axe-to-sign.mjs", "axe-payments.mjs"];
const suites = readdirSync(dir)
  .filter((f) => (f.endsWith("-checks.mjs") || OTHERS.includes(f)) && !WEB_BUILD_ONLY.includes(f))
  .sort();

/** One suite in a browser of its own: how it ended, and what it said. */
const runOf = (suite) =>
  new Promise((done) => {
    const child = spawn(process.execPath, [`${dir}${suite}`, url], { timeout: 600_000 });
    let out = "";
    let error;
    child.stdout.setEncoding("utf8").on("data", (d) => {
      out += d;
    });
    child.stderr.setEncoding("utf8").on("data", (d) => {
      out += d;
    });
    child.on("error", (e) => {
      error = e;
      done({ out, status: null, signal: null, error });
    });
    child.on("close", (status, signal) => done({ out, status, signal, error }));
  });
const atOnce = Math.max(1, Number(process.env.OMNIE_E2E_AT_ONCE ?? 2) || 1);
const ran = suites.map(() => Promise.withResolvers());
// A suite that times the page is alone on the machine: beside another, it measured the other one too (main and #227,
// 2026-12-22: a press answered in 152 and 103 ms, its limit 100). Known by its reading the clock.
const timed = (suite) => readFileSync(`${dir}${suite}`, "utf8").includes("performance.now(");
const run = async (queue) => {
  for (let i = queue.shift(); i !== undefined; i = queue.shift()) ran[i].resolve(await runOf(suites[i]));
};
const all = suites.map((_, i) => i);
const together = all.filter((i) => !timed(suites[i]));
void run(all.filter((i) => timed(suites[i]))).then(() => {
  for (let i = 0; i < atOnce; i += 1) void run(together);
});

let failed = 0;
for (const [i, suite] of suites.entries()) {
  const how = await ran[i].promise;
  const { out } = how;
  const count = (re) => (out.match(re) ?? []).length;
  const ok = how.status === 0 && count(/^FAIL/gm) === 0;
  // A check skipped in this engine (OMNIE_E2E_ENGINE) is said so, with how many.
  const skipped = count(/^SKIP/gm);
  const counted = OTHERS.includes(suite)
    ? (out.trim().split("\n").at(-1) ?? "")
    : `${count(/^PASS/gm)} pass, ${count(/^FAIL/gm)} fail${skipped ? `, ${skipped} skipped` : ""}`;
  // A crash or a timeout says so, not only an empty line (the review of #57).
  const why = how.error ? how.error.message : how.signal ? `stopped by ${how.signal}` : `exit ${how.status}`;
  const detail = how.status === 0 ? counted : `${counted}${counted ? " · " : ""}${why}`;
  console.log(`${ok ? "ok  " : "FAIL"}  ${suite.padEnd(34)} ${detail}`);
  if (!ok) {
    failed++;
    console.log(
      out
        .trim()
        .split("\n")
        .filter((l) => !l.startsWith("PASS"))
        .slice(0, 20)
        .map((l) => `      ${l}`)
        .join("\n"),
    );
  }
}
console.log(failed === 0 ? `\nall ${suites.length} suites pass` : `\n${failed} of ${suites.length} suites failed`);
process.exit(failed === 0 ? 0 : 1);
