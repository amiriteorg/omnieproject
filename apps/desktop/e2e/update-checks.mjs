// Updates (DESK-066) against a fake updater: the page's window.__TAURI_INTERNALS__ answers the app's own update
// commands (update_check, update_install and its progress channel, and restart) as update.rs does, failures as its
// { problem, detail }. The updater plugin's own commands aren't answered: the app must never call them. No update; an update on offer, quiet in the sidebar and installed only on the person's click;
// its download's progress; what went wrong, in words; and the automatic check switched off. Invented data only;
// nothing is sent anywhere.
import { launch, NOW } from "./browser.mjs";
import { ai, p, settings } from "./tl-data.mjs";

const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];

const OFFER = {
  version: "0.13.0",
  date: "2026-12-20T09:00:00Z",
  notes: "- **Opdateringer:** Omnie søger selv efter en nyere version.\n- `Installér og genstart` i Om Omnie.",
};
const fail = (problem, detail) => ({ problem, detail });

/** A page whose updater answers `found` to a check (null: no update; { problem, detail }: that failure), and whose
 * update_install waits for the check to drive it (window.__updater). */
async function page({ lang = "da", found = null, auto = null, checkedAt = null, place = "projects", context = null } = {}) {
  const ctx = context ?? (await browser.newContext({ viewport: { width: 1280, height: 820 } }));
  const pg = await ctx.newPage();
  pg.on("pageerror", (e) => errors.push(String(e)));
  await pg.addInitScript(
    ([pf, s, a, language, answer, autoSetting, checked, at]) => {
      if (!localStorage.getItem("omnie.lang")) localStorage.setItem("omnie.lang", language);
      if (at) localStorage.setItem("omnie.place", at);
      if (autoSetting) localStorage.setItem("omnie.updates.auto", autoSetting);
      if (checked) localStorage.setItem("omnie.updates.checked", checked);
      const callbacks = new Map();
      let next = 1;
      window.__calls = [];
      window.__updater = { answer, channel: null, settle: null };
      // Sends one of the download's events down its channel, as Tauri does: an index and the message.
      let index = 0;
      window.__send = (message) => callbacks.get(window.__updater.channel)?.({ index: index++, message });
      const answers = {
        portfolio: () => pf,
        settings: () => s,
        ai_settings: () => a,
        update_check: () => {
          window.__calls.push("check");
          const reply = window.__updater.answer;
          if (reply?.problem) throw reply;
          return reply;
        },
        update_install: ({ onEvent }) => {
          window.__calls.push("install");
          window.__updater.channel = onEvent.id;
          index = 0;
          return new Promise((resolve, reject) => {
            window.__updater.settle = (error) => (error ? reject(error) : resolve(null));
          });
        },
        restart: () => {
          window.__calls.push("restart");
          return new Promise(() => {});
        },
      };
      window.__TAURI_INTERNALS__ = {
        invoke: async (cmd, args) => {
          if (cmd.startsWith("plugin:updater|")) window.__calls.push(cmd);
          return answers[cmd] ? answers[cmd](args) : null;
        },
        transformCallback: (callback) => {
          const id = next++;
          callbacks.set(id, callback);
          return id;
        },
        unregisterCallback: (id) => callbacks.delete(id),
      };
    },
    [p, settings, ai, lang, found, auto, checkedAt, place],
  );
  await pg.goto(process.argv[2]);
  return { pg, ctx };
}
const calls = (pg) => pg.evaluate(() => window.__calls);
const about = (pg) => pg.getByRole("region", { name: "Om Omnie", exact: true });
const notice = (pg) => pg.locator("aside .update-notice");
const panelText = async (pg) => (await pg.locator(".update-panel").innerText()).replaceAll("\n", " | ");

