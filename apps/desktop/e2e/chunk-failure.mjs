// A view's chunk that can't be loaded (a stale file after a deploy, a 404). Shared by chunk-failure-checks.mjs (the webview,
// served by the dev server: a view is its source module) and web-checks.mjs (the built web version: a view is a hashed file
// under /assets). A view that was asked for and whose file is refused reloads the page once (components/load-boundary.tsx),
// then says so. `context` is a browser context that already answers for the app (the fake backend, or the web build's own);
// `check(name, ok, detail)` records a result.
/** A view's own file, and no other: the built version's as the page itself asks for it, `import("./timeline-….js")`, since the
 * bundler may give a file several views share the same name (lib/timeline.ts, which Fejl i Budgetark needs too). */
async function chunkOf(context, url, name) {
  const pg = await context.newPage();
  const scripts = [];
  pg.on("response", (r) => {
    if (/\/assets\/[^/]+\.js/.test(r.url())) scripts.push(r.text().catch(() => ""));
  });
  await pg.goto(url);
  await pg.locator(".places").getByRole("button", { name: "Projekter" }).waitFor();
  const own = new RegExp(`import\\(["'\`]\\./(${name}-[^"'\`/]+\\.js)`);
  const file = (await Promise.all(scripts)).map((text) => own.exec(text)?.[1]).find(Boolean);
  await pg.close();
  return file ? new RegExp(`/assets/${file.replaceAll(".", "\\.")}(\\?|$)`) : new RegExp(`/src/views/${name}\\.tsx(\\?|$)`);
}
const STAMP = "omnie.preload-reloaded";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** A page that counts its own loads (each document loaded) and the requests it refused for `chunk`. */
async function refusing(context, chunk, { stamped }) {
  const pg = await context.newPage();
  const state = { loads: 0, refused: 0, errors: [] };
  // A document loaded, not a navigation within it: Back and Forward (lib/view-history.ts) push and replace history entries,
  // which Playwright reports as the main frame navigating too. Firefox also reports the blank page a new tab starts on,
  // which isn't the app's: it is not counted.
  pg.on("domcontentloaded", () => {
    if (pg.url() !== "about:blank") state.loads += 1;
  });
  pg.on("pageerror", (e) => state.errors.push(String(e)));
  // Always opens on Projekter, whatever place the context's earlier pages left remembered (a remembered place whose file is
  // refused is a view asked for, and reloads).
  await pg.addInitScript(() => localStorage.setItem("omnie.place", "projects"));
  // Where the page has already reloaded once, it doesn't again: the message is what is left, however the timing falls.
  if (stamped) await pg.addInitScript((key) => sessionStorage.setItem(key, String(Date.now())), STAMP);
  await pg.route(chunk, (route) => {
    state.refused += 1;
    return route.fulfill({ status: 404, contentType: "text/plain", body: "gone" });
  });
  return { pg, state };
}

const until = async (what, ms = 15_000) => {
  for (let waited = 0; waited < ms; waited += 100) {
    if (await what()) return true;
    await sleep(100);
  }
  return false;
};

