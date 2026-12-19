import { afterEach, beforeEach, describe, expect, it } from "vitest";

// The web transport's export commands (W2d): what the page asks to save is checked before anything is written or
// saved, as the desktop's `save_export` and `save_workbook` check it. No worker is started for a request refused here,
// and nothing reaches the browser's save dialog or a download.

let workers = 0;
let dialogs = 0;
// Plain assignment, not vi.stubGlobal: these suites run on Bun too (`bun test`), which has no vi.stubGlobal.
const globals = globalThis as Record<string, unknown>;
const before = { Worker: globals.Worker, showSaveFilePicker: globals.showSaveFilePicker };
beforeEach(() => {
  workers = 0;
  dialogs = 0;
  globals.Worker = class {
    constructor() {
      workers += 1;
    }
    postMessage() {}
    terminate() {}
  };
  globals.showSaveFilePicker = () => {
    dialogs += 1;
    return Promise.reject(new DOMException("closed", "AbortError"));
  };
});
afterEach(() => {
  globals.Worker = before.Worker;
  globals.showSaveFilePicker = before.showSaveFilePicker;
});

const { invoke } = await import("./web.ts");

describe("saving an export in the web build", () => {
  it("refuses a name the desktop refuses, for either kind, before anything else", async () => {
    for (const name of ["../projekter.csv", "CON.csv", "a‮b.csv", "projekter.xlsx", ""]) {
      await expect(invoke("save_export", { name, content: "a" }), name).rejects.toBe("invalid-request");
    }
    for (const name of ["../a.xlsx", "a.csv", "a.xls"]) {
      await expect(invoke("save_workbook", { name, book: { sheets: [] } }), name).rejects.toBe("invalid-request");
    }
    // An offer's PDF (module 2) by the same rule, with its own ending.
    for (const name of ["../tilbud.pdf", "tilbud.xlsx", "tilbud.pdf.exe", "CON.pdf", ".pdf"]) {
      await expect(invoke("save_document", { name, document: { blocks: [] } }), name).rejects.toBe("invalid-request");
    }
    await expect(invoke("save_export", { content: "a" })).rejects.toBe("invalid-request");
    expect(workers).toBe(0);
    expect(dialogs).toBe(0);
  });

  it("refuses CSV content that isn't text, or is past the cap, before the dialog", async () => {
    await expect(invoke("save_export", { name: "a.csv", content: 42 })).rejects.toBe("invalid-request");
    await expect(invoke("save_export", { name: "a.csv", content: "a".repeat(16 * 1024 * 1024 + 1) })).rejects.toBe("export-too-large");
    expect(dialogs).toBe(0);
    expect(workers).toBe(0);
  });

  it("opens the save dialog for a CSV file that may be saved, without the worker", async () => {
    // The stood-in dialog is closed by the person: nothing saved, and no error.
    expect(await invoke("save_export", { name: "projekter.csv", content: "a;b" })).toBeNull();
    expect(dialogs).toBe(1);
    expect(workers).toBe(0);
  });
});
