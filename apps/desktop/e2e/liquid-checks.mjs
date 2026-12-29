// The chrome that opens over the page (DESK-071; solid since the owner's monochrome of 2026-12-22), against invented data:
// the menus, the export menu, a list, a tip, Confirm, Ask AI's drawer and Gå til are opaque panes with an edge the eye
// sees, nothing blurred and nothing showing through, their dimmed page only tinted; measured on the rendered pixels,
// their text stays 4.5:1 or more over a primary button, a red overrun and dark figures behind them; the money's own
// panes are solid too; the
// lens follows the pressed choice in the sidebar's segments and the list's filter, stands out from its row by 3:1 or
// more, and the pressed choice still says so without it; reduced motion slides nothing and presses nothing in; forced
// colours draw no lens and blur nothing. Invented data only; nothing is sent anywhere.
import { ENGINE, launch } from "./browser.mjs";
import { ai, p, settings } from "./tl-data.mjs";

const browser = await launch();
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const skip = (name, why) => results.push(`SKIP  ${name}  (${why})`);
const errors = [];

async function page({ place = "projects", theme = "light", reducedMotion = "no-preference", forcedColors = "none", width = 1280 } = {}) {
  const context = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion, forcedColors });
  const pg = await context.newPage();
  pg.on("pageerror", (e) => errors.push(String(e)));
  await pg.addInitScript(
    ([pf, s, a, pl, th]) => {
      localStorage.setItem("omnie.place", pl);
      localStorage.setItem("omnie.lang", "da");
      localStorage.setItem("omnie.theme.chosen", th);
      localStorage.removeItem("omnie.filter");
      const answers = { portfolio: () => pf, settings: () => s, ai_settings: () => a, crew: () => ({ people: [], assignments: [] }) };
      window.__TAURI_INTERNALS__ = { invoke: async (cmd) => (answers[cmd] ? answers[cmd]() : null), transformCallback: () => 0 };
    },
    [p, settings, ai, place, theme],
  );
  await pg.goto(process.argv[2]);
  await pg.locator("main h1").waitFor();
  return pg;
}
const close = (pg) => pg.context().close();

/** Where a row's lens is drawn (its ::before: offset and size), and where its pressed button (or current place) is, once
 * its slide has ended (at most 2s): a fixed wait measured it 1px short on a busy machine (#234). */
const lensOf = (row) =>
  row.evaluate(async (r) => {
    const slides = r.getAnimations({ subtree: true }).filter((a) => a.effect?.target === r && a.effect.pseudoElement === "::before");
    await Promise.race([Promise.all(slides.map((a) => a.finished.catch(() => null))), new Promise((done) => setTimeout(done, 2000))]);
    const b = getComputedStyle(r, "::before");
    const m = b.transform.match(/matrix\(([^)]+)\)/);
    const [, , , , x, y] = m ? m[1].split(",").map(Number) : [0, 0, 0, 0, Number.NaN, Number.NaN];
    const on = r.querySelector(':scope > [aria-pressed="true"], :scope > [aria-current="page"]');
    return {
      drawn: r.hasAttribute("data-lens") && b.content !== "none" && b.display !== "none",
      lens: [x, y, Number.parseFloat(b.width), Number.parseFloat(b.height)],
      on: on ? [on.offsetLeft, on.offsetTop, on.offsetWidth, on.offsetHeight] : null,
      label: on?.textContent?.trim() ?? "",
    };
  });
const sits = (l) => l.drawn && l.on !== null && l.lens.every((v, i) => Math.abs(v - l.on[i]) < 0.6);

/** Measured in the page, with WCAG contrast of colour strings (rgb()/rgba()/color(srgb …)) and a see-through colour
 * laid over an opaque one. "glass": a liquid surface as drawn: its class, its backdrop filter, and its rim (the top
 * edge against the bottom edge, by luminance). "lens": how strongly a row's lens stands out from the row (its ring over
 * its fill, or its fill against the row's ground), and whether its pressed choice's own ink differs from every other
 * choice's. */
