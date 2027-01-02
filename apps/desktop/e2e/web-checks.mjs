// The web build in real browsers (ADR-0009 W2): builds it, serves dist-web with `vite preview` (which sends the CSP of
// ADR-0009 decision 7, web-csp.ts), and in each engine Playwright has (Chromium, WebKit, Firefox) adds invented
// Budgetarks through the file input, reads the list, reloads, adds a corrupt file, and checks that nothing threw and the
// CSP held. Then (W2b) a budget edit, a phase (set, undone, set again), a crew plan, a project's commitments (Disponeret) and a
// monthly close, kept in OPFS, still there after a reload and seen by a second tab, a stale save of the crew plan, the commitments
// or a close refused and read
// again, files that can't be read left as they are, and no request to anything but this
// origin's own static files while they ran. Run by `bun run --cwd apps/desktop check:web:e2e`; not part of the desktop's runs (run.mjs leaves it out).
//
// Invented data only: the Budgetarks are written by crates/omnie-wasm's parity_fixtures example (the same ones the
// parity run reads), and the native answers it writes beside them are what the list's figures are checked against.
//
// Usage: node e2e/web-checks.mjs [--no-build]      (from apps/desktop; also OMNIE_E2E_ENGINES=chromium,webkit)
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { request } from "node:https";
import { createServer } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, firefox, webkit } from "playwright-core";
import { WEB_CSP } from "../web-csp.ts";
import { answered, ENGINE, launch, leftAs, OUT } from "./browser.mjs";
import { chunkFailureChecks } from "./chunk-failure.mjs";
import { reloadMidReadChecks } from "./reload-mid-read.mjs";

const desktop = fileURLToPath(new URL("..", import.meta.url));
const root = fileURLToPath(new URL("../../..", import.meta.url));
const FILE_LIMIT = 20 * 1024 * 1024;

if (process.env.OMNIE_E2E_WEB_CHILD) {
  await child(process.env.OMNIE_E2E_WEB_URL, process.env.OMNIE_E2E_WEB_FIXTURES);
} else {
  await parent();
}

