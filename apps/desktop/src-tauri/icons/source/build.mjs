// Builds every icon the app ships from omnie-glass.jpg, the owner's render of the frosted-glass octopus on white
// (2000 px, given 2026-12-10): a 1024 px master, the render on a white rounded tile (824 px, radius 186, the macOS
// grid) with transparent corners and the glass's own cool edge, then `tauri icon` into a temporary folder, of which only
// the files tauri.conf.json names (and icon.png) are copied into icons/. Run from this folder: node build.mjs
//
// The in-app mark, public/omnie.webp, is the standalone octopus cut from omnie-glass.jpg's white ground with an alpha
// matte, on no tile (see README.md here); this script does not make it.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const icons = join(here, "..");
const desktop = join(here, "..", "..", "..");
const { launch } = await import(join(desktop, "e2e", "browser.mjs"));

const render = `data:image/jpeg;base64,${readFileSync(join(here, "omnie-glass.jpg")).toString("base64")}`;
const tile = `<div id="tile" style="position:absolute;left:100px;top:100px;width:824px;height:824px;border-radius:186px;
  overflow:hidden;background:#fff;box-shadow:inset 0 0 0 1.5px rgba(64,86,114,0.16)">
  <img src="${render}" style="display:block;width:100%;height:100%;object-fit:cover"></div>`;
const work = mkdtempSync(join(tmpdir(), "omnie-icon-"));
try {
  const master = join(work, "master.png");
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1024, height: 1024 } });
    await page.setContent(
      `<html><body style="margin:0;width:1024px;height:1024px;position:relative;background:transparent">${tile}</body></html>`,
    );
    await page.locator("img").evaluate((img) => img.decode());
    await page.screenshot({ path: master, omitBackground: true, clip: { x: 0, y: 0, width: 1024, height: 1024 } });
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
