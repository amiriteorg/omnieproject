import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { MARK, MARK_TAB } from "./mark.ts";

it.each([
  ["omnie.svg", MARK],
  ["omnie-tab.svg", MARK_TAB],
])("public/%s is the same mark as the app's", (file, mark) => {
  const svg = readFileSync(new URL(`../../public/${file}`, import.meta.url), "utf8");
  expect([...svg.matchAll(/\bd="([^"]+)"/g)].map((m) => m[1])).toEqual([mark]);
});
