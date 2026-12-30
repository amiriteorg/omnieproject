// The remaining views on the new system (DESK-060), against invented data: one button size per role across the app; a
// highlighted or pressed item is found by an indicator of 3:1 or more (Gå til's chosen row, the export menu's item from
// the keyboard, Kun i gang pressed); a button that becomes usable doesn't fade in; a bar's over amount is red; Ask AI's
// drawer keeps a long address inside it; Økonomi's panels are titled as every panel is; and Hvor ender vi?'s body lines
// up with its heading. Invented data only; nothing is sent anywhere.
import { launch, opened, SHIFT_TAB, TAB } from "./browser.mjs";
import { ai, p, settings } from "./tl-data.mjs";

const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const errors = [];

const crew = {
  people: [
    { id: "00000000-0000-4000-8000-000000000001", name: "Ida Holm", role: "Tømrer" },
    { id: "00000000-0000-4000-8000-000000000002", name: "Bo Lind", role: "Murer" },
  ],
  assignments: [
    {
      id: "00000000-0000-4000-8000-0000000000a1",
      person: "00000000-0000-4000-8000-000000000001",
      project: "036",
      projectName: "Strandvejen 12",
      from: "2026-12-14",
      weeks: 3,
    },
  ],
};
/** An address longer than the drawer is wide, with no place a line may break but its own. */
const LONG =
  "https://inference.exampleproviderforinvalidtesting.invalid/v1/organizations/eksempelaltaner/projects/strandvejen/chat/completions";

async function page({ width = 1280, place = "projects", theme = "dark" } = {}) {
  const pg = await browser.newPage({ viewport: { width, height: 900 } });
  pg.on("pageerror", (e) => errors.push(String(e)));
  await pg.addInitScript(
    ([pf, s, a, c, pl, th, long]) => {
      localStorage.setItem("omnie.place", pl);
      localStorage.setItem("omnie.lang", "da");
      localStorage.setItem("omnie.theme.chosen", th);
      const answers = {
        portfolio: () => pf,
        settings: () => s,
        ai_settings: () => a,
        crew: () => c,
        ai_prepare: () => ({
          id: "preview-1",
          destination: long,
          location: "internet",
          headers: ["content-type"],
          keyHeader: null,
          question: "Hvorfor?",
          figures: "{}",
          body: "{}",
        }),
      };
      window.__TAURI_INTERNALS__ = { invoke: async (cmd) => (answers[cmd] ? answers[cmd]() : null), transformCallback: () => 0 };
    },
    [p, settings, ai, crew, place, theme, LONG],
  );
  await pg.goto(process.argv[2]);
  await opened(pg);
  await pg.locator("main h1").waitFor();
  return pg;
}

/** How strongly an element stands out as highlighted against `ground`: its ring over its fill, or its fill against the
 * ground, whichever is stronger (WCAG contrast, a see-through colour laid over what is under it). */
const indicator = (el, ground) =>
  el.evaluate((node, under) => {
    // rgb(), rgba(), or color(srgb …) as color-mix() gives it (0 to 1, alpha after a slash).
    const rgba = (c) => {
      const m = c.match(/[\d.]+/g).map(Number);
      const srgb = c.startsWith("color(");
      const n = srgb ? m.slice(0, 3).map((v) => v * 255) : m.slice(0, 3);
      return [...n, m[3] ?? 1];
    };
    const over = (top, bottom) => {
      const [r, g, b, a] = rgba(top);
      const [R, G, B] = rgba(bottom);
      return `rgb(${r * a + R * (1 - a)}, ${g * a + G * (1 - a)}, ${b * a + B * (1 - a)})`;
    };
    const lum = (c) => {
      const [r, g, b] = rgba(c)
        .slice(0, 3)
        .map((v) => v / 255)
        .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const ratio = (x, y) => {
      const [hi, lo] = [lum(x), lum(y)].sort((m, n) => n - m);
      return (hi + 0.05) / (lo + 0.05);
    };
    const s = getComputedStyle(node);
    const fill = over(s.backgroundColor, under);
    // Every colour its shadows draw (a ring is one of several, the others see-through), each over its fill.
    const rings = s.boxShadow === "none" ? [] : (s.boxShadow.match(/rgba?\([^)]*\)/g) ?? []).filter((c) => rgba(c)[3] > 0);
    return Math.max(ratio(fill, under), ...rings.map((c) => ratio(over(c, fill), fill)));
  }, ground);

