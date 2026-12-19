import { describe, expect, it } from "vitest";
import { csvBytes, MAX_BYTES, type Saver, saveBytes, validName } from "./save.ts";

// The web build's save (W2d) against the desktop's rules (apps/desktop/src-tauri/src/export.rs): its name cases, word
// for word, and the browser's two ways to save, stood in for. Invented names only.

describe("validName: the desktop's rule for a suggested name", () => {
  it("takes a plain CSV file name, as the desktop does", () => {
    for (const good of ["projekter-2026-12-07.csv", "Økonomi 036 Strandvejen.CSV", "a.csv", "CONTRACT.csv", "COM10.csv", "console.csv"]) {
      expect(validName(good, "csv"), good).toBe(true);
    }
  });

  it("refuses what the desktop refuses", () => {
    for (const bad of [
      "",
      ".csv",
      "../projekter.csv",
      "/tmp/x.csv",
      "C:\\x.csv",
      "a/b.csv",
      ".hidden.csv",
      "projekter.xlsx",
      "projekter.csv.exe",
      "pro\u0000jekter.csv",
      "pro\njekter.csv",
      "a:b.csv",
      "a|b.csv",
      "CON.csv",
      "com1.CSV",
      "nul .csv",
      "LPT9.csv",
      "vsc\u202E.csv",
      "a\u200Bb.csv",
      "a\u2028b.csv",
      "COM0.csv",
      "COM¹.csv",
      "lpt².csv",
      "CONIN$.csv",
      "conout$.csv",
      "a\u061Cb.csv",
      "a\u00ADb.csv",
      "a\uFE0Fb.csv",
      "a\u{E0041}b.csv",
      "a\u3164b.csv",
      `${"x".repeat(120)}.csv`,
    ]) {
      expect(validName(bad, "csv"), JSON.stringify(bad)).toBe(false);
    }
  });

  it("takes only a plain xlsx name for a workbook", () => {
    for (const good of ["projekter-2026-12-07.xlsx", "Økonomi 036.XLSX", "a.xlsx"]) expect(validName(good, "xlsx"), good).toBe(true);
    for (const bad of [".xlsx", "a.csv", "a.xls", "a.xlsx.csv", "a.xlsm", "../a.xlsx", "CON.xlsx", "a\u202Eb.xlsx"]) {
      expect(validName(bad, "xlsx"), JSON.stringify(bad)).toBe(false);
    }
    expect(validName("a.xlsx", "csv")).toBe(false);
    for (const good of ["tilbud-7F3A2C1D-2-2026-12-19.pdf", "Tilbud.PDF"]) expect(validName(good, "pdf"), good).toBe(true);
    for (const bad of ["a.xlsx", "a.pdf.csv", "../a.pdf", "PRN.pdf", ".pdf"]) expect(validName(bad, "pdf"), bad).toBe(false);
  });

  it("reads a device's name in ASCII upper case only, as the desktop does", () => {
    // A dotless ı upper-cases to I in Unicode, but not in ASCII: "conın$" is no device's name.
    expect(validName("con\u0131n$.csv", "csv")).toBe(true);
    expect(validName("conin$.csv", "csv")).toBe(false);
  });
});

describe("csvBytes", () => {
  it("starts with the byte-order mark, then the text as UTF-8", () => {
    expect([...csvBytes("æ;1")]).toEqual([0xef, 0xbb, 0xbf, 0xc3, 0xa6, 0x3b, 0x31]);
  });

  it("refuses text past the cap, counted in UTF-8 bytes as the desktop counts it", () => {
    expect(csvBytes("a".repeat(MAX_BYTES)).length).toBe(MAX_BYTES + 3);
    expect(() => csvBytes("a".repeat(MAX_BYTES + 1))).toThrow();
    // Two bytes each: half as many characters reach the cap.
    let thrown: unknown;
    try {
      csvBytes("æ".repeat(MAX_BYTES / 2 + 1));
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBe("export-too-large");
  });
});

/** A browser stood in for: a save dialog that does what it's told, and a download that is recorded. */
function browser(dialog: "none" | "save" | "cancel" | "refuse" | "fail-write") {
  const written: Blob[] = [];
  const downloads: { blob: Blob; name: string }[] = [];
  const asked: { suggestedName: string; types: unknown }[] = [];
  const saver: Saver = {
    picker:
      dialog === "none"
        ? undefined
        : async (options) => {
            asked.push(options);
            if (dialog === "cancel") throw new DOMException("closed", "AbortError");
            if (dialog === "refuse") throw new DOMException("no recent click", "SecurityError");
            return {
              name: "chosen.xlsx",
              createWritable: async () => ({
                write: async (blob: Blob) => {
                  if (dialog === "fail-write") throw new DOMException("disk full", "QuotaExceededError");
                  written.push(blob);
                },
                close: async () => {},
                abort: async () => {},
              }),
            };
          },
    download: (blob, name) => downloads.push({ blob, name }),
  };
  return { saver, written, downloads, asked };
}

const bytes = new Uint8Array([0x50, 0x4b, 3, 4]);

describe("saveBytes", () => {
  it("saves with the browser's dialog, suggesting the name and the kind, and answers the name chosen", async () => {
    const b = browser("save");
    expect(await saveBytes("projekter.xlsx", "xlsx", bytes, b.saver)).toBe("chosen.xlsx");
    expect(b.asked[0]?.suggestedName).toBe("projekter.xlsx");
    expect(JSON.stringify(b.asked[0]?.types)).toContain('".xlsx"');
    const written = b.written[0];
    expect(written).toBeDefined();
    expect(new Uint8Array((await written?.arrayBuffer()) ?? new ArrayBuffer(0))).toEqual(bytes);
    expect(b.downloads).toHaveLength(0);
  });

  it("answers null where the person closes the dialog, and downloads nothing", async () => {
    const b = browser("cancel");
    expect(await saveBytes("projekter.csv", "csv", bytes, b.saver)).toBeNull();
    expect(b.downloads).toHaveLength(0);
  });

  it("downloads where the browser has no dialog, or refuses it here", async () => {
    for (const kind of ["none", "refuse"] as const) {
      const b = browser(kind);
      // Said as a download, never as saved under that name: the browser names and places it.
      expect(await saveBytes("projekter.csv", "csv", bytes, b.saver)).toEqual({ downloaded: "projekter.csv" });
      expect(b.downloads).toHaveLength(1);
      expect(b.downloads[0]?.name).toBe("projekter.csv");
      expect(b.downloads[0]?.blob.type).toBe("text/csv");
    }
  });

  it("says a file it couldn't write as export-not-saved, never as saved", async () => {
    await expect(saveBytes("projekter.xlsx", "xlsx", bytes, browser("fail-write").saver)).rejects.toBe("export-not-saved");
  });
});
