// Builds every icon from src/lib/mark.ts, the octopus in one flat colour with its folds (README.md here): white on a near-black tile, a
// 1024 px master with the tile rounded as the macOS grid has it (824 px, radius 186), then `tauri icon` into a temporary
// folder, of which only the files tauri.conf.json names (and icon.png) are copied into icons/; and public/omnie-180.png, the
// home screen's on an iPad or iPhone, square, as iOS rounds it itself. Run from this folder: node build.mjs
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const icons = join(here, "..");
const desktop = join(here, "..", "..", "..");
const { launch } = await import(join(desktop, "e2e", "browser.mjs"));

const { MARK, MARK_EYE: eye, MARK_FOLDS, MARK_JOINS } = await import(join(desktop, "src", "lib", "mark.ts"));
const eyeAt = (cx, turn) =>
  `<ellipse cx="${cx}" cy="${eye.cy}" rx="${eye.rx}" ry="${eye.ry}" transform="rotate(${turn} ${cx} ${eye.cy})"/>`;
// Every fold, as the icon is seen large; the small icons are the same picture made smaller.
const octopus = (size) =>
  `<svg viewBox="0 0 64 64" width="${size}" height="${size}" style="display:block"><mask id="cut"><path fill="#fff" d="M0 0h64v64H0z"/>
  <path d="${MARK_FOLDS}${MARK_JOINS}" fill="none" stroke="#000" stroke-width="0.8" stroke-linecap="round"/>${eyeAt(eye.cx, eye.turn)}${eyeAt(66 - eye.cx, -eye.turn)}</mask>
  <path fill="#f7f7f5" d="${MARK}" mask="url(#cut)"/></svg>`;
const tile = `<div style="position:absolute;left:100px;top:100px;width:824px;height:824px;border-radius:186px;background:#0f0f0e;
  display:grid;place-items:center">${octopus(640)}</div>`;
const work = mkdtempSync(join(tmpdir(), "omnie-icon-"));
try {
  const master = join(work, "master.png");
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1024, height: 1024 } });
    await page.setContent(
      `<html><body style="margin:0;width:1024px;height:1024px;position:relative;background:transparent">${tile}</body></html>`,
    );
    await page.screenshot({ path: master, omitBackground: true, clip: { x: 0, y: 0, width: 1024, height: 1024 } });
    const home = await browser.newPage({ viewport: { width: 180, height: 180 } });
    await home.setContent(
      `<html><body style="margin:0;height:180px;display:grid;place-items:center;background:#0f0f0e">${octopus(142)}</body></html>`,
    );
    await home.screenshot({ path: join(desktop, "public", "omnie-180.png") });
  } finally {
    await browser.close();
  }

  const out = join(work, "out");
  // The app's own Tauri CLI (package.json's "tauri" script), never a package fetched by name. icon.icns comes out with
  // its chunks in a different order on each run, so it shows as changed in git even when the icon hasn't.
  execFileSync("bun", ["run", "tauri", "icon", master, "--output", out], { cwd: desktop, stdio: "inherit" });
  for (const name of ["32x32.png", "128x128.png", "128x128@2x.png", "icon.icns", "icon.ico", "icon.png"]) {
    copyFileSync(join(out, name), join(icons, name));
  }
  console.log("icons written");
} finally {
  rmSync(work, { recursive: true, force: true });
}