const measure = (l, mode) =>
  l.evaluate((el, what) => {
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
    const token = (name) => {
      const probe = document.createElement("span");
      probe.style.color = `var(${name})`;
      document.body.append(probe);
      const c = getComputedStyle(probe).color;
      probe.remove();
      return c;
    };
    if (what === "glass") {
      const s = getComputedStyle(el);
      const edge = (side) =>
        over(
          s[`border${side}Color`],
          s.backgroundColor === "rgba(0, 0, 0, 0)" ? "rgb(128, 128, 128)" : over(s.backgroundColor, token("--ground")),
        );
      return {
        liquid: el.classList.contains("liquid"),
        // WebKit gives the -webkit- alias the same value as the property: said once.
        blur: `${s.backdropFilter} ${s.webkitBackdropFilter === s.backdropFilter ? "" : (s.webkitBackdropFilter ?? "")}`,
        // Nothing shows through it, and its edge is a step the eye sees from its own fill (a drawer has only a left edge).
        solid: rgba(s.backgroundColor)[3] === 1,
        step: Number(Math.max(ratio(edge("Top"), s.backgroundColor), ratio(edge("Left"), s.backgroundColor)).toFixed(2)),
      };
    }
    // The row's ground: its own fill, or the first one under it.
    let ground = "rgba(0, 0, 0, 0)";
    for (let at = el; at && rgba(ground)[3] === 0; at = at.parentElement) ground = getComputedStyle(at).backgroundColor;
    const b = getComputedStyle(el, "::before");
    const fill = over(b.backgroundColor, ground);
    // Its ring: the outer shadows only (the inner light and falloff are the glass, not the indicator).
    const rings = b.boxShadow
      .split(/,(?![^(]*\))/)
      .filter((x) => !/inset/.test(x))
      .map((x) => x.match(/rgba?\([^)]*\)/)?.[0])
      .filter((c) => c && rgba(c)[3] > 0);
    const strength = Math.max(ratio(fill, ground), ...rings.map((c) => ratio(over(c, fill), fill)));
    const on = el.querySelector(':scope > [aria-pressed="true"], :scope > [aria-current="page"]');
    const off = [...el.querySelectorAll(":scope > button")].filter((o) => o !== on);
    const ink = (e) => `${getComputedStyle(e).color} ${getComputedStyle(e).fontWeight}`;
    return { strength: Number(strength.toFixed(2)), apart: off.length > 0 && off.every((o) => ink(o) !== ink(on)) };
  }, mode);
const glassOf = (l) => measure(l, "glass");

for (const theme of ["light", "dark"]) {
  const pg = await page({ theme });
  const surfaces = {};
  await pg.locator(".view-actions").getByRole("button", { name: "Eksportér" }).click();
  surfaces["the export menu"] = await glassOf(pg.getByRole("menu"));
  await pg.keyboard.press("Escape");
  await pg
    .locator("aside")
    .getByRole("button", { name: /^Omnie/ })
    .click();
  surfaces["Omnie's menu"] = await glassOf(pg.locator('[data-slot="dropdown-menu-content"]'));
  await pg.keyboard.press("Escape");
  await pg.keyboard.press("Meta+k");
  await pg.locator("dialog.palette[open]").waitFor();
  surfaces["Gå til"] = await glassOf(pg.locator("dialog.palette"));
  const scrim = await pg.locator("dialog.palette").evaluate((d) => {
    const s = getComputedStyle(d, "::backdrop");
    return { blur: s.backdropFilter, tint: s.backgroundColor };
  });
  await pg.keyboard.press("Escape");
  await pg.locator(".view-actions").getByRole("button", { name: "Spørg AI" }).click();
  surfaces["Ask AI's drawer"] = await glassOf(pg.locator(".ask"));
  await pg.keyboard.press("Escape");
  await pg.locator("aside").getByRole("button", { name: "Lys", exact: true }).hover();
  surfaces["a tip"] = await glassOf(pg.locator('[data-slot="tooltip-content"]'));
  await pg.mouse.move(640, 600);
  await pg
    .locator(".places")
    .getByRole("button", { name: /^Indstillinger/ })
    .click();
  // A list: a new provider's "Start fra" (the language and the theme are segments since the audit of 2026-12-21).
  await pg.getByRole("button", { name: "Tilføj en udbyder…" }).click();
  await pg.locator("form.add-provider").getByRole("combobox", { name: "Start fra" }).click();
  surfaces["a list"] = await glassOf(pg.locator('[data-slot="select-content"]'));
  await pg.keyboard.press("Escape");
  await pg.getByRole("button", { name: "Fjern Anthropic · claude-opus-5-5" }).click();
  surfaces.Confirm = await glassOf(pg.getByRole("alertdialog"));
  const overlay = await pg.locator('[data-slot="alert-dialog-overlay"]').evaluate((o) => {
    const s = getComputedStyle(o);
    return { blur: s.backdropFilter, tint: s.backgroundColor };
  });
  await pg.keyboard.press("Escape");
  for (const [name, s] of Object.entries(surfaces)) {
    check(`${name} is a solid pane, nothing blurred (${theme})`, s.liquid && s.solid && s.blur.trim() === "none", JSON.stringify(s));
    check(`…its edge stands off its fill by 1.3:1 or more (${theme})`, s.step >= 1.3, String(s.step));
  }
  // The page under them is only tinted, never blurred: its figures stay sharp (the owner: the money stays crisp).
  check(
    `Gå til's and Confirm's dimmed page is tinted, not blurred (${theme})`,
    scrim.blur === "none" && overlay.blur === "none" && scrim.tint !== "rgba(0, 0, 0, 0)" && overlay.tint !== "rgba(0, 0, 0, 0)",
    JSON.stringify({ scrim, overlay }),
  );
  await close(pg);
}