// One size for every action (the owner, 2026-12-22: consistent on all pages): 32px, a page's, a panel's or a section's.
for (const theme of ["dark"]) {
  const heights = {};
  {
    const pg = await page({ place: "timeline", theme });
    heights.timeline = await pg.locator(".view-actions button").evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height));
    await pg.close();
  }
  {
    const pg = await page({ place: "crew", theme });
    await pg.locator(".crew-nav").waitFor();
    // Its ⋯ is there on a phone only.
    heights.crew = await pg.locator(".view-actions button:visible").evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height));
    heights.crewNav = await pg.locator(".crew-nav button").evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height));
    await pg.close();
  }
  {
    const pg = await page({ theme });
    heights.list = await pg.locator(".view-actions button").evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height));
    await pg.getByRole("button", { name: "Strandvejen 12" }).click();
    await pg.getByRole("heading", { name: "Strandvejen 12", level: 1 }).waitFor();
    await pg.locator("section.crew-on").waitFor();
    heights.project = await pg.locator(".view-actions button").evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height));
    // The ⓘ beside a title isn't an action of the panel: it has its own size, checked below.
    heights.sections = await pg
      .locator(".finances-head button:not(.about, .fold), section.crew-on header button:not(.about, .fold)")
      .evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height));
    heights.about = await pg.locator("main button.about").evaluateAll((els) =>
      els.map((e) => {
        const b = e.getBoundingClientRect();
        return Math.min(b.width, b.height);
      }),
    );
    await pg.close();
  }
  const ofPage = [...heights.timeline, ...heights.crew, ...heights.list, ...heights.project];
  const ofPanel = [...heights.crewNav, ...heights.sections];
  const near = (x, y) => Math.abs(x - y) < 0.6;
  check(
    "every page action is one height, Tidslinje's and Bemanding's export among them",
    ofPage.length >= 8 && ofPage.every((h) => near(h, ofPage[0])),
    JSON.stringify(heights),
  );
  check(
    "every panel and section action is that height too",
    ofPanel.length >= 5 && ofPanel.every((h) => near(h, ofPanel[0])) && near(ofPanel[0], ofPage[0]) && near(ofPage[0], 32),
    `${ofPanel.join(", ")} by ${ofPage[0]}`,
  );
  // WCAG 2.5.8: a target at least 24 px square, whatever the root font size.
  check(
    "every ⓘ beside a title is at least 24 px square",
    heights.about.length >= 2 && heights.about.every((s) => s >= 24 - 0.1),
    heights.about.join(", "),
  );
}

for (const theme of ["dark", "light"]) {
  // Gå til's chosen row.
  {
    const pg = await page({ theme });
    await pg.keyboard.press("Meta+k");
    await pg.locator("dialog.palette[open]").waitFor();
    await pg.keyboard.press("ArrowDown");
    const ground = await pg.locator("dialog.palette").evaluate((d) => getComputedStyle(d).backgroundColor);
    const strength = await indicator(pg.locator('.palette [role="option"][aria-selected="true"]'), ground);
    check(`Gå til's chosen row stands out by 3:1 or more (${theme})`, strength >= 3, strength.toFixed(2));
    await pg.close();
  }
  // The export menu's item the keyboard is on.
  {
    const pg = await page({ place: "timeline", theme });
    const button = pg.locator(".view-actions").getByRole("button", { name: "Eksportér" });
    await button.focus();
    await pg.keyboard.press("ArrowDown");
    const item = pg.getByRole("menuitem").first();
    await item.waitFor();
    const ground = await pg.getByRole("menu").evaluate((m) => getComputedStyle(m).backgroundColor);
    const strength = await indicator(item, ground);
    check(`the export menu's item from the keyboard stands out by 3:1 or more (${theme})`, strength >= 3, strength.toFixed(2));
    await pg.close();
  }
  // Kun i gang, pressed.
  {
    const pg = await page({ place: "timeline", theme });
    const toggle = pg.locator(".view-actions").getByRole("button", { name: /Kun i gang/ });
    const before = await toggle.evaluate((b) => getComputedStyle(b).backgroundColor);
    if ((await toggle.getAttribute("aria-pressed")) !== "true") await toggle.click();
    await pg.mouse.move(0, 0);
    await pg.waitForTimeout(250);
    const strength = await indicator(toggle, before);
    check(`Kun i gang pressed stands out from unpressed by 3:1 or more (${theme})`, strength >= 3, strength.toFixed(2));
    // Remembered on this computer: put back as it was.
    await toggle.click();
    await pg.close();
  }
}

// A button that becomes usable is usable at once, not fading in through a contrast too low to read.
{
  const pg = await page({ place: "crew" });
  await pg.locator(".view-actions").getByRole("button", { name: "Sæt på projekt" }).click();
  const dialog = pg.locator("dialog.crew-dialog");
  await dialog.waitFor();
  const save = dialog.locator('button[type="submit"]');
  const disabled = await save.isDisabled();
  await dialog.locator("select").nth(1).selectOption("038");
  const at = await save.evaluate((b) => ({ opacity: getComputedStyle(b).opacity, transition: getComputedStyle(b).transitionProperty }));
  check(
    "Gem turns usable at once, without fading",
    disabled && at.opacity === "1" && !/(^|,\s*)(all|opacity)(,|$)/.test(at.transition),
    JSON.stringify(at),
  );
  await pg.close();
}