// The parent: build, fixtures, server, then one process per engine (an engine is chosen when browser.mjs loads).
async function parent() {
  const env = { ...process.env, PATH: `${join(homedir(), ".cargo", "bin")}:${process.env.PATH}` };
  if (!process.argv.includes("--no-build")) {
    console.log("building the web version (bun run build:web)");
    const built = spawnSync("bun", ["run", "build:web"], { cwd: desktop, env, stdio: "inherit" });
    if (built.status !== 0) {
      console.error("FAIL  the web version didn't build");
      process.exit(1);
    }
  }
  const fixtures = mkdtempSync(join(OUT, "web-fixtures-"));
  const wrote = spawnSync("cargo", ["run", "--locked", "-q", "-p", "omnie-wasm", "--example", "parity_fixtures", "--", fixtures], {
    cwd: root,
    env,
    stdio: "inherit",
  });
  if (wrote.status !== 0) {
    console.error("FAIL  the synthetic Budgetarks weren't written");
    process.exit(1);
  }
  // Over TLS with a certificate made for this run: the CSP's `upgrade-insecure-requests` would send WebKit's requests for
  // http://127.0.0.1 to https, as it does a page on the internet. The pages trust it (ignoreHTTPSErrors); nothing else does.
  const tls = mkdtempSync(join(OUT, "web-tls-"));
  const made = spawnSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-keyout",
      join(tls, "key.pem"),
      "-out",
      join(tls, "cert.pem"),
      "-days",
      "1",
      "-subj",
      "/CN=127.0.0.1",
      "-addext",
      "subjectAltName=IP:127.0.0.1",
    ],
    { stdio: "ignore" },
  );
  if (made.status !== 0) {
    console.error("FAIL  openssl couldn't make the throwaway certificate");
    process.exit(1);
  }
  const port = await freePort();
  const url = `https://127.0.0.1:${port}/`;
  const server = spawn("bunx", ["vite", "preview", "--mode", "web", "--port", String(port), "--strictPort"], {
    cwd: desktop,
    env: { ...env, OMNIE_PREVIEW_TLS_KEY: join(tls, "key.pem"), OMNIE_PREVIEW_TLS_CERT: join(tls, "cert.pem") },
    stdio: "ignore",
  });
  let failed = false;
  try {
    await listening(url);
    const installed = {
      chromium:
        existsSync(process.env.OMNIE_E2E_CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome") ||
        existsSync(chromium.executablePath()),
      webkit: existsSync(webkit.executablePath()),
      firefox: existsSync(firefox.executablePath()),
    };
    // Engines named in OMNIE_E2E_ENGINES must run: one that isn't installed fails. Unnamed, every engine there is runs, and
    // one that isn't installed is said so; but no engine at all fails.
    const named = process.env.OMNIE_E2E_ENGINES !== undefined;
    const wanted = (process.env.OMNIE_E2E_ENGINES ?? "chromium,webkit,firefox").split(",").filter(Boolean);
    let ran = 0;
    for (const engine of wanted) {
      if (!Object.hasOwn(installed, engine)) {
        console.log(`FAIL  ${engine}: not an engine this runs (chromium, webkit, firefox)`);
        failed = true;
        continue;
      }
      if (!installed[engine]) {
        console.log(
          `${named ? "FAIL" : "SKIP"}  ${engine}: Playwright has no ${engine} installed (bunx playwright-core install ${engine})`,
        );
        if (named) failed = true;
        continue;
      }
      ran += 1;
      console.log(`\n== ${engine}`);
      const run = spawnSync(process.execPath, [fileURLToPath(import.meta.url)], {
        cwd: desktop,
        stdio: "inherit",
        timeout: 300_000,
        env: { ...env, OMNIE_E2E_ENGINE: engine, OMNIE_E2E_WEB_CHILD: "1", OMNIE_E2E_WEB_URL: url, OMNIE_E2E_WEB_FIXTURES: fixtures },
      });
      if (run.status !== 0) failed = true;
    }
    if (ran === 0) {
      console.log("FAIL  no engine ran");
      failed = true;
    }
  } finally {
    server.kill();
    rmSync(fixtures, { recursive: true, force: true });
    rmSync(tls, { recursive: true, force: true });
  }
  process.exit(failed ? 1 : 0);
}

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.on("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

function answers(url) {
  return new Promise((resolve) => {
    const asked = request(url, { rejectUnauthorized: false }, (response) => {
      response.resume();
      resolve(response.statusCode === 200);
    });
    asked.on("error", () => resolve(false));
    asked.end();
  });
}

async function listening(url) {
  for (let i = 0; i < 100; i++) {
    if (await answers(url)) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`vite preview didn't answer at ${url}`);
}

// The checks, in one engine.
async function child(url, fixtures) {
  const results = [];
  const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  const skip = (name, why) => results.push(`SKIP  ${name}  (${why})`);

  const manifest = JSON.parse(readFileSync(join(fixtures, "manifest.json"), "utf8"));
  const expectedOf = (id) => JSON.parse(readFileSync(join(fixtures, `${id}.expected.json`), "utf8"));
  const file = (id) => {
    const entry = manifest.find((m) => m.id === id);
    return { name: entry.file, mimeType: "application/octet-stream", buffer: readFileSync(join(fixtures, `${id}.bin`)) };
  };
  // Three workbooks that read, each a different project; and one cut short, which doesn't.
  const good = [];
  for (const entry of manifest.filter((m) => m.kind === "workbook")) {
    const answer = expectedOf(entry.id);
    if (answer.ok && !good.some((g) => g.plan.number === answer.ok.number)) good.push({ id: entry.id, plan: answer.ok });
  }
  const corrupt = manifest.find((m) => m.kind === "workbook" && expectedOf(m.id).error === "unreadable");
  const rows = JSON.parse(readFileSync(join(fixtures, "portfolio.expected.json"), "utf8"));
  check(
    "the fixtures: three projects that read and one corrupt file",
    good.length === 3 && corrupt !== undefined,
    `${good.length} projects`,
  );

  const whole = (amount) => new Intl.NumberFormat("da-DK", { maximumFractionDigits: 0 }).format(Number(amount));
  const money = (amount) =>
    `${new Intl.NumberFormat("da-DK", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(amount))} kr.`;

  // WebKit's ephemeral contexts, which Playwright's `newContext` makes, have no private file system (getDirectory() throws,
  // as it does in Safari's private windows); a persistent context has, so WebKit gets one in a folder of its own.
  const options = { viewport: { width: 1280, height: 820 }, ignoreHTTPSErrors: true };
  const profile = ENGINE === "webkit" ? mkdtempSync(join(OUT, "web-profile-")) : null;
  const browser = ENGINE === "webkit" ? null : await launch();
  const context = profile
    ? await leftAs(await webkit.launchPersistentContext(profile, { headless: true, ...options }))
    : await browser.newContext(options);
  const problems = [];
  const violations = [];
  const responses = [];
  // Every request the context sees, the worker's included (the wasm is the proof: it is fetched by the worker).
  const requests = [];
  context.on("request", (r) => requests.push({ url: r.url(), method: r.method(), type: r.resourceType(), post: r.postData() }));
  // This origin's static files being downloaded: a chunk, a font, or the 3 MB wasm the worker fetches. settle() waits for
  // them, so a reload or a goto that follows never cuts one short (a wasm or a font still downloading when settle() saw
  // 500 ms with no new request was the "no page errors" failure CI had now and then, ERR_ABORTED from the document being
  // left). /api/ and /connect/ are left out: some checks answer them late or never, on purpose.
  const downloading = new Set();
  const isAsset = (r) => r.url().startsWith(url) && !/^(api|connect)\//.test(r.url().slice(url.length));
  context.on("request", (r) => {
    if (isAsset(r)) downloading.add(r);
  });
  for (const ended of ["requestfinished", "requestfailed"]) context.on(ended, (r) => downloading.delete(r));
  // While the CSP is being tried on a page, the browser logs what it refuses; that is the test, not a page error. Only those
  // refusals, and only on the page being tried, are let pass then: any other console error, or a refusal on another page, is a
  // problem, as at any other time (the audit of #62). A refusal names the policy in every engine: Chromium's and WebKit's
  // "… violates the following Content Security Policy directive …", Firefox's "Content-Security-Policy: …".
  const trying = new Set();
  const REFUSAL = /\bcontent[ -]security[ -]policy\b/i;
  // Presses what asks before it is done, and answers. The question is a Radix modal: its scroll lock's <style> is refused by
  // the CSP and the stylesheet's rules hold it (8c). That one alone, as many times as it was added, is let pass here.
  const questioned = async (pg, press, yes) => {
    const styles = () => pg.evaluate(() => [...document.querySelectorAll("style")].map((el) => el.textContent ?? ""));
    const before = await styles();
    const from = await pg.evaluate(() => window.__violations.length);
    trying.add(pg);
    await press();
    await pg.getByRole("alertdialog").waitFor({ timeout: 10_000 });
    // The refusal is reported when the browser gets to it, later on a busy machine: waited for, then a little for any other.
    await pg.waitForFunction((n) => window.__violations.length > n, from, { timeout: 10_000 }).catch(() => {});
    await pg.waitForTimeout(300);
    const added = (await styles()).filter((text) => !before.includes(text));
    const refused = await pg.evaluate((n) => window.__violations.splice(n), from);
    if (
      added.length !== 1 ||
      !/^\s*\.with-scroll-bars-hidden[\s\S]*body\[data-scroll-locked\]/.test(added[0]) ||
      refused.length !== 1 ||
      refused[0] !== "style-src-elem inline"
    )
      problems.push(`a question under the CSP: ${added.length} <style> added, refused ${JSON.stringify(refused)}`);
    await answered(pg, yes);
    trying.delete(pg);
  };
  // For each watched page, marks the document it shows as one these checks are leaving: by a reload or a goto, or by pressing
  // something that navigates (Log ud).
  const leaving = new WeakMap();
  const DRIVER_CUT_SHORT = '[JavaScript Error: "NS_BINDING_ABORTED: " {file: "chrome://juggler/content/content/WorkerMain.js" line: 6}]';
  const watch = async (pg, label) => {
    // Which of the page's documents a request was asked for by (one per main-frame navigation), and the documents these
    // checks have reloaded or navigated away from themselves.
    let documentNo = 0;
    const left = new Set();
    leaving.set(pg, () => left.add(documentNo));
    const askedBy = new WeakMap();
    // From the main frame's navigation request until the new document commits, the old one is still the page and its timers
    // still run: what is asked for then is the old document's.
    let committing = false;
    // A new document starts with the main frame's navigation request: Back and Forward (lib/view-history.ts) push and
    // replace history entries in the same document, which Playwright reports as the frame navigating too.
    pg.on("request", (r) => {
      if (r.isNavigationRequest() && r.frame() === pg.mainFrame()) {
        documentNo += 1;
        committing = true;
        askedBy.set(r, documentNo);
        return;
      }
      askedBy.set(r, committing ? documentNo - 1 : documentNo);
    });
    pg.on("framenavigated", (frame) => {
      if (frame === pg.mainFrame()) committing = false;
    });
    for (const name of ["reload", "goto"]) {
      const navigate = pg[name].bind(pg);
      pg[name] = (...args) => {
        leaving.get(pg)();
        return navigate(...args);
      };
    }
    pg.on("pageerror", (e) => problems.push(`${label}: ${e}`));
    pg.on("requestfailed", (r) => {
      // Since W3b the worker asks this origin's /api/session before each command (whose files): a reload cuts such an ask
      // short, which is the reload's, not a fault. Only that, exactly; any other failure of it is a problem.
      if (r.url() === `${url}api/session` && r.failure()?.errorText === "net::ERR_ABORTED") return;
      // Once the first screen is drawn the app loads the places' chunks one by one (views/lazy.ts); WebKit has no
      // requestIdleCallback, so a second apart. The old document's timer goes on until the next document commits, and can ask
      // for a chunk after the reload (or Log ud) was asked for: the engine cuts it short with the document (WebKit says
      // "cancelled", on Linux "Load request cancelled", Chromium net::ERR_ABORTED, Firefox NS_BINDING_ABORTED). The shell's mark, /omnie.svg (the icon),
      // asked for as the old document draws, is cut short the same way: seen once in three full runs on 2026-12-20, "document
      // 37 (being left), image". That, only: a script of this origin's /assets or the mark, cut short, asked for by a
      // document these checks were already leaving.
      if (
        /^(assets\/[^/]+\.js|omnie\.svg)$/.test(r.url().startsWith(url) ? r.url().slice(url.length) : "") &&
        ["cancelled", "Load request cancelled", "net::ERR_ABORTED", "NS_BINDING_ABORTED"].includes(r.failure()?.errorText ?? "") &&
        left.has(askedBy.get(r))
      )
        return;
      // Where it happened, so a failure seen only on CI can be placed: which of the page's documents asked, whether these
      // checks were leaving it, and the check just before.
      const asked = askedBy.get(r);
      const where = `document ${asked ?? "?"}${left.has(asked) ? " (being left)" : ""}, ${r.resourceType()}, after "${results.at(-1)?.slice(6, 90) ?? "the start"}"`;
      problems.push(`${label} request: ${r.url()} ${r.failure()?.errorText} [${where}]`);
    });
    pg.on("console", (m) => {
      const text = m.text();
      const refusal = REFUSAL.test(text);
      if (trying.has(pg) && refusal) return;
      // Playwright's Firefox driver logs its own worker script's request, cut short as a page is left (seen on main too on
      // 2026-12-21, 1 run in 3): a file of the driver's, never one of Omnie's. That line exactly; any other is a problem.
      if (text === DRIVER_CUT_SHORT) return;
      if (m.type() === "error") {
        // The line itself stands as it is: reload-mid-read.mjs takes off the ones its own reloads made. Where it happened is told apart.
        console.log(
          `INFO  ${label} console error in document ${documentNo}${left.has(documentNo) ? " (being left)" : ""}, after "${results.at(-1)?.slice(6, 90) ?? "the start"}": ${text}`,
        );
        problems.push(`${label} console: ${text}`);
      }
      // With the check just before, so a refusal seen only on CI can be placed.
      if (refusal) violations.push(`${label}, after "${results.at(-1)?.slice(6, 90) ?? "the start"}": ${text}`);
    });
    pg.on("response", (r) => responses.push({ url: r.url(), type: r.request().resourceType(), headers: r.headers() }));
    // What the CSP refuses in the page's worker: Chromium logs it to the page's DevTools log as the worker's, which Playwright
    // passes on to neither console (the review of #74). Only its refusals are taken from there; the rest of the worker's
    // console reaches the handler above already.
    if (ENGINE === "chromium") {
      const devtools = await context.newCDPSession(pg);
      devtools.on("Log.entryAdded", ({ entry }) => {
        if (entry.source !== "worker" || !REFUSAL.test(entry.text)) return;
        if (!trying.has(pg)) violations.push(`${label} worker: ${entry.text}`);
      });
      await devtools.send("Log.enable");
    }
  };
  const pageNet = [];
  await context.exposeBinding("__omnieNet", (_source, entry) => {
    pageNet.push(JSON.parse(entry));
  });
  await context.addInitScript(() => {
    window.__violations = [];
    // What the page itself sends over the network by script: fetch, XMLHttpRequest, beacons, sockets, event sources. The
    // calls are recorded and let through; a check reads them.
    // Each call is told to the checks' own process (exposeBinding), which keeps them across reloads: a document's own list
    // starts again with the document.
    const note = (api, method, target) => {
      try {
        window.__omnieNet(
          JSON.stringify({ api, method: String(method).toUpperCase(), url: new URL(String(target?.url ?? target), location.href).href }),
        );
      } catch {}
    };
    const realFetch = window.fetch;
    window.fetch = function (input, init) {
      note("fetch", init?.method ?? input?.method ?? "GET", input);
      return realFetch.call(this, input, init);
    };
    const realOpen = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function (method, target, ...rest) {
      note("xhr", method, target);
      return realOpen.call(this, method, target, ...rest);
    };
    if (navigator.sendBeacon) {
      const realBeacon = navigator.sendBeacon;
      navigator.sendBeacon = function (target, data) {
        note("beacon", "POST", target);
        return realBeacon.call(this, target, data);
      };
    }
    for (const name of ["WebSocket", "EventSource"]) {
      const Real = window[name];
      if (!Real) continue;
      window[name] = new Proxy(Real, {
        construct(Target, args) {
          note(name, "GET", args[0]);
          return new Target(...args);
        },
      });
    }
    // The commands the page sent a worker it made (the app's transport, lib/transport/web.ts) that aren't answered yet, so
    // settle() can wait for them. The worker is the browser's own; only its postMessage and answers are looked at.
    const asked = new Map();
    window.__omnieAsked = () => [...asked.values()].reduce((n, ids) => n + ids.size, 0);
    // Which commands those are, by name; and `__omnieTap`, if a check sets it, is told as each is sent and answered
    // (reload-mid-read.mjs reloads while one is open).
    window.__omnieOpen = () => [...asked.values()].flatMap((ids) => [...ids.values()]);
    // What went wrong in this document, and only this one (a document's window is its own): its uncaught errors and
    // rejections, and every answer of its workers that is `unexpected`. A reload's old document can't add to the new one's.
    window.__omnieFaults = [];
    window.addEventListener("error", (e) => window.__omnieFaults.push(`error: ${e.message}`));
    window.addEventListener("unhandledrejection", (e) => window.__omnieFaults.push(`rejection: ${e.reason}`));
    if (typeof window.Worker === "function") {
      window.Worker = new Proxy(window.Worker, {
        construct(Target, args) {
          const worker = new Target(...args);
          const ids = new Map();
          asked.set(worker, ids);
          const post = worker.postMessage;
          worker.postMessage = function (message, ...rest) {
            if (typeof message?.id === "number") {
              ids.set(message.id, String(message.command));
              window.__omnieTap?.("sent", String(message.command));
            }
            return post.call(this, message, ...rest);
          };
          const terminate = worker.terminate;
          worker.terminate = function () {
            asked.delete(worker);
            return terminate.call(this);
          };
          worker.addEventListener("message", (e) => {
            if (typeof e.data?.id !== "number") return;
            const command = ids.get(e.data.id);
            if (e.data.ok === false && e.data.code === "unexpected") window.__omnieFaults.push(`unexpected: ${command}`);
            ids.delete(e.data.id);
            if (command !== undefined) window.__omnieTap?.("answered", command);
          });
          return worker;
        },
      });
    }
    // Anything that would ask the person for a folder or a permission is counted, so a page that asks on its own is seen.
    window.__prompts = [];
    if (typeof window.showDirectoryPicker === "function") {
      window.showDirectoryPicker = async () => {
        window.__prompts.push("showDirectoryPicker");
        throw new DOMException("the check declined", "AbortError");
      };
    }
    const handles = globalThis.FileSystemHandle?.prototype;
    if (handles && typeof handles.requestPermission === "function") {
      const original = handles.requestPermission;
      handles.requestPermission = function (...args) {
        window.__prompts.push("requestPermission");
        return original.apply(this, args);
      };
    }
    document.addEventListener("securitypolicyviolation", (e) => window.__violations.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
  const page = await context.newPage();
  await watch(page, "page");

  const text = (pg) => pg.locator("main").innerText();
  const toSettings = async (pg) => {
    await pg.getByRole("button", { name: "Indstillinger" }).first().click();
    // Exact: the sidebar's "Fejl i Budgetark" holds the word too.
    await pg.getByRole("button", { name: "Budgetark", exact: true }).first().click();
  };
  const toList = (pg) => pg.getByRole("button", { name: "Projekter" }).first().click();
  const add = async (pg, files) => pg.locator('[data-testid="add-files"]').setInputFiles(files);
  // Quiet: for half a second no request started and no command a page sent its worker left unanswered (at most fifteen
  // seconds), so a reload cuts nothing short that was still reading: the worker's reads of the browser's files aren't
  // requests, and a reload cuts them short too.
  const settle = async () => {
    let busy = Date.now();
    const onRequest = () => {
      busy = Date.now();
    };
    context.on("request", onRequest);
    const until = Date.now() + 15_000;
    while ((Date.now() - busy < 500 || downloading.size > 0) && Date.now() < until) {
      for (const pg of context.pages()) {
        if (pg.isClosed()) continue;
        const open = await pg.evaluate(() => window.__omnieAsked?.() ?? 0).catch(() => 1);
        if (open > 0) busy = Date.now();
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    context.off("request", onRequest);
    // Given up on: said, with what it was, and not waited for again. Now and then Chromium's driver never tells that a file
    // has ended (two chunks, 2026-12-25), and every settle() after it took its 15 s, until the run was stopped at 5 minutes.
    if (Date.now() >= until) {
      const open = await Promise.all(
        context
          .pages()
          .filter((pg) => !pg.isClosed())
          .map((pg) => pg.evaluate(() => window.__omnieOpen?.() ?? []).catch(() => ["unreadable"])),
      );
      console.log(
        `INFO  settle: not still within 15 s; commands open: ${JSON.stringify(open)}; downloading: ${JSON.stringify([...downloading].map((r) => r.url().slice(url.length)))}`,
      );
      downloading.clear();
    }
  };
  const waitFor = async (pg, predicate, what, arg) => {
    try {
      await pg.waitForFunction(predicate, arg, { timeout: 15_000 });
      return true;
    } catch {
      check(`waited for ${what}`, false);
      return false;
    }
  };

  // Runs `body` in a throwaway worker on a page of this origin that the preview doesn't give the CSP (a route answers it), so
  // the worker may be a blob; the app's own pages and worker never are. It has the synchronous file handle every engine can
  // write OPFS with, which the page itself can't use. Answers what `body` put in `out`.
  const plainPage = async (body) => {
    const pg = await context.newPage();
    await pg.route(`${url}__plain.html`, (route) =>
      route.fulfill({
        contentType: "text/html",
        body: `<!doctype html><script>
          const source = ${JSON.stringify(`self.onmessage = async () => { const out = {}; try { ${body} } catch (e) { out.error = e.name + ": " + e.message; } postMessage(out); };`)};
          const worker = new Worker(URL.createObjectURL(new Blob([source])));
          worker.onmessage = (e) => { window.__result = e.data; };
          worker.postMessage(0);
        </script>`,
      }),
    );
    await pg.goto(`${url}__plain.html`);
    await pg.waitForFunction(() => window.__result, null, { timeout: 15_000 });
    const out = await pg.evaluate(() => window.__result);
    await pg.close();
    return out;
  };
  // The page's banners other than the one that says e-conomic isn't in the web version yet, which is meant to be there.
  const otherBanners = async (pg) =>
    (await pg.locator(".banner").allInnerTexts()).filter((b) => !b.includes("kan ikke forbindes i webudgaven"));
  const copiesOf = () =>
    page.evaluate(async () => {
      const dir = await (await (await navigator.storage.getDirectory()).getDirectoryHandle("local")).getDirectoryHandle("local");
      const names = [];
      for await (const name of (await dir.getDirectoryHandle("budgetark")).keys()) names.push(name);
      return names.sort();
    });

  process.on("uncaughtException", async (error) => {
    const body = await page
      .locator("body")
      .innerText({ timeout: 2000 })
      .catch(() => "(unreadable)");
    console.error(`${error}\nwhat the page logged: ${JSON.stringify(problems.slice(0, 8))}\nthe page said: ${body.slice(300, 1500)}`);
    process.exit(1);
  });

  // 1. The first screen: no files yet, the list says so, and e-conomic says it isn't in the web version.
  const response = await page.goto(url);
  await page.getByText("Ingen projekter endnu").waitFor({ timeout: 15_000 });
  check("the first screen is the empty list", (await text(page)).includes("Ingen projekter endnu"));
  check("nothing asked the person for a folder or a permission on load", (await page.evaluate(() => window.__prompts)).length === 0);
  check(
    "e-conomic says it isn't connected in the web version yet",
    (await page.locator("body").innerText()).includes("kan ikke forbindes i webudgaven"),
  );

  // 2. The CSP of ADR-0009 §7, in force: on the page, the worker script and the wasm; wasm compiles, eval doesn't.
  const csp = response.headers()["content-security-policy"];
  check("the page carries ADR-0009's CSP exactly", csp === WEB_CSP, csp);
  check("it has 'wasm-unsafe-eval' and no 'unsafe-eval'", /(^|[ ;])'wasm-unsafe-eval'/.test(csp) && !/(^|[ ;])'unsafe-eval'/.test(csp));
  // Tried from a message handler, not from evaluate's own call, which Playwright runs with the CSP's eval check off. What the
  // page refuses meanwhile is read from its own list (left as it is for the last check), and must be the eval only.
  const refusedBefore = await page.evaluate(() => window.__violations.length);
  trying.add(page);
  const evalBlocked = await page.evaluate(
    () =>
      new Promise((resolve) => {
        const channel = new MessageChannel();
        channel.port1.onmessage = () => {
          const tried = [
            () => new Function("return 1")(),
            () => (async () => {}).constructor("return 1")(),
            () => WebAssembly.compile(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0])).then(() => "compiled"),
          ];
          resolve(
            tried.map((attempt) => {
              try {
                return attempt() instanceof Promise ? "wasm-ok" : "ran";
              } catch (e) {
                return e.name;
              }
            }),
          );
        };
        channel.port2.postMessage(0);
      }),
  );
  await new Promise((r) => setTimeout(r, 500)); // the browser's console reports what it refused a moment later
  const evalRefused = await page.evaluate((from) => window.__violations.slice(from), refusedBefore);
  trying.delete(page);
  check(
    "while eval is tried, the CSP refuses eval and nothing else (the review of #73)",
    evalRefused.length > 0 && evalRefused.every((v) => /^script-src(-elem)? eval$/.test(v)),
    evalRefused.join(" | "),
  );
  check(
    "new Function and the async Function constructor are refused, while WebAssembly compiles",
    evalBlocked[0] === "EvalError" && evalBlocked[1] === "EvalError" && evalBlocked[2] === "wasm-ok",
    evalBlocked.join(","),
  );
  // 3. Where the Budgetarks come from: the folder button only where the browser has a picker; adding files everywhere.
  await page.getByRole("button", { name: "Vælg mappen" }).click();
  // Indstillinger loads as it is first opened (views/lazy.ts): its button for adding files is there in every engine.
  await page.getByRole("button", { name: "Tilføj filer…" }).waitFor();
  const picker = await page.evaluate(() => typeof window.showDirectoryPicker === "function");
  const folderButton = await page.getByRole("button", { name: "Vælg mappe…" }).count();
  check(
    "the folder button is there exactly where the browser can pick a folder",
    folderButton > 0 === picker,
    `showDirectoryPicker: ${picker}`,
  );
  check("adding files is offered", (await page.getByRole("button", { name: "Tilføj filer…" }).count()) === 1);
  if (picker) {
    // The stub declines (AbortError, as cancelling does): the folder is asked for by this click, and only by it.
    await page.getByRole("button", { name: "Vælg mappe…" }).click();
    await page.waitForFunction(() => window.__prompts.length > 0, null, { timeout: 5000 }).catch(() => {});
    const asked = await page.evaluate(() => window.__prompts);
    check(
      "the folder picker opens on a click, once, and a cancelled one is no error",
      asked.join() === "showDirectoryPicker" && (await otherBanners(page)).length === 0,
      asked.join(),
    );
    await page.evaluate(() => {
      window.__prompts.length = 0;
    });
  } else {
    skip("the folder picker opens on a click", "this browser has no showDirectoryPicker");
  }
  check(
    picker ? "it says the folder is an alternative" : "it says the files are copied in, where there is no folder",
    (await page.locator('[data-testid="web-source"]').innerText()).includes(
      picker ? "Eller tilføj filer" : "kan ikke læse en mappe direkte",
    ),
  );
  const storage = await page.locator('[data-testid="web-storage"]').innerText();
  check(
    "it reports what the browser keeps, and how much is used",
    /Lager\./.test(storage) && /MB af/.test(storage),
    storage.replaceAll("\n", " "),
  );

  // 4. Three Budgetarks through the file input: the list shows them, with the native reader's figures.
  await add(
    page,
    good.slice(0, 2).map((g) => file(g.id)),
  );
  await page.getByText("2 kopieret ind i denne browser").waitFor({ timeout: 15_000 });
  await toList(page);
  await page.getByText("2 projekter").first().waitFor({ timeout: 15_000 });

  // A second tab hears of a change and reads again, with no reload.
  const other = await context.newPage();
  await watch(other, "tab 2");
  await other.goto(url);
  await other.getByText("2 projekter").first().waitFor({ timeout: 15_000 });
  await toSettings(page);
  await add(page, [file(good[2].id)]);
  await page.getByText("3 kopieret ind i denne browser").waitFor({ timeout: 15_000 });
  const heard = await waitFor(other, () => document.body.innerText.includes("3 projekter"), "tab 2 to hear of the third file", null);
  check("another tab hears of the change and shows the new project without reloading", heard);
  await other.close();

  await toList(page);
  await page.getByText("3 projekter").first().waitFor({ timeout: 15_000 });
  const shows = async (pg, label) => {
    // The page writes "4.500,00 kr." with a non-breaking space.
    const lines = await pg
      .locator("table.list-table tbody tr")
      .evaluateAll((l) =>
        l.map((tr) => ({ number: tr.querySelector("td.number").innerText.trim(), said: tr.innerText.replace(/\s+/g, " ") })),
      );
    for (const row of rows.projects) {
      const line = lines.find((l) => l.number === row.number)?.said ?? "";
      const figures = [row.name, whole(row.revenue.amount), whole(row.costToDate.amount), whole(row.costBudget.amount)];
      const missing = figures.filter((f) => !line.includes(f));
      check(
        `${label}: project ${row.number} ${row.name} shows its figures`,
        missing.length === 0,
        missing.length ? `missing ${missing.join(" | ")} in ${JSON.stringify(line)}` : "",
      );
    }
    // An amount's ",00" is in the page and not drawn (components.tsx), and WebKit's innerText leaves out what isn't drawn.
    const exact = ((await pg.locator("main").textContent()) ?? "").replace(/\s+/g, " ");
    check(`${label}: the total is the sum, exactly`, exact.includes(money(rows.totals.revenue.amount)), money(rows.totals.revenue.amount));
    // The rows, and the Alle tab's count (the head says its title alone since Projekter's answer came first, place 3).
    const listed = await pg.locator("table.list-table tbody tr").count();
    const all = (await pg.locator(".tabs .tab").first().innerText()).replace(/\s+/g, " ").trim();
    check(`${label}: exactly the three projects are listed`, listed === 3 && /^Alle 3$/.test(all), `${listed} rows · ${all}`);
  };
  await shows(page, "after adding");

  // 5. Reload: they are still there (OPFS).
  await settle();
  await page.reload();
  await page.getByText("3 projekter").first().waitFor({ timeout: 15_000 });
  await shows(page, "after a reload");

  // 5b. The sheet view in the web build: the worker reads the browser's copy through the WebAssembly reader, the dialog
  // shows its sheets and values, and nothing is written.
  {
    const row = rows.projects[0];
    await page.getByRole("button", { name: row.name }).first().click();
    const opener = page.getByRole("button", { name: new RegExp(`^Åbn regneark ${row.number}`) });
    await opener.waitFor({ timeout: 15_000 });
    const before = await copiesOf();
    // A Radix modal: its scroll lock's <style> is refused by the CSP and the stylesheet's rules hold it (8c), so the
    // refusal is let pass while it is open, on this page only.
    trying.add(page);
    await opener.click();
    const grid = page.locator(".sheet-viewer .sheet-grid td");
    const shown = await grid
      .first()
      .waitFor({ timeout: 15_000 })
      .then(() => true)
      .catch(() => false);
    const tabs = shown ? await page.locator(".sheet-viewer .sheet-tabs button, .sheet-viewer h2").allInnerTexts() : [];
    const cells = shown ? await grid.allInnerTexts() : [];
    check(
      "the web build opens a Budgetark's sheets from the browser's copy, with its values",
      shown && cells.some((c) => c.includes(row.number) || c.includes(row.name)),
      `${tabs.join(", ")} | ${cells.slice(0, 12).join(" | ")}`,
    );
    await page.keyboard.press("Escape");
    await page.locator(".sheet-viewer").waitFor({ state: "detached", timeout: 5000 });
    trying.delete(page);
    check("opening it writes nothing", JSON.stringify(await copiesOf()) === JSON.stringify(before));
    await toList(page);
    await page.getByText("3 projekter").first().waitFor({ timeout: 15_000 });
  }

  // Tillæg, from the browser's Budgetarks through the WebAssembly reader: each change order as the native reader gives
  // it (portfolio.plans.json), in whole kroner; and in its export, exact, with the sheets without any said in words.
  const expectedOrders = rows.projects.flatMap((r) => (r.plan?.changeOrders?.items ?? []).map((o) => ({ row: r, o })));
  await page
    .locator(".places")
    .getByRole("button", { name: /^Tillæg/ })
    .click();
  await page.getByRole("heading", { name: "Tillæg", level: 1 }).waitFor({ timeout: 15_000 });
  const ordersListed = (await page.locator("table.change-order-table tbody tr").allTextContents()).map((s) => s.replace(/\s+/g, " "));
  await page.evaluate(() => {
    window.showSaveFilePicker = undefined;
  });
  const [ordersFile] = await Promise.all([
    page.waitForEvent("download", { timeout: 15_000 }),
    (async () => {
      await page.getByRole("button", { name: "Eksportér" }).click();
      await page.getByRole("menuitem", { name: "CSV-fil (.csv)" }).click();
    })(),
  ]);
  const ordersCsv = readFileSync(await ordersFile.path(), "utf8");
  // "(ikke underskrevet)" after its words is said by the Underskrevet column.
  const orderWords = (o) => o.label.replace(/\s*\([^()]*underskr[^()]*\)\s*$/iu, "");
  const withNone = rows.projects.filter((r) => r.plan?.changeOrders && r.plan.changeOrders.items.length === 0).length;
  check(
    "Tillæg lists the change orders the browser's Budgetarks hold, as the native reader reads them",
    expectedOrders.length > 0 &&
      ordersListed.length === expectedOrders.length &&
      expectedOrders.every(({ row, o }) =>
        ordersListed.some((l) => l.includes(row.number) && l.includes(`${orderWords(o)}${whole(o.amount.amount)}`)),
      ),
    ordersListed.join(" // "),
  );
  check(
    "and its export has them exact, and says which sheets have none",
    expectedOrders.every(({ row, o }) =>
      ordersCsv
        .split(/\r?\n/)
        .some((l) => l.includes(row.number) && l.includes(o.label) && l.includes(`;${String(Number(o.amount.amount)).replace(".", ",")};`)),
    ) && ordersCsv.includes(`${withNone} projekter har ingen tillæg i Budgetarket`),
    JSON.stringify(ordersCsv),
  );
  // The web build keeps the crew plan too (`capabilities.editing`), so its places are numbered as the desktop's: Bemanding ⌘4,
  // Tillæg ⌘5, Datakilder ⌘6, and Tillæg's key goes there.
  const keysOf = async (name) =>
    page
      .locator(".places")
      .getByRole("button", { name: new RegExp(`^${name}`) })
      .getAttribute("aria-keyshortcuts");
  const [crewKey, ordersKey, sourcesKey] = [await keysOf("Bemanding"), await keysOf("Tillæg"), await keysOf("Datakilder")];
  await toList(page);
  await page.getByText("3 projekter").first().waitFor({ timeout: 15_000 });
  if (ordersKey) await page.keyboard.press(ordersKey);
  const reached = await page
    .getByRole("heading", { name: "Tillæg", level: 1 })
    .waitFor({ timeout: 5000 })
    .then(() => true)
    .catch(() => false);
  check(
    "in the web build Tillæg is the fifth place, after Bemanding, and Datakilder the sixth, and Tillæg's key goes there",
    /\+4$/.test(crewKey ?? "") && /\+5$/.test(ordersKey ?? "") && /\+6$/.test(sourcesKey ?? "") && reached,
    `${crewKey} ${ordersKey} ${sourcesKey}`,
  );
  await toList(page);
  await page.getByText("3 projekter").first().waitFor({ timeout: 15_000 });

  // 6. A corrupt file is a problem, not a project.
  await toSettings(page);
  await add(page, [file(corrupt.id)]);
  await page.getByText("4 kopieret ind i denne browser").waitFor({ timeout: 15_000 });
  check("a corrupt file is counted as one that couldn't be used", (await text(page)).includes("1 fil kunne ikke bruges"));
  await page.getByRole("button", { name: "Datakilder" }).first().click();
  // The page before stays until Datakilder is ready, and it says this too (Indstillinger → Budgetark): Datakilder's own heading first.
  await page.getByRole("heading", { name: "Datakilder", level: 1 }).waitFor({ timeout: 15_000 });
  await page.getByText("Filer, der ikke kunne bruges").waitFor({ timeout: 15_000 });
  const sources = await text(page);
  check(
    "it is named under the files that couldn't be used, as damaged",
    sources.includes(corrupt.file) && sources.includes("Beskadiget eller ulæselig"),
  );
  await toList(page);
  await page.getByText("3 projekter").first().waitFor({ timeout: 15_000 });
  check("and is not shown as a project", !(await text(page)).includes("Afbrudt"));

  // 7. A file over 20 MiB is refused by its size, and the rest still go in.
  await toSettings(page);
  await add(page, [{ name: "999 - Stor.xlsx", mimeType: "application/octet-stream", buffer: Buffer.alloc(FILE_LIMIT + 1) }]);
  await page.getByText("1 fil blev ikke tilføjet").waitFor({ timeout: 15_000 });
  const refusedText = await page.locator('[data-testid="refused-files"]').innerText();
  check(
    "a file over 20 MiB is refused, named, with its reason in words",
    refusedText.includes("999 - Stor.xlsx") && refusedText.includes("for stor til at læse sikkert"),
    refusedText.replaceAll("\n", " "),
  );
  const listed = await page.evaluate(async () => {
    const names = [];
    const dir = await (await (await navigator.storage.getDirectory()).getDirectoryHandle("local")).getDirectoryHandle("local");
    for await (const name of dir.keys()) names.push(name);
    const copies = [];
    for await (const name of (await dir.getDirectoryHandle("budgetark")).keys()) copies.push(name);
    return { names, copies };
  });
  check("it was not copied", !listed.copies.some((n) => n.startsWith("999")), listed.copies.join(", "));

  // 8. The OPFS layout, and how this browser writes whole: does move() replace a file that is there?
  // The same experiment as the app's probe (atomic.ts): move a file over one that is there.
  const move = await plainPage(`
    const scratch = await (await navigator.storage.getDirectory()).getDirectoryHandle("move-probe", { create: true });
    const put = async (name, text) => {
      const a = await (await scratch.getFileHandle(name, { create: true })).createSyncAccessHandle();
      a.truncate(0); a.write(new TextEncoder().encode(text), { at: 0 }); a.flush(); a.close();
    };
    await put("from", "new"); await put("to", "old");
    out.hasMove = typeof (await scratch.getFileHandle("from")).move === "function";
    const from = await scratch.getFileHandle("from");
    try { await from.move("to"); out.form = "move(name)"; }
    catch (e) {
      if (!(e instanceof TypeError)) throw e;
      await from.move(scratch, "to"); out.form = "move(directory, name)";
    }
    out.after = await (await (await scratch.getFileHandle("to")).getFile()).text();
    out.sourceGone = await scratch.getFileHandle("from").then(() => false, () => true);
    await (await navigator.storage.getDirectory()).removeEntry("move-probe", { recursive: true }).catch(() => {});
  `);
  const moveReplaces = move.after === "new" && move.sourceGone === true;
  console.log(`INFO  move() over an existing file: ${JSON.stringify(move)}`);
  const layout = listed.names.sort();
  const plain = layout.includes("settings.json");
  const generations = layout.some((n) => n === "settings.json.ptr");
  check(
    "settings.json is kept in the person's /local/local/, written whole one way or the other",
    plain !== generations,
    layout.join(", "),
  );
  check(
    "the app writes by move() exactly where move() replaces a file",
    plain === moveReplaces,
    `app: ${plain ? "move" : "generations"}, move(): ${moveReplaces}`,
  );
  check("no temporary file is left behind", !layout.some((n) => /\.tmp-/.test(n)) && !listed.copies.some((n) => /\.tmp-/.test(n)));
  check(
    "the copies are in budgetark/, under their own names",
    good.every((g) => listed.copies.includes(manifestName(manifest, g.id))),
    listed.copies.join(", "),
  );
  console.log(
    `INFO  this browser writes whole by ${plain ? "move() over the old file" : "numbered generations and a pointer (move() can't replace)"}: ${layout.join(", ")}`,
  );

  // 8a. Removing a copy from Indstillinger → Budgetark's file list: Omnie's copy in this browser goes, with every
  // generation of it, under the copies' lock, asked once more; the others stay. The corrupt file of 6 is the one removed,
  // so the three projects the sections below read are still there.
  {
    const corruptName = manifestName(manifest, corrupt.id);
    const list = page.getByTestId("file-list");
    await list.waitFor({ timeout: 15_000 });
    const removeButtons = await list.getByRole("button", { name: /^Fjern/ }).count();
    check("each copy in the browser has its Fjern: the three projects and the corrupt file", removeButtons === 4, String(removeButtons));
    // A Radix modal: its scroll lock's <style> is refused by the CSP and the stylesheet's rules hold it (8c), so the
    // refusal is let pass while it is open, on this page only.
    trying.add(page);
    await list.getByRole("button", { name: `Fjern ${corruptName}`, exact: true }).click();
    const dialog = page.getByRole("alertdialog");
    await dialog.waitFor({ timeout: 5000 });
    const asked = await dialog.innerText();
    await dialog.getByRole("button", { name: "Fjern", exact: true }).click();
    await dialog.waitFor({ state: "detached", timeout: 5000 });
    trying.delete(page);
    check(
      "it asks first, naming the file and saying the person's own file isn't touched",
      asked.includes(corruptName) && asked.includes("Din egen fil røres ikke"),
    );
    await page.getByText(`${corruptName} er fjernet.`).waitFor({ timeout: 15_000 });
    await page.getByText("3 kopieret ind i denne browser").waitFor({ timeout: 15_000 });
    const after = await copiesOf();
    check(
      "the copy is gone from the browser's storage, with all its generations, and the others are there",
      !after.some((n) => n.startsWith(corruptName)) && good.every((g) => after.includes(manifestName(manifest, g.id))),
      after.join(", "),
    );
    const files = await list.locator("li[data-file]").evaluateAll((els) => els.map((el) => el.getAttribute("data-file")));
    check(
      "the list and the count of files that couldn't be used no longer have it",
      !files.includes(corruptName) && files.length === 3 && !(await text(page)).includes("kunne ikke bruges"),
      files.join(", "),
    );
    // As the dialog says, it can be added again: and is, as the sections below (reload-mid-read.mjs) count it.
    await add(page, [file(corrupt.id)]);
    await page.getByText("4 kopieret ind i denne browser").waitFor({ timeout: 15_000 });
    check(
      "a removed file can be added again, and is listed again",
      (await list.locator(`li[data-file="${corruptName}"]`).count()) === 1 && (await copiesOf()).some((n) => n.startsWith(corruptName)),
    );
  }

  // 8a¼. Regneark holds every Excel file (the owner, 2026-12-25): a newer sheet of a project takes the older one's place
  // whatever it is called, one that is no Budgetark is refused by name, and what was done is taken back with Fortryd.
  // The copies are as they were when it ends, for the sections below count them.
  {
    const before = await copiesOf();
    // By its address: with no one signed in, as here, the menu leaves out the records' places.
    await page.evaluate(() => {
      location.hash = "#/regneark";
    });
    await page.getByRole("heading", { level: 1, name: "Regneark" }).waitFor();
    const files = page.locator(".budget-files .file-row");
    await files.first().waitFor({ timeout: 15_000 });
    const names = async () =>
      (
        await files
          .locator("button")
          .filter({ hasText: /\.xlsx$/ })
          .allInnerTexts()
      )
        .map((n) => n.trim())
        .sort();
    const give = (ids) => page.locator("main input[type=file]").setInputFiles(ids.map(file));
    const said = page.locator("main .banner.note, main .banner.warning");
    const undo = said.getByRole("button", { name: "Fortryd" });
    const [first, second] = good;
    const newer = manifest.find(
      (m) => m.kind === "workbook" && !good.some((g) => g.id === m.id) && expectedOf(m.id).ok?.number === first.plan.number,
    );
    const other = manifest.find((m) => m.kind === "workbook" && expectedOf(m.id).error === "not-a-budgetark");
    const listed = await names();
    check(
      "Regneark lists every Budgetark in the browser",
      good.every((g) => listed.includes(manifestName(manifest, g.id))),
      listed.join(", "),
    );
    await give([newer.id]);
    await undo.waitFor({ timeout: 15_000 });
    await page.waitForFunction(
      (n) => [...document.querySelectorAll(".budget-files .file-row")].some((r) => r.textContent.includes(n)),
      newer.file,
    );
    const replaced = await names();
    check(
      "a newer sheet of the project takes the older one's place, whatever it is called",
      replaced.includes(newer.file) && !replaced.includes(manifestName(manifest, first.id)) && replaced.length === listed.length,
      replaced.join(", "),
    );
    const back = async (name) => {
      await undo.click();
      await page.waitForFunction(
        (n) => [...document.querySelectorAll(".budget-files .file-row")].some((r) => r.textContent.includes(n)),
        name,
      );
      return (await names()).join() === listed.join();
    };
    check("Fortryd gives the older one back", await back(manifestName(manifest, first.id)), (await names()).join(", "));
    // With no one signed in there is no shelf for other workbooks (workbook-checks.mjs has them): said, and nothing kept.
    await give([other.id]);
    const refused = page.locator("main .banner.critical");
    await refused.waitFor({ timeout: 15_000 });
    check(
      "a workbook that is no Budgetark is refused by name, and nothing is changed",
      (await refused.innerText()).includes(other.file) && (await names()).join() === listed.join(),
      await refused.innerText(),
    );
    const secondName = manifestName(manifest, second.id);
    // A Radix menu: its scroll lock's <style> is refused by the CSP as a dialog's is (8c), let pass while it is open.
    trying.add(page);
    await files
      .filter({ hasText: secondName })
      .getByRole("button", { name: /^Mere om/ })
      .click();
    await page.getByRole("menuitem", { name: "Fjern fra Omnie" }).click();
    await page.getByRole("menu").waitFor({ state: "detached", timeout: 5000 });
    trying.delete(page);
    await files.filter({ hasText: secondName }).waitFor({ state: "detached", timeout: 15_000 });
    check("a Budgetark is removed from its menu, and Fortryd gives it back", await back(secondName), (await names()).join(", "));
    const after = await copiesOf();
    check("the browser holds the same copies as before", after.length === before.length, `${before.join(", ")} → ${after.join(", ")}`);
    await toSettings(page);
    await page.getByTestId("file-list").waitFor({ timeout: 15_000 });
  }

  // 8b. What can't work in the web version isn't offered, and nothing warns of it: no AI, no update. The capabilities say
  // so; the browser's name is never asked. What the web build keeps itself since W2b (the crew plan, budget edits and
  // phases) is offered, as on the desktop: 8d uses it; and exporting since W2d, which 8b1 uses.
  const absent = async (what, locator) => check(`${what} is not offered`, (await locator.count()) === 0);
  const offered = async (what, locator) => check(`${what} is offered`, (await locator.count()) > 0);
  await toList(page);
  await page.getByText("3 projekter").first().waitFor({ timeout: 15_000 });
  await offered("Bemanding (the crew plan)", page.getByRole("button", { name: "Bemanding" }));
  await offered("the phase filter on the list", page.getByRole("combobox", { name: "Fase" }));
  await offered("Eksportér on the list", page.getByRole("button", { name: "Eksportér" }));
  await absent("Spørg AI on the list", page.getByRole("button", { name: "Spørg AI" }));
  await page.getByText("Testvej 1").first().click();
  await page.getByText("Omkostninger efter type").first().waitFor({ timeout: 15_000 });
  await absent("Spørg AI on a project", page.getByRole("button", { name: "Spørg AI" }));
  await offered("setting a phase", page.getByRole("button", { name: "Sæt fase" }));
  await offered("editing a budget line", page.getByRole("button", { name: /^Justér budgettet for / }));
  await offered("Eksportér on a project", page.getByRole("button", { name: "Eksportér" }));

  // 8a½. Less text (the owner's direction of 2026-12-20): a project's page shows its figures, and what each panel is waits
  // behind the ⓘ beside its title, named by the word and the title, closed at first, opened and closed by a press. A line
  // left in sight under a title is a fact, not an explanation: no more than 15 words.
  {
    const abouts = page.locator("main button.about");
    const count = await abouts.count();
    const named = await page.getByRole("button", { name: /^Forklaring \S/ }).count();
    let toggles = count > 0;
    for (let i = 0; i < count && toggles; i++) {
      const button = abouts.nth(i);
      const text = page.locator(`[id="${await button.getAttribute("aria-controls")}"]`);
      toggles = (await button.getAttribute("aria-expanded")) === "false" && (await text.isHidden());
      await button.click();
      toggles &&=
        (await button.getAttribute("aria-expanded")) === "true" && (await text.isVisible()) && (await text.innerText()).trim() !== "";
      await button.click();
      toggles &&= (await button.getAttribute("aria-expanded")) === "false" && (await text.isHidden());
    }
    check("each panel's explanation is behind its ⓘ: closed at first, opened and closed by a press", toggles, `${count} ⓘ`);
    check("each ⓘ is named by its word and its title", named === count, `${named} of ${count}`);
    const long = await page
      .locator("main header p")
      .evaluateAll((ps) =>
        ps.filter((p) => p.checkVisibility() && p.innerText.trim().split(/\s+/).length > 15).map((p) => p.innerText.trim()),
      );
    check("no line in sight under a title runs past 15 words", long.length === 0, long.join(" | "));
    // What moved behind an ⓘ leaves no empty strip: a foot is drawn only with something in it.
    const emptyFeet = await page
      .locator("main footer, main [class*='-foot']")
      .evaluateAll((fs) =>
        fs.filter((f) => f.checkVisibility() && f.getBoundingClientRect().height > 0 && f.innerText.trim() === "").map((f) => f.className),
      );
    check("no foot is drawn with nothing in it", emptyFeet.length === 0, emptyFeet.join(" | "));
  }

  // 8b1. Exporting (W2d). Excel: the workbook the WebAssembly writes (the desktop's writer), saved with the browser's save
  // dialog, which is stood in for, since a test can't click a system dialog; it keeps what is written. CSV, where the
  // browser has no such dialog (WebKit, Firefox; here taken away): a download, starting with the byte-order mark.
  {
    await page.evaluate(() => {
      window.__saved = [];
      window.showSaveFilePicker = async (options) => ({
        name: options.suggestedName,
        createWritable: async () => ({
          write: async (blob) => {
            window.__saved.push({ name: options.suggestedName, type: blob.type, bytes: [...new Uint8Array(await blob.arrayBuffer())] });
          },
          close: async () => {},
        }),
      });
    });
    await page.getByRole("button", { name: "Eksportér" }).click();
    await page.getByRole("menuitem", { name: "Excel-projektmappe (.xlsx)" }).click();
    const savedXlsx = page.getByText(/^Gemt som .+\.xlsx\.$/);
    await savedXlsx.waitFor({ timeout: 15_000 });
    const saved = await page.evaluate(() => window.__saved);
    check(
      "Excel: the workbook the WebAssembly writes, saved with the browser's dialog, and said where",
      saved.length === 1 &&
        saved[0].bytes.slice(0, 4).join(",") === "80,75,3,4" &&
        saved[0].bytes.length > 1000 &&
        /\.xlsx$/.test(saved[0].name) &&
        saved[0].type.includes("spreadsheetml"),
      saved.map((x) => `${x.name} ${x.bytes.length} bytes`).join(", "),
    );
    await page.evaluate(() => {
      window.showSaveFilePicker = undefined;
    });
    const [download] = await Promise.all([
      page.waitForEvent("download", { timeout: 15_000 }),
      (async () => {
        await page.getByRole("button", { name: "Eksportér" }).click();
        await page.getByRole("menuitem", { name: "CSV-fil (.csv)" }).click();
      })(),
    ]);
    const csv = readFileSync(await download.path());
    check(
      "CSV: downloaded where the browser has no save dialog, with the byte-order mark and the project in it",
      /\.csv$/.test(download.suggestedFilename()) &&
        csv[0] === 0xef &&
        csv[1] === 0xbb &&
        csv[2] === 0xbf &&
        csv.toString("utf8").includes("Testvej 1"),
      `${download.suggestedFilename()} ${csv.length} bytes`,
    );
    const saidCsv = await page
      .getByText(/^Hentet som .+\.csv\.$/)
      .waitFor({ timeout: 15_000 })
      .then(
        () => true,
        () => false,
      );
    check("and the page says it was downloaded, not saved under that name: the browser names and places it", saidCsv);
  }
  await toSettings(page);
  await absent("the AI section", page.getByRole("button", { name: "AI", exact: true }));
  const settingsText = await text(page);
  check(
    "Indstillinger offers no update check, and says nothing of updates",
    !/opdater/i.test(settingsText),
    settingsText.match(/.{0,30}opdater.{0,30}/i)?.[0],
  );
  check("nothing in the sidebar offers an update", !/opdater|ny version/i.test(await page.locator("nav").first().innerText()));
  const banners = await otherBanners(page);
  check(
    "no warning is shown, only the one that says e-conomic isn't in the web version",
    banners.length === 0 && !/Noget gik galt|\bnot-in-web\b/.test(await page.locator("body").innerText()),
    banners.join(" | "),
  );

  // 8b2. English, the language that is not in the first screen: a chunk of the build, fetched when it is chosen (at once, at
  // a switch; before the first render, at a start with it stored), as a file of this origin under the CSP.
  // By the sidebar's DA and EN buttons: a Radix select's run-time style elements are refused by the CSP and counted in 8c.
  await page.evaluate(() => {
    window.__sameDocument = true;
  });
  await page.getByRole("button", { name: "EN", exact: true }).click();
  await page.getByRole("heading", { name: "Settings", level: 1 }).waitFor({ timeout: 15_000 });
  check(
    "choosing English shows English strings without a reload, and remembers it",
    await page.evaluate(
      () => window.__sameDocument === true && localStorage.getItem("omnie.lang") === "en" && document.documentElement.lang === "en",
    ),
  );
  await settle();
  await page.reload();
  await page.getByRole("heading", { name: "Settings", level: 1 }).waitFor({ timeout: 15_000 });
  check("a reload opens in English, the first render waiting for its chunk", (await page.locator("html").getAttribute("lang")) === "en");
  await page.getByRole("button", { name: "DA", exact: true }).click();
  await page.getByRole("heading", { name: "Indstillinger", level: 1 }).waitFor({ timeout: 15_000 });
  check("and Danish again the same way", (await page.locator("html").getAttribute("lang")) === "da");

  // 8c. Modals under the CSP. Radix locks the page's scroll while a select or a menu is open, and adds <style> elements at run
  // time to do it: react-remove-scroll-bar's scroll lock (`body[data-scroll-locked]`), and for a select also the viewport's
  // hidden scrollbar (`[data-radix-select-viewport]`). `style-src 'self'` refuses them, as the desktop's identical one does,
  // and index.css restates their rules, so the page looks and behaves as intended. The checks are exact: the elements added
  // are exactly those expected, the browser refuses exactly as many as were added and nothing else, and the restated rules
  // do their work. (An alert dialog, Radix's third, is reached in the web version from Afslut måned, and checked the same way
  // with the monthly closes in 8d; unpairing a project or a stale pairing needs e-conomic.)
  const LOCK = /^\s*\.with-scroll-bars-hidden[\s\S]*body\[data-scroll-locked\]/;
  const VIEWPORT = /^\[data-radix-select-viewport\]\{scrollbar-width:none/;
  const styles = (pg = page) => pg.evaluate(() => [...document.querySelectorAll("style")].map((el) => el.textContent ?? ""));
  const modal = async (name, open, expected) => {
    await page.evaluate(() => {
      window.__violations.length = 0;
    });
    const before = await styles();
    trying.add(page);
    await open();
    await page.waitForTimeout(300);
    const after = await styles();
    const seen = await page.evaluate(() => ({
      locked: document.body.hasAttribute("data-scroll-locked"),
      overflow: getComputedStyle(document.body).overflow,
      refused: window.__violations.slice(),
    }));
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);
    trying.delete(page);
    const added = after.filter((text) => !before.includes(text));
    const matched = expected.map((pattern) => added.filter((text) => pattern.test(text)).length);
    check(
      `${name}: it locked the page's scroll, and the stylesheet's rules hold it`,
      seen.locked && seen.overflow === "hidden",
      seen.overflow,
    );
    check(
      `${name}: the <style> elements Radix added are exactly the ${expected.length} expected`,
      added.length === expected.length && matched.every((n) => n === 1),
      `${added.length} added, matching ${matched.join(",")}: ${added.map((a) => JSON.stringify(a.slice(0, 50))).join(" ")}`,
    );
    check(
      `${name}: the CSP refused exactly those, as many as were added, and nothing else`,
      seen.refused.length === added.length && seen.refused.every((r) => r === "style-src-elem inline"),
      JSON.stringify(seen.refused),
    );
    console.log(`INFO  ${name} under the CSP: ${seen.refused.length} refusal(s), ${added.length} run-time <style> element(s) added`);
    await page.evaluate(() => {
      window.__violations.length = 0;
    });
  };
  // The select: the list's phase filter (Indstillinger's language and theme are segments since the audit of 2026-12-21,
  // shell 10).
  await toList(page);
  const phaseFilter = page.getByRole("combobox", { name: "Fase" });
  await phaseFilter.waitFor({ timeout: 15_000 });
  await modal("a select", async () => {
    await phaseFilter.click();
    await page.getByRole("listbox").waitFor({ timeout: 5000 });
  }, [LOCK, VIEWPORT]);
  await modal("a dropdown menu", async () => {
    await page
      .getByRole("button", { name: /^Omnie/ })
      .first()
      .click();
    await page.getByRole("menu").waitFor({ timeout: 5000 });
  }, [LOCK]);
  check("the page's scroll is let go when they close", !(await page.evaluate(() => document.body.hasAttribute("data-scroll-locked"))));

  // 8d. The person's own records (ADR-0009 W2b), with the desktop's rules: a budget edit, a phase (set, undone, set again),
  // a crew plan and a project's commitments are kept in OPFS under the desktop's file names, still there after a reload, seen by
  // a second tab, and sent nowhere. A phases or commitments file that can't be read is reported and left as it is.
  const flat = (l) => l.innerText().then((t) => t.replace(/\s+/g, " ").trim());
  const netFrom = requests.length;
  const netPage = pageNet.length;
  // The page's log must work: a fetch the check makes itself is in it, before and after the reload that follows.
  await page.evaluate(() => fetch("/").then((r) => r.text()));
  const phasePanel = page.locator(".phase-panel");
  // Radix's select adds <style> elements at run time, which style-src 'self' refuses (8c holds that, exactly): what the browser
  // refused while a select was open is kept apart, and checked to be only that.
  const selectRefusals = [];
  const choosePhase = async (pg, name) => {
    await pg.evaluate(() => {
      window.__violations.length = 0;
    });
    trying.add(pg);
    const trigger = pg.locator(".phase-panel").getByRole("combobox", { name: "Ny fase" });
    await trigger.focus();
    await pg.keyboard.press("Enter");
    await pg.getByRole("listbox").waitFor();
    await pg.getByRole("option", { name: new RegExp(`^${name}`) }).focus();
    await pg.keyboard.press("Enter");
    await pg.getByRole("listbox").waitFor({ state: "detached" });
    await pg.waitForTimeout(300);
    selectRefusals.push(...(await pg.evaluate(() => window.__violations.splice(0))));
    trying.delete(pg);
  };
  const toProject = async (pg) => {
    await toList(pg);
    await pg.getByText("3 projekter").first().waitFor({ timeout: 15_000 });
    await pg.getByText("Testvej 1").first().click();
    await pg.getByText("Omkostninger efter type").first().waitFor({ timeout: 15_000 });
  };
  const toCrew = async (pg) => {
    await pg.getByRole("button", { name: "Bemanding" }).first().click();
    await pg.getByRole("heading", { name: "Bemanding", level: 1 }).waitFor({ timeout: 15_000 });
  };
  const addPerson = async (pg, name, role) => {
    await pg.getByRole("button", { name: "Tilføj person" }).click();
    await pg.locator("dialog.crew-dialog").waitFor();
    await pg.getByRole("textbox", { name: "Navn", exact: true }).fill(name);
    if (role) await pg.getByRole("textbox", { name: "Fag (valgfrit)", exact: true }).fill(role);
    await pg.getByRole("button", { name: "Gem", exact: true }).click();
    await pg.locator("dialog.crew-dialog").waitFor({ state: "detached" });
  };
  const editButton = (pg) => pg.getByRole("button", { name: /^Justér budgettet for / }).first();
  const editedCell = (pg) => editButton(pg).locator("xpath=ancestor::tr").locator("td").nth(1);
  // What OPFS holds under a file's name (the plain file, or its generations), by reading the files themselves.
  const keptFile = (name) =>
    page.evaluate(async (n) => {
      const dir = await (await (await navigator.storage.getDirectory()).getDirectoryHandle("local")).getDirectoryHandle("local");
      const names = [];
      for await (const entry of dir.keys()) if (entry === n || entry.startsWith(`${n}.`)) names.push(entry);
      const texts = {};
      for (const entry of names) texts[entry] = await (await (await dir.getFileHandle(entry)).getFile()).text();
      return texts;
    }, name);
  // The file as the app reads it: the plain file, or the generation the pointer names.
  const currentOf = (texts, name) => {
    const pointer = texts[`${name}.ptr`];
    return pointer === undefined ? texts[name] : texts[`${name}.g${pointer.trim()}`];
  };

  await toProject(page);
  const tab2 = await context.newPage();
  await watch(tab2, "tab 2");
  // This tab's worker can be made deaf to the other tabs' notices (window.__deaf), so that it holds a plan that has gone stale,
  // as a tab does that hasn't yet heard: the page's messages from its worker with a "changed" event are dropped.
  await tab2.addInitScript(() => {
    const RealWorker = window.Worker;
    window.Worker = class extends RealWorker {
      constructor(...args) {
        super(...args);
        let handler = null;
        this.addEventListener("message", (e) => {
          if (window.__deaf && e.data && e.data.event === "changed") return;
          if (handler) handler.call(this, e);
        });
        Object.defineProperty(this, "onmessage", {
          configurable: true,
          get: () => handler,
          set: (fn) => {
            handler = fn;
          },
        });
      }
    };
  });
  await tab2.goto(url);
  await toProject(tab2);
  // The edited line's cell, by the line's own button: its text in a tab.
  const cellOf = (pg, name) =>
    pg.evaluate(
      (label) =>
        [...document.querySelectorAll("button")]
          .find((b) => b.getAttribute("aria-label") === `Justér budgettet for ${label}`)
          ?.closest("tr")
          ?.querySelectorAll("td")[1]
          ?.innerText.replace(/\s+/g, " ")
          .trim() ?? null,
      name,
    );

  // A budget edit: the line says it was adjusted in Omnie with the Budgetark's own figure beside it; the list says so too.
  const lineName = (await editButton(page).getAttribute("aria-label")).replace(/^Justér budgettet for /, "");
  const sheetBefore = (await editedCell(page).innerText()).replace(/\s+/g, " ").trim();
  const before2 = await cellOf(tab2, lineName);
  check(
    "the second tab shows the line as the sheet has it before the edit: the line is there, and not adjusted",
    typeof before2 === "string" && before2.length > 0 && !before2.includes("Justeret i Omnie"),
    `${lineName}: ${before2}`,
  );
  await editButton(page).click();
  const form = page.locator("form.edit-form");
  await form.waitFor();
  await form.getByRole("textbox", { name: "Revideret budget (kr.)" }).fill("123.456,00");
  await page.keyboard.press("Enter");
  await form.waitFor({ state: "detached" });
  const edited = (await editedCell(page).innerText()).replace(/\s+/g, " ").trim();
  check(
    "a budget edit sets the line: adjusted in Omnie, with the Budgetark's own figure beside it",
    edited.startsWith("Justeret i Omnie 123.456") && edited.includes("Budgetark"),
    `${lineName}: ${sheetBefore} -> ${edited}`,
  );
  await toList(page);
  await page.getByText("3 projekter").first().waitFor({ timeout: 15_000 });
  check("and the list says it was adjusted in Omnie", (await text(page)).includes("Justeret i Omnie"));
  await toProject(page);
  check(
    "a second tab sees that line adjusted, without reloading",
    await waitFor(
      tab2,
      (label) =>
        [...document.querySelectorAll("button")]
          .find((b) => b.getAttribute("aria-label") === `Justér budgettet for ${label}`)
          ?.closest("tr")
          ?.querySelectorAll("td")[1]
          ?.innerText.includes("Justeret i Omnie"),
      "tab 2 to hear of the edit",
      lineName,
    ),
    `${lineName}: ${await cellOf(tab2, lineName)}`,
  );

  // A phase: set, then undone, then set again. The checks' browser has its clock fixed in the page (browser.mjs) and not in the
  // worker, which has the real one, so the date is typed (a day before both) and not left at "today": in a browser the two agree.
  const FROM = "2026-12-01";
  const current = () => flat(phasePanel);
  check("a project has no phase until one is set", !(await current()).includes("siden"), (await current()).slice(0, 80));
  await choosePhase(page, "Aflevering");
  await phasePanel.getByLabel("Fra").fill(FROM);
  await phasePanel.getByRole("button", { name: "Sæt fase" }).click();
  await phasePanel.getByRole("status").getByRole("button", { name: "Fortryd" }).waitFor({ timeout: 15_000 });
  check(
    "a phase is set, from the date given",
    (await flat(phasePanel.locator(".phase-current"))) === "Aflevering siden 1. december 2026",
    await flat(phasePanel.locator(".phase-current")),
  );
  const afterSet = JSON.parse(currentOf(await keptFile("phases.json"), "phases.json") ?? "null");
  check(
    "it is kept in phases.json as the desktop keeps it: numbered, with the next number",
    afterSet?.changes?.length === 1 && afterSet.changes[0].id === 1 && afterSet.changes[0].phase === "aflevering" && afterSet.nextId === 2,
    JSON.stringify(afterSet),
  );
  await phasePanel.getByRole("status").getByRole("button", { name: "Fortryd" }).click();
  await page.waitForFunction(() => !document.querySelector(".phase-panel .phase-current")?.textContent?.includes("Aflevering"), null, {
    timeout: 15_000,
  });
  const afterUndo = JSON.parse(currentOf(await keptFile("phases.json"), "phases.json") ?? "null");
  check(
    "Fortryd takes the change away, and the next number stays on",
    afterUndo?.changes?.length === 0 && afterUndo.nextId === 2,
    JSON.stringify(afterUndo),
  );
  await choosePhase(page, "Afsluttet");
  await phasePanel.getByLabel("Fra").fill(FROM);
  await phasePanel.getByRole("button", { name: "Sæt fase" }).click();
  await page.waitForFunction(() => document.querySelector(".phase-panel .phase-current")?.textContent?.startsWith("Afsluttet"), null, {
    timeout: 15_000,
  });
  const afterAgain = JSON.parse(currentOf(await keptFile("phases.json"), "phases.json") ?? "null");
  check(
    "a change after one undone gets a fresh number",
    afterAgain?.changes?.length === 1 && afterAgain.changes[0].id === 2,
    JSON.stringify(afterAgain),
  );
  check(
    "a second tab sees the phase without reloading",
    await waitFor(
      tab2,
      () => document.querySelector(".phase-panel .phase-current")?.textContent?.startsWith("Afsluttet"),
      "tab 2 to hear of the phase",
      null,
    ),
  );

  // The crew plan: saved, and seen by a second tab on Bemanding without reloading.
  await toCrew(page);
  await addPerson(page, "Ida Holm", "Tømrer");
  await toCrew(tab2);
  check("the crew plan has the person", (await text(page)).includes("Ida Holm"));
  check(
    "a second tab on Bemanding has them",
    await waitFor(tab2, () => document.body.innerText.includes("Ida Holm"), "tab 2 to show Ida Holm", null),
  );
  await addPerson(page, "Bo Lind", "");
  check(
    "and hears of the next one without reloading",
    await waitFor(tab2, () => document.body.innerText.includes("Bo Lind"), "tab 2 to hear of Bo Lind", null),
  );
  // Two windows, and a save from a plan that is out of date: A saves, B (which hasn't heard) saves from the plan it read before,
  // and is told, in words, that the plan was changed; it reads again, and A's change is still there.
  await tab2.evaluate(() => {
    window.__deaf = true;
  });
  await addPerson(page, "Cy Dahl", "");
  const staleBefore = JSON.stringify(currentOf(await keptFile("crew.json"), "crew.json"));
  check("the deaf tab still shows the plan from before A's save (it holds a stale plan)", !(await text(tab2)).includes("Cy Dahl"));
  await tab2.getByRole("button", { name: "Tilføj person" }).click();
  await tab2.locator("dialog.crew-dialog").waitFor();
  await tab2.getByRole("textbox", { name: "Navn", exact: true }).fill("Di Lund");
  await tab2.getByRole("button", { name: "Gem", exact: true }).click();
  const said = await waitFor(
    tab2,
    () => document.body.innerText.includes("Bemandingen er ændret i et andet vindue. Den er hentet igen."),
    "tab 2 to say the plan was changed",
    null,
  );
  check("a save from a stale plan is refused, in words: the plan was changed in another window, and has been fetched again", said);
  check(
    "the other window's change is still in crew.json, and the refused one is not",
    JSON.stringify(currentOf(await keptFile("crew.json"), "crew.json")) === staleBefore &&
      staleBefore.includes("Cy Dahl") &&
      !staleBefore.includes("Di Lund"),
  );
  check(
    "and the refused tab has read the plan again: it shows A's change",
    await waitFor(tab2, () => document.body.innerText.includes("Cy Dahl"), "tab 2 to read the plan again", null),
  );
  // From the plan it has now, the same save goes through.
  await tab2.evaluate(() => {
    window.__deaf = false;
  });
  await tab2.getByRole("textbox", { name: "Navn", exact: true }).fill("Di Lund");
  await tab2.getByRole("button", { name: "Gem", exact: true }).click();
  await tab2.locator("dialog.crew-dialog").waitFor({ state: "detached" });
  const crewNow = currentOf(await keptFile("crew.json"), "crew.json") ?? "";
  check(
    "from the plan it read again, the save goes through, and both changes are kept",
    crewNow.includes("Cy Dahl") && crewNow.includes("Di Lund") && crewNow.includes("Ida Holm") && crewNow.includes("Bo Lind"),
  );

  // The commitments (Disponeret): added on a project's page, kept in commitments.json with the desktop's rules (an exact amount,
  // the project's key, a revision each save moves on), seen by a second tab without reloading; and a save from a tab that hasn't
  // heard of another's is refused, in words, read again, and never written over the other's.
  const testvej = rows.projects.find((r) => r.name === "Testvej 1")?.number;
  const commitmentsPanel = (pg) => pg.locator(".commitments-panel");
  const addCommitment = async (pg, description, amount) => {
    const panel = commitmentsPanel(pg);
    await panel.getByRole("button", { name: "Tilføj disponering", exact: true }).click();
    await panel.getByLabel("Hvad er bestilt, og hos hvem").fill(description);
    await panel.getByLabel("Beløb (kr. ekskl. moms)").fill(amount);
    await panel.getByRole("button", { name: "Gem", exact: true }).click();
  };
  const keptCommitments = async () => JSON.parse(currentOf(await keptFile("commitments.json"), "commitments.json") ?? "null");
  await toProject(page);
  await toProject(tab2);
  await addCommitment(page, "Kran, Eksempel Kran A/S", "12.345,50");
  await commitmentsPanel(page).locator(".commitment-form").waitFor({ state: "detached", timeout: 15_000 });
  const panelNow = await flat(commitmentsPanel(page));
  check(
    "a commitment is added on a project's page, with the total of open commitments",
    panelNow.includes("Kran, Eksempel Kran A/S") && panelNow.includes("Åbne disponeringer i alt 12.345,50 kr."),
    panelNow.slice(0, 300),
  );
  const firstKept = await keptCommitments();
  check(
    "it is kept in commitments.json as the desktop keeps it: by the project's key, the amount exact, one revision on",
    firstKept?.revision === 1 &&
      firstKept.projects?.[`plan:${testvej}`]?.length === 1 &&
      firstKept.projects[`plan:${testvej}`][0].amount === "12345.5" &&
      firstKept.projects[`plan:${testvej}`][0].description === "Kran, Eksempel Kran A/S",
    JSON.stringify(firstKept),
  );
  check(
    "a second tab on the project's page sees it, without reloading",
    await waitFor(
      tab2,
      () => document.querySelector(".commitments-panel")?.innerText.includes("Kran, Eksempel Kran A/S"),
      "tab 2 to hear of the commitment",
      null,
    ),
  );
  // Two windows: A saves, B (which hasn't heard) saves from the commitments it read before.
  await tab2.evaluate(() => {
    window.__deaf = true;
  });
  await addCommitment(page, "Glas, Eksempel Glas ApS", "5.000");
  await commitmentsPanel(page).locator(".commitment-form").waitFor({ state: "detached", timeout: 15_000 });
  const commitmentsBefore = JSON.stringify(currentOf(await keptFile("commitments.json"), "commitments.json"));
  check(
    "the deaf tab still shows the commitments from before A's save (it holds a stale revision)",
    !(await flat(commitmentsPanel(tab2))).includes("Glas, Eksempel Glas ApS"),
  );
  await addCommitment(tab2, "Stillads, Eksempel Stillads I/S", "800");
  const refusedInWords = await waitFor(
    tab2,
    () =>
      document
        .querySelector(".commitments-panel .commitment-problem")
        ?.textContent?.includes("Disponeringerne er ændret i et andet vindue. De er hentet igen: prøv igen."),
    "tab 2 to say the commitments were changed",
    null,
  );
  check("a save from a stale revision is refused, in words: changed in another window, and fetched again", refusedInWords);
  check(
    "the other window's commitment is still in commitments.json, and the refused one is not",
    JSON.stringify(currentOf(await keptFile("commitments.json"), "commitments.json")) === commitmentsBefore &&
      commitmentsBefore.includes("Glas, Eksempel Glas ApS") &&
      !commitmentsBefore.includes("Stillads"),
  );
  check(
    "and the refused tab has read them again: it shows A's commitment",
    await waitFor(
      tab2,
      () => document.querySelector(".commitments-panel")?.innerText.includes("Glas, Eksempel Glas ApS"),
      "tab 2 to read the commitments again",
      null,
    ),
  );
  // From what it read again, the same save goes through, and every commitment is kept.
  await tab2.evaluate(() => {
    window.__deaf = false;
  });
  await commitmentsPanel(tab2).getByRole("button", { name: "Gem", exact: true }).click();
  await commitmentsPanel(tab2).locator(".commitment-form").waitFor({ state: "detached", timeout: 15_000 });
  const allKept = await keptCommitments();
  const kept3 = (allKept?.projects?.[`plan:${testvej}`] ?? []).map((c) => c.description).sort();
  check(
    "from what it read again, the save goes through, and all three are kept, three revisions on",
    allKept?.revision === 3 &&
      JSON.stringify(kept3) === JSON.stringify(["Glas, Eksempel Glas ApS", "Kran, Eksempel Kran A/S", "Stillads, Eksempel Stillads I/S"]),
    JSON.stringify(allKept),
  );
  check(
    "and the first tab hears of it",
    await waitFor(
      page,
      () => document.querySelector(".commitments-panel")?.innerText.replace(/\s+/g, " ").includes("Åbne disponeringer i alt 18.145,50 kr."),
      "tab 1 to hear of the third commitment",
      null,
    ),
  );

  // The monthly closes (Månedsafslutning): a month closed from Projekter is kept in its month's file, closes-2026-11.json, with the desktop's rules (a
  // revision each save moves on, stamped by the rules, a restatement naming the close it replaces, and nothing kept changed), a
  // second tab hears of it, and a restatement from a tab that hasn't heard of another's is refused, in words, read again, and
  // never written over the other's.
  const keptCloses = async () => JSON.parse(currentOf(await keptFile("closes-2026-11.json"), "closes-2026-11.json") ?? "null");
  // Each opening of the dialog: Radix's scroll lock (8c) is refused by the CSP as it opens, and that refusal alone is let pass,
  // only while it opens, matched to the scroll lock's <style> as 8c's modal() matches it; anything else refused is a failure.
  const closeMonth = async (pg, action) => {
    await toList(pg);
    await pg.getByText("3 projekter").first().waitFor({ timeout: 15_000 });
    await pg.evaluate(() => {
      window.__violations.length = 0;
    });
    const before = await styles(pg);
    trying.add(pg);
    await pg.getByRole("button", { name: "Afslut måned", exact: true }).click();
    await pg.getByRole("alertdialog").waitFor({ timeout: 5000 });
    await pg.waitForTimeout(300);
    const after = await styles(pg);
    const refused = await pg.evaluate(() => window.__violations.splice(0));
    trying.delete(pg);
    const added = after.filter((text) => !before.includes(text));
    check(
      `opening Afslut måned (${action}), the CSP refused only Radix's scroll lock`,
      added.length === 1 && LOCK.test(added[0]) && refused.length === added.length && refused.every((r) => r === "style-src-elem inline"),
      `${JSON.stringify(refused)}, ${added.length} added: ${added.map((a) => JSON.stringify(a.slice(0, 50))).join(" ")}`,
    );
    await pg.getByRole("alertdialog").getByRole("button", { name: action, exact: true }).click();
    await pg.getByRole("alertdialog").waitFor({ state: "detached" });
  };
  // The alert dialog under the CSP, as the select and the menu are in 8c: exactly the scroll lock's <style> added and refused,
  // and the stylesheet's rule holding the page still.
  await toList(page);
  await page.getByText("3 projekter").first().waitFor({ timeout: 15_000 });
  await modal("an alert dialog (Afslut måned)", async () => {
    await page.getByRole("button", { name: "Afslut måned", exact: true }).click();
    await page.getByRole("alertdialog").waitFor({ timeout: 5000 });
  }, [LOCK]);
  check(
    "and nothing was closed by opening it and pressing Escape",
    (await keptFile("closes-2026-11.json"))["closes-2026-11.json"] === undefined,
  );
  const closeSaid = (pg, words, what) => waitFor(pg, (w) => document.querySelector(".close-status")?.textContent?.includes(w), what, words);
  await closeMonth(page, "Afslut november 2026");
  check(
    "a month is closed from Projekter, and said",
    await closeSaid(page, "Afslutningen af november 2026 er gemt.", "the close to be kept"),
  );
  const firstCloses = await keptCloses();
  const closedTestvej = firstCloses?.closes?.[0]?.projects?.find((c) => c.key === `plan:${testvej}`);
  check(
    "it is kept in closes-2026-11.json as the desktop keeps it: November's first close of the 3 projects, stamped, one revision on",
    firstCloses?.revision === 1 &&
      firstCloses.closes.length === 1 &&
      firstCloses.closes[0].period === "2026-11" &&
      firstCloses.closes[0].restates === null &&
      /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(firstCloses.closes[0].madeAt) &&
      firstCloses.closes[0].projects.length === 3 &&
      closedTestvej !== undefined &&
      closedTestvej.economic === null &&
      ("known" in closedTestvej.expectedCost || "missing" in closedTestvej.expectedCost),
    JSON.stringify(firstCloses)?.slice(0, 400),
  );
  check(
    "a second tab on the project's page sees the close, without reloading",
    await waitFor(
      tab2,
      () => document.querySelector(".since-close")?.innerText.includes("Afslutningen af november 2026"),
      "tab 2 to hear of the close",
      null,
    ),
  );
  // Two windows: A closes November again, B (which hasn't heard) closes it again from the closes it read before.
  await tab2.evaluate(() => {
    window.__deaf = true;
  });
  await closeMonth(page, "Afslut november 2026 igen");
  await closeSaid(page, "Den nye afslutning af november 2026 er gemt.", "the restatement to be kept");
  const closesBefore = JSON.stringify(await keptCloses());
  await closeMonth(tab2, "Afslut november 2026 igen");
  check(
    "a restatement from a stale revision is refused, in words: changed in another window, and fetched again",
    await closeSaid(tab2, "Månedsafslutningerne er ændret i et andet vindue. De er hentet igen: prøv igen.", "tab 2 to be refused"),
  );
  check("and closes-2026-11.json is as the other window left it", JSON.stringify(await keptCloses()) === closesBefore);
  await tab2.evaluate(() => {
    window.__deaf = false;
  });
  await closeMonth(tab2, "Afslut november 2026 igen");
  await closeSaid(tab2, "Den nye afslutning af november 2026 er gemt.", "tab 2's restatement to be kept");
  const allCloses = await keptCloses();
  check(
    "from what it read again, it goes through: three closes of November, each restating the one before, none changed",
    allCloses?.revision === 3 &&
      allCloses.closes.length === 3 &&
      allCloses.closes[1].restates === allCloses.closes[0].id &&
      allCloses.closes[2].restates === allCloses.closes[1].id &&
      JSON.stringify(allCloses.closes.slice(0, 2)) === JSON.stringify(JSON.parse(closesBefore).closes),
    JSON.stringify(allCloses?.closes?.map((c) => [c.id, c.restates])),
  );
  await tab2.close();

  // The files: the desktop's names, in the person's directory, whole.
  const layout2 = await page.evaluate(async () => {
    const dir = await (await (await navigator.storage.getDirectory()).getDirectoryHandle("local")).getDirectoryHandle("local");
    const names = [];
    for await (const name of dir.keys()) names.push(name);
    return names.sort();
  });
  const has = (name) => layout2.some((n) => n === name || n === `${name}.ptr`);
  check(
    "the records are kept as budget-edits.json, phases.json and crew.json, beside settings.json",
    has("budget-edits.json") && has("phases.json") && has("crew.json") && has("settings.json"),
    layout2.join(", "),
  );
  check("no temporary file is left behind", !layout2.some((n) => /\.tmp-/.test(n)), layout2.join(", "));
  const editsFile = JSON.parse(currentOf(await keptFile("budget-edits.json"), "budget-edits.json") ?? "null");
  check(
    "the edit is in budget-edits.json: exact amount, the project, the line, the sheet's figure, when",
    editsFile?.edits?.length === 1 &&
      editsFile.edits[0].amount === "123456" &&
      editsFile.edits[0].project === rows.projects.find((r) => r.name === "Testvej 1")?.number &&
      /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(editsFile.edits[0].at) &&
      typeof editsFile.edits[0].line.name === "string",
    JSON.stringify(editsFile),
  );
  check("and the commitments as commitments.json", has("commitments.json"), layout2.join(", "));
  check("and the monthly closes as closes-2026-11.json, the month closed", has("closes-2026-11.json"), layout2.join(", "));
  const crewFile = JSON.parse(currentOf(await keptFile("crew.json"), "crew.json") ?? "null");
  check(
    "the plan is in crew.json",
    crewFile?.people?.length === 4 &&
      crewFile.people.some((x) => x.name === "Ida Holm" && x.role === "Tømrer") &&
      !JSON.stringify(crewFile).includes("revision"),
    JSON.stringify(crewFile),
  );

  check(
    "the only thing the CSP refused while a phase was chosen is the select's run-time style elements, as in 8c",
    selectRefusals.length > 0 && selectRefusals.every((r) => r === "style-src-elem inline"),
    JSON.stringify(selectRefusals),
  );

  // Reload: all three are still there.
  await toList(page);
  await page.getByText("3 projekter").first().waitFor({ timeout: 15_000 });
  await settle();
  await page.reload();
  await page.getByText("3 projekter").first().waitFor({ timeout: 15_000 });
  await page.evaluate(() => fetch("/").then((r) => r.text()));
  await toProject(page);
  const editedAfter = (await editedCell(page).innerText()).replace(/\s+/g, " ").trim();
  check("after a reload the budget edit is still there", editedAfter.startsWith("Justeret i Omnie 123.456"), editedAfter);
  await page.waitForFunction(() => document.querySelector(".phase-panel .phase-current")?.textContent?.startsWith("Afsluttet"), null, {
    timeout: 15_000,
  });
  check("and the phase", (await flat(phasePanel.locator(".phase-current"))).startsWith("Afsluttet siden"));
  await toCrew(page);
  check(
    "and the crew plan",
    await waitFor(
      page,
      () => document.body.innerText.includes("Ida Holm") && document.body.innerText.includes("Bo Lind"),
      "the crew plan to be read",
      null,
    ),
  );
  await toProject(page);
  check(
    "and the commitments, with their total",
    await waitFor(
      page,
      () => document.querySelector(".commitments-panel")?.innerText.replace(/\s+/g, " ").includes("Åbne disponeringer i alt 18.145,50 kr."),
      "the commitments to be read",
      null,
    ),
  );
  await toList(page);
  await page.getByText("3 projekter").first().waitFor({ timeout: 15_000 });
  check("and the list still says it was adjusted in Omnie", (await text(page)).includes("Justeret i Omnie"));

  // Nothing was sent anywhere: the page's own fetch, XHR, beacons and sockets, and every request the browser made (the
  // worker's included, which the log is shown to see: the wasm is the worker's own fetch), were this origin's static files.
  const origin = new URL(url).origin;
  const ownStatic = (u) => {
    const x = new URL(u);
    // The page, or a file of the build itself (dist-web: its assets, and the few files beside the page).
    return (
      x.origin === origin &&
      x.search === "" &&
      (x.pathname === "/" || (x.pathname.startsWith("/") && existsSync(join(desktop, "dist-web", x.pathname))))
    );
  };
  const flows = requests.slice(netFrom);
  // Only plain GETs of this origin's own files: no body, no query string, and a path that is the page or a file of the build (dist-web). (data:
  // and this origin's own blob: URLs aren't requests of the network.) And one more, since W5b: the worker's GET of this
  // origin's /api/session, no body, no query, which tells it whether the portal serves the page (economic.ts
  // portalSession); here, with no portal, it answers the page and nothing of e-conomic's is read.
  const sessionAsk = (r) => r.method === "GET" && r.post === null && r.url === `${origin}/api/session`;
  const staticOnly = (r) =>
    r.url.startsWith("data:") ||
    r.url.startsWith(`blob:${new URL(url).origin}/`) ||
    (r.method === "GET" && r.post === null && ownStatic(r.url)) ||
    sessionAsk(r);
  const stray = flows.filter((r) => !staticOnly(r));
  check(
    "no request left this origin's own static files while the records (the commitments too) were set, undone, saved and read",
    stray.length === 0,
    stray
      .slice(0, 3)
      .map((r) => `${r.method} ${r.url}`)
      .join(" | "),
  );
  const pageCalls = pageNet.slice(netPage);
  // The page's own ask of the same /api/session (since W7: whether someone is signed in to the portal, for Brugere and Kom i
  // gang), a plain fetch GET with nothing sent, once per document; anything else, there included, is still refused.
  const pageOk = (e) =>
    ((e.api === "fetch" || e.api === "xhr") && e.method === "GET" && ownStatic(e.url)) ||
    (e.api === "fetch" && e.method === "GET" && e.url === `${origin}/api/session`);
  check(
    "no script-made fetch, XHR, beacon, socket or event source from the page during them, across the reload, but plain GETs of this origin's own files and its session",
    pageCalls.every(pageOk),
    JSON.stringify(pageCalls.filter((e) => !pageOk(e))),
  );
  check(
    "and that log is alive: the check's own fetch before the reload and the one after it are both in it",
    pageCalls.filter((e) => e.api === "fetch" && e.url === `${origin}/`).length === 2,
    JSON.stringify(pageCalls),
  );
  check(
    "the log does see the worker's requests: the WebAssembly it fetched is in it",
    requests.some((r) => /\.wasm$/.test(r.url)),
    `${requests.length} requests`,
  );
  check(
    "and the browser made requests while they ran (the views' own files), so the check isn't empty",
    flows.some((r) => /\/assets\/(crew|budget-edit-form|phase-filter)-/.test(r.url)),
    `${flows.length} requests`,
  );

  // A file that can't be read is reported, in words, and left exactly as it is, by every way of changing it (the other records
  // go on working). The commands are sent to a worker of the app's own, made by the page as its transport makes it: what a
  // tab's views send, without the views, which stop offering a change over a file they can't read.
  const workerUrl = responses.find((r) => /\/assets\/worker-.*\.js$/.test(r.url))?.url;
  const invoke = (command, args) =>
    page.evaluate(
      ([src, cmd, given]) =>
        new Promise((resolve) => {
          const w = new Worker(src, { type: "module" });
          w.onmessage = (e) => {
            if (e.data?.id === 1) {
              w.terminate();
              resolve(e.data);
            }
          };
          w.postMessage({ id: 1, command: cmd, args: given });
        }),
      [workerUrl, command, args],
    );
  const tear = (file, text) =>
    plainPage(`
    const dir = await (await (await navigator.storage.getDirectory()).getDirectoryHandle("local")).getDirectoryHandle("local");
    out.written = [];
    for await (const name of dir.keys()) {
      if (!name.startsWith(${JSON.stringify(file)}) || /\\.tmp-/.test(name) || name.endsWith(".ptr")) continue;
      const a = await (await dir.getFileHandle(name)).createSyncAccessHandle();
      a.truncate(0); a.write(new TextEncoder().encode(${JSON.stringify(text)}), { at: 0 }); a.flush(); a.close();
      out.written.push(name);
    }
  `);
  const textsOf = (names) =>
    page.evaluate(async (list) => {
      const dir = await (await (await navigator.storage.getDirectory()).getDirectoryHandle("local")).getDirectoryHandle("local");
      return Promise.all(list.map(async (n) => await (await (await dir.getFileHandle(n)).getFile()).text()));
    }, names);
  check("the app's worker file is known, for the commands sent to it", workerUrl !== undefined, String(workerUrl));

  // A reload while the worker still reads the files, and one while a save is in flight, on purpose (#59): the new document is
  // whole, with the same list and records, and every file as it was (e2e/reload-mid-read.mjs).
  await reloadMidReadChecks({
    page,
    check,
    info: (line) => console.log(`INFO  ${line}`),
    settle,
    problems,
    plainPage,
    listed: (pg) => pg.getByText("3 projekter").first().waitFor({ timeout: 15_000 }),
    toProject,
    commitmentsPanel,
    addCommitment,
    invoke,
  });

  const editArgs = {
    who: { project: "1", projectName: "x", file: "x.xlsx" },
    line: { number: null, name: "x" },
    amount: "1",
    note: "",
    sheet: null,
    at: null,
  };
  const refusals = async (what, file, text, commands, code) => {
    const torn = await tear(file, text);
    check(`the ${what} files were torn for the test`, torn.error === undefined && torn.written.length >= 1, JSON.stringify(torn));
    const before = await textsOf(torn.written);
    for (const [command, args] of commands) {
      const answer = await invoke(command, args);
      check(
        `${command} over a ${what} file that can't be read is refused with ${code}`,
        answer.ok === false && answer.code === code,
        JSON.stringify(answer),
      );
    }
    const after = await textsOf(torn.written);
    check(
      `and the ${what} file is left byte for byte as it was, not emptied`,
      before.every((k) => k === text) && JSON.stringify(after) === JSON.stringify(before),
      JSON.stringify(after),
    );
    return torn;
  };
  // As they are before they are spoilt, for 8i.
  const own = {
    "commitments.json": currentOf(await keptFile("commitments.json"), "commitments.json"),
    "phases.json": currentOf(await keptFile("phases.json"), "phases.json"),
    "budget-edits.json": currentOf(await keptFile("budget-edits.json"), "budget-edits.json"),
  };
  const crewBefore = await keptFile("crew.json");
  const phasesTorn = await refusals(
    "phases",
    "phases.json",
    "fase: solgt",
    [
      ["phase_set", { project: "1", projectName: "x", phase: "solgt", from: "2026-12-01" }],
      ["phase_remove", { project: "1", id: 1 }],
    ],
    "phases-unreadable",
  );
  await toList(page);
  await page.getByText("3 projekter").first().waitFor({ timeout: 15_000 });
  await settle();
  await page.reload();
  await page.getByText("3 projekter").first().waitFor({ timeout: 15_000 });
  await toProject(page);
  await page.getByText("Filen med faser kan ikke læses").first().waitFor({ timeout: 15_000 });
  const panelText = await flat(phasePanel);
  check(
    "a phases file that can't be read is said in words, with no code, and for the browser's storage: not an app settings folder",
    panelText.includes("Filen med faser kan ikke læses") &&
      panelText.includes("i browserens lager for Omnie") &&
      !panelText.includes("indstillingsmappe") &&
      !panelText.includes("phases-unreadable"),
    panelText.slice(0, 200),
  );
  await settle();
  await page.reload();
  await page.getByText("Filen med faser kan ikke læses").first().waitFor({ timeout: 15_000 });
  const address = await page.evaluate(() => location.hash);
  check("a reload on a project's page stays on it, with its number in the address", address === "#/projekter/001", address);
  check(
    "the file is still as it was after the page read it too",
    (await textsOf(phasesTorn.written)).every((k) => k === "fase: solgt"),
  );
  check(
    "the other records are unaffected: the crew plan is as it was, and the edit is still adjusted",
    JSON.stringify(await keptFile("crew.json")) === JSON.stringify(crewBefore) &&
      (await editedCell(page).innerText()).replace(/\s+/g, " ").includes("Justeret i Omnie 123.456"),
  );
  // The same for the other two files, by every command that changes them.
  await refusals(
    "budget edits",
    "budget-edits.json",
    "{ not json",
    [
      ["budget_edit_set", editArgs],
      ["budget_edit_remove", { project: "1", line: { number: null, name: "x" } }],
    ],
    "budget-edits-unreadable",
  );
  await refusals(
    "crew",
    "crew.json",
    "{ not json",
    [["crew_save", { plan: { people: [], assignments: [] }, base: null }]],
    "crew-unreadable",
  );
  // The commitments: refused by the save, left byte for byte as they were, and said on the page, in words for the browser's
  // storage, with the banner that the forecasts don't count them.
  const commitmentsTorn = await refusals(
    "commitments",
    "commitments.json",
    "{ not json",
    [["commitments_save", { project: `plan:${testvej}`, commitments: [], base: 3 }]],
    "commitments-unreadable",
  );
  await toList(page);
  await page.getByText("3 projekter").first().waitFor({ timeout: 15_000 });
  await settle();
  await page.reload();
  await page.getByText("3 projekter").first().waitFor({ timeout: 15_000 });
  await page.getByText("Disponeringerne kunne ikke læses").first().waitFor({ timeout: 15_000 });
  check(
    "a commitments file that can't be read is said in a banner: the forecasts can't be worked out",
    (await text(page)).includes(
      "Disponeringerne kunne ikke læses, så prognoserne kan ikke regnes, og ingen kan tilføjes. Filen er ladt, som den er.",
    ),
  );
  await toProject(page);
  const unreadablePanel = await flat(commitmentsPanel(page));
  check(
    "and on the project's panel, in words for the browser's storage, with no code and nothing to add",
    unreadablePanel.includes("Filen med disponeringer kan ikke læses") &&
      unreadablePanel.includes("i browserens lager for Omnie som commitments.json") &&
      !unreadablePanel.includes("indstillingsmappe") &&
      !unreadablePanel.includes("commitments-unreadable") &&
      (await commitmentsPanel(page).getByRole("button", { name: "Tilføj disponering" }).count()) === 0,
    unreadablePanel.slice(0, 300),
  );
  check(
    "the commitments file is still as it was after the page read it too",
    (await textsOf(commitmentsTorn.written)).every((k) => k === "{ not json"),
  );
  // The closes' fingerprint key (ADR-0002 decision 6): in OPFS in its own file, closes.key, beside the closes' files and never in them,
  // made once and never replaced; a key file that can't be read is left as it is.
  const keyA = { id: "a1b2c3d4e5f60718", key: "11".repeat(32) };
  const keyB = { id: "0f1e2d3c4b5a6978", key: "22".repeat(32) };
  const noKeyYet = await invoke("closes_key", {});
  check(
    "before any, there is no fingerprint key: closes-key-missing",
    noKeyYet.ok === false && noKeyYet.code === "closes-key-missing",
    JSON.stringify(noKeyYet),
  );
  const madeKey = await invoke("closes_key_create", { offered: keyA });
  const keptKey = await invoke("closes_key_create", { offered: keyB });
  const readKey = await invoke("closes_key", {});
  check(
    "the key offered first is kept, and one offered after it never replaces it",
    madeKey.ok && keptKey.ok && readKey.ok && [madeKey, keptKey, readKey].every((a) => JSON.stringify(a.value) === JSON.stringify(keyA)),
    JSON.stringify([madeKey, keptKey, readKey]),
  );
  const keyFile = JSON.parse(currentOf(await keptFile("closes.key"), "closes.key") ?? "null");
  check("it is kept in closes.key, its own file", JSON.stringify(keyFile) === JSON.stringify(keyA), JSON.stringify(keyFile));
  check(
    "and never in a month's closes",
    !(currentOf(await keptFile("closes-2026-11.json"), "closes-2026-11.json") ?? "").includes(keyA.key),
  );
  await refusals(
    "closes key",
    "closes.key",
    "{ not json",
    [
      ["closes_key_create", { offered: keyB }],
      ["closes_key", {}],
    ],
    "closes-key-unreadable",
  );

  // The monthly closes: refused by the save, left byte for byte as they were, and said in a banner; no close is offered.
  const closesTorn = await refusals(
    "closes",
    "closes-2026-11.json",
    "{ not json",
    [["closes_save", { close: { id: "k1", period: "2026-11", calculation: 1, restates: null, projects: [] }, base: 3 }]],
    "closes-unreadable",
  );
  await toList(page);
  await page.getByText("3 projekter").first().waitFor({ timeout: 15_000 });
  await settle();
  await page.reload();
  await page.getByText("3 projekter").first().waitFor({ timeout: 15_000 });
  await page.getByText("Filen closes-2026-11.json med månedsafslutninger kan ikke læses").first().waitFor({ timeout: 15_000 });
  check(
    "a month's closes file that can't be read is named in a banner, and left as it is",
    (await text(page)).includes(
      "Filen closes-2026-11.json med månedsafslutninger kan ikke læses, så den måneds afslutninger bruges ikke, og den måned kan ikke afsluttes. Filen er ladt, som den er; de andre måneder bruges.",
    ),
  );
  check(
    "the closes file is still as it was after the page read it too",
    (await textsOf(closesTorn.written)).every((k) => k === "{ not json"),
  );

  // 8e. e-conomic through the portal (ADR-0009 W5b). The portal is stood in for by routes of this origin: /api/session (a
  // signed-in person of an invented organization) and the pass-through /connect/v1/… with invented Connect answers. The
  // worker reads them when the list is opened; the module checks them and pairs by number; the pairings are kept in OPFS,
  // and nothing of e-conomic's figures or names is kept anywhere. Then a 401 and a 409, and the routes are taken away.
  {
    const org = "7c1e2f4a-0b3d-4e5f-8a9b-1c2d3e4f5a6b";
    const first = good[0].plan.number;
    const retrievedAt = new Date(Date.now() - 60_000).toISOString().replace(/\.\d{3}Z$/, "Z");
    const connections = {
      items: [
        {
          id: "e-conomic-1",
          provider: "e-conomic",
          displayName: "Invented Byg ApS",
          status: "active",
          capabilities: ["projects", "project-to-date", "project-cost-totals", "project-invoiced"],
          currency: "DKK",
          connectedAt: "2026-11-01T09:30:00Z",
          lastSuccessfulReadAt: null,
        },
      ],
    };
    const projects = {
      items: [
        {
          sourceProjectId: "p1",
          number: String(Number(first)),
          name: "Invented Paired Vej",
          closed: false,
          toDate: { cost: "424242.42", invoiced: "313131.31", agreedPrice: null },
        },
        {
          sourceProjectId: "p77",
          number: "77",
          name: "Invented Unpaired Vej",
          closed: false,
          toDate: { cost: "777.77", invoiced: null, agreedPrice: null },
        },
      ],
      currency: "DKK",
      retrievedAt,
    };
    let connectionsStatus = 200;
    let projectsStatus = 200;
    // The signed-in person: their files are their own, under /<organization>/<user>/ (W3b, ADR-0009 §3).
    let person = "u1";
    const problemsBefore = problems.length;
    const asked = [];
    // What the shared local/local holds before anyone signs in: nothing may be added to it while a person is signed in (W3b).
    const sharedFiles = () =>
      page.evaluate(async () => {
        const dir = await (await (await navigator.storage.getDirectory()).getDirectoryHandle("local")).getDirectoryHandle("local");
        const names = [];
        const walk = async (d, prefix) => {
          for await (const [name, handle] of d.entries()) {
            if (handle.kind === "directory") await walk(handle, `${prefix}${name}/`);
            else names.push(`${prefix}${name}:${(await handle.getFile()).size}`);
          }
        };
        await walk(dir, "");
        return names.sort();
      });
    const sharedBefore = await sharedFiles();
    await context.route(`${url}api/session`, (route) =>
      route.fulfill({
        json: { user: { id: person, displayName: "Test" }, organization: { id: org, name: "Testorg" }, role: "finance", organizations: [] },
      }),
    );
    // No job budgeted in Omnie, which the list asks for.
    // Its other kinds of record are asked for once the page is idle, for I dag's count in the menu: a portal with none answers so.
    await context.route(`${url}api/records/*`, (route) => route.fulfill({ json: { records: [], names: {} } }));
    await context.route(`${url}connect/v1/**`, (route) => {
      const path = new URL(route.request().url()).pathname;
      asked.push(path);
      // As the portal answers: for the session's organization, which it says (Omnie-Organization), except on a 401.
      const said = { "omnie-organization": org };
      if (path === "/connect/v1/connections") {
        if (connectionsStatus === 401) return route.fulfill({ status: 401, json: { error: "unauthorized" } });
        if (connectionsStatus !== 200) return route.fulfill({ status: connectionsStatus, json: { error: "not_connected" }, headers: said });
        return route.fulfill({ json: connections, headers: said });
      }
      if (path === "/connect/v1/connections/e-conomic-1/projects") {
        const error = { code: "source_unavailable", message: "e-conomic is away" };
        return projectsStatus === 200
          ? route.fulfill({ json: projects, headers: said })
          : route.fulfill({ status: projectsStatus, json: { error }, headers: said });
      }
      // A project's own figures (W5b, economic_project): the question asked comes back in the answer.
      const query = new URL(route.request().url()).searchParams;
      const period = { from: query.get("from"), to: query.get("to") };
      const about = { connectionId: "e-conomic-1", sourceProjectId: "p1", period, currency: "DKK", vat: "excl", retrievedAt };
      if (path === "/connect/v1/connections/e-conomic-1/projects/p1/cost-totals") {
        const lines = [{ costTypeNumber: "10", costTypeName: "Invented Materialer", amount: "424242.42" }];
        const fingerprint = { entryCount: 1, highestEntryNumber: 7, sha256: "a".repeat(64) };
        return route.fulfill({ json: { ...about, lines, total: "424242.42", fingerprint }, headers: said });
      }
      if (path === "/connect/v1/connections/e-conomic-1/projects/p1/invoiced") {
        return route.fulfill({ json: { ...about, netInvoiced: "313131.31", invoiceCount: 3 }, headers: said });
      }
      return route.fulfill({ status: 404, json: { error: "not_found" } });
    });
    await settle();
    await page.reload();
    await toList(page);
    // Signed in, the person starts with their own files: none of the plain web build's local/local is theirs. The list has
    // e-conomic's projects (read through the portal) and no Budgetark of the shared files.
    await page.getByText("Invented Unpaired Vej").first().waitFor({ timeout: 15_000 });
    const ownList = await page.locator("main").innerText();
    check(
      "a signed-in person starts with their own storage: no Budgetark of the shared local/local shows",
      !good.some((g) => ownList.includes(g.plan.name)),
      ownList.replace(/\s+/g, " ").slice(0, 160),
    );
    await toSettings(page);
    await add(
      page,
      good.slice(0, 2).map((g) => file(g.id)),
    );
    await page.getByText("2 kopieret ind i denne browser").waitFor({ timeout: 15_000 });
    await toList(page);
    const routed = await page
      .getByText("Invented Unpaired Vej")
      .first()
      .waitFor({ timeout: 15_000 })
      .then(
        () => true,
        () => false,
      );
    if (!routed && asked.length === 0) {
      skip("e-conomic through the portal", "this engine doesn't route a dedicated worker's requests in Playwright");
    } else {
      const body = await page.locator("body").innerText();
      check("the list shows e-conomic's project that has no Budgetark", body.includes("Invented Unpaired Vej"));
      check("and no longer says e-conomic can't be connected in the web version", !body.includes("kan ikke forbindes i webudgaven"));
      check("the Budgetark of the same number shows e-conomic's invoiced", body.includes("313.131"), body.match(/.{0,40}313.{0,20}/)?.[0]);
      check(
        "the worker asked the portal for the connections and the one connection's projects, nothing else",
        JSON.stringify([...new Set(asked)].slice(0, 2)) ===
          JSON.stringify(["/connect/v1/connections", "/connect/v1/connections/e-conomic-1/projects"]),
        JSON.stringify(asked),
      );
      // The paired project's own figures, read when the person asks on its page, by the desktop's rules in the module.
      await page.getByText(good[0].plan.name).first().click();
      await page.getByRole("button", { name: "Hent fra e-conomic" }).first().click();
      const figures = await page
        .getByText("Invented Materialer")
        .first()
        .waitFor({ timeout: 15_000 })
        .then(
          () => true,
          () => false,
        );
      check(
        "a paired project's page reads its costs by cost type and its invoicing when asked",
        figures && (await page.locator("main").innerText()).includes("424.242"),
      );
      check(
        "and asks the portal for exactly those two, from the first day to today",
        asked.some((p) => p.endsWith("/projects/p1/cost-totals")) && asked.some((p) => p.endsWith("/projects/p1/invoiced")),
        JSON.stringify(asked.slice(-2)),
      );
      await toList(page);
      // e-conomic away for a while: the list keeps its projects and figures, and says they are its last; then it is back.
      const away = page.getByText(/^e.conomic svarer ikke\. Tallene er fra .+\.$/);
      const readAgain = () => page.locator("main").getByRole("button", { name: "Hent nyeste" }).first().click();
      projectsStatus = 503;
      await readAgain();
      const awaySaid = await away.waitFor({ timeout: 15_000 }).then(
        () => true,
        () => false,
      );
      const whileAway = await page.locator("main").innerText();
      check(
        "e-conomic away: the list keeps the figures it last gave, and says so",
        awaySaid && whileAway.includes("Invented Unpaired Vej") && whileAway.includes("313.131") && whileAway.includes("Intet svar"),
        whileAway.replace(/\s+/g, " ").slice(0, 200),
      );
      projectsStatus = 200;
      await readAgain();
      check(
        "and no longer once it answers",
        await away.waitFor({ state: "detached", timeout: 15_000 }).then(
          () => true,
          () => false,
        ),
      );
      const kept = await page.evaluate(async (orgId) => {
        const root = await navigator.storage.getDirectory();
        const files = {};
        const walk = async (dir, prefix) => {
          for await (const [name, handle] of dir.entries()) {
            if (handle.kind === "directory") await walk(handle, `${prefix}${name}/`);
            else files[`${prefix}${name}`] = await (await handle.getFile()).text();
          }
        };
        await walk(root, "");
        const caches = await globalThis.caches.keys();
        const databases = [];
        for (const { name } of (await indexedDB.databases?.()) ?? []) {
          const db = await new Promise((resolve, reject) => {
            const open = indexedDB.open(name);
            open.onsuccess = () => resolve(open.result);
            open.onerror = () => reject(open.error);
          });
          for (const store of db.objectStoreNames) {
            const values = await new Promise((resolve) => {
              const all = db.transaction(store).objectStore(store).getAll();
              all.onsuccess = () => resolve(all.result);
              all.onerror = () => resolve([]);
            });
            databases.push(JSON.stringify(values, (_k, v) => (typeof v === "object" && v?.kind ? `[${v.kind} handle]` : v)));
          }
          db.close();
        }
        return { pairings: files[`${orgId}/u1/pairings.${orgId}.json`] ?? null, files, caches, databases };
      }, org);
      const pairing = kept.pairings ? JSON.parse(kept.pairings).links?.[first] : null;
      check(
        "pairing by number is kept in OPFS, in the organization's own pairings file",
        pairing?.connectionId === "e-conomic-1" && pairing?.sourceProjectId === "p1" && pairing?.by === "number",
        kept.pairings ?? "no file",
      );
      const everything = [...Object.values(kept.files), ...kept.databases].join("\n");
      check(
        "nothing of e-conomic's figures or names is kept in OPFS or IndexedDB",
        !/424242|313131|777\.77|Invented (Paired|Unpaired) Vej|Invented Byg|Invented Materialer/.test(everything),
      );
      check("and the Cache API holds nothing", kept.caches.length === 0, JSON.stringify(kept.caches));
      // A pairings file that can't be read (torn, as a crash in a write would leave it, whichever way this browser keeps it):
      // Datakilder says so in the web build's words, and starting over keeps the file's bytes beside it and pairs by number again.
      const tornPairings = await plainPage(`
        const dir = await (await (await navigator.storage.getDirectory()).getDirectoryHandle("${org}")).getDirectoryHandle("u1");
        out.written = [];
        for await (const name of dir.keys()) {
          if (!name.startsWith("pairings.${org}.json") || /\\.tmp-/.test(name) || name.endsWith(".ptr")) continue;
          const a = await (await dir.getFileHandle(name)).createSyncAccessHandle();
          a.truncate(0); a.write(new TextEncoder().encode("{ not json"), { at: 0 }); a.flush(); a.close();
          out.written.push(name);
        }
      `);
      check(
        "the pairings file was torn for the test",
        tornPairings.error === undefined && tornPairings.written.length >= 1,
        JSON.stringify(tornPairings),
      );
      await settle();
      await page.reload();
      await page.getByRole("button", { name: "Datakilder" }).first().click();
      const offered = await page
        .getByRole("button", { name: "Start parringerne forfra" })
        .first()
        .waitFor({ timeout: 15_000 })
        .then(
          () => true,
          () => false,
        );
      check(
        "a pairings file that can't be read is said in the web build's words, with a way to start over",
        offered && (await page.locator("main").innerText()).includes("Parringerne i denne browser kan ikke læses"),
      );
      await questioned(page, () => page.getByRole("button", { name: "Start parringerne forfra" }).first().click(), true);
      await toList(page);
      const paired = await page
        .getByText("Invented Unpaired Vej")
        .first()
        .waitFor({ timeout: 15_000 })
        .then(
          () => true,
          () => false,
        );
      const after = await page.evaluate(async (orgId) => {
        const dir = await (await (await navigator.storage.getDirectory()).getDirectoryHandle(orgId)).getDirectoryHandle("u1");
        const files = {};
        for await (const [name, handle] of dir.entries()) {
          if (handle.kind === "file" && name.startsWith(`pairings.${orgId}`)) files[name] = await (await handle.getFile()).text();
        }
        return files;
      }, org);
      const aside = Object.entries(after).filter(([name]) => name.startsWith(`pairings.${org}.unreadable-`));
      check(
        "starting over keeps the unreadable file's bytes beside it, and pairs by number again",
        paired && aside.some(([, text]) => text === "{ not json"),
        JSON.stringify(Object.keys(after)),
      );
      // Another person signed in meanwhile (in another tab, say): this tab's worker, bound to u1's files, refuses to read or
      // write for u2, and the page says to reload; then u2 sees only their own (empty) storage.
      person = "u2";
      // The worker uses the portal's answer for two seconds (one ask for a burst of commands): past that, the next command
      // asks again and meets u2.
      await new Promise((r) => setTimeout(r, 2500));
      // Indstillinger always asks the worker; the list may show what it has. The refusal is looked for on either.
      const sayReload = () =>
        page
          .getByText("I en anden fane har en anden logget ind, eller organisationen er skiftet")
          .first()
          .waitFor({ timeout: 10_000 })
          .then(
            () => true,
            () => false,
          );
      await page.getByRole("button", { name: "Indstillinger" }).first().click();
      let refused = await sayReload();
      if (!refused) {
        await toList(page);
        refused = await sayReload();
      }
      check("a command for another person than the worker's is refused, and the page says to reload", refused);
      await settle();
      await page.reload();
      await toList(page);
      await page.getByText("Invented Unpaired Vej").first().waitFor({ timeout: 15_000 });
      const otherList = await page.locator("main").innerText();
      check(
        "and another person on the same browser sees none of the first person's Budgetarks",
        !good.some((g) => otherList.includes(g.plan.name)),
        otherList.replace(/\s+/g, " ").slice(0, 160),
      );
      person = "u1";
      await settle();
      await page.reload();
      await toList(page);
      await page.getByText(good[0].plan.name).first().waitFor({ timeout: 15_000 });
      // The session ends, then the organization has no token: said in words, the Budgetarks still shown. The browser logs
      // the 401 and the 409 it was answered as failed loads (WebKit does, to the console): those two, and only those, are
      // the answers asked for here, and are taken off the page's problems below.
      for (const [status, words] of [
        [401, "Du er blevet logget ud"],
        // Calm: a firm without e-conomic is no fault, so its card in the sidebar says it and nothing asks for anything.
        [409, "Ikke forbundet"],
      ]) {
        connectionsStatus = status;
        await settle();
        await page.reload();
        await toList(page);
        const said = await page
          .getByText(words)
          .first()
          .waitFor({ timeout: 15_000 })
          .then(
            () => true,
            () => false,
          );
        const shown = await page.locator("body").innerText();
        check(
          `a ${status} is said in words, and the Budgetarks are still shown`,
          said && shown.includes(good[0].plan.name) && !shown.includes("Invented Unpaired Vej"),
          shown.match(/.{0,60}(logget ud|forbundet).{0,40}/)?.[0],
        );
      }
    }
    check(
      "nothing was added to or changed in the shared local/local while a person was signed in",
      JSON.stringify(await sharedFiles()) === JSON.stringify(sharedBefore),
    );
    await context.unroute(`${url}api/session`);
    await context.unroute(`${url}api/records/*`);
    await context.unroute(`${url}connect/v1/**`);
    await settle();
    await page.reload();
    await toList(page);
    // The 401, 409 and 503 this section asks for (logged by some browsers as failed loads) are this section's, not faults: those,
    // from here only.
    const expected = (p) => /Failed to load resource: the server responded with a status of (401|409|503)\b/.test(p);
    const during = problems.splice(problemsBefore);
    problems.push(...during.filter((p) => !expected(p)));
  }

  // 8f. Connecting e-conomic from Indstillinger (ADR-0009 W5b, slice 3), with the portal stood in for again: an
  // administrator pastes the organization's Connect token (sent once, never kept in the page or the browser), is asked to
  // sign in again where the portal wants a recent sign-in, connects through a link they click themselves, followed until
  // it is approved, and disconnects. A role that may not sees the state only.
  {
    const org = "7c1e2f4a-0b3d-4e5f-8a9b-1c2d3e4f5a6b";
    const token = `omnie-pt-${"Q".repeat(43)}`;
    const portal = {
      /** How often the crew plan was asked for. */
      plans: 0,
      role: "organization-admin",
      stored: false,
      reauth: true,
      puts: [],
      deletes: 0,
      polls: 0,
      signedOut: 0,
      passkeyAsks: 0,
      everywhere: 0,
      // The person's passkeys (invented IDs), and which were removed.
      passkeys: [
        { id: "cGFzc2tleS1vbmU", createdAt: "2026-12-01T10:00:00.000Z", lastUsedAt: "2026-12-18T08:00:00.000Z", synced: true },
        { id: "cGFzc2tleS10d28", createdAt: "2026-12-10T10:00:00.000Z", lastUsedAt: null, synced: false },
      ],
      removedPasskeys: [],
    };
    // A recovery waiting for this organization's consent (W3c), and the decisions the page sends.
    const recoveryId = "44444444-4444-4444-8444-444444444444";
    // How often the page read the waiting recoveries: the notice's reads are checked by it, not only by what isn't shown.
    let consentReads = 0;
    let consents = [
      {
        id: recoveryId,
        person: { id: "u9", displayName: "Pia Invented" },
        startedAt: "2026-12-13T10:00:00.000Z",
        expiresAt: "2026-12-16T10:00:00.000Z",
      },
    ];
    const decisions = [];
    // The organization's people (W7): who was invited, and with what.
    const invitations = [];
    // The open invitations the portal lists, and which were withdrawn.
    const pendingId = "77777777-7777-4777-8777-777777777777";
    let pending = [
      {
        id: pendingId,
        email: "venter@example.test",
        role: "sales",
        invitedAt: "2026-12-12T10:00:00.000Z",
        expiresAt: "2026-12-15T10:00:00.000Z",
      },
    ];
    const withdrawn = [];
    // Bo, a member whose role and suspension the page changes, and what it sent for him.
    const boId = "55555555-5555-4555-8555-555555555555";
    const boState = { role: "finance", officeRole: undefined, suspended: false };
    const memberChanges = [];
    // Agenter (module 10a): agents turned on in the organization, with one agent Ole allowed and one of the person's own, whose
    // name is as long and unbroken as an agent may call itself (it must not widen a phone's page). What the page sent is kept.
    const oles = "66666666-6666-4666-8666-666666666666";
    const agents = {
      consent: { at: "2026-12-14T09:00:00.000Z", by: "Test" },
      reauth: true,
      sent: [],
      list: [
        {
          id: oles,
          name: "Kodeeditoren",
          // Not Pia, whose recovery the checks above wait to see gone from the page.
          person: { id: "u8", name: "Ole Invented" },
          mine: false,
          createdAt: "2026-12-14T10:00:00.000Z",
          lastUsedAt: "2026-12-15T08:30:00.000Z",
        },
        {
          id: "88888888-8888-4888-8888-888888888888",
          name: `Agent-${"x".repeat(94)}`,
          person: { id: "u1", name: "Test" },
          mine: true,
          createdAt: "2026-12-14T11:00:00.000Z",
          lastUsedAt: "2026-12-14T11:00:00.000Z",
        },
      ],
    };
    const agentsNow = () => {
      const admin = portal.role === "organization-admin";
      return { consent: agents.consent, administrator: admin, agents: admin ? agents.list : agents.list.filter((a) => a.mine) };
    };
    // The refusals this section asks for (401 after signing out, 403, 409) are logged by some browsers as failed loads; those,
    // only from here,
    // are taken off the page's problems at the end.
    const problemsFrom = problems.length;
    await context.route(`${url}api/**`, (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (path === "/api/session/signout" && request.method() === "POST") {
        portal.signedOut += 1;
        return route.fulfill({ json: { ok: true } });
      }
      // Another passkey (Indstillinger → Generelt): the portal wants a recent sign-in, which these checks' session isn't.
      if (path === "/api/passkeys/options" && request.method() === "POST") {
        portal.passkeyAsks += 1;
        return route.fulfill({ status: 403, json: { error: "reauthentication_required" } });
      }
      if (path === "/api/passkeys" && request.method() === "GET") return route.fulfill({ json: { passkeys: portal.passkeys } });
      if (path.startsWith("/api/passkeys/") && request.method() === "DELETE") {
        const id = path.slice("/api/passkeys/".length);
        portal.removedPasskeys.push(id);
        portal.passkeys = portal.passkeys.filter((p) => p.id !== id);
        return route.fulfill({ json: { ok: true } });
      }
      if (path === "/api/session/signout-everywhere") {
        portal.everywhere += 1;
        return route.fulfill({ json: { ok: true } });
      }
      // Agenter: the list as the portal gives it after each change. Turning on wants a recent sign-in the first time.
      if (path === "/api/agents" && request.method() === "GET") return route.fulfill({ json: agentsNow() });
      if (path === "/api/agents/consent") {
        agents.sent.push(request.method());
        if (request.method() === "PUT") {
          if (agents.reauth) return route.fulfill({ status: 403, json: { error: "reauthentication_required" } });
          agents.consent = { at: "2026-12-15T09:00:00.000Z", by: "Test" };
        } else {
          agents.consent = null;
          agents.list = [];
        }
        return route.fulfill({ json: agentsNow() });
      }
      if (path.startsWith("/api/agents/") && request.method() === "DELETE") {
        const id = path.slice("/api/agents/".length);
        agents.sent.push(`DELETE ${id}`);
        agents.list = agents.list.filter((a) => a.id !== id);
        return route.fulfill({ json: agentsNow() });
      }
      if (path === "/api/session") {
        // Signed out, the portal answers 401: the next page's worker opens nothing, so what is left is what the clear left.
        if (portal.signedOut > 0) return route.fulfill({ status: 401, json: { error: "unauthorized" } });
        return route.fulfill({
          json: {
            user: { id: "u1", displayName: "Test" },
            organization: { id: org, name: "Testorg" },
            role: portal.role,
            organizations: [],
            agents: true,
          },
        });
      }
      if (path === `/api/organizations/${org}/connect-token`) {
        if (request.method() === "GET")
          return route.fulfill({ json: { connected: portal.stored, since: portal.stored ? "2026-12-12T10:00:00.000Z" : null } });
        if (request.method() === "PUT") {
          portal.puts.push(request.postData());
          if (portal.reauth) {
            portal.reauth = false;
            return route.fulfill({ status: 403, json: { error: "reauthentication_required" } });
          }
          portal.stored = true;
          return route.fulfill({ status: 204 });
        }
        if (request.method() === "DELETE") {
          portal.deletes += 1;
          portal.stored = false;
          return route.fulfill({ status: 204 });
        }
      }
      if (path === `/api/organizations/${org}/members` && request.method() === "GET") {
        return route.fulfill({
          json: {
            members: [
              { id: "u1", displayName: "Test", email: "test@example.test", role: "organization-admin", suspended: false },
              {
                id: boId,
                displayName: "Bo Invented",
                email: "bo@example.test",
                role: boState.role,
                officeRole: boState.officeRole,
                suspended: boState.suspended,
              },
            ],
          },
        });
      }
      // A role changed, a suspension and its lifting (W7): what the page sends for Bo, and Bo as the portal then lists him.
      if (path === `/api/organizations/${org}/members/${boId}` && request.method() === "PATCH") {
        memberChanges.push(`role ${request.postData()}`);
        Object.assign(boState, { officeRole: undefined }, JSON.parse(request.postData() ?? "{}"));
        return route.fulfill({ json: { ok: true } });
      }
      if (path === `/api/organizations/${org}/members/${boId}/suspend` && request.method() === "POST") {
        memberChanges.push("suspend");
        boState.suspended = true;
        return route.fulfill({ json: { ok: true } });
      }
      if (path === `/api/organizations/${org}/members/${boId}/unsuspend` && request.method() === "POST") {
        memberChanges.push("unsuspend");
        boState.suspended = false;
        return route.fulfill({ json: { ok: true } });
      }
      if (path === `/api/organizations/${org}/invitations` && request.method() === "GET") {
        return route.fulfill({ json: { invitations: pending } });
      }
      if (path === `/api/organizations/${org}/invitations/${pendingId}` && request.method() === "DELETE") {
        withdrawn.push(pendingId);
        pending = [];
        return route.fulfill({ json: { ok: true } });
      }
      if (path === `/api/organizations/${org}/invitations` && request.method() === "POST") {
        invitations.push(request.postData());
        const body = JSON.parse(request.postData() ?? "{}");
        return route.fulfill({ status: 201, json: { sent: true, email: body.email, role: body.role, expiresAt: 0 } });
      }
      if (path === `/api/organizations/${org}/recovery-consents` && request.method() === "GET") {
        consentReads += 1;
        return route.fulfill({ json: { recoveries: consents } });
      }
      if (path === `/api/organizations/${org}/recovery-consents/${recoveryId}` && request.method() === "POST") {
        decisions.push(request.postData());
        consents = [];
        return route.fulfill({ json: { ok: true } });
      }
      // Arbejdsgang reads the organization's settings: none saved yet, so the defaults.
      if (path === "/api/quotes") return route.fulfill({ json: { quotes: [], cut: false, names: {} } });
      // Who a project's manager or salesperson may be.
      if (path === "/api/office") return route.fulfill({ json: { people: [] } });
      if (path === "/api/crew-plan") portal.plans++;
      if (path === "/api/records/settings" && request.method() === "GET") return route.fulfill({ json: { records: [], names: {} } });
      // Whether anyone has written since the page read (lib/web/kept-records.ts): no one has.
      if (path === "/api/records-mark") return route.fulfill({ json: { ok: true } });
      // Every other kind of record, asked for when the page is idle (I dag's count in the menu): none kept.
      if (path.startsWith("/api/records/") && request.method() === "GET") return route.fulfill({ json: { records: [], names: {} } });
      return route.fulfill({ status: 404, json: { error: "not_found" } });
    });
    await context.route(`${url}connect/v1/**`, (route) => {
      const path = new URL(route.request().url()).pathname;
      const said = { "omnie-organization": org };
      if (path === "/connect/v1/connect-sessions" && route.request().method() === "POST") {
        const expiresAt = new Date(Date.now() + 15 * 60_000).toISOString();
        return route.fulfill({ json: { id: "sess-1", url: "https://connect.example/connect/abc", expiresAt }, headers: said });
      }
      if (path === "/connect/v1/connect-sessions/sess-1") {
        portal.polls += 1;
        const expiresAt = new Date(Date.now() + 15 * 60_000).toISOString();
        return route.fulfill({
          json: { status: portal.polls < 2 ? "pending" : "connected", connectionId: null, expiresAt },
          headers: said,
        });
      }
      if (!portal.stored) return route.fulfill({ status: 409, json: { error: "not_connected" }, headers: said });
      return route.fulfill({ json: { items: [] }, headers: said });
    });
    const toConnect = async () => {
      await page.getByRole("button", { name: "Indstillinger" }).first().click();
      await page.getByRole("button", { name: "e-conomic", exact: true }).first().click();
    };
    const shows = (words) =>
      page
        .getByText(words)
        .first()
        .waitFor({ timeout: 15_000 })
        .then(
          () => true,
          () => false,
        );
    await settle();
    await page.reload();
    // Outside Indstillinger, the administrator is told a recovery waits for the organization's consent (W3c).
    check(
      "the organization's administrator is told on arrival that a recovery waits for the organization's consent",
      await shows("En gendannelse af et af jeres medlemmer venter på jeres samtykke."),
    );
    // Kom i gang (W7): the person's Budgetarks are read (from 8e) and a colleague is there, e-conomic isn't connected.
    await toList(page);
    const steps = page.locator(".first-steps");
    check(
      "Kom i gang greets the administrator with the organization, and ticks off what is there: 2 of 4, their own role still to choose",
      (await shows("Kom i gang med Omnie i Testorg")) &&
        (await shows("2 af 4 er gjort.")) &&
        (await steps.getByRole("button", { name: "Vælg din rolle" }).count()) === 1 &&
        (await shows("Der er inviteret flere til Testorg.")) &&
        (await steps.locator(".step.done").count()) === 2,
    );
    // The role that only looks on (the audit of 2026-12-23, signed in to a new firm): who makes offers and the way to invite
    // them, and nothing offered that the portal refuses.
    const goes = (place) =>
      page.evaluate((p) => {
        location.hash = `#/${p}`;
      }, place);
    await goes("tilbud");
    check(
      "an administrator with no office role, on Tilbud with none, is told who makes them, and can be one or invite one",
      (await shows("Ledelse, økonomi, projektledere og sælgere laver dem.")) &&
        (await page.getByRole("button", { name: "Vælg din rolle" }).count()) === 1 &&
        (await page.getByRole("button", { name: "Inviter en kollega" }).count()) === 1,
    );
    await goes("bemanding");
    check(
      "Bemanding, which an administrator can't read, isn't in the menu, says so calmly by its address, and isn't asked for",
      (await shows("Din rolle har ikke adgang til Bemanding")) &&
        (await page.getByRole("button", { name: "Bemanding" }).count()) === 0 &&
        (await page.locator(".banner.critical").count()) === 0 &&
        portal.plans === 0,
      `${portal.plans} asked`,
    );
    await toList(page);
    await steps.getByRole("button", { name: "Forbind e-conomic" }).click();
    check("its e-conomic step goes to Indstillinger → e-conomic", await shows("e-conomic er ikke forbundet for Testorg endnu."));
    await toConnect();
    check("and not in Indstillinger, where it is decided", (await page.locator(".consent-notice").count()) === 0);
    check(
      "Indstillinger says e-conomic isn't connected for the organization yet",
      await shows("e-conomic er ikke forbundet for Testorg endnu."),
    );
    const field = page.getByLabel("Connect-nøgle");
    await field.fill("not-a-token");
    await page.getByRole("button", { name: "Gem nøglen" }).click();
    check(
      "a value that isn't a Connect token is refused in words before anything is sent",
      (await shows("Det er ikke en Connect-nøgle")) && portal.puts.length === 0,
    );
    await field.fill(token);
    await page.getByRole("button", { name: "Gem nøglen" }).click();
    check(
      "where the portal wants a recent sign-in, the page says so and offers to sign in again",
      (await shows("Log ind igen for at fortsætte")) && (await page.getByRole("button", { name: "Log ind igen" }).count()) === 1,
    );
    // The token left the field with the refusal, as it does after every outcome: it is pasted again.
    check("and the token isn't left in the field after the refusal", (await field.inputValue()) === "");
    await field.fill(token);
    await page.getByRole("button", { name: "Gem nøglen" }).click();
    const saved = await shows("Nøglen er gemt.");
    check(
      "the token is sent once in its own request, then gone from the field, and e-conomic isn't said to be connected by it alone",
      saved &&
        JSON.parse(portal.puts.at(-1) ?? "{}").token === token &&
        (await field.inputValue()) === "" &&
        !(await field.getAttribute("value"))?.includes("omnie-pt-") &&
        (await shows(/^Nøglen blev gemt .+ e-conomic er ikke forbundet for Testorg endnu\.$/)),
    );
    const traces = await page.evaluate(async (t) => {
      const found = [];
      for (const store of [localStorage, sessionStorage])
        for (let i = 0; i < store.length; i++) if (store.getItem(store.key(i))?.includes(t)) found.push(store.key(i));
      const walk = async (dir, prefix) => {
        for await (const [name, handle] of dir.entries()) {
          if (handle.kind === "directory") await walk(handle, `${prefix}${name}/`);
          else if ((await (await handle.getFile()).text()).includes(t)) found.push(`${prefix}${name}`);
        }
      };
      await walk(await navigator.storage.getDirectory(), "");
      return found;
    }, token);
    check("the token is nowhere in the browser's storage", traces.length === 0, traces.join(", "));
    const open = page.getByRole("link", { name: "Åbn e-conomic og godkend" });
    await open.waitFor({ timeout: 15_000 });
    check(
      "the saved token gives the link to e-conomic at once, which the person opens themselves, in a new tab, with no way back to this page",
      (await open.getAttribute("href")) === "https://connect.example/connect/abc" &&
        (await open.getAttribute("target")) === "_blank" &&
        (await open.getAttribute("rel"))?.includes("noopener"),
    );
    // The portal's link expires by the portal's clock: the page keeps asking while it says pending, whatever its own clock
    // says (here the page's clock is the fixed one of these checks, days after the portal's).
    check(
      "and follows the connect session until it is approved",
      await shows("e-conomic er forbundet. Listen læses igen."),
      `${portal.polls} polls`,
    );
    await questioned(page, () => page.getByRole("button", { name: "Afbryd forbindelsen" }).click(), true);
    check(
      "disconnecting asks first, deletes the token in the portal, and says to revoke it in Connect",
      (await shows("Forbindelsen er afbrudt")) && portal.deletes === 1,
    );
    portal.role = "finance";
    const readsAsAdmin = consentReads;
    await settle();
    await page.reload();
    await toConnect();
    check(
      "a role that may not connect sees the state and who connects, and no token field",
      (await shows("En administrator i organisationen forbinder e-conomic.")) && (await page.getByLabel("Connect-nøgle").count()) === 0,
    );
    await toList(page);
    await settle();
    check(
      "a role that isn't the organization's administrator isn't told of a waiting recovery, and nothing asks for them",
      (await page.locator(".consent-notice").count()) === 0 && consentReads === readsAsAdmin,
      `${consentReads - readsAsAdmin} reads`,
    );
    check(
      "for a role that can't connect e-conomic, Kom i gang says who does, with no button for it and no step to invite, but one to make an offer",
      (await shows(/^En administrator i Testorg forbinder e.conomic\.$/)) &&
        (await steps.getByRole("button", { name: "Forbind e-conomic" }).count()) === 0 &&
        (await steps.getByRole("button", { name: "Lav det første tilbud" }).count()) === 1 &&
        (await steps.locator(".step").count()) === 3,
      `${await steps.locator(".step").count()} steps`,
    );
    await page.getByRole("button", { name: "Skjul Kom i gang" }).click();
    const hiddenAtOnce = (await steps.count()) === 0;
    await settle();
    await page.reload();
    await toList(page);
    await page.locator(".list").first().waitFor({ timeout: 15_000 });
    await settle();
    check(
      "hiding Kom i gang takes it away, and it stays away after a reload",
      hiddenAtOnce && (await steps.count()) === 0,
      `at once ${hiddenAtOnce}, after ${await steps.count()}`,
    );
    // Signing out, clearing this person's files in this browser first (W3b, ADR-0009 §3): the portal's sign-out is asked,
    // the page goes to the portal's sign-in, and none of the person's files is left; the plain build's local/local is not
    // theirs and stays as it was.
    // Every file under a directory, recursively, with its size: the person's, the other person's (u2, from 8e), and the
    // plain build's shared local/local.
    const filesUnder = (path) =>
      page.evaluate(async (segments) => {
        let dir = await navigator.storage.getDirectory();
        try {
          for (const segment of segments) dir = await dir.getDirectoryHandle(segment);
        } catch {
          return null;
        }
        const names = [];
        const walk = async (d, prefix) => {
          for await (const [name, handle] of d.entries()) {
            if (handle.kind === "directory") await walk(handle, `${prefix}${name}/`);
            else names.push(`${prefix}${name}:${(await handle.getFile()).size}`);
          }
        };
        await walk(dir, "");
        return names.sort();
      }, path);
    const before = await filesUnder([org, "u1"]);
    const otherBefore = await filesUnder([org, "u2"]);
    const sharedBefore = await filesUnder(["local", "local"]);
    // The organization's administrator again, for the recoveries waiting for its consent (W3c), on a fresh page.
    portal.role = "organization-admin";
    await settle();
    await page.reload();
    await settle();
    // The notice's own button opens Indstillinger at Generelt, where the recovery is decided.
    await page.getByRole("button", { name: "Åbn i Indstillinger" }).click();
    // A recovery waiting for this organization's consent: its administrator sees it, and consents (W3c).
    const waiting = await page
      .getByText("Pia Invented", { exact: false })
      .first()
      .waitFor({ timeout: 10_000 })
      .then(
        () => true,
        () => false,
      );
    await questioned(page, () => page.getByRole("button", { name: "Giv samtykke til gendannelsen for Pia Invented" }).click(), true);
    const given = await page
      .getByText("Samtykket er givet.")
      .waitFor({ timeout: 10_000 })
      .then(
        () => true,
        () => false,
      );
    // The outcome is said as soon as the decision is answered; the row goes when the list, read again after it, answers.
    const gone = await page
      .getByText("Pia Invented", { exact: false })
      .first()
      .waitFor({ state: "detached", timeout: 10_000 })
      .then(
        () => true,
        () => false,
      );
    check(
      "an administrator sees a recovery waiting for the organization's consent, consents, and it is gone from the list",
      waiting &&
        given &&
        gone &&
        decisions.length === 1 &&
        JSON.parse(decisions[0] ?? "{}").decision === "consent" &&
        (await page.getByText("Pia Invented", { exact: false }).count()) === 0,
      `waiting ${waiting}, given ${given}, gone ${gone}, decisions ${JSON.stringify(decisions)}`,
    );
    // Inviting by email (W7): the address and role go to the portal in one request, and the page says it was mailed, never a link.
    const bo = await page
      .getByText("Bo Invented", { exact: false })
      .first()
      .waitFor({ timeout: 10_000 })
      .then(
        () => true,
        () => false,
      );
    // What can be done with a member is behind one press, "Mere om Bo Invented".
    const boMore = page.getByRole("button", { name: "Mere om Bo Invented", exact: true });
    const boActions = async () => {
      trying.add(page);
      await boMore.click();
      const offered = (await page.getByRole("menuitem").allInnerTexts()).map((x) => x.trim());
      await page.keyboard.press("Escape");
      await page.getByRole("menu").waitFor({ state: "detached" });
      await page.evaluate(() => window.__violations.splice(0));
      trying.delete(page);
      return offered;
    };
    // The menu, and the question it may lead to: a modal each, with its scroll lock refused (8c), and nothing else refused.
    const boChoose = async (name, yes) => {
      trying.add(page);
      await boMore.click();
      await page.getByRole("menuitem", { name, exact: true }).click();
      await page.getByRole("menu").waitFor({ state: "detached" });
      if (yes !== undefined) await answered(page, yes);
      await page.waitForTimeout(300);
      const refused = await page.evaluate(() => window.__violations.splice(0));
      if (!refused.every((r) => r === "style-src-elem inline")) problems.push(`${name} under the CSP: refused ${JSON.stringify(refused)}`);
      trying.delete(page);
    };
    const offeredForBo = bo ? await boActions() : [];
    check(
      "an administrator sees the organization's members, with a new passkey, suspending and removing offered for others but not themselves",
      JSON.stringify(offeredForBo) === JSON.stringify(["Ny adgangsnøgle", "Suspendér", "Fjern Bo Invented fra Testorg"]) &&
        (await page.getByRole("button", { name: "Mere om Test", exact: true }).count()) === 0 &&
        (await page.getByText("Test (dig)").count()) === 1,
      JSON.stringify(offeredForBo),
    );
    // A role (W7): the member's menu asks first; declined, nothing is sent and the menu still shows the role he has.
    const boRole = page.getByRole("combobox", { name: "Rolle for Bo Invented", exact: true });
    // Radix's select adds <style> elements at run time, which style-src 'self' refuses (8c holds that, exactly): what the browser
    // refused while the menu was open is kept apart, and checked to be only that.
    const roleRefusals = [];
    const pickRole = async (name, answer) => {
      await page.evaluate(() => {
        window.__violations.length = 0;
      });
      trying.add(page);
      await boRole.click();
      await page.getByRole("option", { name, exact: true }).click();
      await answered(page, answer);
      await page.getByRole("listbox").waitFor({ state: "detached" });
      await page.waitForTimeout(300);
      roleRefusals.push(...(await page.evaluate(() => window.__violations.splice(0))));
      trying.delete(page);
      await settle();
    };
    await pickRole("Salg", false);
    const declinedRole = memberChanges.length === 0 && (await boRole.innerText()).trim() === "Økonomi";
    await pickRole("Salg", true);
    const roleSaid = await page
      .getByText("Bo Invented har nu rollen Salg i Testorg.")
      .waitFor({ timeout: 10_000 })
      .then(
        () => true,
        () => false,
      );
    check(
      "a member's role: the menu asks first (declined, nothing is sent), then sends the new role and shows it",
      declinedRole &&
        roleSaid &&
        JSON.stringify(memberChanges) === JSON.stringify(['role {"role":"sales"}']) &&
        (await boRole.innerText()).trim() === "Salg",
      `declined ${declinedRole}, said ${roleSaid}, sent ${JSON.stringify(memberChanges)}`,
    );
    // Suspending asks first, and the row then says so and offers to lift it, which asks nothing.
    await boChoose("Suspendér", true);
    const suspendedRow = page.locator(".portal-people .member").filter({ hasText: "Bo Invented" }).filter({ hasText: "Suspenderet" });
    const suspendedShown = await suspendedRow.waitFor({ timeout: 10_000 }).then(
      () => true,
      () => false,
    );
    const liftOffered = suspendedShown ? await boActions() : [];
    await boChoose("Ophæv suspendering");
    const liftedSaid = await page
      .getByText("Bo Invented kan logge ind i Testorg igen.")
      .waitFor({ timeout: 10_000 })
      .then(
        () => true,
        () => false,
      );
    // The row is read again after the message: waited for, not looked at once (Firefox drew it a moment later).
    const offeredAgain =
      (await suspendedRow.waitFor({ state: "detached", timeout: 10_000 }).then(
        () => true,
        () => false,
      )) && (await boActions()).includes("Suspendér");
    check(
      "suspending asks first, the row then says suspended and offers to lift it, and lifting it is sent and said",
      suspendedShown &&
        liftOffered.includes("Ophæv suspendering") &&
        !liftOffered.includes("Suspendér") &&
        liftedSaid &&
        JSON.stringify(memberChanges.slice(1)) === JSON.stringify(["suspend", "unsuspend"]) &&
        offeredAgain,
      `shown ${suspendedShown}, offered ${JSON.stringify(liftOffered)}, said ${liftedSaid}, offered again ${offeredAgain}, sent ${JSON.stringify(memberChanges)}`,
    );
    check(
      "the only thing the CSP refused while the role menu was open is the select's run-time style elements, as in 8c",
      roleRefusals.length > 0 && roleRefusals.every((r) => r === "style-src-elem inline"),
      JSON.stringify(roleRefusals),
    );
    // An administrator may hold an office role as well (2026-12-23): given in the same menu, and said in the row.
    await pickRole("Administrator + Projektleder", true);
    const boRow = page.locator(".portal-people .member").filter({ hasText: "Bo Invented" });
    const bothSaid = await boRow
      .getByRole("combobox")
      .filter({ hasText: "Administrator + Projektleder" })
      .waitFor({ timeout: 10_000 })
      .then(
        () => true,
        () => false,
      );
    check(
      "an administrator can be given an office role as well: sent as both, and shown as both",
      bothSaid &&
        memberChanges.at(-1) === 'role {"role":"organization-admin","officeRole":"project-manager"}' &&
        (await boRole.innerText()).trim() === "Administrator + Projektleder",
      `said ${bothSaid}, sent ${memberChanges.at(-1)}`,
    );
    trying.add(page);
    await page.getByRole("combobox", { name: "Rolle for Test", exact: true }).click();
    const ownRoles = await page.getByRole("option").allInnerTexts();
    await page.keyboard.press("Escape");
    await page.getByRole("listbox").waitFor({ state: "detached" });
    await page.evaluate(() => window.__violations.splice(0));
    trying.delete(page);
    check(
      "the administrator themselves stays one: only the office role beside it is offered, and no suspending",
      JSON.stringify(ownRoles.map((r) => r.trim())) ===
        JSON.stringify([
          "Administrator",
          "Administrator + Ledelse",
          "Administrator + Økonomi",
          "Administrator + Projektleder",
          "Administrator + Salg",
        ]) && (await page.getByRole("button", { name: "Mere om Test", exact: true }).count()) === 0,
      JSON.stringify(ownRoles),
    );
    await page.getByLabel("E-mailadresse").fill("Ny@Example.Test");
    await page.getByRole("button", { name: "Send invitation", exact: true }).click();
    const mailed = await page
      .getByText("Invitationen er sendt til ny@example.test.", { exact: false })
      .waitFor({ timeout: 10_000 })
      .then(
        () => true,
        () => false,
      );
    check(
      "inviting sends the address and the chosen role once, says the invitation was mailed, and empties the field",
      mailed &&
        invitations.length === 1 &&
        JSON.stringify(JSON.parse(invitations[0] ?? "{}")) === JSON.stringify({ email: "Ny@Example.Test", role: "project-manager" }) &&
        (await page.getByLabel("E-mailadresse").inputValue()) === "",
      `invitations ${JSON.stringify(invitations)}`,
    );
    // The open invitations (W7): listed with their role, and one is withdrawn after asking.
    const listed = await page
      .getByText("venter@example.test")
      .first()
      .waitFor({ timeout: 10_000 })
      .then(
        () => true,
        () => false,
      );
    await questioned(page, () => page.getByRole("button", { name: "Træk tilbage: venter@example.test" }).click(), true);
    const withdrawnSaid = await page
      .getByText("Invitationen til venter@example.test er trukket tilbage.")
      .waitFor({ timeout: 10_000 })
      .then(
        () => true,
        () => false,
      );
    // The outcome is said when the withdrawal is answered, and the list is read again after it: the row goes a moment
    // later (in WebKit, after the message is on screen).
    const sinceSaid = Date.now();
    const offList = await page
      .locator(".portal-people .pending")
      .first()
      .waitFor({ state: "detached", timeout: 10_000 })
      .then(
        () => true,
        () => false,
      );
    check(
      "an administrator sees the open invitations, and withdrawing one asks first, then takes it off the list",
      listed && withdrawnSaid && withdrawn.length === 1 && offList,
      `listed ${listed}, said ${withdrawnSaid}, withdrawn ${withdrawn.length}, off the list ${offList} (${Date.now() - sinceSaid} ms after it was said)`,
    );
    const readsBeforeLeaving = consentReads;
    await toList(page);
    await settle();
    check(
      "once it is decided, leaving Indstillinger reads them again, and the notice is gone",
      consentReads > readsBeforeLeaving && (await page.locator(".consent-notice").count()) === 0,
      `${consentReads - readsBeforeLeaving} reads`,
    );
    await page.getByRole("button", { name: "Indstillinger" }).first().click();
    await page.getByRole("button", { name: "Generelt" }).first().click();
    // Another passkey: where the portal wants a recent sign-in, the page says so and offers to sign in again (no browser
    // ceremony starts: the portal refused before any options were given).
    await page.getByRole("button", { name: "Tilføj adgangsnøgle", exact: true }).click();
    const passkeyRefused = await page
      .getByText("Det kræver, at du har logget ind inden for de sidste fem minutter.", { exact: false })
      .waitFor({ timeout: 10_000 })
      .then(
        () => true,
        () => false,
      );
    check(
      "Tilføj adgangsnøgle, where the portal wants a recent sign-in, says so and offers to sign in again",
      passkeyRefused &&
        portal.passkeyAsks === 1 &&
        (await page.locator(".portal-account").getByRole("button", { name: "Log ind igen", exact: true }).count()) === 1,
      `said ${passkeyRefused}, asks ${portal.passkeyAsks}`,
    );
    // The person's passkeys: listed with when each was made and used, and whether it syncs. Removing one asks first; declined,
    // nothing is sent; accepted, that one goes, and the last one left can't be removed.
    const passkeyRows = page.locator(".portal-account .passkey");
    const listedKeys = await passkeyRows
      .nth(1)
      .waitFor({ timeout: 10_000 })
      .then(
        () => true,
        () => false,
      );
    const rowsText = listedKeys ? (await passkeyRows.allInnerTexts()).map((r) => r.replace(/\s+/g, " ")) : [];
    check(
      "Generelt lists the person's passkeys: made, last used or not yet, and whether each syncs",
      rowsText.length === 2 &&
        /Adgangsnøgle 1/.test(rowsText[0]) &&
        /oprettet 1\. dec\. 2026/.test(rowsText[0]) &&
        /senest brugt 18\. dec\. 2026/.test(rowsText[0]) &&
        /· på dine enheder/.test(rowsText[0]) &&
        /ikke brugt endnu/.test(rowsText[1]) &&
        /· på én enhed/.test(rowsText[1]),
      JSON.stringify(rowsText),
    );
    const removeSecond = page.getByRole("button", { name: "Fjern adgangsnøgle 2, oprettet 10. dec. 2026", exact: true });
    await questioned(page, () => removeSecond.click(), false);
    await settle();
    const declinedKept = portal.removedPasskeys.length === 0 && (await passkeyRows.count()) === 2;
    await questioned(page, () => removeSecond.click(), true);
    const removedSaid = await page
      .getByText("Adgangsnøglen er fjernet, og du er logget ud alle andre steder end her.")
      .waitFor({ timeout: 10_000 })
      .then(
        () => true,
        () => false,
      );
    check(
      "removing a passkey asks first (declined, nothing is sent), then removes that one and says the other sessions ended",
      declinedKept && removedSaid && JSON.stringify(portal.removedPasskeys) === JSON.stringify(["cGFzc2tleS10d28"]),
      `declined kept ${declinedKept}, said ${removedSaid}, removed ${JSON.stringify(portal.removedPasskeys)}`,
    );
    // The list is read again after the answer is said: what is checked is the list once the removed row has gone.
    await passkeyRows
      .nth(1)
      .waitFor({ state: "detached", timeout: 10_000 })
      .catch(() => undefined);
    check(
      "the only passkey left has no Fjern, and the page says why",
      (await passkeyRows.count()) === 1 &&
        (await page
          .locator(".portal-account")
          .getByRole("button", { name: /^Fjern adgangsnøgle/ })
          .count()) === 0 &&
        (await page.getByText("Din eneste. Tilføj en til, fx på din telefon.", { exact: false }).count()) === 1,
    );
    // Agenter (module 10a): the administrator sees the organization's consent as a switch, the address an agent is given, and
    // every agent in the organization: whose (another person's), when allowed and last used (not again when that is the
    // moment it was allowed).
    await page.getByRole("button", { name: "Agenter", exact: true }).first().click();
    const agentsSection = page.locator(".portal-agents");
    const agentRows = agentsSection.locator(".agent");
    const agentsListed = await agentRows
      .nth(1)
      .waitFor({ timeout: 10_000 })
      .then(
        () => true,
        () => false,
      );
    const agentTexts = agentsListed ? (await agentRows.allInnerTexts()).map((r) => r.replace(/\s+/g, " ")) : [];
    const consentSwitch = agentsSection.getByRole("switch", { name: "Agenter i organisationen", exact: true });
    check(
      "Agenter lists the organization's agents: whose, when allowed and last used, and the person's own without whose",
      agentTexts.length === 2 &&
        /^Kodeeditoren givet af Ole Invented · Tilladt 14\. dec\. 2026.* · brugt 15\. dec\. 2026/.test(agentTexts[0]) &&
        /^Agent-x+ Tilladt 14\. dec\. 2026[^·]*Fjern$/.test(agentTexts[1]) &&
        (await agentsSection.getByRole("heading", { name: "Organisationens agenter", exact: true }).count()) === 1,
      JSON.stringify(agentTexts),
    );
    check(
      "the consent is a switch, on, saying who turned it on; the address is this site's /mcp",
      (await consentSwitch.getAttribute("aria-checked")) === "true" &&
        (await agentsSection.getByText("Slået til af Test den 14. dec. 2026", { exact: false }).count()) === 1 &&
        (await agentsSection.locator("code").innerText()) === `${new URL(url).origin}/mcp`,
      await agentsSection.locator("code").innerText(),
    );
    {
      const wide = page.viewportSize();
      await page.setViewportSize({ width: 390, height: 844 });
      await settle();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      check("Agenter fits a phone's width, the longest name an agent may give itself included", overflow <= 0, `${overflow}px too wide`);
      if (wide) await page.setViewportSize(wide);
      await settle();
    }
    // Fjern asks first, naming the agent; declined, nothing is sent; accepted, that one goes and the page says so.
    const removeOles = agentsSection.getByRole("button", { name: "Fjern Kodeeditoren", exact: true });
    await questioned(page, () => removeOles.click(), false);
    await settle();
    const agentKept = agents.sent.length === 0 && (await agentRows.count()) === 2;
    await questioned(page, () => removeOles.click(), true);
    const agentRemovedSaid = await agentsSection
      .getByRole("status")
      .getByText("Kodeeditoren har ikke længere adgang.", { exact: true })
      .waitFor({ timeout: 10_000 })
      .then(
        () => true,
        () => false,
      );
    check(
      "removing an agent asks first (declined, nothing is sent), then removes that one and says so",
      agentKept &&
        agentRemovedSaid &&
        JSON.stringify(agents.sent) === JSON.stringify([`DELETE ${oles}`]) &&
        (await agentRows.count()) === 1,
      `kept ${agentKept}, said ${agentRemovedSaid}, sent ${JSON.stringify(agents.sent)}`,
    );
    // Turning agents off asks first; declined, nothing is sent and the switch stays on; accepted, every agent goes with it.
    await questioned(page, () => consentSwitch.click(), false);
    await settle();
    const offKept = agents.sent.length === 1 && (await consentSwitch.getAttribute("aria-checked")) === "true";
    await questioned(page, () => consentSwitch.click(), true);
    const offSaid = await agentsSection
      .getByRole("status")
      .getByText("Agenter er slået fra, og alle agenter har mistet adgangen.", { exact: true })
      .waitFor({ timeout: 10_000 })
      .then(
        () => true,
        () => false,
      );
    check(
      "turning agents off asks first (declined, nothing is sent), then ends them all: no address, no agents",
      offKept &&
        offSaid &&
        agents.sent.at(-1) === "DELETE" &&
        (await consentSwitch.getAttribute("aria-checked")) === "false" &&
        (await agentsSection.locator("code").count()) === 0 &&
        (await agentsSection.getByText("Ingen agenter har adgang.", { exact: true }).count()) === 1,
      `kept ${offKept}, said ${offSaid}, sent ${JSON.stringify(agents.sent)}`,
    );
    // Turning them on again wants a recent sign-in, which this session isn't: the page says so and offers to sign in again.
    await consentSwitch.click();
    const onRefused = await agentsSection
      .getByRole("status")
      .getByText("Det kræver, at du har logget ind inden for de sidste fem minutter.", { exact: false })
      .waitFor({ timeout: 10_000 })
      .then(
        () => true,
        () => false,
      );
    check(
      "turning agents on, where the portal wants a recent sign-in, says so, stays off and offers to sign in again",
      onRefused &&
        agents.sent.at(-1) === "PUT" &&
        (await consentSwitch.getAttribute("aria-checked")) === "false" &&
        (await agentsSection.getByRole("button", { name: "Log ind igen", exact: true }).count()) === 1,
      `said ${onRefused}, sent ${JSON.stringify(agents.sent)}`,
    );
    // Log ud på alle enheder asks first; declined, nothing is sent and the person stays.
    await questioned(page, () => page.getByRole("button", { name: "Log ud på alle enheder", exact: true }).click(), false);
    await settle();
    check(
      "Log ud på alle enheder asks first, and declined, sends nothing",
      portal.everywhere === 0 && portal.signedOut === 0 && (await page.getByRole("button", { name: "Log ud", exact: true }).count()) === 1,
      `everywhere ${portal.everywhere}, signed out ${portal.signedOut}`,
    );
    await page.getByRole("checkbox", { name: "Ryd mine filer i denne browser" }).check();
    // Log ud goes to the portal's sign-in (here this origin's /, where the app is again): a navigation these checks start. The app
    // then opens where it was left and puts that in the address, before or after the load event as the engine has it, so the
    // address is watched from before the press, and the load is the new document's.
    leaving.get(page)();
    await Promise.all([
      page.waitForURL(url, { waitUntil: "commit", timeout: 15_000 }),
      page.waitForEvent("load", { timeout: 15_000 }),
      page.getByRole("button", { name: "Log ud", exact: true }).click(),
    ]);
    await settle();
    const after = await filesUnder([org, "u1"]);
    check(
      "signing out with clearing asks the portal to end the session, and leaves none of the person's files, copies included",
      (before ?? []).some((f) => f.startsWith("budgetark/")) && portal.signedOut === 1 && after === null,
      `before: ${(before ?? []).length} files; after: ${after === null ? "no directory" : after.join(",")}; sign-outs: ${portal.signedOut}`,
    );
    check(
      "and leaves the other person's files and the shared local/local exactly as they were",
      JSON.stringify(await filesUnder([org, "u2"])) === JSON.stringify(otherBefore) &&
        JSON.stringify(await filesUnder(["local", "local"])) === JSON.stringify(sharedBefore),
    );
    await context.unroute(`${url}api/**`);
    await context.unroute(`${url}connect/v1/**`);
    await settle();
    await page.reload();
    await toList(page);
    // Quiet before 8g reloads it: the new document asks for the wasm and a font just after it loads, and a reload then cuts
    // them short (seen on CI and here, 2026-12-20).
    await settle();
    const refusals = (p) => /Failed to load resource: the server responded with a status of (401|403|409)\b/.test(p);
    const during = problems.splice(problemsFrom);
    problems.push(...during.filter((p) => !refusals(p)));
  }

  // 8g. Onboarding clients (Kunder) and switching organization, with the portal stood in for: the platform operator sees
  // Kunder, sets up a client (what the page sends, and what it says), and switches to another of their organizations from
  // the menu at the top left. At a phone's width, Kunder fits without scrolling sideways.
  {
    const org = "7c1e2f4a-0b3d-4e5f-8a9b-1c2d3e4f5a6b";
    const other = "8d2f3a5b-1c4e-4f6a-9b0c-2d3e4f5a6b7c";
    const created = "9e3a4b6c-2d5f-4a7b-8c1d-3e4f5a6b7c8d";
    const asked = { onboard: [], switched: [] };
    // Anything the page asked that these stand-ins don't answer.
    const unanswered = [];
    await context.route(`${url}api/**`, (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (path === "/api/session") {
        return route.fulfill({
          json: {
            user: { id: "u1", displayName: "Test" },
            organization: { id: org, name: "Testorg" },
            role: "organization-admin",
            organizations: [
              { id: org, name: "Testorg", role: "organization-admin" },
              { id: other, name: "Anden Org ApS", role: "finance" },
            ],
            operator: true,
          },
        });
      }
      if (path === "/api/operator/organizations" && request.method() === "GET") {
        return route.fulfill({
          json: {
            organizations: [
              {
                id: org,
                name: "Testorg",
                createdAt: "2026-12-01T09:00:00.000Z",
                members: 3,
                admins: 2,
                invitations: 0,
                connect: true,
                member: true,
              },
              {
                id: other,
                name: "Anden Org ApS",
                createdAt: "2026-12-10T09:00:00.000Z",
                members: 1,
                admins: 1,
                invitations: 1,
                connect: false,
                member: false,
              },
            ],
          },
        });
      }
      if (path === "/api/operator/organizations" && request.method() === "POST") {
        asked.onboard.push(JSON.parse(request.postData() ?? "{}"));
        return route.fulfill({
          status: 201,
          json: { organization: { id: created, name: "Eksempel Byg A/S" }, member: true, invitation: "sent" },
        });
      }
      if (path === "/api/session/organization" && request.method() === "POST") {
        asked.switched.push(JSON.parse(request.postData() ?? "{}").organizationId);
        return route.fulfill({ json: { ok: true } });
      }
      // The rest of what the page reads of the portal, as an organization with nothing more in it answers.
      if (path === `/api/organizations/${org}/connect-token`)
        return route.fulfill({ json: { connected: true, since: "2026-12-01T09:00:00.000Z" } });
      if (path === `/api/organizations/${org}/members`) return route.fulfill({ json: { members: [] } });
      if (path === `/api/organizations/${org}/invitations`) return route.fulfill({ json: { invitations: [] } });
      if (path === `/api/organizations/${org}/recovery-consents`) return route.fulfill({ json: { recoveries: [] } });
      if (path === "/api/passkeys") return route.fulfill({ json: { passkeys: [] } });
      // Agenter: not turned on, and none allowed.
      if (path === "/api/agents") return route.fulfill({ json: { consent: null, administrator: true, agents: [] } });
      // Arbejdsgang reads the organization's settings: none saved yet, so the defaults.
      if (path === "/api/records/settings" && request.method() === "GET") return route.fulfill({ json: { records: [], names: {} } });
      // Whether anyone has written since the page read (lib/web/kept-records.ts): no one has.
      if (path === "/api/records-mark") return route.fulfill({ json: { ok: true } });
      // Every other kind of record: the list asks which jobs were budgeted in Omnie (the audit of 2026-12-22, U1), and I dag's count the rest.
      if (path.startsWith("/api/records/") && request.method() === "GET") return route.fulfill({ json: { records: [], names: {} } });
      unanswered.push(`${request.method()} ${path}`);
      return route.fulfill({ status: 404, json: { error: "not_found" } });
    });
    leaving.get(page)();
    await page.reload();
    await toList(page);
    await settle();
    const kunder = page.getByRole("button", { name: "Kunder", exact: true }).first();
    check("the operator is offered Kunder", (await kunder.count()) === 1);
    await kunder.click();
    await settle();
    const section = page.locator("#settings-clients");
    check(
      "Kunder lists the organizations with counts only, and which are ready in Omnie Connect",
      (await section.getByText("Anden Org ApS", { exact: true }).count()) === 1 &&
        (await section.getByText("Ikke i Omnie Connect", { exact: true }).count()) === 1 &&
        (await section.getByText("Klar i Omnie Connect", { exact: true }).count()) === 1 &&
        (await section.getByRole("button", { name: "Åbn Testorg" }).count()) === 1 &&
        (await section.getByRole("button", { name: "Åbn Anden Org ApS" }).count()) === 0,
    );
    await section.getByLabel("Firmanavn", { exact: true }).fill("Eksempel Byg A/S");
    await section.getByLabel("Administratorens e-mail", { exact: true }).first().fill("Ejer@Example.Test");
    await section.getByRole("button", { name: "Opret kunde", exact: true }).click();
    await settle();
    check(
      "setting up a client sends the name, the address in lower case and that the operator joins, and says it was mailed",
      JSON.stringify(asked.onboard) === JSON.stringify([{ name: "Eksempel Byg A/S", adminEmail: "ejer@example.test", addMe: true }]) &&
        (await section
          .getByRole("status")
          .getByText("Eksempel Byg A/S er oprettet. ejer@example.test har fået en invitation", { exact: false })
          .count()) === 1,
      JSON.stringify(asked.onboard),
    );
    // At a phone's width Kunder fits: nothing scrolls sideways.
    const wide = page.viewportSize();
    await page.setViewportSize({ width: 390, height: 844 });
    await settle();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    check("Kunder fits a phone's width", overflow <= 0, `${overflow}px too wide`);
    if (wide) await page.setViewportSize(wide);
    await settle();
    // Switching: the menu at the top left offers the other organization, and choosing it asks the portal, then loads the page again.
    // The menu's scroll lock adds a <style> element the CSP refuses, as 8c checks; that refusal is expected while it is open.
    trying.add(page);
    await page
      .getByRole("button", { name: /^Omnie/ })
      .first()
      .click();
    const item = page.getByRole("menuitem", { name: "Skift til Anden Org ApS" });
    check(
      "the menu offers the person's other organization, and not the one they are in",
      (await item.count()) === 1 && (await page.getByRole("menuitem", { name: "Skift til Testorg" }).count()) === 0,
    );
    leaving.get(page)();
    await Promise.all([page.waitForEvent("load", { timeout: 15_000 }), item.click()]);
    trying.delete(page);
    await settle();
    check("choosing it switches the session to it and loads the page again", JSON.stringify(asked.switched) === JSON.stringify([other]));
    check("the page asked the portal nothing these checks don't stand in for", unanswered.length === 0, unanswered.join(", "));
    await context.unroute(`${url}api/**`);
    leaving.get(page)();
    await page.reload();
    await toList(page);
    await settle();
  }

  // 8h. A fitter (module 7), with the portal stood in for: the page is Mine timer and nothing else, laid out for a phone;
  // the worker asks e-conomic nothing (the portal refuses a fitter Connect); the person's projects come from /api/my-work
  // and their timesheets are asked for by their own ID; a day's hours, the person's usual day at the first press, are saved
  // as a new timesheet for the month, about them, with no project.
  {
    const org = "5a6b7c8d-9e0f-4a1b-8c2d-3e4f5a6b7c8d";
    const id = "6b7c8d9e-0f1a-4b2c-9d3e-4f5a6b7c8d9e";
    const today = await page.evaluate(() =>
      new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Copenhagen", year: "numeric", month: "2-digit", day: "2-digit" }).format(
        new Date(),
      ),
    );
    const month = today.slice(0, 7);
    const asked = { lists: [], created: [] };
    const unanswered = [];
    const from = requests.length;
    await context.route(`${url}api/**`, (route) => {
      const request = route.request();
      const where = new URL(request.url());
      const path = where.pathname;
      if (path === "/api/session") {
        return route.fulfill({
          json: {
            user: { id: "u1", displayName: "Test Montør" },
            organization: { id: org, name: "Testorg" },
            role: "fitter",
            organizations: [{ id: org, name: "Testorg", role: "fitter" }],
          },
        });
      }
      if (path === "/api/my-work") {
        return route.fulfill({ json: { work: [{ project: "017", projectName: "Testvej 1", from: "2026-01-01", to: null }] } });
      }
      if (path === "/api/records/timesheet" && request.method() === "GET") {
        asked.lists.push(where.search);
        return route.fulfill({ json: { records: [], names: {} } });
      }
      // Whether anyone has written since the page read (lib/web/kept-records.ts): no one has.
      if (path === "/api/records-mark") return route.fulfill({ json: { ok: true } });
      // Mine timer reads the periods approved for the fitter, to freeze their days: none approved yet.
      if (path === "/api/records/hours-approval" && request.method() === "GET") return route.fulfill({ json: { records: [], names: {} } });
      if (path === "/api/records/timesheet" && request.method() === "POST") {
        const draft = JSON.parse(request.postData() ?? "{}");
        asked.created.push(draft);
        const at = "2026-12-15T11:00:00.000Z";
        return route.fulfill({
          status: 201,
          json: {
            record: {
              kind: "timesheet",
              id,
              project: null,
              subject: "u1",
              title: draft.title,
              version: 1,
              state: "draft",
              createdAt: at,
              createdBy: "u1",
              updatedAt: at,
              updatedBy: "u1",
              approvedAt: null,
              approvedBy: null,
              approvedRole: null,
              approvedNote: null,
            },
            names: { u1: "Test Montør" },
          },
        });
      }
      unanswered.push(`${request.method()} ${path}`);
      return route.fulfill({ status: 404, json: { error: "not_found" } });
    });
    const wide = page.viewportSize();
    await page.setViewportSize({ width: 390, height: 844 });
    leaving.get(page)();
    await page.reload();
    await page.getByRole("heading", { name: "Mine timer", exact: true }).waitFor({ timeout: 15_000 });
    await page.locator(".day-card").waitFor({ timeout: 15_000 });
    await settle();
    check(
      "a fitter is shown Mine timer and none of the office's places",
      (await page.getByRole("button", { name: "Projekter" }).count()) === 0 &&
        (await page.getByRole("button", { name: "Indstillinger" }).count()) === 0 &&
        (await page.getByText("Test Montør", { exact: false }).count()) > 0,
    );
    check("Mine timer fits a phone's width", (await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)) <= 0);
    await page.getByRole("button", { name: "Et kvarter mere på 017 Testvej 1" }).click();
    check(
      "the first press of + offers the usual day, 7,5 hours",
      (await page.getByRole("textbox", { name: "Timer på 017 Testvej 1" }).inputValue()) === "7,5",
    );
    await page.getByRole("button", { name: "Gem", exact: true }).click();
    // "Gemt kl. 12.00": the time it was saved (the QC of 2026-12-20).
    await page.getByText(/^Gemt kl\. \d/).waitFor({ timeout: 10_000 });
    const made = asked.created[0];
    check(
      "the day is saved as the fitter's own timesheet for the month, with no project",
      asked.created.length === 1 &&
        made.project === null &&
        made.body.person === "u1" &&
        made.body.name === "Test Montør" &&
        made.body.month === month &&
        JSON.stringify(made.body.days) === JSON.stringify([{ date: today, lines: [{ project: "017", hours: "7.5", note: "" }] }]),
      JSON.stringify(asked.created),
    );
    check(
      "the fitter's timesheets are asked for by their own ID",
      asked.lists.length > 0 && asked.lists.every((q) => q === "?subject=u1"),
      asked.lists.join(", "),
    );
    const connect = requests.slice(from).filter((r) => new URL(r.url).pathname.startsWith("/connect/"));
    check("the fitter's page, and its worker, ask e-conomic nothing", connect.length === 0, connect.map((r) => r.url).join(", "));
    check("the fitter's page asked the portal nothing these checks don't stand in for", unanswered.length === 0, unanswered.join(", "));
    await context.unroute(`${url}api/**`);
    if (wide) await page.setViewportSize(wide);
    leaving.get(page)();
    await page.reload();
    await toList(page);
    await settle();
  }

  // 8h2. A fitter's hours written without a connection (ADR-0009 §3): on this device until the portal has them, so the page
  // closed meanwhile loses none. The page is closed as a phone closes it, with no word to it. Opened again they are sent by
  // themselves, on top of what the office changed since; another person on the phone never sees them; signing out asks, and
  // deletes them.
  {
    const org = "5a6b7c8d-9e0f-4a1b-8c2d-3e4f5a6b7c8d";
    const id = "6b7c8d9e-0f1a-4b2c-9d3e-4f5a6b7c8d9e";
    const today = await page.evaluate(() => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Copenhagen" }).format(new Date()));
    const month = today.slice(0, 7);
    // A day of the month that isn't today, for what the office changes.
    const other = today.endsWith("-01") ? `${month}-02` : `${month}-01`;
    let who = { id: "u1", displayName: "Test Montør" };
    let offline = false;
    let kept = null;
    let signedOut = 0;
    let expired = false;
    let signedIn = 0;
    const sent = [];
    const errors = [];
    const save = (body, by) => {
      const at = "2026-12-15T11:00:00.000Z";
      kept = {
        head: {
          kind: "timesheet",
          id,
          project: null,
          subject: "u1",
          title: "Test",
          version: (kept?.head.version ?? 0) + 1,
          state: "draft",
          createdAt: at,
          createdBy: "u1",
          updatedAt: at,
          updatedBy: by,
          approvedAt: null,
          approvedBy: null,
          approvedRole: null,
          approvedNote: null,
        },
        body,
      };
    };
    await context.route(`${url}api/**`, (route) => {
      if (offline) return route.abort("internetdisconnected");
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (path === "/api/auth/options")
        return route.fulfill({ json: { options: { challenge: "AAAA", rpId: "127.0.0.1", userVerification: "required" } } });
      if (path === "/api/auth/verify") {
        signedIn += 1;
        expired = false;
        return route.fulfill({ json: { ok: true } });
      }
      if (expired) return route.fulfill({ status: 401, json: { error: "unauthorized" } });
      const read = request.method() === "GET";
      if (path === "/api/session") {
        const organization = { id: org, name: "Testorg" };
        return route.fulfill({ json: { user: who, organization, role: "fitter", organizations: [{ ...organization, role: "fitter" }] } });
      }
      if (path === "/api/session/signout") {
        signedOut += 1;
        return route.fulfill({ json: { ok: true } });
      }
      if (path === "/api/my-work")
        return route.fulfill({ json: { work: [{ project: "017", projectName: "Testvej 1", from: "2026-01-01", to: null }] } });
      if (path === "/api/records-mark") return route.fulfill({ json: { ok: true } });
      if (path === "/api/records/timesheet" && read)
        return route.fulfill({ json: { records: kept && who.id === "u1" ? [kept.head] : [], names: {} } });
      if (path === `/api/records/timesheet/${id}` && read) return route.fulfill({ json: { ...kept, names: {} } });
      if (path.startsWith("/api/records/timesheet") && !read) {
        const draft = JSON.parse(request.postData() ?? "{}");
        sent.push(draft);
        save(draft.body, "u1");
        return route.fulfill({ status: kept.head.version === 1 ? 201 : 200, json: { record: kept.head, names: {} } });
      }
      return route.fulfill({ json: { records: [], names: {} } });
    });
    const phone = async () => {
      const pg = await context.newPage();
      pg.on("pageerror", (e) => errors.push(String(e)));
      await pg.setViewportSize({ width: 390, height: 844 });
      await pg.goto(url);
      await pg.locator(".day-card").waitFor({ timeout: 15_000 });
      return pg;
    };
    const field = (pg) => pg.getByRole("textbox", { name: "Timer på 017 Testvej 1" });
    const write = async (pg, hours) => {
      await field(pg).fill(hours);
      await field(pg).blur();
    };
    const bar = async (pg) => ((await pg.locator(".save-bar").count()) === 0 ? "" : flat(pg.locator(".save-bar")));
    const onDevice = (pg) =>
      pg.evaluate(
        () =>
          new Promise((resolve, reject) => {
            const open = indexedDB.open("omnie-hours", 1);
            open.onupgradeneeded = () => open.result.createObjectStore("unsent");
            open.onerror = () => reject(open.error);
            open.onsuccess = () => {
              const keys = open.result.transaction("unsent").objectStore("unsent").getAllKeys();
              keys.onsuccess = () => {
                open.result.close();
                resolve(keys.result.map(String));
              };
            };
          }),
      );
    const until = async (is) => {
      for (let i = 0; i < 100 && !(await is()); i++) await new Promise((r) => setTimeout(r, 100));
      return is();
    };
    const hoursOn = (date) => kept?.body.days.find((d) => d.date === date)?.lines[0]?.hours;

    let pg = await phone();
    offline = true;
    await write(pg, "6,5");
    await pg.getByRole("button", { name: "Gem", exact: true }).click();
    await pg.getByText("Gemt her. Sendes, når der er net.").waitFor({ timeout: 10_000 });
    check(
      "without a connection a fitter's hours are kept on the phone, under the organization, the person and the month",
      JSON.stringify(await onDevice(pg)) === JSON.stringify([`${org}/u1/${month}`]) && sent.length === 0,
      (await onDevice(pg)).join(", "),
    );
    await pg.close();
    offline = false;
    pg = await phone();
    check(
      "the page closed meanwhile, they are sent by themselves when it is opened again",
      (await until(() => hoursOn(today) === "6.5")) && sent.length === 1 && (await field(pg).inputValue()) === "6,5",
      `${sent.length} sent, ${hoursOn(today)}`,
    );
    check("and are then gone from the phone", await until(async () => (await onDevice(pg)).length === 0), (await onDevice(pg)).join(", "));

    // Written but not yet saved by Gem, and the office corrects another day before the phone is opened again.
    offline = true;
    await write(pg, "5");
    await until(async () => (await onDevice(pg)).length === 1);
    await pg.close();
    offline = false;
    save({ ...kept.body, days: [...kept.body.days, { date: other, lines: [{ project: "017", hours: "3", note: "" }] }] }, "u2");
    const before = sent.length;
    pg = await phone();
    await pg.getByText("Kontoret havde ændret måneden imens.", { exact: false }).waitFor({ timeout: 10_000 });
    check(
      "changed by the office meanwhile, that is said and nothing is sent over it",
      sent.length === before && hoursOn(other) === "3" && hoursOn(today) === "6.5" && (await field(pg).inputValue()) === "5",
      `${sent.length - before} sent, ${await field(pg).inputValue()}`,
    );
    await pg.getByRole("button", { name: "Gem", exact: true }).click();
    check(
      "saved then, both are there",
      (await until(() => hoursOn(today) === "5")) && hoursOn(other) === "3",
      `${hoursOn(today)}, ${hoursOn(other)}`,
    );
    await until(async () => (await onDevice(pg)).length === 0);

    // Another person signs in on the phone: they are shown nothing of it, and send nothing.
    offline = true;
    await write(pg, "4");
    await until(async () => (await onDevice(pg)).length === 1);
    await pg.close();
    offline = false;
    who = { id: "u3", displayName: "Test Montør To" };
    const quiet = sent.length;
    pg = await phone();
    await pg.waitForTimeout(1000);
    check(
      "another person on the same phone is shown none of them, sends none, and leaves them there",
      (await field(pg).inputValue()) === "" && sent.length === quiet && (await onDevice(pg)).length === 1,
      `${await field(pg).inputValue()} | ${sent.length - quiet} sent | ${(await onDevice(pg)).join(", ")}`,
    );
    await pg.close();

    // Signing out with hours not sent asks, and a yes deletes them from the phone. Held back from being sent, as by a portal that fails.
    who = { id: "u1", displayName: "Test Montør" };
    await context.route(`${url}api/records/timesheet/**`, (route) =>
      route.request().method() === "GET" ? route.fallback() : route.fulfill({ status: 503, json: { error: "unavailable" } }),
    );
    pg = await phone();
    await until(async () => (await bar(pg)) !== "");
    const leave = async (yes) => {
      await pg.getByRole("button", { name: "Menu" }).first().click();
      await pg.getByRole("menuitem", { name: "Log ud" }).click();
      const asks = pg.getByRole("alertdialog");
      await asks.waitFor({ timeout: 10_000 });
      const says = await flat(asks);
      await asks.getByRole("button", { name: yes ? "Log ud" : "Annullér" }).click();
      return says;
    };
    const says = await leave(false);
    await pg.waitForTimeout(300);
    check(
      "signing out with hours not sent asks first, and a no changes nothing",
      /timer, der ikke er sendt/.test(says) && signedOut === 0 && (await onDevice(pg)).length === 1,
      says,
    );
    const gone = pg.waitForEvent("framenavigated", { timeout: 10_000 });
    await leave(true);
    await gone;
    await pg.locator(".day-card").waitFor({ timeout: 15_000 });
    check(
      "a yes signs out and leaves none on the phone",
      signedOut === 1 && (await onDevice(pg)).length === 0,
      `${signedOut} | ${(await onDevice(pg)).join(", ")}`,
    );
    await context.unroute(`${url}api/records/timesheet/**`);

    // The session has run out under hours being written: the passkey is asked for over the page, and the save goes on. The portal
    // gives a page signed out none of the app's files, so all of it is there already. The browser's own passkey is stood in for.
    await pg.evaluate(() => {
      const bytes = new Uint8Array([1, 2, 3]).buffer;
      const response = { authenticatorData: bytes, clientDataJSON: bytes, signature: bytes, userHandle: null };
      const passkey = { id: "AQID", rawId: bytes, type: "public-key", response, getClientExtensionResults: () => ({}) };
      Object.defineProperty(navigator, "credentials", { value: { get: async () => passkey }, configurable: true });
      window.PublicKeyCredential ??= () => undefined;
    });
    // Ready a little after the page is.
    await pg.waitForTimeout(4000);
    const refusing = (route) => (expired ? route.fulfill({ status: 401, body: "" }) : route.continue());
    await context.route(`${url}assets/**`, refusing);
    expired = true;
    const had = sent.length;
    await write(pg, "2,5");
    await pg.getByRole("button", { name: "Gem", exact: true }).click();
    const again = pg.getByRole("alertdialog").filter({ hasText: "Du er blevet logget ud" });
    await again.waitFor({ timeout: 10_000 });
    check("a save when the session has run out asks for the passkey over the page", sent.length === had);
    await again.getByRole("button", { name: "Log ind" }).click();
    check(
      "signed in there, what was being saved is saved",
      (await until(() => sent.length === had + 1)) &&
        hoursOn(today) === "2.5" &&
        signedIn === 1 &&
        (await until(async () => (await again.count()) === 0)),
      `${sent.length - had} sent, ${hoursOn(today)}, ${signedIn} signed in`,
    );
    await context.unroute(`${url}assets/**`, refusing);
    await pg.close();
    check("no page errors from the fitter's phone", errors.length === 0, errors.slice(0, 3).join(" | "));
    await context.unroute(`${url}api/**`);
  }

  // 8i. What the office shares (ADR-0010 amendments 7 and 8), with the portal's store stood in for: this browser's own orders, phases,
  // revised budgets and closes are sent nowhere until they are offered and it is asked for; then they are the office's beside a colleague's, who is
  // named. A colleague's save in between is kept beside the person's. A role that only reads is offered nothing to change, and a
  // store that can't be reached is said, with no figure counted without it.
  {
    const org = "7c1e2f4a-0b3d-4e5f-8a9b-1c2d3e4f5a6b";
    const people = { u1: "Test Kontor", u2: "Line Brandt" };
    const store = new Map();
    const writes = [];
    const unanswered = [];
    const problemsAt = problems.length;
    let role = "finance";
    let down = false;
    const uuid = (n) => `0000000${n}-0000-4000-8000-000000000000`;
    const headOf = (kind, id, project, title, by, version = 1) => ({
      kind,
      id,
      project,
      subject: null,
      title,
      version,
      state: "draft",
      createdAt: "2026-12-10T09:00:00.000Z",
      createdBy: by,
      updatedAt: "2026-12-20T09:00:00.000Z",
      updatedBy: by,
      approvedAt: null,
      approvedBy: null,
      approvedRole: null,
      approvedNote: null,
    });
    const order = (n, description) => ({
      project: `plan:${testvej}`,
      id: uuid(n),
      description,
      amount: "1000",
      line: null,
      month: null,
    });
    store.set(uuid(1), {
      head: headOf("orders", uuid(1), testvej, `${testvej} Disponeret`, "u2"),
      body: { format: 1, orders: [order(8, "Stillads, bestilt af Line")] },
    });
    await context.route(`${url}api/**`, (route) => {
      const request = route.request();
      const where = new URL(request.url());
      const [, , area, kind, id] = where.pathname.split("/");
      if (where.pathname === "/api/session") {
        return route.fulfill({
          json: {
            user: { id: "u1", displayName: "Test Kontor" },
            organization: { id: org, name: "Testorg" },
            role,
            organizations: [{ id: org, name: "Testorg", role }],
          },
        });
      }
      const shared = area === "records" && ["orders", "phases", "month-close", "close-key", "cost-types", "budget-edits"].includes(kind);
      if (shared && down) return route.fulfill({ status: 503, json: { error: "unavailable" } });
      if (shared && request.method() === "GET") {
        if (!id) {
          const records = [...store.values()].filter((r) => r.head.kind === kind);
          return route.fulfill({
            json: { records: where.searchParams.has("after") ? records : records.map((r) => r.head), cut: false, names: people },
          });
        }
        const it = store.get(id);
        const shown = { version: it.head.version, at: it.head.updatedAt, by: it.head.updatedBy, byName: people[it.head.updatedBy] };
        return route.fulfill({ json: { head: it.head, shown, body: it.body, names: people } });
      }
      if (shared) {
        const draft = JSON.parse(request.postData() ?? "{}");
        writes.push({ method: request.method(), kind, project: draft.project });
        const there = id
          ? store.get(id)
          : [...store.values()].find((r) => r.head.kind === kind && r.head.project === draft.project && kind !== "month-close");
        if (id ? there.head.version !== draft.version : there) {
          return route.fulfill({ status: 409, json: { error: "version_conflict", record: there.head, names: people } });
        }
        const at = id ?? uuid(store.size + 1);
        const head = headOf(kind, at, draft.project, draft.title, "u1", id ? there.head.version + 1 : 1);
        store.set(at, { head, body: draft.body });
        return route.fulfill({ status: id ? 200 : 201, json: { record: head, names: people } });
      }
      // Whether anyone has written since the page read (lib/web/kept-records.ts): no one has.
      if (where.pathname === "/api/records-mark") return route.fulfill({ json: { ok: true } });
      if (where.pathname === "/api/quotes") return route.fulfill({ json: { quotes: [], cut: false, names: {} } });
      if (area === "records" && request.method() === "GET") return route.fulfill({ json: { records: [], names: {} } });
      if (where.pathname === "/api/passkeys") return route.fulfill({ json: { passkeys: [] } });
      if (where.pathname === `/api/organizations/${org}/connect-token`) return route.fulfill({ json: { connected: false, since: null } });
      if (where.pathname === "/api/crew-plan") {
        return route.fulfill({ json: { plan: { format: 1, people: [], assignments: [], away: [] }, revision: 0, at: null, byName: null } });
      }
      if (where.pathname === "/api/hours-cost")
        return route.fulfill({ json: { project: testvej, currency: null, hours: "0", cost: "0", unpriced: "0", months: [], people: [] } });
      if (where.pathname === "/api/office") return route.fulfill({ json: { people: [] } });
      unanswered.push(`${request.method()} ${where.pathname}`);
      return route.fulfill({ status: 404, json: { error: "not_found" } });
    });
    // What the page still asks the portal for (the quotes, after a save) is answered before it is left: WebKit calls a request
    // the reload cuts short a page error ("access control checks", main's CI on 2026-12-30).
    const again = async () => {
      await settle();
      leaving.get(page)();
      await page.reload();
      await toList(page);
      await settle();
    };
    // What this person's browser kept in the organization before the office shared it (theirs is /<organization>/<user>/, W3b).
    const mine = Object.values(JSON.parse(own["commitments.json"]).projects).flat();
    const revised = JSON.parse(own["budget-edits.json"]).edits;
    await plainPage(`
      const dir = await (await (await navigator.storage.getDirectory()).getDirectoryHandle("${org}")).getDirectoryHandle("u1");
      for (const [name, text] of Object.entries(${JSON.stringify(own)})) {
        const a = await (await dir.getFileHandle(name, { create: true })).createSyncAccessHandle();
        a.truncate(0); a.write(new TextEncoder().encode(text), { at: 0 }); a.flush(); a.close();
      }
    `);
    const keptOwn = () =>
      page.evaluate(async (o) => {
        const dir = await (await (await navigator.storage.getDirectory()).getDirectoryHandle(o)).getDirectoryHandle("u1");
        return (await (await dir.getFileHandle("commitments.json")).getFile()).text();
      }, org);
    await again();
    // Their Budgetarks, which are the organization's in this browser as well.
    await page.getByRole("button", { name: "Indstillinger" }).first().click();
    await page.getByRole("button", { name: "Budgetark", exact: true }).first().click();
    await add(
      page,
      good.map((g) => file(g.id)),
    );
    await settle();
    await toList(page);
    await page.getByText("3 projekter").first().waitFor({ timeout: 15_000 });
    const offer = page.locator(".own-kept");
    await offer.waitFor({ timeout: 15_000 }).catch(() => undefined);
    const offered = (await offer.count()) === 0 ? "" : await flat(offer);
    check(
      "what this browser kept of its own is offered to the office, and nothing of it is sent before that is asked for",
      mine.length > 0 &&
        offered.includes(`${mine.length} disponering`) &&
        revised.length > 0 &&
        offered.includes(revised.length === 1 ? "1 justeret budget" : `${revised.length} justerede budgetter`) &&
        offered.includes("Kontoret kan ikke se det.") &&
        writes.length === 0,
      `${offered} | ${JSON.stringify(writes)}`,
    );
    await offer.getByRole("button", { name: "Del med kontoret" }).click();
    await offer.waitFor({ state: "detached", timeout: 15_000 });
    await settle();
    const orders = () => store.get(uuid(1)).body.orders.map((o) => o.description);
    const allOrders = () =>
      [...store.values()].filter((r) => r.head.kind === "orders").flatMap((r) => r.body.orders.map((o) => o.description));
    check(
      "asked for, they are the office's beside a colleague's, each once",
      allOrders().includes("Stillads, bestilt af Line") && mine.every((o) => allOrders().filter((d) => d === o.description).length === 1),
      allOrders().join(", "),
    );
    check("and this browser's own files stand as they were", (await keptOwn()) === own["commitments.json"]);
    const edits = () => [...store.values()].filter((r) => r.head.kind === "budget-edits");
    const lines = (list) => JSON.stringify(list.map((e) => [e.line.number, e.line.name, e.amount, e.note, e.sheet, e.at]).sort());
    check(
      "the budgets revised here are the office's too, each line to the letter, with the time it was made",
      lines(edits().flatMap((r) => r.body.edits)) === lines(revised),
      lines(edits().flatMap((r) => r.body.edits)),
    );
    await toProject(page);
    // Line revises the same line while its editor is open here, and the page has read it again: said, and theirs stands.
    {
      const of = edits()[0];
      const at = of.head.id;
      const label = [of.body.edits[0].line.number, of.body.edits[0].line.name].filter(Boolean).join(" ");
      const adjust = page.getByRole("button", { name: `Justér budgettet for ${label}`, exact: true }).first();
      await adjust.click();
      const form = page.locator("form", { has: page.getByLabel("Revideret budget (kr.)") });
      await form.getByLabel("Revideret budget (kr.)").fill("123");
      const [first, ...rest] = of.body.edits;
      store.set(at, {
        head: { ...of.head, version: of.head.version + 1, updatedBy: "u2" },
        body: { ...of.body, edits: [{ ...first, amount: "777", at: "2026-12-20T09:30:00Z" }, ...rest] },
      });
      await form.getByRole("button", { name: "Gem", exact: true }).click();
      await page.getByText("En kollega har ændret det samme imens").first().waitFor({ timeout: 15_000 });
      check("a budget a colleague revised in between isn't written over, and is said", store.get(at).body.edits[0].amount === "777");
      await settle();
      await form.getByRole("button", { name: "Annullér", exact: true }).click();
      check(
        "and theirs is what the page then has, with who changed it",
        (await text(page)).includes("777") && /Sidst justeret .+ af Line Brandt/.test(await flat(page.locator(".edits-by").first())),
      );
      // Revised here, then by Line, and the page has read that as the window is come back to: Gem in an editor already open, and
      // Fortryd, both leave hers.
      const theirs = (amount, when) => {
        const now = store.get(at);
        const [one, ...others] = now.body.edits.toSorted((a) =>
          a.line.name === first.line.name && a.line.number === first.line.number ? -1 : 1,
        );
        store.set(at, {
          head: { ...now.head, version: now.head.version + 1, updatedBy: "u2" },
          body: { ...now.body, edits: [{ ...one, amount, at: when }, ...others] },
        });
      };
      const back = async () => {
        // As after an hour away (lib/kept.ts reads again no more often than its AGAIN).
        await page.evaluate(() => {
          const now = Date.now;
          Date.now = () => now() + 3_600_000;
          document.dispatchEvent(new Event("visibilitychange"));
          Date.now = now;
        });
        await settle();
      };
      await adjust.click();
      await form.getByLabel("Revideret budget (kr.)").fill("123");
      await form.getByRole("button", { name: "Gem", exact: true }).click();
      await form.waitFor({ state: "detached" });
      await adjust.click();
      await form.getByLabel("Revideret budget (kr.)").fill("124");
      theirs("778", "2026-12-20T09:40:00Z");
      await back();
      check("a colleague's budget is seen when the window is come back to", (await text(page)).includes("778"));
      await form.getByRole("button", { name: "Gem", exact: true }).click();
      await form.getByText("En kollega har ændret det samme imens").waitFor({ timeout: 15_000 });
      await form.getByRole("button", { name: "Annullér", exact: true }).click();
      await page.locator(".edit-status").first().getByRole("button", { name: "Fortryd", exact: true }).click();
      await page.locator(".edit-status").getByText("En kollega har ændret det samme imens").first().waitFor({ timeout: 15_000 });
      check("nor is one the page has read since, by an editor left open or by Fortryd", store.get(at).body.edits[0].amount === "778");
    }
    const shown = await flat(commitmentsPanel(page));
    check(
      "Disponeret has the colleague's order too, says it is shared, and who changed it",
      shown.includes("Stillads, bestilt af Line") && shown.includes("Delt med kontoret") && /af (Test Kontor|Line Brandt)/.test(shown),
      shown,
    );
    // Line adds one while the page is open; the person's goes beside it.
    const kept = store.get(uuid(1));
    store.set(uuid(1), {
      head: { ...kept.head, version: kept.head.version + 1, updatedBy: "u2" },
      body: { ...kept.body, orders: [...kept.body.orders, order(9, "Kran, bestilt af Line imens")] },
    });
    await addCommitment(page, "Glas, bestilt af mig", "2.000");
    await commitmentsPanel(page).locator(".commitment-form").waitFor({ state: "detached", timeout: 15_000 });
    check(
      "a colleague's save in between is kept beside the person's, in the store and on the page",
      orders().includes("Kran, bestilt af Line imens") &&
        orders().includes("Glas, bestilt af mig") &&
        (await flat(commitmentsPanel(page))).includes("Kran, bestilt af Line imens"),
      orders().join(", "),
    );
    role = "auditor";
    await again();
    check("a role that can't write them is offered nothing of this browser's own", (await offer.count()) === 0);
    await toProject(page);
    check(
      "and reads the orders with nothing to change",
      (await flat(commitmentsPanel(page))).includes("Glas, bestilt af mig") &&
        (await commitmentsPanel(page)
          .getByRole("button", { name: /Tilføj disponering|Redigér|Fjern/ })
          .count()) === 0,
    );
    await page
      .locator("main")
      .getByText("778", { exact: false })
      .first()
      .waitFor({ timeout: 15_000 })
      .catch(() => undefined);
    check(
      "and the budgets revised, with no Justér",
      (await text(page)).includes("778") && (await page.getByRole("button", { name: /^Justér budgettet for / }).count()) === 0,
    );
    // Everything the project's page asks for, before it is left: a reload would cut it short.
    await settle();
    role = "finance";
    down = true;
    await again();
    const banners = (await page.locator(".banner").allInnerTexts()).join(" | ");
    check(
      "where the office's can't be reached, the list says what is missing, and this browser's own isn't shown for it",
      banners.includes("Disponeringer, justerede budgetter, faser og månedsafslutninger mangler her"),
      banners,
    );
    check("and the page asked the portal nothing these checks don't stand in for", unanswered.length === 0, unanswered.join(", "));
    await settle();
    await context.unroute(`${url}api/**`);
    leaving.get(page)();
    await page.reload();
    await toList(page);
    await settle();
    // The 409 a colleague's save is answered with, and the 503 of the store that can't be reached, are this section's.
    const asked = (p) => /Failed to load resource: the server responded with a status of (409|503)\b/.test(p);
    const during = problems.splice(problemsAt);
    problems.push(...during.filter((p) => !asked(p)));
  }

  // 9. No page errors, nothing the CSP refused.
  // What the CSP refuses in the worker reaches these checks in WebKit (its console) and Chromium (its DevTools log, see watch),
  // not in Firefox, which refuses it but reports it nowhere Playwright hears (measured with Playwright 1.65.2, 2026-12-15). An
  // eval the worker doesn't catch is a page error in every engine; one it catches is reported by none. The worker is the same
  // code in every engine, so the check says which it covers.
  const browserViolations = await page.evaluate(() => window.__violations);
  check("no page errors", problems.length === 0, problems.slice(0, 3).join(" | "));
  check(
    ENGINE === "firefox"
      ? "no CSP violation on the page (the worker's: in Chromium's and WebKit's runs)"
      : "no CSP violation, on the page or in its worker",
    violations.length === 0 && browserViolations.length === 0,
    [...violations, ...browserViolations].slice(0, 3).join(" | "),
  );
  const worker = responses.find((r) => /\/assets\/worker-.*\.js$/.test(r.url));
  const wasm = responses.find((r) => /\.wasm$/.test(r.url));
  check(
    "the worker script is a file served by the preview, with the CSP",
    worker !== undefined && worker.headers["content-security-policy"] === WEB_CSP,
    worker?.url,
  );
  check(
    "the wasm is served as application/wasm, with the CSP",
    wasm !== undefined && wasm.headers["content-type"] === "application/wasm" && wasm.headers["content-security-policy"] === WEB_CSP,
    wasm?.headers["content-type"],
  );
  // This origin's own pages, data: URIs, and the blob: URLs of this origin (WebKit lists the files given to the input).
  const ours = (r) => r.url.startsWith(url) || r.url.startsWith("data:") || r.url.startsWith(`blob:${new URL(url).origin}/`);
  check("nothing but this origin was asked for", responses.every(ours), responses.find((r) => !ours(r))?.url);

  // 10. Settings that can't be read are reported, and left as they are, whichever way this browser keeps them: the plain
  // file, or every generation and the pointer.
  const torn = await plainPage(`
    const dir = await (await (await navigator.storage.getDirectory()).getDirectoryHandle("local")).getDirectoryHandle("local");
    out.written = [];
    for await (const name of dir.keys()) {
      // The pointer is left as it is: it is what names the generation that is torn, as a crash in a write would leave it.
      if (!name.startsWith("settings.json") || /\\.tmp-/.test(name) || name.endsWith(".ptr")) continue;
      const a = await (await dir.getFileHandle(name)).createSyncAccessHandle();
      a.truncate(0); a.write(new TextEncoder().encode("{ not json"), { at: 0 }); a.flush(); a.close();
      out.written.push(name);
    }
  `);
  check("the settings files were torn for the test", torn.error === undefined && torn.written.length >= 1, JSON.stringify(torn));
  const copiesBefore = await copiesOf();
  await settle();
  await page.reload();
  await page.getByRole("button", { name: "Datakilder" }).first().click();
  // The page before stays until Datakilder is ready, and it says this too (Indstillinger → Budgetark): Datakilder's own heading first.
  await page.getByRole("heading", { name: "Datakilder", level: 1 }).waitFor({ timeout: 15_000 });
  await page.getByText("Filer, der ikke kunne bruges").waitFor({ timeout: 15_000 });
  check("a settings file that can't be read is reported", (await text(page)).includes("settings.json"));
  await toSettings(page);
  await add(page, [file(good[0].id)]);
  await page.getByText("Indstillingerne, der er gemt i denne browser, kan ikke læses").waitFor({ timeout: 15_000 });
  const banner = await page.locator(".banner.critical", { hasText: "Indstillingerne" }).first().innerText();
  check(
    "adding is refused with a sentence, not an error code",
    !banner.includes("settings-unreadable") && banner.includes("Intet er ændret"),
    banner,
  );
  check("and nothing was copied while they can't be read", JSON.stringify(await copiesOf()) === JSON.stringify(copiesBefore));
  const kept = await page.evaluate(async (names) => {
    const dir = await (await (await navigator.storage.getDirectory()).getDirectoryHandle("local")).getDirectoryHandle("local");
    return Promise.all(names.map(async (n) => await (await (await dir.getFileHandle(n)).getFile()).text()));
  }, torn.written);
  check(
    "and the files are left exactly as they were, not emptied",
    kept.every((k) => k === "{ not json"),
    JSON.stringify(kept),
  );

  // The page's stylesheet failing once, on a poor connection: asked for again, and the app has its look without a reload.
  {
    const pg = await context.newPage();
    let failed = 0;
    await pg.route(/\/assets\/[^/]+\.css$/, (route) => (failed++ === 0 ? route.abort() : route.continue()));
    await pg.goto(url);
    const styled = await pg
      .waitForFunction(() => getComputedStyle(document.body).fontFamily.startsWith("Inter"), undefined, { timeout: 10_000 })
      .then(
        () => true,
        () => false,
      );
    check("a stylesheet that fails to load once is asked for again", styled && failed === 2, `${failed} asked`);
    await pg.close();
  }

  // A view's chunk that can't be loaded: said where the view goes, the shell alive, another place opens (e2e/chunk-failure.mjs).
  // It finds the view's file by reading the page's scripts, and Playwright has no body for one the browser had already (304):
  // with a route, every script is asked for whole.
  await context.route(`${url}assets/*.js`, (route) => route.continue().catch(() => {}));
  await chunkFailureChecks(context, url, check, { languageChunk: true });

  await context.close();
  await browser?.close();
  if (profile) rmSync(profile, { recursive: true, force: true });
  for (const line of results) console.log(line);
  const fails = results.filter((r) => r.startsWith("FAIL")).length;
  console.log(
    `${ENGINE}: ${results.filter((r) => r.startsWith("PASS")).length} pass, ${fails} fail, ${results.filter((r) => r.startsWith("SKIP")).length} skipped`,
  );
  process.exit(fails === 0 ? 0 : 1);
}

function manifestName(manifest, id) {
  return manifest.find((m) => m.id === id).file;
}