// The glass's text contrast, on the rendered pixels: Omnie's menu, open, is moved over the strongest things the page
// puts behind glass (dark figures, a red overrun, a primary button), its words and icons made see-through, and every
// pixel of its pane (inside its rim) is measured against every colour text on glass takes (Ink, Ink 2, Ink 3, glass blue,
// amber, green and red, as glass draws them). The least
// must be 4.5:1 or more: the blur and the lift (or, at night, the dimming) hold it, not the opacity alone.
const scratch = await browser.newPage();
const leastOver = (png, texts) =>
  scratch.evaluate(
    async ([b64, colours]) => {
      const img = new Image();
      img.src = `data:image/png;base64,${b64}`;
      await img.decode();
      const c = document.createElement("canvas");
      c.width = img.width;
      c.height = img.height;
      const ctx = c.getContext("2d");
      ctx.drawImage(img, 0, 0);
      const d = ctx.getImageData(0, 0, c.width, c.height).data;
      const lin = (v) => {
        const x = v / 255;
        return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
      };
      const lum = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
      const ratio = (x, y) => (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
      const inks = colours.map(([name, t]) => [`${name} ${t}`, lum(t.match(/[\d.]+/g).map(Number))]);
      const least = {};
      for (const [name] of inks) least[name] = { ratio: 99, at: "" };
      // And how far the pane's pixels range, in 8-bit grey: the frost showing what is behind it.
      let lo = 255;
      let hi = 0;
      for (let i = 0; i < d.length; i += 4) {
        const L = lum([d[i], d[i + 1], d[i + 2]]);
        const grey = (d[i] + d[i + 1] + d[i + 2]) / 3;
        lo = Math.min(lo, grey);
        hi = Math.max(hi, grey);
        for (const [name, l] of inks) {
          const r = ratio(l, L);
          if (r < least[name].ratio) least[name] = { ratio: Number(r.toFixed(2)), at: `rgb(${d[i]}, ${d[i + 1]}, ${d[i + 2]})` };
        }
      }
      return { least, spread: Math.round(hi - lo) };
    },
    [png.toString("base64"), texts],
  );
// Playwright's WebKit screenshots don't paint backdrop-filter (nor does WKWebView's takeSnapshot; the window as the Mac
// draws it does), so under WebKit there is no glass in the pixels to measure: these checks run in Chrome only.
const NO_GLASS_IN_SHOTS = "Playwright's WebKit screenshots don't paint backdrop-filter";
/** What the glass is measured over: the same list names the checks run in Chrome and the ones skipped in WebKit. */
const BACKDROPS = ["dark figures", "a red overrun", "a primary button"];
if (ENGINE === "webkit")
  for (const theme of ["light", "dark"]) {
    for (const what of BACKDROPS)
      skip(`text on glass stays 4.5:1 or more over ${what}, on the rendered pixels (${theme})`, NO_GLASS_IN_SHOTS);
    if (theme === "light") skip(`the glass shows the figures behind it, blurred (${theme})`, NO_GLASS_IN_SHOTS);
  }
for (const theme of ENGINE === "webkit" ? [] : ["light", "dark"]) {
  const pg = await page({ theme });
  // The colours words take on glass (read inside a pane: glass may deepen the quiet ink and the status hues).
  const inks = await pg.evaluate(() => {
    const pane = document.createElement("div");
    pane.className = "liquid";
    document.body.append(pane);
    const colours = ["--ink", "--ink-2", "--ink-3", "--accent", "--warn", "--good", "--bad"].map((name) => {
      const probe = document.createElement("span");
      probe.style.color = `var(${name})`;
      pane.append(probe);
      return [name, getComputedStyle(probe).color];
    });
    pane.remove();
    return colours;
  });
  const behind = {
    "dark figures": pg.locator(".kpis .kpi-value").first(),
    "a red overrun": pg.locator("table.list-table .track > .bg-bad").first(),
    "a primary button": pg.locator(".ask button[type=submit]"),
  };
  if (Object.keys(behind).join("|") !== BACKDROPS.join("|"))
    throw new Error(`liquid-checks: the backdrops measured (${Object.keys(behind)}) aren't BACKDROPS (${BACKDROPS})`);
  const found = {};
  for (const [what, target] of Object.entries(behind)) {
    if (what === "a primary button") {
      await pg.locator(".view-actions").getByRole("button", { name: "Spørg AI" }).click();
      await pg.locator(".ask textarea").fill("Hvorfor?");
    }
    await pg.mouse.move(640, 880);
    await pg
      .locator("aside")
      .getByRole("button", { name: /^Omnie/ })
      .click();
    const menu = pg.locator('[data-slot="dropdown-menu-content"]');
    await menu.waitFor();
    await pg.waitForTimeout(450);
    const at = await target.boundingBox();
    await menu.evaluate((m, t) => {
      for (const el of m.querySelectorAll("*")) {
        el.style.setProperty("color", "transparent", "important");
        el.style.setProperty("visibility", el.matches("svg, svg *, [role=separator]") ? "hidden" : "visible");
      }
      const r = m.getBoundingClientRect();
      const wrapper = m.parentElement;
      wrapper.style.setProperty(
        "transform",
        `translate(${Math.round(t.x + t.width / 2 - r.width / 2)}px, ${Math.round(t.y + t.height / 2 - r.height / 2)}px)`,
        "important",
      );
    }, at);
    await pg.waitForTimeout(150);
    const r = await menu.boundingBox();
    // Inside the rim (its 1px edge, the light lines inside it, and its 12px corners), where words sit.
    const png = await pg.screenshot({ clip: { x: r.x + 8, y: r.y + 4, width: r.width - 16, height: r.height - 8 } });
    found[what] = await leastOver(png, inks);
    await pg.keyboard.press("Escape");
  }
  for (const [what, { least }] of Object.entries(found)) {
    const worst = Math.min(...Object.values(least).map((l) => l.ratio));
    check(`text on glass stays 4.5:1 or more over ${what}, on the rendered pixels (${theme})`, worst >= 4.5, JSON.stringify(least));
  }
  // Solid: over the dark figures the pane is one even grey, no figure of the page showing in it.
  check(`nothing behind the pane shows in it (${theme})`, found["dark figures"].spread <= 2, `spread ${found["dark figures"].spread}`);
  await close(pg);
}
// The words on the lens: each row's chosen button, its words, icons and count made see-through, and every pixel of the
// lens under it (inside its ring and corners) measured against the button's own ink, on the rendered pixels (the lens's
// tint, its light and its sheen together), both themes.
for (const theme of ["light", "dark"]) {
  const pg = await page({ theme });
  await pg.mouse.move(640, 880);
  await pg.waitForTimeout(500);
  for (const [name, sel] of [
    ["the language's", "aside fieldset >> nth=0"],
    ["the theme's", "aside fieldset >> nth=1"],
    ["the filter's", "fieldset.tabs"],
    ["the places'", "nav.places"],
  ]) {
    const on = pg.locator(sel).locator(':scope > [aria-pressed="true"], :scope > [aria-current="page"]');
    const ink = await on.evaluate((b) => {
      const colour = getComputedStyle(b).color;
      // At once: the buttons ease their colour, so with no transition.
      b.style.setProperty("transition", "none", "important");
      b.style.setProperty("color", "transparent", "important");
      for (const el of b.querySelectorAll("*")) el.style.setProperty("visibility", "hidden", "important");
      return colour;
    });
    const r = await on.boundingBox();
    // Inside the ring and the rounded corners (radius 7 to 9px): 8px in from the sides, 3px from top and foot.
    const png = await pg.screenshot({ clip: { x: r.x + 8, y: r.y + 3, width: r.width - 16, height: r.height - 6 } });
    const { least } = await leastOver(png, [["ink", ink]]);
    const worst = Object.values(least)[0];
    check(
      `${name} lens keeps its words 4.5:1 or more, on the rendered pixels (${theme})`,
      worst.ratio >= 4.5,
      `${worst.ratio} at ${worst.at}`,
    );
  }
  await close(pg);
}
await scratch.close();

// The money stays solid: the list, the key figures and a project's panels blur nothing and let nothing through.
{
  const pg = await page();
  const solid = async () =>
    pg.evaluate(() =>
      [...document.querySelectorAll('[data-slot="card"], .kpis > .kpi, table.list-table, .track')].map((el) => {
        const s = getComputedStyle(el);
        // A section has no box of its own (DESIGN.md: structure felt, not drawn): what it stands on is the first solid
        // ground behind it, which has to be there and blur nothing either.
        let behind = el;
        while (behind.parentElement && getComputedStyle(behind).backgroundColor === "rgba(0, 0, 0, 0)") behind = behind.parentElement;
        const ground = getComputedStyle(behind);
        return { cls: el.className.split(" ")[0], blur: s.backdropFilter, alpha: ground.backgroundColor, under: ground.backdropFilter };
      }),
    );
  const list = await solid();
  await pg.getByRole("button", { name: "Strandvejen 12" }).click();
  await pg.locator(".crumbs").waitFor();
  await pg.locator(".track.dotted").first().waitFor();
  const project = await solid();
  const all = [...list, ...project];
  const panes = all.filter((s) => s.cls !== "track" && !s.cls.startsWith("list-table"));
  check(
    "the money's panes, tables and bars blur nothing",
    all.length >= 10 && all.every((s) => s.blur === "none"),
    `${all.length} · ${JSON.stringify(all.filter((s) => s.blur !== "none"))}`,
  );
  check(
    "…and every panel and key figure stands on solid ground",
    panes.length >= 8 &&
      panes.every((s) => !/rgba\(.*,\s*0?\.\d+\)$/.test(s.alpha) && s.alpha !== "rgba(0, 0, 0, 0)" && s.under === "none"),
    JSON.stringify(panes.filter((s) => /rgba/.test(s.alpha))),
  );
  await close(pg);
}

// The lens follows the pressed choice, in both groups, after a click (and its spring has settled).
{
  const pg = await page({ theme: "dark" });
  const rows = {
    language: pg.locator("aside fieldset").nth(0),
    theme: pg.locator("aside fieldset").nth(1),
    filter: pg.locator("fieldset.tabs"),
  };
  const before = { language: await lensOf(rows.language), theme: await lensOf(rows.theme), filter: await lensOf(rows.filter) };
  check(
    "the lens sits under each row's pressed choice from the start",
    sits(before.language) && sits(before.theme) && sits(before.filter),
    JSON.stringify(before),
  );
  await rows.language.getByRole("button", { name: "EN", exact: true }).click();
  await pg.getByRole("heading", { name: "Projects", level: 1 }).waitFor();
  await rows.theme.getByRole("button", { name: "Light", exact: true }).click();
  await rows.filter.locator(".tab", { hasText: "Over budget" }).click();
  await pg.mouse.move(640, 880);
  await pg.waitForTimeout(600);
  const after = { language: await lensOf(rows.language), theme: await lensOf(rows.theme), filter: await lensOf(rows.filter) };
  check(
    "after a click, the language's lens has moved to EN and sits under it",
    sits(after.language) && after.language.label === "EN" && after.language.lens[0] > before.language.lens[0],
    JSON.stringify(after.language),
  );
  check(
    "…the theme's to Light",
    sits(after.theme) && after.theme.label === "Light" && after.theme.lens[0] > before.theme.lens[0],
    JSON.stringify(after.theme),
  );
  check(
    "…and the filter's to Over budget, its width too",
    sits(after.filter) && after.filter.label.startsWith("Over budget") && after.filter.lens[0] > before.filter.lens[0],
    JSON.stringify(after.filter),
  );
  await rows.filter.locator(".tab", { hasText: "Missing data" }).click();
  await pg.waitForTimeout(600);
  const third = await lensOf(rows.filter);
  check("…and on again, to Missing data", sits(third) && third.label.startsWith("Missing data"), JSON.stringify(third));
  // The sidebar's places: the lens under the current one follows it down the list, past the group label.
  const places = pg.locator("nav.places");
  const home = await lensOf(places);
  await places.getByRole("button", { name: /^Timeline/ }).click();
  await pg.waitForTimeout(600);
  const timeline = await lensOf(places);
  await places.getByRole("button", { name: /^Settings/ }).click();
  await pg.waitForTimeout(600);
  const settingsAt = await lensOf(places);
  check(
    "the places' lens sits under the current place, and follows it to Timeline and Settings",
    sits(home) &&
      home.label.startsWith("Projects") &&
      sits(timeline) &&
      timeline.label.startsWith("Timeline") &&
      timeline.lens[1] > home.lens[1] &&
      sits(settingsAt) &&
      settingsAt.label.startsWith("Settings") &&
      settingsAt.lens[1] > timeline.lens[1],
    JSON.stringify({ home, timeline, settingsAt }),
  );
  await close(pg);
}

// The lens stands out from its row by 3:1 or more (its ring over its fill against the row), and a pressed choice is
// told apart from the others by its own ink too, lens or not.
for (const theme of ["light", "dark"]) {
  const pg = await page({ theme });
  for (const [name, sel] of [
    ["the language", "aside fieldset >> nth=0"],
    ["the theme", "aside fieldset >> nth=1"],
    ["the filter", "fieldset.tabs"],
  ]) {
    const r = await measure(pg.locator(sel), "lens");
    check(`${name}'s lens stands out by 3:1 or more (${theme})`, r.strength >= 3, String(r.strength));
    check(`…and its pressed choice is told apart by its own ink (${theme})`, r.apart, JSON.stringify(r));
  }
  // The current place is told apart by its own ink and weight too.
  const place = await measure(pg.locator("nav.places"), "lens");
  check(`the current place is told apart by its own ink (${theme})`, place.apart, JSON.stringify(place));
  await close(pg);
}

// Each move, frame by frame (rAF): a long hop along the filter and back never takes the lens outside its row (nor
// grows the row's scrolling), and overshoots 4px at most, at a window where the row fits and one where it scrolls;
// between the sidebar's groups of places it doesn't slide over the label, it is simply there.
for (const width of [1280, 560]) {
  const pg = await page({ width });
  const frames = (sel, act) =>
    pg.evaluate(
      async ([s, a]) => {
        const row = document.querySelector(s);
        const out = [];
        let go = true;
        const tick = () => {
          const b = getComputedStyle(row, "::before");
          const m = b.transform.match(/matrix\(([^)]+)\)/);
          const [, , , , x, y] = m ? m[1].split(",").map(Number) : [0, 0, 0, 0, 0, 0];
          // The row's content edge this frame, from its choices alone (a pressed tab is 500, so the tabs' widths move a
          // little with the choice): the lens must stay inside it and never add to the row's scrolling.
          const last = row.lastElementChild;
          const pr = Number.parseFloat(getComputedStyle(row).paddingRight);
          const cr = last.offsetLeft + last.offsetWidth + pr;
          // The same edge unrounded: what scrollWidth follows (offsetLeft and offsetWidth are whole pixels).
          const real = last.getBoundingClientRect().right - row.getBoundingClientRect().left - row.clientLeft + row.scrollLeft + pr;
          out.push({
            x,
            y,
            w: Number.parseFloat(b.width),
            h: Number.parseFloat(b.height),
            sw: row.scrollWidth,
            cw: row.clientWidth,
            cr,
            real,
          });
          if (go) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
        await new Promise((r) => requestAnimationFrame(r));
        document.querySelector(a).click();
        await new Promise((r) => setTimeout(r, 600));
        go = false;
        const on = row.querySelector(':scope > [aria-pressed="true"], :scope > [aria-current="page"]');
        return { out, target: { x: on.offsetLeft, y: on.offsetTop }, from: out[0] };
      },
      [sel, act],
    );
  /** Until a row's lens is still: three frames in a row drawn where its row says it is (at most 2s). */
  const still = (sel) =>
    pg.evaluate(async (s) => {
      const row = document.querySelector(s);
      let same = 0;
      for (let i = 0; i < 120 && same < 3; i++) {
        await new Promise((r) => requestAnimationFrame(r));
        const m = getComputedStyle(row, "::before").transform.match(/matrix\(([^)]+)\)/);
        const [, , , , x, y] = m ? m[1].split(",").map(Number) : [0, 0, 0, 0, Number.NaN, Number.NaN];
        const at = (v) => Number.parseFloat(row.style.getPropertyValue(v));
        same = Math.abs(x - at("--lens-x")) < 0.01 && Math.abs(y - at("--lens-y")) < 0.01 ? same + 1 : 0;
      }
      return same >= 3;
    }, sel);
  const row = await pg.locator("fieldset.tabs").evaluate((r) => ({ sw: r.scrollWidth, cw: r.clientWidth }));
  const away = await frames("fieldset.tabs", "fieldset.tabs > .tab:last-child");
  const back = await frames("fieldset.tabs", "fieldset.tabs > .tab:first-child");
  const hop = [...away.out, ...back.out];
  const outside = Math.max(...hop.map((f) => Math.max(f.x + f.w - f.cr, -f.x)));
  const added = Math.max(...hop.map((f) => f.sw - Math.max(f.cw, Math.ceil(f.real))));
  const flips = new Set(hop.map((f) => f.sw > f.cw)).size > 1;
  // At 560px the row scrolls (its content wider than it); at 1280px it doesn't. Either way, the hop never changes that. (It
  // was 760px, until the places went into a drawer below 900px and gave the row the window's width, where it fits.)
  check(
    `a long hop along the filter, there and back, stays inside the row and leaves its scrolling as it was (${width}px${row.sw > row.cw ? ", the row scrolling" : ""})`,
    outside <= 0.5 && added <= 0 && !flips && (width === 1280 ? row.sw <= row.cw : row.sw > row.cw),
    JSON.stringify({ outside: outside.toFixed(2), added, flips, rowScroll: row.sw, rowWidth: row.cw }),
  );
  const past = Math.max(Math.max(...away.out.map((f) => f.x)) - away.target.x, back.target.x - Math.min(...back.out.map((f) => f.x)));
  check(
    `…overshooting its target by 4px at most (${width}px)`,
    past <= 4 && Math.abs(away.target.x - away.from.x) > 300,
    `${past.toFixed(1)}px past, over ${Math.abs(away.target.x - away.from.x).toFixed(0)}px`,
  );
  if (width === 1280) {
    // The sidebar: Projekter (Overblik) to Indstillinger (Opsætning), past the label between them, from a still lens.
    const settled = await still("nav.places");
    const places = await frames("nav.places", "nav.places > button[aria-keyshortcuts]:last-of-type");
    const ys = [...new Set(places.out.map((f) => f.y))];
    check(
      "between the sidebar's groups the lens is simply there, never over the label between",
      settled && ys.length === 2,
      `${settled ? "" : "never still before; "}${ys.join(" → ")}`,
    );
    // And the ink moves with it at once: no place eases its colour, so the one left is never in the chosen ink beside
    // the lens that has already arrived.
    const eased = await pg
      .locator("nav.places > button")
      .evaluateAll((bs) => bs.map((b) => getComputedStyle(b).transitionProperty).filter((t) => /(^|,\s*)(color|all)(,|$)/.test(t)));
    check("a place's ink changes at once, with the lens", eased.length === 0, JSON.stringify(eased));
  }
  await close(pg);
}