{
  // No update: one quiet check at launch, nothing in the sidebar, and Om Omnie says so.
  const { pg, ctx } = await page();
  await pg.getByRole("heading", { name: "Projekter", level: 1 }).waitFor();
  await pg.waitForFunction(() => window.__calls.includes("check"));
  await pg.waitForTimeout(200);
  check("no update: one check at launch", JSON.stringify(await calls(pg)) === '["check"]', JSON.stringify(await calls(pg)));
  check("…and the sidebar stays quiet", (await notice(pg).count()) === 0);
  const stamp = await pg.evaluate(() => localStorage.getItem("omnie.updates.checked"));
  check("…and the time of the answer is remembered", stamp !== null && Date.parse(stamp) === NOW.getTime(), String(stamp));
  await pg.keyboard.press("Meta+Comma");
  await about(pg).scrollIntoViewIfNeeded();
  check("Om Omnie says it is the newest", (await panelText(pg)).startsWith("Du har den nyeste version."), await panelText(pg));
  check(
    "…and what a check sends",
    (await panelText(pg)).includes(
      "GitHub ser computerens IP-adresse, og at det er Omnies opdatering, der spørger, og hvilken version den er; intet om dig, dine projekter eller dine tal sendes med.",
    ),
    await panelText(pg),
  );
  await about(pg).getByRole("button", { name: "Søg igen" }).click();
  await pg.waitForFunction(() => window.__calls.length === 2);
  await pg.waitForTimeout(100);
  check(
    "Søg igen checks again, on the person's word",
    JSON.stringify(await calls(pg)) === '["check","check"]' && (await panelText(pg)).startsWith("Du har den nyeste version."),
  );
  await pg.close();
  // Opened again within the day: no second automatic check.
  const again = await page({ context: ctx });
  await again.pg.getByRole("heading", { name: "Projekter", level: 1 }).waitFor();
  await again.pg.waitForTimeout(400);
  check("at most once a day: no second check the same day", (await calls(again.pg)).length === 0, JSON.stringify(await calls(again.pg)));
  await again.pg.keyboard.press("Meta+Comma");
  check("…and Om Omnie offers one", (await panelText(again.pg)).startsWith("Ikke søgt endnu."), await panelText(again.pg));
  await about(again.pg).getByRole("button", { name: "Søg efter opdatering" }).waitFor();
  await ctx.close();
}

{
  // A day later, it checks again.
  const yesterday = new Date(NOW.getTime() - 24 * 60 * 60 * 1000).toISOString();
  const { pg, ctx } = await page({ checkedAt: yesterday });
  await pg.getByRole("heading", { name: "Projekter", level: 1 }).waitFor();
  await pg.waitForTimeout(400);
  check("a day after the last answer, it checks again", JSON.stringify(await calls(pg)) === '["check"]', JSON.stringify(await calls(pg)));
  await ctx.close();
}

{
  // An update: quiet in the sidebar, its notes in Om Omnie, and nothing downloaded until the person asks.
  const { pg, ctx } = await page({ found: OFFER });
  await pg.getByRole("heading", { name: "Projekter", level: 1 }).waitFor();
  await notice(pg).waitFor();
  const said = (await notice(pg).innerText()).replaceAll("\n", " | ");
  check("an update: the sidebar names the version", said === "Ny version | Omnie Project 0.13.0 | Se hvad der er nyt", said);
  await notice(pg).getByRole("button", { name: "Se hvad der er nyt" }).click();
  await pg.getByRole("heading", { name: "Indstillinger", level: 1 }).waitFor();
  await pg.waitForTimeout(300);
  check(
    "…which leads to Om Omnie, the keyboard on its heading",
    (await pg.evaluate(() => `${document.activeElement?.tagName}:${document.activeElement?.textContent?.trim()}`)) === "H2:Om Omnie",
  );
  check(
    "Om Omnie offers it",
    (await panelText(pg)).startsWith("Omnie Project 0.13.0 er klar til at blive installeret."),
    await panelText(pg),
  );
  const notes = pg.locator(".update-notes");
  await notes.locator("summary").click();
  const notesText = (await notes.innerText()).replaceAll("\n", " | ");
  check(
    "…with its release date and its notes as plain text",
    notesText ===
      "Nyt i denne version · Udgivet 20. december 2026 | • Opdateringer: Omnie søger selv efter en nyere version. | • Installér og genstart i Om Omnie.",
    notesText,
  );
  await pg.waitForTimeout(300);
  check(
    "nothing is downloaded or installed before the person's click",
    JSON.stringify(await calls(pg)) === '["check"]',
    JSON.stringify(await calls(pg)),
  );
  check("…and no second check is offered beside the install", (await about(pg).getByRole("button", { name: "Søg igen" }).count()) === 0);

  // Install progress: the person's click, the download counted, then installing and restarting.
  await about(pg).getByRole("button", { name: "Installér og genstart" }).click();
  await pg.waitForFunction(() => window.__calls.includes("install"));
  check(
    "the click installs, through the app's own command",
    JSON.stringify(await calls(pg)) === '["check","install"]',
    JSON.stringify(await calls(pg)),
  );
  await pg.evaluate(() => window.__send({ event: "Started", data: { contentLength: 10_000_000 } }));
  await pg.evaluate(() => window.__send({ event: "Progress", data: { chunkLength: 1_000_000 } }));
  await pg.evaluate(() => window.__send({ event: "Progress", data: { chunkLength: 1_500_000 } }));
  await pg.waitForTimeout(100);
  const bar = pg.locator(".update-panel progress");
  check(
    "its progress, as a bar and in megabytes",
    (await bar.evaluate((el) => el.value)) === 0.25 && (await panelText(pg)).includes("2,5 af 10,0 MB"),
    `${await bar.evaluate((el) => el.value)} · ${await panelText(pg)}`,
  );
  check(
    "…said once as a step, not chunk by chunk",
    (await pg.locator(".update-panel [role=status]").innerText()) === "Henter Omnie Project 0.13.0…",
  );
  check("…and no button to press twice meanwhile", (await about(pg).getByRole("button").count()) === 0);
  check("…with the sidebar still naming it", (await notice(pg).count()) === 1);
  await pg.evaluate(() => window.__send({ event: "Finished" }));
  await pg.waitForTimeout(100);
  check(
    "downloaded, it installs",
    (await panelText(pg)).startsWith("Installerer… Omnie genstarter, når det er gjort."),
    await panelText(pg),
  );
  await pg.evaluate(() => window.__updater.settle(null));
  await pg.waitForFunction(() => window.__calls.includes("restart"));
  await pg.waitForTimeout(100);
  check(
    "installed, it restarts",
    (await panelText(pg)).startsWith("Genstarter…") && (await calls(pg)).at(-1) === "restart",
    await panelText(pg),
  );
  await ctx.close();
}

