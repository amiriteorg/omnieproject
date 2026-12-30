// `bun run portal:build`: puts the Worker's static files together in apps/portal/.assets (never committed):
//   - the built web app, apps/desktop/dist-web, built afresh every time (`bun run --cwd apps/desktop build:web`): a dist-web left
//     from another branch or an older checkout is never what gets served, tested or deployed (a reused one once had portal:e2e
//     test old pages). The build takes seconds once cargo's cache is warm,
//   - the sign-in page under /_portal/: its three HTML files (sign-in, invitation, an agent's consent), its stylesheet, the logo, the installed app's manifest and icons, and its script, bundled from web/signin.ts
//     (with @simplewebauthn/browser) into one file, so the page needs no inline script and loads only from 'self'.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const portal = join(import.meta.dir, "..");
const root = join(portal, "..", "..");
const dist = join(root, "apps", "desktop", "dist-web");
const out = join(portal, ".assets");

// The desktop app's own web build (it builds the WebAssembly first, which needs cargo on the PATH), not apps/web's. What was in
// dist-web goes first, so a build that fails or writes nothing can't leave the old files to be copied.
rmSync(dist, { recursive: true, force: true });
const built = Bun.spawnSync(["bun", "run", "--cwd", "apps/desktop", "build:web"], {
  cwd: root,
  stdio: ["inherit", "inherit", "inherit"],
  env: { ...process.env, PATH: `${join(homedir(), ".cargo", "bin")}:${process.env.PATH}` },
});
if (built.exitCode !== 0) throw new Error("the web build failed");
if (!existsSync(join(dist, "index.html"))) throw new Error("the web build wrote no index.html");
rmSync(out, { recursive: true, force: true });
cpSync(dist, out, { recursive: true });
mkdirSync(join(out, "_portal"), { recursive: true });
for (const file of ["signin.html", "invite.html", "authorize.html", "signin.css"])
  cpSync(join(portal, "web", file), join(out, "_portal", file));
for (const mark of ["omnie.svg", "omnie-tab.svg", "omnie-180.png"])
  cpSync(join(root, "apps", "desktop", "public", mark), join(out, "_portal", mark));
// What installs Omnie as an app is with the sign-in page's files: a browser asks for the manifest without the session, and it is
// installed from the sign-in page too.
for (const file of ["app.webmanifest", "app-192.png", "app-512.png", "app-mask-512.png"]) {
  cpSync(join(out, file), join(out, "_portal", file));
  rmSync(join(out, file));
}
const page = readFileSync(join(out, "index.html"), "utf8");
if (!page.includes('href="/app.webmanifest"')) throw new Error("index.html names no manifest");
writeFileSync(join(out, "index.html"), page.replace('href="/app.webmanifest"', 'href="/_portal/app.webmanifest"'));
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
