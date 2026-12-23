// The web build carries no Tauri (ADR-0009 decision 1): builds it with `vite build --mode web`, then fails if any of its
// files names Tauri's internals or its package (as the desktop transport, bundled by mistake, would).
// It also fails if the worker or the WebAssembly isn't a file of the build (they are never inlined), or the desktop's
// transport is in the web build, or the JavaScript of the web build's first screen is over 200 kB gzipped (ADR-0009
// decision 6; e2e/first-screen.mjs), which the desktop build's is reported beside. Usage: node e2e/web-build.mjs
// (from apps/desktop)
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { BUDGET_BYTES, describe, firstScreen, LAZY } from "./first-screen.mjs";

// `build:web` builds the WebAssembly first (scripts/wasm-web.sh), which the web build's worker imports.
execFileSync("bun", ["run", "build:web"], {
  stdio: "inherit",
  env: { ...process.env, PATH: `${join(homedir(), ".cargo", "bin")}:${process.env.PATH}` },
});
const dir = "dist-web/assets";
const files = readdirSync(dir).filter((f) => f.endsWith(".js"));
const found = files.flatMap((f) => {
  const text = readFileSync(join(dir, f), "utf8");
  return ["__TAURI_INTERNALS__", "__TAURI__", "@tauri-apps", "ipc.localhost", "tauri://"]
    .filter((needle) => text.includes(needle))
    .map((n) => `${f}: ${n}`);
});
const all = readdirSync(dir);
// And the other way: the desktop's own build carries nothing of the web's (no worker file, no wasm, none of their names).
execFileSync("bunx", ["vite", "build", "--logLevel", "error"], { stdio: "inherit" });
const desktopFiles = readdirSync("dist/assets");
const webNames = ["omnie-wasm", "omnie_wasm", "omnie worker", "showDirectoryPicker", "BroadcastChannel", "createSyncAccessHandle"];
const leaked = desktopFiles
  .filter((f) => f.endsWith(".js"))
  .flatMap((f) => webNames.filter((n) => readFileSync(join("dist/assets", f), "utf8").includes(n)).map((n) => `${f}: ${n}`));
const webScreen = firstScreen("dist-web");
const desktopScreen = firstScreen("dist");
console.log(describe("web first screen", webScreen));
console.log(describe("desktop first screen", desktopScreen));
// One language at a time, and no more of it than is said (desktop-lang.ts): the first screen carries its own Danish, not the rest of
// it nor the English desktop catalogue, each a chunk of its own. The English marker is checked in that chunk, so a changed sentence fails here
// rather than leaving this check empty.
const DA_MARK = "Siden kunne ikke indlæses.";
const DA_REST_MARK = "Læser, hvad der venter…";
const EN_MARK = "The page couldn't be loaded.";
const languages = (name, dirName, screen) => {
  const en = readdirSync(`${dirName}/assets`).filter((f) => /^desktop-en-[\w-]{8}\.js$/.test(f));
  const da = readdirSync(`${dirName}/assets`).filter((f) => /^desktop-da-[\w-]{8}\.js$/.test(f));
  const text = (files) => files.map((f) => readFileSync(join(dirName, f.file ?? `assets/${f}`), "utf8")).join("\n");
  const first = text(screen.files);
  return [
    [
      `the ${name} build has the English catalogue as a chunk of its own, with its sentences`,
      en.length === 1 && text(en).includes(EN_MARK),
    ],
    [`the ${name} first screen carries Danish, the default language`, first.includes(DA_MARK)],
    [
      `the ${name} build has the rest of the Danish as a chunk of its own, not on the first screen`,
      !first.includes(DA_REST_MARK) && da.length === 1 && text(da).includes(DA_REST_MARK),
    ],
    [
      `the ${name} first screen does not include the English desktop catalogue (the small English phase and problem names of shared.ts are in it by design)`,
      !first.includes(EN_MARK) && !screen.files.some((f) => /desktop-en-/.test(f.file)),
    ],
  ];
};
const results = [
  ...languages("web", "dist-web", webScreen),
  ...languages("desktop", "dist", desktopScreen),
  [
    `the first screen's files are the right set: the entry is counted, and none of ${LAZY.join(", ")} is${
      webScreen.problems.length + desktopScreen.problems.length ? ` (${[...webScreen.problems, ...desktopScreen.problems].join("; ")})` : ""
    }`,
    webScreen.problems.length === 0 && desktopScreen.problems.length === 0,
  ],
  [`the web build's worker is counted: ${webScreen.workers.length} started at once`, webScreen.workers.length === 1],
  [
    `the web build's first screen is ${(webScreen.gzip / 1000).toFixed(1)} kB of JavaScript gzipped, at most ${BUDGET_BYTES / 1000} kB`,
    webScreen.gzip <= BUDGET_BYTES,
  ],
  ["the desktop build has no worker file and no .wasm", !desktopFiles.some((f) => /^worker-/.test(f) || f.endsWith(".wasm"))],
  [`the desktop build names nothing of the web build's${leaked.length ? ` (${leaked.join(", ")})` : ""}`, leaked.length === 0],
  ["the worker is a file of the build", all.some((f) => /^worker-.*\.js$/.test(f))],
  ["the WebAssembly is a file of the build", all.some((f) => f.endsWith(".wasm"))],
  [`the web build has JavaScript (${files.length} files)`, files.length > 0],
  [`no file names Tauri${found.length ? ` (${found.join(", ")})` : ""}`, found.length === 0],
];
for (const [name, ok] of results) console.log(`${ok ? "PASS" : "FAIL"}  ${name}`);
process.exit(results.every(([, ok]) => ok) ? 0 : 1);
