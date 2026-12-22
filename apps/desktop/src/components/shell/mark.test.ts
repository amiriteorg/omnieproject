import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { MARK } from "./mark.tsx";

it("the browser's tab and the menu have the same octopus", () => {
  const svg = readFileSync(new URL("../../../public/omnie.svg", import.meta.url), "utf8");
  expect(/\bd="([^"]+)"/.exec(svg)?.[1]).toBe(MARK);
});