{
  // Errors, in words: a check that can't reach GitHub, and an update without Omnie's signature, tried again.
  const offline = "error sending request for url (https://github.com/WCKDai/omnie-releases/releases/latest/download/latest.json)";
  const { pg, ctx } = await page({ found: fail("offline", offline) });
  await pg.getByRole("heading", { name: "Projekter", level: 1 }).waitFor();
  await pg.waitForFunction(() => window.__calls.includes("check"));
  await pg.waitForTimeout(200);
  check("an automatic check that fails says nothing in the sidebar", (await notice(pg).count()) === 0);
  check(
    "…and isn't remembered, so the next launch tries again",
    (await pg.evaluate(() => localStorage.getItem("omnie.updates.checked"))) === null,
  );
  await pg.keyboard.press("Meta+Comma");
  const status = pg.locator(".update-panel [role=status]");
  check(
    "Om Omnie says it in words: offline",
    (await status.innerText()) === "Omnie kunne ikke nå GitHub. Tjek internetforbindelsen, og prøv igen." &&
      (await status.getAttribute("class"))?.includes("banner warning"),
    await status.innerText(),
  );
  check("…with the updater's own words for a report", (await pg.locator(".update-detail").innerText()) === `Detaljer: ${offline}`);
  // GitHub has no release yet (the feed's repository is still to be made).
  await pg.evaluate(() => {
    window.__updater.answer = { problem: "no-feed", detail: "the feed answered 404 Not Found" };
  });
  await about(pg).getByRole("button", { name: "Søg igen" }).click();
  await pg.waitForTimeout(200);
  check(
    "…and no release to read",
    (await status.innerText()) === "Der kunne ikke læses en opdatering fra GitHub lige nu. Prøv igen senere.",
    await status.innerText(),
  );
  // Found, then its download fails the signature check: not installed, and can be tried again.
  await pg.evaluate((offer) => {
    window.__updater.answer = offer;
  }, OFFER);
  await about(pg).getByRole("button", { name: "Søg igen" }).click();
  await about(pg).getByRole("button", { name: "Installér og genstart" }).click();
  await pg.waitForFunction(() => window.__updater.settle !== null);
  await pg.evaluate(() => window.__send({ event: "Started", data: { contentLength: 4_000_000 } }));
  await pg.evaluate(() => window.__updater.settle({ problem: "signature", detail: "The signature verification failed" }));
  await pg.waitForTimeout(150);
  check(
    "a signature that doesn't verify: not installed, said in words",
    (await status.innerText()) === "Opdateringen bar ikke Omnies underskrift, så den blev ikke installeret. Din version er uændret.",
    await status.innerText(),
  );
  check("…and the app isn't restarted", !(await calls(pg)).includes("restart"));
  check("…the sidebar still names the version", (await notice(pg).count()) === 1);
  await about(pg).getByRole("button", { name: "Prøv igen" }).click();
  await pg.waitForTimeout(100);
  check(
    "Prøv igen downloads it again",
    (await calls(pg)).filter((c) => c === "install").length === 2 && (await status.innerText()) === "Henter Omnie Project 0.13.0…",
    JSON.stringify(await calls(pg)),
  );
  await ctx.close();
}

