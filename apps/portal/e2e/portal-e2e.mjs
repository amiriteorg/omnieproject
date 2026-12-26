// The portal in a real browser (ADR-0009 W3), `bun run portal:e2e`: builds the portal's files, creates a throw-away local D1, bootstraps an
// organization with the bootstrap script, starts `wrangler dev --local` over https with a self-signed certificate made here, and drives
// Chromium with a CDP virtual authenticator (WebAuthn domain): open the invitation, register a passkey, land on the app, reload (still signed
// in), sign out (the sign-in page), sign in with the passkey, add a passkey on a second device from Indstillinger and remove the first, sign out everywhere
// from the app (a second browser context, signed in with the added passkey, is signed out too).
// Also the security headers on the real files, and no Content-Security-Policy violation on any page.
//
// Chromium only: Playwright's WebKit and Firefox have no CDP, so no virtual authenticator (not run, not verified). Nothing leaves this machine:
// wrangler runs in local mode, the database is a temporary directory, the addresses are invented, nothing is deployed.
//
// Usage: node apps/portal/e2e/portal-e2e.mjs [--no-build]     (from the repository root; OMNIE_E2E_CHROME for another browser executable)
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const portal = fileURLToPath(new URL("..", import.meta.url));
const root = fileURLToPath(new URL("../../..", import.meta.url));
const CHROME = process.env.OMNIE_E2E_CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const WEB_CSP_FRAGMENTS = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "frame-ancestors 'none'",
  "upgrade-insecure-requests",
];

