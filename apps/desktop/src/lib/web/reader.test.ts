import { describe, expect, it } from "vitest";
import type { Plan } from "../ipc.ts";
import { type ExportGlue, type Glue, WasmReader } from "./reader.ts";

// A glue that stands in for the module, and throws on a chosen file the way wasm does on a Rust panic: a
// WebAssembly.RuntimeError. A trapped instance is unusable, so every later call into it throws too: a reader that
// called it again would fail the test that follows.
function instances(trapOn: (file: string) => boolean = (file) => file.startsWith("trap")) {
  const made: { calls: string[]; trapped: boolean }[] = [];
  const load = async (): Promise<Glue> => {
    const instance = { calls: [] as string[], trapped: false };
    made.push(instance);
    return {
      read_budgetark(_bytes, file) {
        instance.calls.push(file);
        if (instance.trapped) throw new RangeError("a trapped instance was called again");
        if (trapOn(file)) {
          instance.trapped = true;
          throw new WebAssembly.RuntimeError("unreachable");
        }
        return JSON.stringify({ ok: { number: "001", name: file, file } });
      },
      portfolio(plansJson) {
        instance.calls.push("portfolio");
        if (instance.trapped) throw new RangeError("a trapped instance was called again");
        if (plansJson.includes("trap")) {
          instance.trapped = true;
          throw new WebAssembly.RuntimeError("unreachable");
        }
        return JSON.stringify({ projects: [], totals: { projects: 0 } });
      },
    };
  };
  return { made, load };
}

const bytes = new Uint8Array([1]);

describe("a trap in the WebAssembly", () => {
  it("answers that file as unreadable, discards the instance, and reads the next file on a new one", async () => {
    const { made, load } = instances();
    const reader = new WasmReader(load);
    expect(await reader.read(bytes, "a.xlsx")).toEqual({ ok: { number: "001", name: "a.xlsx", file: "a.xlsx" } });
    expect(made).toHaveLength(1);

    expect(await reader.read(bytes, "trap.xlsx")).toEqual({ error: "unreadable", trapped: true });
    expect(reader.traps).toBe(1);

    expect(await reader.read(bytes, "b.xlsx")).toEqual({ ok: { number: "001", name: "b.xlsx", file: "b.xlsx" } });
    expect(made).toHaveLength(2);
    // The one that trapped was never called again.
    expect(made[0]?.calls).toEqual(["a.xlsx", "trap.xlsx"]);
    expect(made[1]?.calls).toEqual(["b.xlsx"]);
  });

  it("is survived by every file after it, however many trap", async () => {
    const { made, load } = instances();
    const reader = new WasmReader(load);
    const answers = [];
    for (const file of ["trap1.xlsx", "ok1.xlsx", "trap2.xlsx", "trap3.xlsx", "ok2.xlsx"]) answers.push(await reader.read(bytes, file));
    expect(answers.map((a) => ("error" in a ? a.error : "ok"))).toEqual(["unreadable", "ok", "unreadable", "unreadable", "ok"]);
    expect(reader.traps).toBe(3);
    expect(made.map((m) => m.calls.length)).toEqual([1, 2, 1, 1]);
  });

  it("never calls a dead instance, nor drops a healthy one, when calls that began together resume after a trap", async () => {
    const { made, load } = instances();
    const reader = new WasmReader(load);
    // All three wait for the first instance; the first of them traps it, and the others resume holding a dead one.
    const answers = await Promise.all([reader.read(bytes, "trap.xlsx"), reader.read(bytes, "a.xlsx"), reader.read(bytes, "b.xlsx")]);
    expect(answers.map((a) => ("ok" in a ? "ok" : a.error))).toEqual(["unreadable", "ok", "ok"]);
    expect(reader.traps).toBe(1);
    expect(made).toHaveLength(2);
    expect(made[0]?.calls).toEqual(["trap.xlsx"]);
    expect(made[1]?.calls).toEqual(["a.xlsx", "b.xlsx"]);
  });

  it("does not drop a newer instance when a stale call fails late", async () => {
    const dead: Glue = {
      read_budgetark: () => {
        throw new WebAssembly.RuntimeError("unreachable");
      },
      portfolio: () => "{}",
    };
    const healthy: Glue = { read_budgetark: () => '{"error":"not-a-budgetark"}', portfolio: () => "{}" };
    const loads = [dead, healthy];
    const reader = new WasmReader(async () => loads.shift() ?? healthy);
    await reader.read(bytes, "trap.xlsx"); // drops `dead`; the next call loads `healthy`
    expect(await reader.read(bytes, "x.xlsx")).toEqual({ error: "not-a-budgetark" });
    expect(reader.traps).toBe(1);
    expect(reader.instances).toBe(2);
  });

  it("is a trap for any throw out of the instance, since its memory can't be trusted either way", async () => {
    const glue: Glue = {
      read_budgetark: () => {
        throw new RangeError("out of memory");
      },
      portfolio: () => "{}",
    };
    const reader = new WasmReader(async () => glue);
    expect(await reader.read(bytes, "a.xlsx")).toEqual({ error: "unreadable", trapped: true });
    expect(reader.traps).toBe(1);
  });

  it("makes the instance once for any number of reads that ask at the same time", async () => {
    const { made, load } = instances();
    const reader = new WasmReader(load);
    await Promise.all([reader.read(bytes, "a.xlsx"), reader.read(bytes, "b.xlsx"), reader.read(bytes, "c.xlsx")]);
    expect(made).toHaveLength(1);
  });

  it("tries to load again when the first load failed", async () => {
    let attempts = 0;
    const reader = new WasmReader(async () => {
      attempts += 1;
      if (attempts === 1) throw new Error("network");
      return { read_budgetark: () => '{"error":"not-a-budgetark"}', portfolio: () => "{}" };
    });
    await expect(reader.read(bytes, "a.xlsx")).rejects.toThrow("network");
    expect(await reader.read(bytes, "a.xlsx")).toEqual({ error: "not-a-budgetark" });
  });

  it("in the portfolio rejects with a code the page says, and the next call is on a new instance", async () => {
    const { made, load } = instances();
    const reader = new WasmReader(load);
    const trapping = [{ number: "trap", name: "x", file: "x" }] as unknown as Plan[];
    await expect(reader.portfolio(trapping)).rejects.toBe("folder-read-failed");
    expect(await reader.portfolio([])).toEqual({ projects: [], totals: { projects: 0 } });
    expect(made).toHaveLength(2);
    expect(made[0]?.calls).toEqual(["portfolio"]);
  });

  it("in the portfolio rejects an answer that isn't the rows and totals", async () => {
    const reader = new WasmReader(async () => ({ read_budgetark: () => "{}", portfolio: () => '{"error":"invalid-plans"}' }));
    await expect(reader.portfolio([])).rejects.toBe("folder-read-failed");
  });
});

