import { desktopUi } from "@omnie/localization";
import { expect, test } from "vitest";
import { parted } from "./ask-first.ts";

test("a question is its title, what follows from it its text", () => {
  expect(parted("Fjern Bo? Agenten mister adgangen.")).toEqual(["Fjern Bo?", "Agenten mister adgangen."]);
  expect(parted("Fjern Bo?")).toEqual(["Fjern Bo?", undefined]);
});

test("every question asked first has a title that asks, in both languages", () => {
  for (const lang of ["da", "en"] as const) {
    const { portal } = desktopUi(lang);
    const asked = Object.entries(portal).filter(([key, text]) => key.endsWith("Confirm") && typeof text === "string");
    expect(asked.length).toBeGreaterThan(8);
    for (const [key, text] of asked) expect(parted(text as string)[0], `${lang} ${key}`).toMatch(/\?$/);
  }
});