// A bar draws in once, the first time it appears in the session: on the list's first showing it draws in; back on the
// list from another place (the list mounted afresh), and then after a filter click, its bars are simply there.
{
  const pg = await page();
  const first = await pg
    .locator("table.list-table .track > div")
    .first()
    .evaluate((d) => getComputedStyle(d).animationName);
  check("a bar draws in the first time it appears", first === "draw-in", first);
  // Marks this document: a page reloaded in between (load-boundary.tsx reloads once when a place's code fails to load) starts the
  // session afresh, so its bars draw in again. The check's detail says whether that happened, and which row is first.
  await pg.evaluate(() => {
    window.__sameDocument = true;
  });
  // Wait for the list to be gone, not for a heading: a place changes in a transition (app.tsx, setView), so Projekter
  // and its `main h1` stay until Tidslinje's lazy code is ready. On a slow machine the check went back before Tidslinje
  // showed, the list never left, and its bars kept the draw-in class they mounted with (an animation long over, but
  // still named). That was the flake of #36, #37 and #44.
  await pg
    .locator(".places")
    .getByRole("button", { name: /^Tidslinje/ })
    .click();
  await pg.locator("table.list-table").waitFor({ state: "detached" });
  await pg
    .locator(".places")
    .getByRole("button", { name: /^Projekter/ })
    .click();
  await pg.locator("fieldset.tabs").waitFor();
  await pg.locator("fieldset.tabs .tab", { hasText: "Over budget" }).click();
  const anim = await pg
    .locator("table.list-table .track > div")
    .first()
    .evaluate((d) => getComputedStyle(d).animationName);
  const after = await pg.evaluate(() => ({
    same: window.__sameDocument === true,
    row: document.querySelector("table.list-table tbody tr")?.textContent?.slice(0, 40) ?? "",
  }));
  check(
    "a bar seen once doesn't draw in again (back on the list, then a filter click)",
    anim === "none",
    `${anim}; ${after.same ? "same document" : "the page was reloaded"}; first row ${after.row}`,
  );
  await close(pg);
}