describe("an export's workbook", () => {
  // A module whose `write_workbook` answers with bytes, throws a code as a string (an answer, as wasm-bindgen throws a
  // Rust `Err(String)`), or traps.
  function writer() {
    const made: { trapped: boolean }[] = [];
    const load = async (): Promise<Glue & ExportGlue> => {
      const instance = { trapped: false };
      made.push(instance);
      return {
        read_budgetark: () => "{}",
        portfolio: () => "{}",
        write_workbook(json) {
          if (instance.trapped) throw new RangeError("a trapped instance was called again");
          if (json.includes("trap")) {
            instance.trapped = true;
            throw new WebAssembly.RuntimeError("unreachable");
          }
          if (json.includes("big")) throw "export-too-large";
          if (json.includes("odd")) throw "something-else";
          return new Uint8Array([0x50, 0x4b, 3, 4]);
        },
        write_document(json) {
          if (json.includes("big")) throw "export-too-large";
          return new TextEncoder().encode("%PDF-1.7");
        },
      };
    };
    return { made, load };
  }

  it("gives the bytes the module writes", async () => {
    const reader = new WasmReader(writer().load);
    expect(await reader.workbook('{"sheets":[]}')).toEqual(new Uint8Array([0x50, 0x4b, 3, 4]));
  });

  it("rejects with the module's code, keeping the instance: a code is an answer, not a trap", async () => {
    const { made, load } = writer();
    const reader = new WasmReader(load);
    await expect(reader.workbook('"big"')).rejects.toBe("export-too-large");
    expect(reader.traps).toBe(0);
    expect(await reader.workbook("{}")).toBeInstanceOf(Uint8Array);
    expect(made).toHaveLength(1);
  });

  it("never passes on a code the desktop doesn't answer with", async () => {
    await expect(new WasmReader(writer().load).workbook('"odd"')).rejects.toBe("unexpected");
  });

  it("writes an offer's PDF the same way: its bytes, or the module's code", async () => {
    const reader = new WasmReader(writer().load);
    expect(new TextDecoder().decode(await reader.pdf('{"blocks":[]}'))).toBe("%PDF-1.7");
    await expect(reader.pdf('"big"')).rejects.toBe("export-too-large");
    expect(reader.traps).toBe(0);
  });

  it("answers a trap as export-not-saved, and writes the next on a new instance", async () => {
    const { made, load } = writer();
    const reader = new WasmReader(load);
    await expect(reader.workbook('"trap"')).rejects.toBe("export-not-saved");
    expect(reader.traps).toBe(1);
    expect(await reader.workbook("{}")).toBeInstanceOf(Uint8Array);
    expect(made).toHaveLength(2);
  });
});
