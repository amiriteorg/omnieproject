import { describe, expect, it } from "vitest";
import {
  BUDGETARK_DIR,
  CHANNEL_NAME,
  copiedName,
  FILE_BYTES,
  FOLDER_HANDLE_KEY,
  isBudgetFile,
  lockName,
  MAX_FILES,
  SCOPE,
  SCOPE_KEY,
  SETTINGS_FILE,
} from "./layout.ts";

describe("the layout", () => {
  it("keeps everything under one person's /<organization>/<user>/, the fixed local/local until sign-in exists", () => {
    expect(SCOPE).toEqual(["local", "local"]);
    expect(SCOPE_KEY).toBe("local/local");
    expect(SETTINGS_FILE).toBe("settings.json");
    expect(BUDGETARK_DIR).toBe("budgetark");
  });

  it("names the folder handle, the locks and the channel after the person, so another person's can't be the same", () => {
    expect(FOLDER_HANDLE_KEY).toBe("local/local/budget-folder");
    expect(lockName("settings.json")).toBe("omnie:local/local:settings.json");
    expect(lockName("settings.json")).not.toBe(lockName("budgetark"));
    expect(CHANNEL_NAME).toBe("omnie:local/local");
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