// A bar's over amount is red, as its word is.
for (const theme of ["dark", "light"]) {
  const pg = await page({ theme });
  const said = await pg
    .locator("table.list-table tbody tr", { hasText: "Strandvejen 12" })
    .locator(".bar-figures .neg strong")
    .evaluate((el) => {
      const probe = document.createElement("span");
      probe.style.color = "var(--bad)";
      document.body.append(probe);
      const bad = getComputedStyle(probe).color;
      probe.remove();
      return { amount: getComputedStyle(el).color, word: getComputedStyle(el.parentElement).color, bad };
    });
  check(`a bar's over amount is red, as "over" is (${theme})`, said.amount === said.bad && said.word === said.bad, JSON.stringify(said));
  await pg.close();
}

// Ask AI: a long address stays inside the drawer.
for (const width of [1280, 900]) {
  const pg = await page({ width });
  await pg.getByRole("button", { name: "Strandvejen 12" }).click();
  await pg.getByRole("heading", { name: "Strandvejen 12", level: 1 }).waitFor();
  await pg.locator(".view-actions").getByRole("button", { name: "Spørg AI" }).click();
  await pg.locator(".ask textarea").fill("Hvorfor?");
  await pg.locator(".ask").getByRole("button", { name: "Vis hvad der sendes" }).click();
  await pg.locator(".ask .preview").waitFor();
  const fit = await pg.locator(".ask").evaluate((d) => {
    const right = d.getBoundingClientRect().right;
    const words = [...d.querySelectorAll(".preview p span")].map((s) => s.getBoundingClientRect().right);
    return { scroll: d.scrollWidth, width: d.clientWidth, past: Math.max(...words) - right };
  });
  check(`a long address wraps inside Ask AI's drawer (${width}px)`, fit.scroll <= fit.width && fit.past <= 0, JSON.stringify(fit));
  await pg.close();
}

// Økonomi's panels are titled as every other panel is; Hvor ender vi?'s body lines up with its heading.
{
  const pg = await page();
  await pg.getByRole("button", { name: "Strandvejen 12" }).click();
  await pg.getByRole("heading", { name: "Strandvejen 12", level: 1 }).waitFor();
  await pg.locator("section.crew-on").waitFor();
  const size = (sel) =>
    pg
      .locator(sel)
      .first()
      .evaluate((h) => `${getComputedStyle(h).fontSize}/${getComputedStyle(h).fontWeight}`);
  const sizes = { costs: await size("#costs-title"), months: await size("section.finance h3"), crew: await size("#crew-on") };
  check(
    "Økonomi's panel titles are a section title, as Bemanding's is",
    sizes.costs === sizes.crew && sizes.months === sizes.crew,
    JSON.stringify(sizes),
  );
  const left = async (sel) =>
    pg
      .locator(sel)
      .first()
      .evaluate((el) => el.getBoundingClientRect().left);
  const edges = {
    heading: await left("#ending-title"),
    verdict: await left(".ending-verdict .verdict-line"),
    // Hvorfor, or where it has nothing the bridge doesn't draw, the bridge (the QC of 2026-12-20).
    why: await left(".ending-why h3, .ending-bridge h3"),
  };
  check(
    "Hvor ender vi?'s verdict and Hvorfor start at its heading's edge",
    Math.abs(edges.verdict - edges.heading) < 0.6 && Math.abs(edges.why - edges.heading) < 0.6,
    JSON.stringify(edges),
  );
  await pg.close();
}

// In forced colours (Windows' High Contrast) box-shadow rings are dropped, so a focused control needs a real outline:
// the page's buttons, and the plan dialog's native fields (review of #102).
{
  const pg = await page({ place: "crew" });
  await pg.emulateMedia({ forcedColors: "active" });
  const outlined = (l) =>
    l.evaluate((el) => {
      const cs = getComputedStyle(el);
      return cs.outlineStyle !== "none" && Number.parseFloat(cs.outlineWidth) >= 1;
    });
  const add = pg.locator(".view-actions").getByRole("button", { name: "Tilføj person" });
  await add.focus();
  await pg.keyboard.press(SHIFT_TAB);
  await pg.keyboard.press(TAB);
  check("forced colours: a focused button has an outline", await outlined(add));
  await pg.locator(".view-actions").getByRole("button", { name: "Sæt på projekt" }).click();
  const dialog = pg.locator("dialog.crew-dialog");
  await dialog.waitFor();
  const field = dialog.locator("select").first();
  await field.focus();
  await pg.keyboard.press("Tab");
  await pg.keyboard.press("Shift+Tab");
  check("forced colours: a focused field in the plan dialog has an outline", await outlined(field));
  await pg.close();
}

check("no page errors", errors.length === 0, errors.join(" | "));
console.log(results.join("\n"));
await browser.close();
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