export async function chunkFailureChecks(context, url, check, { languageChunk = false } = {}) {
  const timeline = await chunkOf(context, url, "timeline");
  const failed = (pg) => pg.getByRole("alert").filter({ hasText: "Siden kunne ikke indlæses." });

  // 1. The message, the shell alive, another place opens, the failed one opens when its file is back. The page is stamped
  // as having reloaded, so the reload can't take the click away: the alert path is certain.
  {
    const { pg, state } = await refusing(context, timeline, { stamped: true });
    await pg.goto(url);
    const places = pg.locator(".places");
    await places.getByRole("button", { name: "Projekter" }).waitFor();
    await places.getByRole("button", { name: "Tidslinje" }).click();
    const alert = failed(pg);
    await alert.waitFor({ timeout: 15_000 });
    check(
      "a view whose chunk is refused says so, with a button to reload",
      (await alert.getByRole("button", { name: "Genindlæs" }).count()) === 1,
    );
    check("the chunk was asked for and refused", state.refused > 0, `${state.refused} requests`);
    check("the sidebar is still there", (await places.getByRole("button").count()) >= 4 && (await pg.locator("main").count()) === 1);
    check("and the page did not reload under it", state.loads === 1, `${state.loads} loads`);
    await places.getByRole("button", { name: /Fejl i Budgetark/ }).click();
    await pg.getByRole("heading", { name: "Fejl i Budgetark", level: 1 }).waitFor({ timeout: 15_000 });
    check("another place opens, and the message goes", (await pg.getByText("Siden kunne ikke indlæses.").count()) === 0);
    await pg.unroute(timeline);
    await places.getByRole("button", { name: "Tidslinje" }).click();
    await pg.getByRole("heading", { name: "Tidslinje", level: 1 }).waitFor({ timeout: 15_000 });
    check("and the failed place opens when its file is back", (await pg.getByText("Siden kunne ikke indlæses.").count()) === 0);
    check("no page errors from it", state.errors.length === 0, state.errors.join(" | "));
    await pg.close();
  }

  // 2. A fresh tab: the page reloads exactly once for the refused file, and when it fails again the message is shown, not
  // another reload.
  {
    const { pg, state } = await refusing(context, timeline, { stamped: false });
    await pg.goto(url);
    const places = pg.locator(".places");
    await places.getByRole("button", { name: "Projekter" }).waitFor();
    const expected = 2;
    await places.getByRole("button", { name: "Tidslinje" }).click();
    const reached = await until(() => state.loads >= expected && state.refused > 0);
    await sleep(1500);
    check("a view asked for whose file is refused reloads the page once", reached && state.loads === expected, `${state.loads} loads`);
    await places.getByRole("button", { name: "Projekter" }).waitFor();
    const alert = failed(pg);
    if (!(await alert.count())) await places.getByRole("button", { name: "Tidslinje" }).click();
    await alert.waitFor({ timeout: 15_000 });
    await sleep(1500);
    check(
      "the second failure shows the message and does not reload again",
      state.loads === expected && (await alert.count()) === 1,
      `${state.loads} loads`,
    );
    check("no page errors from it", state.errors.length === 0, state.errors.join(" | "));
    await pg.close();
  }

  // 3. A file fetched ahead and gone is not a view anyone opened: no reload, no message. The app warms every place when it is
  // idle; Datakilder's file is refused before that, and the page waits until it has been asked for.
  {
    const { pg, state } = await refusing(context, await chunkOf(context, url, "sources"), { stamped: false });
    await pg.goto(url);
    await pg.locator(".places").getByRole("button", { name: "Projekter" }).waitFor();
    const asked = await until(() => state.refused > 0, 30_000);
    await sleep(2000);
    check("a refused file fetched ahead was asked for", asked, `${state.refused} requests`);
    check(
      "and it reloads nothing and says nothing",
      state.loads === 1 && (await pg.getByRole("alert").count()) === 0,
      `${state.loads} loads`,
    );
    await pg.close();
  }

  // 4. (Only in the built web version, `languageChunk`: the dev server serves every module, English's included, with the page.)
  // The English catalogue, a chunk of its own, that can't be had (a stale file after a deploy, offline, a stalled request).
  // At a switch: the message with its reload button, the language stays Danish and nothing is stored. At start with English
  // stored: the app opens in Danish with the message, within the wait, never blank, and the stored choice is kept.
  if (languageChunk) {
    const english = /(desktop-en\.ts|\/assets\/desktop-en-[^/]*\.js)(\?|$)/;
    const open = async (stored, handler) => {
      const pg = await context.newPage();
      const errors = [];
      pg.on("pageerror", (e) => errors.push(String(e)));
      await pg.addInitScript((lang) => {
        localStorage.setItem("omnie.place", "projects");
        localStorage.setItem("omnie.lang", lang);
      }, stored);
      await pg.route(english, handler);
      return { pg, errors };
    };
    const refuse = (route) => route.fulfill({ status: 404, contentType: "text/plain", body: "gone" });
    const shown = (alert, ms) =>
      alert.waitFor({ timeout: ms }).then(
        () => true,
        () => false,
      );
    const html = (pg) => pg.locator("html").getAttribute("lang");
    const kept = (pg) => pg.evaluate(() => localStorage.getItem("omnie.lang"));

    {
      const { pg, errors } = await open("da", refuse);
      await pg.goto(url);
      await pg.locator(".places").getByRole("button", { name: "Projekter" }).waitFor();
      check("with Danish stored, no message is shown", (await failed(pg).count()) === 0);
      await pg.getByRole("button", { name: "EN", exact: true }).click();
      const alert = failed(pg);
      check("English refused at a switch: a message is shown", await shown(alert, 15_000));
      check(
        "English refused at a switch: the message says so, with a button to reload",
        (await alert.getByRole("button", { name: "Genindlæs" }).count()) === 1,
      );
      check("and the language stays Danish, and English is not stored", (await html(pg)) === "da" && (await kept(pg)) === "da");
      check("the page is still there, in Danish", (await pg.locator(".places").getByRole("button", { name: "Projekter" }).count()) === 1);
      check("no page errors from it", errors.length === 0, errors.join(" | "));
      await pg.close();
    }
    for (const [what, handler, wait] of [
      ["refused", refuse, 15_000],
      ["never answered", () => new Promise(() => {}), 15_000],
    ]) {
      const { pg, errors } = await open("en", handler);
      const started = Date.now();
      await pg.goto(url, { waitUntil: "commit" });
      await pg.locator(".places").getByRole("button", { name: "Projekter" }).waitFor({ timeout: wait });
      const took = Date.now() - started;
      const alert = failed(pg);
      check(`English stored, its file ${what}: a message is shown`, await shown(alert, 5_000));
      check(
        `English stored, its file ${what}: the app opens in Danish with the message, within 6 s, never blank`,
        (await html(pg)) === "da" && took < 6_000,
        `${took} ms`,
      );
      check(
        `…the message has its reload button, and the stored choice is kept (${what})`,
        (await alert.getByRole("button", { name: "Genindlæs" }).count()) === 1 && (await kept(pg)) === "en",
      );
      check(`no page errors from it (${what})`, errors.length === 0, errors.join(" | "));
      await pg.close();
    }

    // 5. The rest of the Danish, a chunk that comes with the first place opened (packages/localization desktop-lang.ts): the first
    // screen is said without it; a place that needs it says it couldn't be loaded, as for its own file, and opens once it is back.
    // Five times: a banner over the page whose words were still asked for when the next place was chosen kept its message
    // there, and whether they are is a matter of milliseconds.
    for (let round = 1; round <= 5; round += 1) {
      const rest = /\/assets\/desktop-da-[\w-]{8}\.js(\?|$)/;
      const { pg, state } = await refusing(context, rest, { stamped: true });
      // The pages before it left English stored.
      await pg.addInitScript(() => localStorage.setItem("omnie.lang", "da"));
      await pg.goto(url);
      const places = pg.locator(".places");
      await places.getByRole("button", { name: "Projekter" }).waitFor();
      await until(() => state.refused > 0, 30_000);
      const words = await pg.locator("main").innerText();
      check(
        "without the rest of the Danish the first screen is whole",
        state.refused > 0 && !words.includes("undefined") && (await pg.locator("main h1").count()) === 1,
        `${state.refused} requests`,
      );
      await places.getByRole("button", { name: "Tidslinje" }).click();
      // The page's own message; a banner over it whose words are gone (a file that can't be read) may have one too.
      const page = pg.getByRole("alert").filter({ hasText: "Siden kunne ikke indlæses." }).and(pg.locator(".critical"));
      check("a place that needs it says it couldn't be loaded", await shown(page, 15_000));
      await pg.unroute(rest);
      await places.getByRole("button", { name: /Fejl i Budgetark/ }).click();
      await pg.getByRole("heading", { name: "Fejl i Budgetark", level: 1 }).waitFor({ timeout: 15_000 });
      check("and places open once it is back", (await failed(pg).count()) === 0, `round ${round}`);
      check("no page errors from it", state.errors.length === 0, state.errors.join(" | "));
      await pg.close();
    }
  }
}