// With motion: the lens slides with a spring and a glass button gives a little when pressed. Under reduced motion,
// neither: no transition on the lens, none on a button's transform, and nothing pressed in.
for (const reducedMotion of ["no-preference", "reduce"]) {
  const pg = await page({ reducedMotion });
  const lens = await pg.locator("fieldset.tabs").evaluate((r) =>
    getComputedStyle(r, "::before")
      .transitionDuration.split(",")
      .map((d) => Number.parseFloat(d)),
  );
  const button = pg.locator(".view-actions").getByRole("button", { name: "Eksportér" });
  const moves = await button.evaluate((b) => getComputedStyle(b).transitionProperty);
  await button.hover();
  await pg.mouse.down();
  await pg.waitForTimeout(350);
  const pressed = await button.evaluate((b) => getComputedStyle(b).transform);
  // Pressed in: the transform's own timing while held (the last of the button's transitions).
  const pressIn = await button.evaluate((b) => {
    const s = getComputedStyle(b);
    return `${s.transitionDuration.split(", ").at(-1)} ${s.transitionTimingFunction.split(/,\s*(?![^(]*\))/).at(-1)}`;
  });
  await pg.mouse.up();
  const release = await button.evaluate((b) => getComputedStyle(b).transitionDuration.split(", ").at(-1));
  await pg.keyboard.press("Escape");
  // Opening: a menu, the export menu and a list spring open (or, under reduced motion, are simply there). Gå til, opened
  // many times a day, is there at once either way (the audit of 2026-12-21).
  const opens = {};
  await pg.locator(".view-actions").getByRole("button", { name: "Eksportér" }).click();
  opens.export = await pg
    .getByRole("menu")
    .evaluate((m) => `${getComputedStyle(m).animationName} ${getComputedStyle(m).animationDuration}`);
  await pg.keyboard.press("Escape");
  await pg
    .locator("aside")
    .getByRole("button", { name: /^Omnie/ })
    .click();
  opens.menu = await pg
    .locator('[data-slot="dropdown-menu-content"]')
    .evaluate((m) => `${getComputedStyle(m).animationName} ${getComputedStyle(m).animationDuration}`);
  await pg.keyboard.press("Escape");
  await pg.keyboard.press("Meta+k");
  await pg.locator("dialog.palette[open]").waitFor();
  const palette = await pg
    .locator("dialog.palette")
    .evaluate((m) => `${getComputedStyle(m).animationName} ${getComputedStyle(m).animationDuration}`);
  // The dimmed page under Gå til is there with it, in the same frame.
  const scrim = await pg
    .locator("dialog.palette")
    .evaluate((m) => `${getComputedStyle(m, "::backdrop").animationName} ${getComputedStyle(m, "::backdrop").animationDuration}`);
  await pg.keyboard.press("Escape");
  // And Confirm's (Radix's alert dialog draws it as an element, .liquid-scrim).
  await pg
    .locator(".places")
    .getByRole("button", { name: /^Indstillinger/ })
    .click();
  await pg.getByRole("button", { name: "Fjern Anthropic · claude-opus-5-5" }).click();
  const confirmScrim = await pg
    .locator('.liquid-scrim[data-state="open"]')
    .evaluate((o) => `${getComputedStyle(o).animationName} ${getComputedStyle(o).animationDuration}`);
  await pg.keyboard.press("Escape");
  check("Gå til is there at once, with or without motion", palette.startsWith("none"), palette);
  check("Gå til's dimmed page is there with it", scrim.startsWith("none"), scrim);
  if (reducedMotion === "reduce") {
    check(
      "reduced motion: the lens doesn't slide",
      lens.every((d) => d === 0),
      lens.join(","),
    );
    check("reduced motion: a button's press has no transition", !/transform|all/.test(moves), moves);
    check("reduced motion: a pressed button stays its size", pressed === "none", pressed);
    check(
      "reduced motion: menus open without animating",
      Object.values(opens).every((o) => o.startsWith("none")),
      JSON.stringify(opens),
    );
    check("reduced motion: Confirm's dimmed page is simply there", confirmScrim.startsWith("none"), confirmScrim);
  } else {
    check(
      "with motion, the lens slides",
      lens.some((d) => d > 0.1),
      lens.join(","),
    );
    check("with motion, a glass button gives a little when pressed", /^matrix\(0\.97, 0, 0, 0\.97/.test(pressed), pressed);
    check(
      "with motion, menus spring open (240ms)",
      Object.values(opens).every((o) => o === "liquid-in 0.24s"),
      JSON.stringify(opens),
    );
    check("with motion, Confirm's dimmed page fades in with it (180ms)", confirmScrim === "scrim-in 0.18s", confirmScrim);
    check(
      "with motion, a button presses in quickly (100ms ease-out) and springs back on release (240ms)",
      pressIn === "0.1s cubic-bezier(0.2, 0, 0, 1)" && release === "0.24s",
      `${pressIn} / ${release}`,
    );
  }
  await close(pg);
}

// The theme's tips sit above their own segment (centred on it), clear of Hent nyeste on the e-conomic card above, in both
// themes and both languages, for each of the two.
for (const [theme, lang, word] of [
  ["light", "da", "Mørk"],
  ["light", "da", "Lys"],
  ["dark", "da", "Mørk"],
  ["dark", "da", "Lys"],
  ["light", "en", "Dark"],
  ["light", "en", "Light"],
  ["dark", "en", "Dark"],
  ["dark", "en", "Light"],
]) {
  const pg = await page({ theme });
  if (lang === "en") {
    await pg.locator("aside").getByRole("button", { name: "EN", exact: true }).click();
    await pg.getByRole("heading", { name: "Projects", level: 1 }).waitFor();
  }
  const trigger = pg.locator("aside").getByRole("button", { name: word, exact: true });
  await trigger.hover();
  const tip = pg.locator('[data-slot="tooltip-content"]');
  await tip.waitFor();
  await pg.waitForTimeout(200);
  const t = await tip.boundingBox();
  const b = await trigger.boundingBox();
  const read = await pg
    .locator("aside")
    .getByRole("button", { name: lang === "en" ? "Get latest" : "Hent nyeste" })
    .boundingBox();
  const said = (await tip.innerText()).trim();
  const centre = Math.abs(t.x + t.width / 2 - (b.x + b.width / 2));
  check(
    `the theme's tip (${word}) sits above its own segment, clear of ${lang === "en" ? "Get latest" : "Hent nyeste"} (${theme})`,
    said === word &&
      t.y + t.height <= b.y &&
      centre < 2 &&
      (t.y >= read.y + read.height || t.x + t.width <= read.x || t.x >= read.x + read.width),
    JSON.stringify({ t, b, read, centre }),
  );
  await close(pg);
}

// Forced colours: no lens (the pressed choice's outline says it), and nothing blurred. Five rows: Projekter's looks are one.
{
  const pg = await page({ forcedColors: "active" });
  // The page's own rows come with the projects.
  await pg.locator("main .lens").nth(1).waitFor();
  const lenses = await pg.evaluate(() => [...document.querySelectorAll(".lens")].map((r) => getComputedStyle(r, "::before").display));
  check("forced colours: no row draws its lens", lenses.length === 5 && lenses.every((d) => d === "none"), lenses.join(","));
  await pg.keyboard.press("Meta+k");
  await pg.locator("dialog.palette[open]").waitFor();
  const pal = await pg.locator("dialog.palette").evaluate((d) => ({
    blur: getComputedStyle(d).backdropFilter,
    scrim: getComputedStyle(d, "::backdrop").backdropFilter,
  }));
  await pg.keyboard.press("Escape");
  await pg.locator(".view-actions").getByRole("button", { name: "Spørg AI" }).click();
  const drawer = await pg.locator(".ask").evaluate((d) => getComputedStyle(d).backdropFilter);
  check(
    "forced colours: Gå til, its dimmed page and Ask AI blur nothing",
    pal.blur === "none" && pal.scrim === "none" && drawer === "none",
    JSON.stringify({ ...pal, drawer }),
  );
  await close(pg);
}

check("no page errors", errors.length === 0, errors.join(" | "));
console.log(results.join("\n"));
await browser.close();
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
