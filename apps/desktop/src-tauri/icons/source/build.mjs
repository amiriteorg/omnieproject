// Builds every icon from src/lib/mark.ts, the owner's mark (README.md here): white on a near-black tile, a
// 1024 px master with the tile rounded as the macOS grid has it (824 px, radius 186), then `tauri icon` into a temporary
// folder, of which only the files tauri.conf.json names (and icon.png) are copied into icons/; and public/omnie-180.png, the
// home screen's on an iPad or iPhone, square, as iOS rounds it itself. The installed web app's are public/app-192.png and
// app-512.png, the same rounded tile to its edges, and app-mask-512.png, square, its mark inside the circle Android may cut.
// Run from this folder: node build.mjs, or with --web for those in public/ alone
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const icons = join(here, "..");
const desktop = join(here, "..", "..", "..");
const { launch } = await import(join(desktop, "e2e", "browser.mjs"));

const { MARK } = await import(join(desktop, "src", "lib", "mark.ts"));
const mark = (size) =>
  `<svg viewBox="0 0 60 60" width="${size}" height="${size}" style="display:block"><path fill="#f7f8f8" fill-rule="evenodd" d="${MARK}"/></svg>`;
const tile = `<div style="position:absolute;left:100px;top:100px;width:824px;height:824px;border-radius:186px;background:#0f1011;
  display:grid;place-items:center">${mark(536)}</div>`;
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
      `<html><body style="margin:0;height:180px;display:grid;place-items:center;background:#0f1011">${mark(116)}</body></html>`,
    );
    await home.screenshot({ path: join(desktop, "public", "omnie-180.png") });
    const app = async (name, size, inner, radius) => {
      const at = await browser.newPage({ viewport: { width: size, height: size } });
      await at.setContent(
        `<html><body style="margin:0;background:transparent"><div style="width:${size}px;height:${size}px;border-radius:${radius}px;background:#0f1011;display:grid;place-items:center">${mark(inner)}</div></body></html>`,
      );
      await at.screenshot({ path: join(desktop, "public", name), omitBackground: true });
    };
    await app("app-192.png", 192, 124, 43);
    await app("app-512.png", 512, 332, 115);
    await app("app-mask-512.png", 512, 272, 0);
  } finally {
    await browser.close();
  }

  if (process.argv.includes("--web")) process.exit(0);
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