{
  // The setting off: no check at launch, the switch says so, a check on demand still works, and it is remembered.
  const { pg, ctx } = await page({ auto: "off", found: OFFER, place: "settings" });
  await pg.getByRole("heading", { name: "Indstillinger", level: 1 }).waitFor();
  await pg.waitForTimeout(400);
  check("switched off: no check at launch", (await calls(pg)).length === 0, JSON.stringify(await calls(pg)));
  const toggle = pg
    .getByRole("region", { name: "Generelt", exact: true })
    .getByRole("switch", { name: "Søg automatisk efter opdateringer" });
  check("…the switch in Generelt is off", (await toggle.getAttribute("aria-checked")) === "false");
  check(
    "…and Om Omnie says so",
    (await panelText(pg)).startsWith("Automatisk søgning er slået fra. Søg, når du vil."),
    await panelText(pg),
  );
  await about(pg).getByRole("button", { name: "Søg efter opdatering" }).click();
  await pg.waitForTimeout(200);
  check(
    "a check on demand still works",
    JSON.stringify(await calls(pg)) === '["check"]' && (await panelText(pg)).startsWith("Omnie Project 0.13.0 er klar"),
  );
  await toggle.click();
  check(
    "switched on, remembered",
    (await toggle.getAttribute("aria-checked")) === "true" &&
      (await pg.evaluate(() => localStorage.getItem("omnie.updates.auto"))) === "on",
  );
  await toggle.click();
  check("switched off again, remembered", (await pg.evaluate(() => localStorage.getItem("omnie.updates.auto"))) === "off");
  await ctx.close();
}

{
  // Switched on when a check is due, it checks then.
  const { pg, ctx } = await page({ auto: "off", place: "settings" });
  await pg.getByRole("heading", { name: "Indstillinger", level: 1 }).waitFor();
  await pg.getByRole("switch", { name: "Søg automatisk efter opdateringer" }).click();
  await pg.waitForTimeout(300);
  check("switched on with no check today, it checks", JSON.stringify(await calls(pg)) === '["check"]', JSON.stringify(await calls(pg)));
  await ctx.close();
}

{
  // In English.
  const { pg, ctx } = await page({ lang: "en", found: OFFER, place: "settings" });
  await pg.getByRole("heading", { name: "Settings", level: 1 }).waitFor();
  await notice(pg).waitFor();
  check(
    "in English, the sidebar",
    (await notice(pg).innerText()).replaceAll("\n", " | ") === "New version | Omnie Project 0.13.0 | See what's new",
  );
  check(
    "…and About Omnie",
    (await pg.locator(".update-panel [role=status]").innerText()) === "Omnie Project 0.13.0 is ready to install." &&
      (await pg.getByRole("region", { name: "About Omnie", exact: true }).getByRole("button", { name: "Install and restart" }).count()) ===
        1,
  );
  check("…and the setting", (await pg.getByRole("switch", { name: "Check for updates automatically" }).count()) === 1);
  check(
    "…and what a check sends: the IP address and that Omnie's updater asks",
    (await panelText(pg)).includes(
      "GitHub sees this computer's IP address and that Omnie's updater is asking, and which version it is; nothing about you, your projects or your figures is sent.",
    ),
    await panelText(pg),
  );
  await ctx.close();
}

{
  // A version found but not installed is offered again at the next launch: only "the newest" waits a day.
  const { pg, ctx } = await page({ found: OFFER });
  await notice(pg).waitFor();
  check(
    "a version found isn't remembered as a check that needs no other today",
    (await pg.evaluate(() => localStorage.getItem("omnie.updates.checked"))) === null,
  );
  await pg.close();
  const again = await page({ context: ctx, found: OFFER });
  await again.pg.getByRole("heading", { name: "Projekter", level: 1 }).waitFor();
  await notice(again.pg)
    .waitFor({ timeout: 5000 })
    .catch(() => {});
  check(
    "…so, restarted without installing, it checks again and offers it again",
    JSON.stringify(await calls(again.pg)) === '["check"]' && (await notice(again.pg).count()) === 1,
    JSON.stringify(await calls(again.pg)),
  );
  await ctx.close();
}

{
  // A check GitHub doesn't answer in time (update.rs gives up after 30 s): said in words, and Søg igen offered.
  const { pg, ctx } = await page({ found: fail("timeout", "deadline has elapsed"), place: "settings" });
  await pg.getByRole("heading", { name: "Indstillinger", level: 1 }).waitFor();
  await pg.waitForFunction(() => window.__calls.includes("check"));
  await pg.waitForTimeout(200);
  const status = pg.locator(".update-panel [role=status]");
  check(
    "a check that times out says so in words",
    (await status.innerText()) === "GitHub svarede ikke i tide. Tjek internetforbindelsen, og prøv igen.",
    await status.innerText(),
  );
  await pg.evaluate(() => {
    window.__updater.answer = null;
  });
  await about(pg).getByRole("button", { name: "Søg igen" }).click();
  await pg.waitForTimeout(200);
  check("…and Søg igen checks again", (await status.innerText()) === "Du har den nyeste version.", await status.innerText());
  await ctx.close();
}

check("no script errors", errors.length === 0, errors.join(" | "));
await browser.close();
console.log(results.join("\n"));
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
