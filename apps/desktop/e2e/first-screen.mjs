// The JavaScript the first screen loads, gzipped (ADR-0009 decision 6: at most 200 kB). The first screen is the list of
// projects with the shell, so it is what index.html's module script and modulepreload links load, the static imports
// they reach, however deep, and the worker the web build starts at once; views loaded with import() (src/views/lazy.ts)
// are not on it. Each file's `import ... from "./x.js"` and `import "./x.js"` are followed. A dynamic import("./x.js") is not.
// Usage: node e2e/first-screen.mjs <dist dir>   (prints the files and exits 1 over the budget)
import { readFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

/** 200 kB, as vite and the browsers' tools count it: 1000 bytes. */
export const BUDGET_BYTES = 200_000;

/** The views and code that load on demand (src/views/lazy.ts and the dynamic imports): none may be in the first screen's
 * files, which would mean the gate counted the wrong set or something made one of them eager. "desktop-en" is the English
 * catalogue (packages/localization desktop-lang.ts) and "desktop-da" the Danish the first screen doesn't say itself: it
 * carries what it says in Danish, the default, and loads the rest with the first place opened, and English when it is
 * chosen. */
export const LAZY = [
  "grid",
  "projects-grid",
  "ask",
  "phase-filter",
  "export",
  "project",
  "settings",
  "crew",
  "timeline",
  "sources",
  "to-fix",
  "budget-edit-form",
  "close-month",
  "desktop-en",
  "desktop-da",
];

/**
 * The entry's files and their sizes: `{ files: [{ file, raw, gzip }], raw, gzip, problems }`. `dir` is a build's output.
 * What is counted: index.html's module script and every `<link rel="modulepreload">`, each with the static imports it
 * reaches, and the web build's worker, which the page starts at once (transport/web.ts `onExternalChange`), found by its
 * `new Worker(new URL(…, import.meta.url))` in a counted file, with its own static imports. The WebAssembly is not
 * JavaScript and is fetched by the worker, so it is not counted. `problems` says what makes the set unfit to measure.
 */
export function firstScreen(dir) {
  const html = readFileSync(join(dir, "index.html"), "utf8");
  const entries = [...html.matchAll(/<script[^>]*\btype="module"[^>]*\bsrc="([^"]+)"/g)].map((m) => m[1]);
  if (entries.length === 0) throw new Error(`${dir}/index.html has no module script`);
  const preloads = [...html.matchAll(/<link[^>]*\brel="modulepreload"[^>]*\bhref="([^"]+)"/g)].map((m) => m[1]);
  const seen = new Map();
  const visit = (path) => {
    if (seen.has(path)) return;
    const bytes = readFileSync(join(dir, path));
    seen.set(path, { file: path, raw: bytes.length, gzip: gzipSync(bytes, { level: 9 }).length });
    const text = bytes.toString("utf8");
    for (const m of text.matchAll(/(?:\bfrom|\bimport)\s*["']\.\/([^"']+\.js)["']/g)) visit(normalize(join(dirname(path), m[1])));
  };
  for (const src of [...entries, ...preloads]) visit(src.replace(/^\//, ""));
  const workers = [];
  for (const { file } of [...seen.values()]) {
    const text = readFileSync(join(dir, file), "utf8");
    // Vite writes the path absolute, in a template string: new Worker(new URL(`/assets/worker-x.js`,``+import.meta.url)).
    for (const m of text.matchAll(/new Worker\(\s*new URL\(\s*[`"']([^`"']+\.js)[`"']\s*,[^)]*import\.meta\.url/g)) {
      workers.push(m[1].startsWith("/") ? m[1].slice(1) : normalize(join(dirname(file), m[1])));
    }
  }
  for (const w of workers) visit(w);
  const files = [...seen.values()];
  const named = (f) => f.file.replace(/^assets\//, "").replace(/-[\w-]{8}\.js$/, "");
  const problems = [];
  if (!entries.every((e) => seen.has(e.replace(/^\//, "")))) problems.push("the entry script is not in the counted set");
  for (const f of files) if (LAZY.includes(named(f))) problems.push(`${f.file} is on the first screen, but loads on demand`);
  return { files, workers, raw: files.reduce((n, f) => n + f.raw, 0), gzip: files.reduce((n, f) => n + f.gzip, 0), problems };
}

/** A report of the first screen as lines, the biggest file first. */
export function describe(name, screen) {
  const kb = (n) => `${(n / 1000).toFixed(1)} kB`;
  return [
    `${name}: ${screen.files.length} files, ${kb(screen.raw)} raw, ${kb(screen.gzip)} gzipped`,
    ...[...screen.files].sort((a, b) => b.gzip - a.gzip).map((f) => `    ${kb(f.gzip).padStart(9)} gzip  ${f.file}`),
  ].join("\n");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const screen = firstScreen(process.argv[2] ?? "dist-web");
  console.log(describe(process.argv[2] ?? "dist-web", screen));
  for (const p of screen.problems) console.log(`PROBLEM  ${p}`);
  process.exit(screen.gzip <= BUDGET_BYTES && screen.problems.length === 0 ? 0 : 1);
}
