// `bun run portal:build`: puts the Worker's static files together in apps/portal/.assets (never committed):
//   - the built web app, apps/desktop/dist-web (built first, `bun run --cwd apps/desktop build:web`, if it isn't there),
//   - the sign-in page under /_portal/: its two HTML files, its stylesheet, the logo, and its script, bundled from web/signin.ts
//     (with @simplewebauthn/browser) into one file, so the page needs no inline script and loads only from 'self'.
import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const portal = join(import.meta.dir, "..");
const root = join(portal, "..", "..");
const dist = join(root, "apps", "desktop", "dist-web");
const out = join(portal, ".assets");

if (!existsSync(join(dist, "index.html"))) {
  // The desktop app's own web build (it builds the WebAssembly first, which needs cargo on the PATH), not apps/web's.
  const built = Bun.spawnSync(["bun", "run", "--cwd", "apps/desktop", "build:web"], {
    cwd: root,
    stdio: ["inherit", "inherit", "inherit"],
    env: { ...process.env, PATH: `${join(homedir(), ".cargo", "bin")}:${process.env.PATH}` },
  });
  if (built.exitCode !== 0) throw new Error("the web build failed");
}
rmSync(out, { recursive: true, force: true });
cpSync(dist, out, { recursive: true });
mkdirSync(join(out, "_portal"), { recursive: true });
for (const file of ["signin.html", "invite.html", "signin.css"]) cpSync(join(portal, "web", file), join(out, "_portal", file));
cpSync(join(root, "apps", "desktop", "public", "omnie.webp"), join(out, "_portal", "omnie.webp"));
const bundled = await Bun.build({
  entrypoints: [join(portal, "web", "signin.ts")],
  outdir: join(out, "_portal"),
  target: "browser",
  format: "esm",
  minify: true,
  naming: "signin.js",
});
if (!bundled.success) {
  for (const entry of bundled.logs) console.error(entry);
  throw new Error("the sign-in script didn't bundle");
}
console.log(`portal assets: ${out}`);