let failed = 0;
const check = (ok, name, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok || !detail ? "" : `: ${detail}`}`);
  if (!ok) failed++;
};

const freePort = () =>
  new Promise((resolve, reject) => {
    const server = createServer();
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
    server.on("error", reject);
  });

const dir = mkdtempSync(join(tmpdir(), "omnie-portal-e2e-"));
let wrangler;
const cleanup = () => {
  if (wrangler && !wrangler.killed) wrangler.kill("SIGTERM");
  rmSync(dir, { recursive: true, force: true });
};
process.on("exit", cleanup);
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => process.exit(130));

try {
  if (!process.argv.includes("--no-build")) {
    console.log("building the portal's files (bun run portal:build)");
    const built = spawnSync("bun", ["run", "portal:build"], {
      cwd: root,
      stdio: "inherit",
      env: { ...process.env, PATH: `${join(homedir(), ".cargo", "bin")}:${process.env.PATH}` },
    });
    if (built.status !== 0) throw new Error("portal:build failed");
  }

  const port = await freePort();
  const origin = `https://localhost:${port}`;
  const state = join(dir, "state");
  mkdirSync(state);
  // A self-signed certificate for localhost, made here: the browser is told to accept it (ignoreHTTPSErrors); nothing else ever does.
  const key = join(dir, "key.pem");
  const cert = join(dir, "cert.pem");
  const made = spawnSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "ec",
      "-pkeyopt",
      "ec_paramgen_curve:P-256",
      "-nodes",
      "-days",
      "2",
      "-subj",
      "/CN=localhost",
      "-addext",
      "subjectAltName=DNS:localhost",
      "-keyout",
      key,
      "-out",
      cert,
    ],
    { encoding: "utf8" },
  );
  if (made.status !== 0) throw new Error(`openssl failed: ${made.stderr}`);

  // The first organization and its administrator's one-time invitation, by the bootstrap script, into this run's local database.
  const boot = spawnSync(
    "bun",
    [
      "apps/portal/scripts/bootstrap.ts",
      "--org",
      "Testfirma ApS",
      "--email",
      "admin@testfirma.test",
      "--origin",
      origin,
      "--persist-to",
      state,
    ],
    { cwd: root, encoding: "utf8" },
  );
  if (boot.status !== 0) throw new Error(`bootstrap failed: ${boot.stderr}`);
  const link = boot.stdout.split("\n").find((l) => l.startsWith(`${origin}/invite#`));
  check(Boolean(link), "the bootstrap script prints a one-time invitation link", boot.stdout);
  if (!link) throw new Error("no link");

  // wrangler dev, local mode, https. Its own state, logs and config stay in the temporary directory.
  const logs = [];
  wrangler = spawn(
    "bunx",
    [
      "--no-install",
      "wrangler",
      "dev",
      "e2e/worker.ts",
      "--local",
      "--local-protocol",
      "https",
      "--https-key-path",
      key,
      "--https-cert-path",
      cert,
      "--port",
      String(port),
      "--persist-to",
      state,
      "--var",
      `PORTAL_ORIGIN:${origin}`,
      "--show-interactive-dev-session=false",
    ],
    {
      cwd: portal,
      env: {
        ...process.env,
        WRANGLER_SEND_METRICS: "false",
        WRANGLER_LOG_PATH: join(dir, "logs"),
        XDG_CONFIG_HOME: join(dir, "config"),
        CI: "1",
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  for (const stream of [wrangler.stdout, wrangler.stderr]) stream.on("data", (chunk) => logs.push(String(chunk)));
  const ready = Date.now();
  for (;;) {
    if (logs.join("").includes("Ready on")) break;
    if (wrangler.exitCode !== null) throw new Error(`wrangler exited:\n${logs.join("")}`);
    if (Date.now() - ready > 90_000) throw new Error(`wrangler didn't start:\n${logs.join("")}`);
    await new Promise((r) => setTimeout(r, 250));
  }

  const browser = await chromium.launch({ executablePath: CHROME, headless: true });
  const violations = [];
  const SCROLL_LOCK = /^\s*\.with-scroll-bars-hidden \{\s*overflow: hidden !important;/;
  /** The scroll lock's hash, once a dialog has been open. */
  let scrollLock = null;
  const watch = (page, label) => {
    page.on("console", (m) => {
      if (/content security policy|refused to (load|execute|connect)/i.test(m.text())) violations.push(`${label}: ${m.text()}`);
    });
    page.on("pageerror", (e) => violations.push(`${label}: page error ${e.message}`));
  };
  const AUTHENTICATOR = {
    protocol: "ctap2",
    transport: "internal",
    hasResidentKey: true,
    hasUserVerification: true,
    isUserVerified: true,
    automaticPresenceSimulation: true,
  };
  const newContext = async (more = {}) => {
    const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 800 }, ...more });
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send("WebAuthn.enable");
    const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", { options: AUTHENTICATOR });
    return { context, page, cdp, authenticatorId };
  };
  const session = (page) =>
    page.evaluate(async () => {
      const r = await fetch("/api/session", { credentials: "same-origin" });
      return { status: r.status, body: await r.text() };
    });
  const appLoaded = async (page) => {
    await page.waitForSelector("#root *", { timeout: 20_000 });
    return (await page.title()) === "Omnie Project";
  };

  // 1. No session: the sign-in page, under the CSP, and not the app.
  const one = await newContext();
  watch(one.page, "first");
  const first = await one.page.goto(`${origin}/`);
  check(
    first.status() === 200 && (await one.page.title()).startsWith("Log ind"),
    "with no session, the app's address gives the sign-in page",
  );
  check(
    (await one.page.locator("#signin-button").count()) === 1 && (await one.page.locator("#root").count()) === 0,
    "the sign-in page has its button and none of the app",
  );
  const theme = await one.page.request.get(`${origin}/theme.js`);
  check(
    theme.status() === 401 && !(await theme.text()).includes("localStorage"),
    "an app file is not served without a session",
    String(theme.status()),
  );
  check((await one.page.request.get(`${origin}/api/session`)).status() === 401, "GET /api/session without a session is 401");

  // 2. The invitation: a name, a passkey (the virtual authenticator), and the app.
  await one.page.goto(link);
  check(one.page.url() === `${origin}/invite`, "the invitation page takes the token out of the address bar", one.page.url());
  await one.page.fill("#display-name", "Anna Admin");
  await one.page.click("#register-button");
  await one.page.waitForURL(`${origin}/`, { timeout: 20_000 });
  check(await appLoaded(one.page), "registering a passkey lands on the app");
  const creds = await one.cdp.send("WebAuthn.getCredentials", { authenticatorId: one.authenticatorId });
  check(creds.credentials.length === 1 && creds.credentials[0].isResidentCredential, "the passkey is a discoverable credential");

  const info = await session(one.page);
  const parsed = JSON.parse(info.body);
  check(
    info.status === 200 &&
      parsed.user.displayName === "Anna Admin" &&
      parsed.organization.name === "Testfirma ApS" &&
      parsed.role === "organization-admin",
    "GET /api/session names the person, the organization and the role",
    info.body,
  );
  const cookies = (await one.context.cookies()).filter((c) => c.name === "__Host-omnie_session");
  const cookie = cookies[0];
  check(
    cookies.length === 1 &&
      cookie.httpOnly &&
      cookie.secure &&
      cookie.sameSite === "Lax" &&
      cookie.path === "/" &&
      cookie.value.length === 43,
    "the session cookie is __Host-omnie_session: HttpOnly, Secure, SameSite=Lax, Path=/",
    JSON.stringify(cookie && { ...cookie, value: "…" }),
  );
  check(
    !info.body.includes(cookie?.value ?? "?") && !(await one.page.evaluate(() => document.cookie)).includes("omnie_session"),
    "the session ID is in neither /api/session nor document.cookie",
  );

  // 3. Reload: still signed in.
  await one.page.reload();
  check(await appLoaded(one.page), "a reload keeps the person signed in");

  // 4. Security headers on real files: the page, a hashed asset, the .wasm, the sign-in page.
  const html = await one.page.request.get(`${origin}/`);
  const js = (await html.text()).match(/\/assets\/[^"']+\.js/)?.[0];
  // The module loads when a file is first read, not on the first screen, so its name comes from the built files.
  const wasmFile = readdirSync(join(portal, ".assets", "assets")).find((f) => f.endsWith(".wasm"));
  const wasm = wasmFile ? await one.page.request.get(`${origin}/assets/${wasmFile}`) : null;
  const headerOk = (r) => {
    const h = r.headers();
    return (
      WEB_CSP_FRAGMENTS.every((f) => (h["content-security-policy"] ?? "").includes(f)) &&
      h["strict-transport-security"] === "max-age=31536000; includeSubDomains" &&
      h["referrer-policy"] === "no-referrer" &&
      h["x-content-type-options"] === "nosniff" &&
      !Object.keys(h).some((k) => k.startsWith("access-control-"))
    );
  };
  check(
    headerOk(html) && html.headers()["cache-control"] === "no-store",
    "the app's page: CSP, HSTS, Referrer-Policy, nosniff, no-store",
    JSON.stringify(html.headers()),
  );
  if (js) {
    const r = await one.page.request.get(`${origin}${js}`);
    check(
      headerOk(r) && r.headers()["cache-control"] === "public, max-age=31536000, immutable",
      "a hashed asset: the same headers, immutable for a year",
      JSON.stringify(r.headers()),
    );
  } else check(false, "the app's page names a hashed asset");
  check(
    Boolean(wasm) && headerOk(wasm) && wasm.headers()["content-type"] === "application/wasm",
    "the .wasm file is application/wasm with the same headers",
    wasm ? JSON.stringify(wasm.headers()) : "no .wasm in the build",
  );
  const signinPage = await (await browser.newContext({ ignoreHTTPSErrors: true })).request.get(`${origin}/_portal/signin.html`);
  check(
    headerOk(signinPage) && signinPage.headers()["cache-control"] === "no-store",
    "the sign-in page's own file: the same headers, no-store",
  );

  // 5. Sign out: the sign-in page. (The web app has no "Log ud" yet; it is called the way the app's own button will.)
  const out = await one.page.evaluate(
    async () => (await fetch("/api/session/signout", { method: "POST", credentials: "same-origin" })).status,
  );
  check(out === 200, "POST /api/session/signout answers 200");
  await one.page.goto(`${origin}/`);
  check(
    (await one.page.title()).startsWith("Log ind") && (await one.page.locator("#signin-button").count()) === 1,
    "after signing out, the sign-in page",
  );
  check((await one.context.cookies()).filter((c) => c.name === "__Host-omnie_session").length === 0, "the cookie is gone");

  // 6. Sign in with the passkey.
  await one.page.evaluate(() => {
    location.hash = "#/tidslinje";
  });
  await one.page.click("#signin-button");
  await one.page.waitForSelector("#root", { state: "attached", timeout: 20_000 }); // the sign-in page is at "/" too, so the URL says nothing
  check(await appLoaded(one.page), "signing in with the passkey lands on the app");
  check((await one.page.evaluate(() => location.hash)) === "#/tidslinje", "…and on the place the link opened signed out named");
  const afterSignIn = (await one.context.cookies()).find((c) => c.name === "__Host-omnie_session");
  check(Boolean(afterSignIn) && afterSignIn.value !== cookie.value, "a new session ID was issued at sign-in");

  // 6a. Regneark (ADR-0012 step 2): a workbook is kept in this browser alone, for this person alone, and nothing of it is sent.
  {
    const sent = [];
    const listen = (r) => (r.method() === "GET" ? undefined : sent.push(`${r.method()} ${new URL(r.url()).pathname}`));
    one.page.on("request", listen);
    await one.page.evaluate(() => {
      location.hash = "#/regneark";
    });
    await one.page.getByRole("button", { name: /^(Nyt regneark|New workbook)$/ }).click();
    const sheet = one.page.locator("#workbook-sheet");
    await sheet.waitFor({ timeout: 15_000 });
    await sheet.focus();
    await one.page.keyboard.type("Opdigtet vare");
    await one.page.keyboard.press("Enter");
    await one.page.waitForTimeout(600);
    // Another person's, as if they used this browser too.
    await one.page.evaluate(
      () =>
        new Promise((done, failed) => {
          const open = indexedDB.open("omnie-workbooks");
          open.onerror = () => failed(open.error);
          open.onsuccess = () => {
            const t = open.result.transaction("list", "readwrite");
            const row = { owner: "org/other", id: "x", name: "En andens.xlsx", openedAt: "2026-12-22T00:00:00Z", changedAt: null };
            t.objectStore("list").put({ ...row, sheets: 1, formulas: 0, same: 0 }, "org/other/x");
            t.oncomplete = () => done(open.result.close());
          };
        }),
    );
    await one.page.reload();
    const again = one.page.getByRole("button", { name: /^(Nyt regneark|New workbook)\.xlsx$/ });
    await again.waitFor({ timeout: 20_000 });
    check((await one.page.getByText("En andens.xlsx").count()) === 0, "another person's workbook in this browser isn't listed");
    await again.click();
    await sheet.waitFor({ timeout: 15_000 });
    check((await sheet.textContent()).includes("Opdigtet vare"), "a workbook, and what was typed in it, is there after a reload");
    one.page.off("request", listen);
    check(sent.length === 0, `nothing of a workbook is sent anywhere (${sent.join(", ") || "only reads"})`);
  }

  // 6a2. A workbook the office shares (ADR-0012 step 3): four people, each in a browser of their own, against the organization's own store.
  {
    const orgId = parsed.organization.id;
    const joins = async (name, role) => {
      const invited = await one.page.evaluate(
        async ([org, email, role]) => {
          const r = await fetch(`/api/organizations/${org}/invitations`, {
            method: "POST",
            credentials: "same-origin",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ email, role }),
          });
          return r.json();
        },
        [orgId, `${name.split(" ")[0].toLowerCase()}@testfirma.test`, role],
      );
      const it = await newContext({ locale: "da-DK" });
      watch(it.page, name);
      await it.page.goto(invited.link);
      await it.page.fill("#display-name", name);
      await it.page.click("#register-button");
      await it.page.waitForURL(`${origin}/`, { timeout: 20_000 });
      await appLoaded(it.page);
      return it.page;
    };
    const to = async (pg) => {
      await pg.evaluate(() => {
        location.hash = "#/regneark";
      });
      await pg.getByRole("heading", { level: 1, name: /^(Regneark|Workbooks)$/ }).waitFor({ timeout: 20_000 });
    };
    const button = (pg, name) => pg.getByRole("button", { name, exact: true });
    const dialog = (pg) => pg.getByRole("alertdialog");
    const bar = (pg) => pg.getByLabel("Cellens indhold", { exact: true });
    const go = async (pg, at) => {
      await pg.getByLabel("Celle, eller et ord at finde").fill(at);
      await pg.getByLabel("Celle, eller et ord at finde").press("Enter");
    };
    const write = async (pg, at, what) => {
      await go(pg, at);
      await bar(pg).fill(what);
      await bar(pg).press("Enter");
    };
    const holds = async (pg, at) => {
      await go(pg, at);
      return bar(pg).inputValue();
    };
    const head = async (pg) => ((await pg.locator(".view-head").textContent()) ?? "").replace(/\s+/g, " ");
    const at = (pg, version) =>
      pg
        .waitForFunction((v) => document.querySelector(".view-head")?.textContent?.includes(`Version ${v}, `), version, { timeout: 15_000 })
        .then(
          () => true,
          () => false,
        );
    const name = "Nyt regneark.xlsx";

    const sofie = await joins("Sofie Salg", "sales");
    const per = await joins("Per Projektleder", "project-manager");
    const fie = await joins("Fie Fitter", "fitter");

    await to(sofie);
    await to(per);
    await button(sofie, "Nyt regneark").click();
    await sofie.locator("#workbook-sheet").waitFor({ timeout: 15_000 });
    await write(sofie, "A1", "Opdigtet vare");
    await write(sofie, "B1", "100");
    await write(sofie, "B2", "=B1*2");
    await button(sofie, "Del").click();
    // Radix's scroll lock adds a <style>, which the policy refuses and the stylesheet's own rules stand in for (web-checks.mjs
    // 8c). That one alone is let pass below, known by the hash the refusal names; anything else refused is a failure.
    await dialog(sofie).waitFor();
    const locks = await sofie.evaluate(() => [...document.querySelectorAll("style")].map((e) => e.textContent ?? ""));
    check(
      locks.length === 1 && SCROLL_LOCK.test(locks[0]),
      "an open dialog adds its scroll lock's <style> and no other",
      locks.join(" | "),
    );
    scrollLock = `'sha256-${createHash("sha256")
      .update(locks[0] ?? "")
      .digest("base64")}'`;
    await dialog(sofie).getByRole("button", { name: "Del", exact: true }).click();
    check(await at(sofie, 1), "sharing a workbook keeps it with the organization", await head(sofie));

    await per.reload();
    await button(per, name).click();
    await per.locator("#workbook-sheet").waitFor({ timeout: 15_000 });
    check(
      (await holds(per, "A1")) === "Opdigtet vare" && (await holds(per, "B2")) === "=B1*2",
      "a colleague opens it with what is typed and worked out in it",
    );

    // Each in a cell of their own: the two are put together.
    await write(sofie, "C1", "fra Sofie");
    await button(sofie, "Gem").click();
    check(await at(sofie, 2), "Gem saves it as the next version", await head(sofie));
    await write(per, "D1", "fra Per");
    await button(per, "Gem").click();
    check(await at(per, 3), "a colleague who saved from the version before saves too", await head(per));
    check(
      (await per.getByText("Gemt sammen med det, Sofie Salg har gemt imens.").count()) === 1 &&
        (await holds(per, "C1")) === "fra Sofie" &&
        (await holds(per, "D1")) === "fra Per",
      "with what both wrote, and says whose",
    );
    // Back at the page, Sofie is told, and shown it.
    await sofie.evaluate(() => window.dispatchEvent(new Event("focus")));
    await button(sofie, "Vis den").click({ timeout: 10_000 });
    check(
      (await at(sofie, 3)) && (await holds(sofie, "D1")) === "fra Per",
      "one who comes back is told of the newer version, and shown it",
    );

    // Both in the same cell: the person chooses, and nothing is written over unseen.
    await write(sofie, "B1", "150");
    await button(sofie, "Gem").click();
    await at(sofie, 4);
    await write(per, "B1", "120");
    await write(per, "A5", "også fra Per");
    await button(per, "Gem").click();
    await dialog(per).waitFor({ timeout: 10_000 });
    const asked = (await dialog(per).textContent()) ?? "";
    check(
      /I har begge rettet en celle/.test(asked) && /120/.test(asked) && /150/.test(asked),
      "the same cell changed by both is asked about",
      asked,
    );
    if (process.env.OMNIE_E2E_PICTURES) await per.screenshot({ path: `${process.env.OMNIE_E2E_PICTURES}/clash.png` });
    await dialog(per)
      .getByRole("button", { name: /^Sofie Salg:/ })
      .click();
    await dialog(per).getByRole("button", { name: "Gem", exact: true }).click();
    check(
      (await at(per, 5)) && (await holds(per, "B1")) === "150" && (await holds(per, "A5")) === "også fra Per",
      "the one chosen stands, and everything else is kept",
      await head(per),
    );

    // A fitter: none of it from the server, and Regneark's own address gives their own page.
    await fie.evaluate(() => {
      location.hash = "#/regneark";
    });
    await fie.reload();
    await appLoaded(fie);
    const refused = await fie.evaluate(async () => (await fetch("/api/workbooks", { credentials: "same-origin" })).status);
    check(refused === 403 && (await fie.getByText(/regneark/i).count()) === 0, "a fitter is refused, and sees none of it", String(refused));

    // An administrator: the name, and deleting it with a reason. Not what is in it.
    await one.page.reload();
    await to(one.page);
    await one.page.getByText(name).first().waitFor({ timeout: 20_000 });
    const erase = one.page.getByRole("button", { name: `Slet ${name} for alle` });
    await erase.waitFor({ timeout: 10_000 });
    const [workbook] = await one.page.evaluate(
      async () => (await (await fetch("/api/workbooks", { credentials: "same-origin" })).json()).workbooks,
    );
    const opened = await one.page.evaluate(
      async (id) => (await fetch(`/api/workbooks/${id}`, { credentials: "same-origin" })).status,
      workbook.id,
    );
    check(opened === 403, "an administrator can't open it", String(opened));
    await write(sofie, "A6", "ikke gemt");
    await erase.click();
    await dialog(one.page).getByRole("button", { name: "Slet for alle" }).click();
    check(/Skriv hvorfor/.test((await dialog(one.page).textContent()) ?? ""), "deleting asks why");
    await dialog(one.page).getByLabel("Hvorfor?").fill("Opdigtet grund");
    if (process.env.OMNIE_E2E_PICTURES) await one.page.screenshot({ path: `${process.env.OMNIE_E2E_PICTURES}/erase.png` });
    await dialog(one.page).getByRole("button", { name: "Slet for alle" }).click();
    await dialog(one.page).waitFor({ state: "detached", timeout: 10_000 });
    await erase.waitFor({ state: "detached", timeout: 10_000 });
    check(
      (await one.page.locator("details", { hasText: "Opdigtet grund" }).count()) === 1,
      "deleted for everyone, with who, when and why left",
    );
    // Sofie had it open with something unsaved: that isn't lost.
    await button(sofie, "Gem").click();
    await sofie.getByText("Den er slettet for alle.").waitFor({ timeout: 10_000 });
    check(
      (await holds(sofie, "A6")) === "ikke gemt" && (await button(sofie, "Del").count()) === 1,
      "one who had it open keeps their own in their browser, and is told",
    );
    for (const pg of [sofie, per, fie]) await pg.context().close();
  }

  // 6b. Another passkey, from the app's Indstillinger (the sign-in above is recent, as the portal wants). The browser here is English.
  await one.page
    .getByRole("button", { name: /^(Indstillinger|Settings)$/ })
    .first()
    .click();
  await one.page
    .getByRole("button", { name: /^(Generelt|General)$/ })
    .first()
    .click();
  const addButton = one.page.getByRole("button", { name: /^(Tilføj adgangsnøgle|Add a passkey)$/ });
  const status = one.page.locator(".portal-account [role=status]").first();
  const saysNext = async (pattern) => {
    await one.page.waitForFunction(
      ([selector, source]) => new RegExp(source).test(document.querySelector(selector)?.textContent ?? ""),
      [".portal-account [role=status]", pattern.source],
      { timeout: 15_000 },
    );
    return (await status.textContent()) ?? "";
  };
  await addButton.click();
  const refusedText = await saysNext(/allerede en adgangsnøgle|already has a passkey/);
  const stillOne = await one.cdp.send("WebAuthn.getCredentials", { authenticatorId: one.authenticatorId });
  check(
    stillOne.credentials.length === 1,
    "adding a passkey on the device that holds one already is refused by the device, and said in words",
    refusedText,
  );
  // A second device: this browser's authenticator is swapped for a new one, as a phone or a security key would be offered.
  await one.cdp.send("WebAuthn.removeVirtualAuthenticator", { authenticatorId: one.authenticatorId });
  one.authenticatorId = (await one.cdp.send("WebAuthn.addVirtualAuthenticator", { options: AUTHENTICATOR })).authenticatorId;
  const beforeAdding = (await one.context.cookies()).find((c) => c.name === "__Host-omnie_session");
  await addButton.click();
  const addedText = await saysNext(/er tilføjet|is added/);
  const added = await one.cdp.send("WebAuthn.getCredentials", { authenticatorId: one.authenticatorId });
  const afterAdding = (await one.context.cookies()).find((c) => c.name === "__Host-omnie_session");
  check(
    added.credentials.length === 1 && added.credentials[0].isResidentCredential,
    "Indstillinger adds a passkey on a second device, and says so",
    addedText,
  );
  check(
    Boolean(afterAdding) && afterAdding.value !== beforeAdding?.value && (await session(one.page)).status === 200,
    "adding a passkey gives the session a new ID, and the person stays signed in",
  );
  // 6c. The list shows both; the first passkey (the old device's) is removed, and the person stays signed in here with the new one.
  const rows = one.page.locator(".portal-account .passkey");
  await rows.nth(1).waitFor({ timeout: 15_000 });
  check((await rows.count()) === 2, "Indstillinger lists both passkeys");
  // What the office shares isn't on this computer, and the page doesn't say it is.
  const about = (await one.page.locator("main").innerText()).replace(/\s+/g, " ");
  check(
    /gemmes på Omnies server i EU|is kept on Omnie's server in the EU/.test(about) &&
      /Delt med kontoret: sendes aldrig|Shared with the office: never sent/.test(about) &&
      !/Bliver på denne computer|Stays on this computer|connect\.json/.test(about),
    "signed in, Om Omnie says the office's records are on Omnie's server",
  );
  const removeAnswer = one.page.waitForResponse((r) => r.request().method() === "DELETE" && r.url().includes("/api/passkeys/"));
  one.page.once("dialog", (dialog) => dialog.accept());
  await one.page.getByRole("button", { name: /^(Fjern adgangsnøgle 1|Remove passkey 1),/ }).click();
  check((await removeAnswer).status() === 200, "removing the old device's passkey asks first, then DELETE answers 200");
  const removedText = await saysNext(/er fjernet|is removed/);
  // The list is read again after the answer is said: what is checked is the list once the removed row has gone.
  await rows
    .nth(1)
    .waitFor({ state: "detached", timeout: 15_000 })
    .catch(() => undefined);
  check(
    (await rows.count()) === 1 &&
      (await session(one.page)).status === 200 &&
      (await one.page.getByRole("button", { name: /^(Fjern adgangsnøgle|Remove passkey)/ }).count()) === 0,
    "one passkey is left, it has no remove button, and the person stays signed in",
    removedText,
  );

  // 7. A second browser (its own context and authenticator, given the passkey just added): it signs in with it, and the app's
  // "Log ud på alle enheder" ends both.
  const two = await newContext();
  watch(two.page, "second");
  // The passkey as it is now (its signature counter has moved on with the sign-ins), given to the second browser's authenticator.
  const current = await one.cdp.send("WebAuthn.getCredentials", { authenticatorId: one.authenticatorId });
  for (const c of current.credentials)
    await two.cdp.send("WebAuthn.addCredential", { authenticatorId: two.authenticatorId, credential: c });
  await two.page.goto(`${origin}/`);
  await two.page.click("#signin-button");
  await two.page.waitForSelector("#root", { state: "attached", timeout: 20_000 }).catch(async () => {
    throw new Error(`the second browser did not get in: ${await two.page.textContent("#message").catch(() => "(no message)")}`);
  });
  check(await appLoaded(two.page), "the added passkey signs in on a second browser");
  check((await session(one.page)).status === 200 && (await session(two.page)).status === 200, "both browsers are signed in");
  const everywhereAnswer = one.page.waitForResponse((r) => r.url() === `${origin}/api/session/signout-everywhere`);
  one.page.once("dialog", (dialog) => dialog.accept());
  await one.page.getByRole("button", { name: /^(Log ud på alle enheder|Sign out on all devices)$/ }).click();
  check(
    (await everywhereAnswer).status() === 200,
    "Log ud på alle enheder asks first, then POST /api/session/signout-everywhere answers 200",
  );
  await one.page.waitForSelector("#signin-button", { timeout: 15_000 });
  check((await one.page.title()).startsWith("Log ind"), "and the browser it was pressed in shows the sign-in page");
  check((await session(two.page)).status === 401 && (await session(one.page)).status === 401, "sign out everywhere ended both sessions");
  await two.page.goto(`${origin}/`);
  check((await two.page.title()).startsWith("Log ind"), "the second browser shows the sign-in page");

  // 8. The invitation is single-use: the link the first browser used says so.
  const three = await newContext();
  watch(three.page, "third");
  await three.page.goto(link);
  await three.page.fill("#display-name", "Mallory");
  await three.page.click("#register-button");
  await three.page.waitForSelector("#message:not([hidden])", { timeout: 10_000 });
  check(
    /kan ikke bruges|can't be used/.test(await three.page.textContent("#message")) && three.page.url() === `${origin}/invite`,
    "using the invitation link again is refused, in words",
  );

  // 9. Microsoft on the pages (W4b). The Worker here has no Microsoft registration: the sign-in page doesn't offer it. The page's
  // Microsoft paths are then driven with the Worker's answers stood in for (Playwright routes; nothing reaches Microsoft): the
  // button, the way to Microsoft's address, the outcomes said in words, the link offer and the invitation's switch to Microsoft.
  const plain = await browser.newContext({ ignoreHTTPSErrors: true });
  const plainPage = await plain.newPage();
  watch(plainPage, "plain");
  // The page's own question to the Worker, and what it did with the answer (not a fixed wait: the button starts hidden).
  const asked = plainPage.waitForResponse((r) => r.url().endsWith("/api/auth/methods"));
  await plainPage.goto(`${origin}/`);
  const methods = await (await asked).json();
  await plainPage.evaluate(() => new Promise((r) => requestAnimationFrame(() => r(null))));
  check(
    methods.microsoft === false && (await plainPage.locator("#microsoft-button").isHidden()),
    "without a Microsoft registration, the sign-in page offers passkeys only",
  );
  await plain.close();

  const MS = "https://login.microsoftonline.com/organizations/oauth2/v2.0/authorize?client_id=x";
  // In Danish, the page's default language (the browser here is English otherwise).
  const stood = await browser.newContext({ ignoreHTTPSErrors: true, locale: "da-DK" });
  const ms = await stood.newPage();
  watch(ms, "microsoft");
  const reply =
    (body, status = 200) =>
    (route) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
  await ms.route("**/api/auth/methods", reply({ passkey: true, microsoft: true }));
  await ms.route("**/api/auth/microsoft/start", reply({ url: MS }));
  await ms.route("https://login.microsoftonline.com/**", (route) =>
    route.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><title>Stand-in Microsoft</title>" }),
  );
  await ms.goto(`${origin}/?signin=failed`);
  await ms.waitForSelector("#microsoft-button:not([hidden])", { timeout: 10_000 });
  check(
    /Microsoft/.test(await ms.textContent("#message")) && !ms.url().includes("signin="),
    "a failed Microsoft sign-in is said in words, and the outcome leaves the address",
  );
  // An address that only looks like Microsoft's is never gone to.
  await ms.route("**/api/auth/microsoft/start", reply({ url: "https://login.microsoftonline.com.evil.test/x" }));
  await ms.click("#microsoft-button");
  await ms.waitForFunction(() => /Noget gik galt/.test(document.getElementById("message")?.textContent ?? ""), null, { timeout: 10_000 });
  check(ms.url() === `${origin}/`, "an address that isn't Microsoft's own login is never gone to", ms.url());
  await ms.unroute("**/api/auth/microsoft/start");
  await ms.route("**/api/auth/microsoft/start", reply({ url: MS }));
  await ms.click("#microsoft-button");
  await ms.waitForURL(/login\.microsoftonline\.com/, { timeout: 10_000 });
  check(ms.url() === MS, "Log ind med Microsoft goes to the address the Worker answered");
  await ms.goto(`${origin}/?link=failed`);
  await ms.waitForSelector("#message:not([hidden])", { timeout: 10_000 });
  check(/ikke forbundet/.test(await ms.textContent("#message")), "a failed link is said in words");

  // A person who must link first: their organizations, each with its button; a link that needs a fresh passkey sign-in says so.
  await ms.route(
    "**/api/session",
    reply({ user: { id: "u", displayName: "A" }, organization: null, linkRequired: [{ id: "o", name: "Alpha Byg" }] }),
  );
  await ms.route("**/api/auth/microsoft/link/start", reply({ error: "reauthentication_required" }, 403));
  await ms.goto(`${origin}/`);
  await ms.waitForSelector("#link:not([hidden])", { timeout: 10_000 });
  await ms.click("#link-list button");
  await ms.waitForSelector("#message:not([hidden])", { timeout: 10_000 });
  const linkButton = await ms.textContent("#link-list button");
  const linkMessage = await ms.textContent("#message");
  check(
    linkButton === "Forbind til Alpha Byg" && /adgangsnøgle igen/.test(linkMessage ?? ""),
    "a person who must link is offered each organization, and told to sign in again first where that's needed",
    `${linkButton} | ${linkMessage}`,
  );

  // A failed Microsoft invitation is said as that, not as an unusable invitation.
  await ms.goto(`${origin}/invite?microsoft=failed`);
  await ms.waitForSelector("#message:not([hidden])", { timeout: 10_000 });
  check(
    /fortsætte med Microsoft/.test(await ms.textContent("#message")),
    "a failed Microsoft invitation is said as that",
    await ms.textContent("#message"),
  );

  // An invitation into an organization that signs in with Microsoft: the passkey path's answer turns the page to Microsoft.
  await ms.route("**/api/invitations/accept/options", reply({ error: "microsoft_required", organization: "Alpha Byg" }, 409));
  await ms.route("**/api/invitations/accept/microsoft/start", reply({ url: MS }));
  // A fresh load (from /invite, a new fragment alone wouldn't load the page again).
  await ms.goto("about:blank");
  await ms.goto(`${origin}/invite#invented-token`);
  await ms.fill("#display-name", "Bo");
  await ms.click("#register-button");
  await ms.waitForSelector("#invite-microsoft:not([hidden])", { timeout: 10_000 });
  check(
    (await ms.locator("#register-button").isHidden()) &&
      /Alpha Byg/.test(await ms.textContent("#message")) &&
      (await ms.evaluate(() => document.activeElement?.id)) === "invite-microsoft",
    "an invitation that needs Microsoft offers it in place of a passkey, naming the organization",
  );
  await ms.click("#invite-microsoft");
  await ms.waitForURL(/login\.microsoftonline\.com/, { timeout: 10_000 });
  check(ms.url() === MS, "Fortsæt med Microsoft goes to the address the Worker answered");
  await stood.close();

  const wrong = violations.filter((v) => !(scrollLock && v.includes("Applying inline style") && v.includes(scrollLock)));
  check(wrong.length === 0, "no Content-Security-Policy violation and no page error on any page", wrong.join(" | "));
  await browser.close();
} catch (error) {
  failed++;
  console.error(`FAIL  ${error instanceof Error ? error.stack : error}`);
} finally {
  cleanup();
}
console.log(
  failed === 0
    ? "portal e2e: all checks passed (Chromium; WebKit and Firefox have no virtual authenticator and were not run)"
    : `portal e2e: ${failed} FAILED`,
);
process.exit(failed === 0 ? 0 : 1);
