import { describe, expect, it } from "vitest";
import {
  BUDGETARK_DIR,
  channelName,
  copiedName,
  FILE_BYTES,
  folderHandleKey,
  isBudgetFile,
  keyOf,
  LOCAL_SCOPE,
  lockName,
  MAX_FILES,
  personScope,
  SETTINGS_FILE,
  startupLock,
} from "./layout.ts";

const ORG = "7c1e2f4a-0b3d-4e5f-8a9b-1c2d3e4f5a6b";

describe("the layout", () => {
  it("keeps the plain web build's one person under local/local, as it always has", () => {
    expect(LOCAL_SCOPE).toEqual(["local", "local"]);
    expect(keyOf(LOCAL_SCOPE)).toBe("local/local");
    expect(SETTINGS_FILE).toBe("settings.json");
    expect(BUDGETARK_DIR).toBe("budgetark");
  });

  it("keeps a signed-in person under /<organization>/<user>/, and refuses IDs that aren't the portal's (W3b)", () => {
    expect(personScope(ORG, "u1")).toEqual([ORG, "u1"]);
    for (const [org, user] of [
      [ORG.toUpperCase(), "u1"],
      ["local", "u1"],
      ["../x", "u1"],
      [ORG, "../x"],
      [ORG, "a/b"],
      [ORG, ""],
      [ORG, "x".repeat(65)],
      [ORG, "local"],
    ] as const) {
      expect(personScope(org, user), `${org} ${user}`).toBeNull();
    }
  });

  it("names the folder handle, the locks and the channel after the person, so another person's can't be the same", () => {
    expect(folderHandleKey(LOCAL_SCOPE)).toBe("local/local/budget-folder");
    expect(lockName(LOCAL_SCOPE, "settings.json")).toBe("omnie:local/local:settings.json");
    expect(lockName(LOCAL_SCOPE, "settings.json")).not.toBe(lockName(LOCAL_SCOPE, "budgetark"));
    expect(channelName(LOCAL_SCOPE)).toBe("omnie:local/local");
    const a = personScope(ORG, "u1");
    const b = personScope(ORG, "u2");
    if (!a || !b) throw new Error("the premise: both are scopes");
    for (const name of [folderHandleKey, channelName, startupLock, (s: typeof a) => lockName(s, "settings.json")]) {
      expect(name(a)).not.toBe(name(b));
      expect(name(a)).not.toBe(name(LOCAL_SCOPE));
    }
  });

  it("has the desktop's limits", () => {
    expect(FILE_BYTES).toBe(20 * 1024 * 1024);
    expect(MAX_FILES).toBe(500);
  });
});

describe("which files are Budgetarks by their name", () => {
  it.each(["a.xlsx", "A.XLSX", "001 - Testvej 1.xlsm", "b.xlsb", "c.xls", "d.ods", "Prøvevej æøå.xlsx"])("%s is", (name) => {
    expect(isBudgetFile(name)).toBe(true);
  });
  it.each([".hidden.xlsx", "~$open.xlsx", "notes.txt", "a.pdf", "a.xlsx.tmp-1", "xlsx", "a.csv", ""])("%j is not", (name) => {
    expect(isBudgetFile(name)).toBe(false);
  });
});

describe("the name a file is copied under", () => {
  it("keeps a plain name, in its normal form", () => {
    expect(copiedName("001 - Testvej 1.xlsx")).toBe("001 - Testvej 1.xlsx");
    expect(copiedName("Pro\u0308vevej.xlsx")).toBe("Prövevej.xlsx");
  });
  it("takes the last segment only, so a path can't reach another directory", () => {
    expect(copiedName("../../settings.xlsx")).toBe("settings.xlsx");
    expect(copiedName("a/b/c.xlsx")).toBe("c.xlsx");
    expect(copiedName("C:\\Users\\x\\d.xlsx")).toBe("d.xlsx");
  });
  it("leaves room for the temporary file's suffix in the 255 bytes a name may be", () => {
    expect(copiedName(`${"a".repeat(210)}.xlsx`)).not.toBeNull();
    expect(copiedName(`${"a".repeat(220)}.xlsx`)).toBeNull();
  });
  it.each(["", ".", "..", "a/", "a\u0000.xlsx", "tab\t.xlsx", "notes.txt", ".hidden.xlsx", "~$x.xlsx", `${"a".repeat(251)}.xlsx`])(
    "refuses %j",
    (name) => {
      expect(copiedName(name)).toBeNull();
    },
  );
});
