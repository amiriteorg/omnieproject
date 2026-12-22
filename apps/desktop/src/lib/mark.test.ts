import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { MARK, MARK_JOINS } from "./mark.ts";

it("the browser's tab and the menu have the same octopus", () => {
  const svg = readFileSync(new URL("../../public/omnie.svg", import.meta.url), "utf8");
  const drawn = [...svg.matchAll(/\bd="([^"]+)"/g)].map((m) => m[1]);
  expect(drawn).toContain(MARK);
  expect(drawn).toContain(MARK_JOINS);
});
