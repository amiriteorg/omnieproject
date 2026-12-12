import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Tailwind generates only the utilities used in the files index.css names with @source. A component file left out of
// that list loses every class used only there, silently, in the built CSS (web-source.tsx did, after #127). Every .ts or
// .tsx file under src that sets a class (className=, or a helper that makes one: a call of cn() or cva(); utils.ts, which defines cn, sets none) must be covered: named
// itself, or inside a named folder; and every name in the list must exist.
const src = fileURLToPath(new URL("..", import.meta.url));
// Comments are cut first: an @source written in one is not one.
const css = readFileSync(join(src, "index.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const sources = [...css.matchAll(/@source\s+"\.\/([^"]+)"/g)].map((m) => m[1] ?? "");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(name) && !name.includes(".test.") ? [path] : [];
  });
}

describe("Tailwind's @source list", () => {
  it("names at least the app and its views", () => {
    expect(sources).toContain("app.tsx");
    expect(sources.length).toBeGreaterThan(10);
  });

  it("names only files and folders that exist", () => {
    expect(sources.filter((s) => !existsSync(join(src, s)))).toEqual([]);
  });

  it("covers every component file that sets a class", () => {
    const missing = sourceFiles(src)
      .filter((file) => /className=|(?<!function )\bcn\(|\bcva\(/.test(readFileSync(file, "utf8")))
      .map((file) => relative(src, file).split("\\").join("/"))
      .filter((file) => !sources.some((s) => file === s || file.startsWith(`${s}/`)));
    expect(missing).toEqual([]);
  });
});
