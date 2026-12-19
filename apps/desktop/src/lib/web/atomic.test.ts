import { describe, expect, it } from "vitest";
import { AtomicFiles, type Dir, isTemp, ORPHAN_AGE_MS } from "./atomic.ts";

// A directory in memory that fails the way a browser's can: a move that won't replace a file, a write the quota
// refuses, a file that stops half way.
interface Faults {
  /** `replace` throws where the target exists (a browser that can't move over a file). */
  noReplaceOverExisting?: boolean;
  /** `replace` always throws. */
  replaceFails?: boolean;
  /** Throws on a write to a name this says yes to (a full quota). */
  writeFails?: (name: string) => boolean;
  /** A write to a name this says yes to leaves half the bytes and then throws (the tab closed mid-write). */
  writeTears?: (name: string) => boolean;
}

function memory(faults: Faults = {}) {
  const files = new Map<string, Uint8Array>();
  let clock = 0;
  const times = new Map<string, number>();
  const dir: Dir = {
    async read(name) {
      return files.get(name) ?? null;
    },
    async write(name, bytes) {
      if (faults.writeFails?.(name)) throw new DOMException("quota", "QuotaExceededError");
      if (faults.writeTears?.(name)) {
        files.set(name, bytes.slice(0, Math.floor(bytes.length / 2)));
        throw new DOMException("gone", "AbortError");
      }
      files.set(name, bytes.slice());
      clock += 1;
      times.set(name, clock);
    },
    async replace(from, to) {
      const bytes = files.get(from);
      if (!bytes) throw new DOMException("no such file", "NotFoundError");
      if (faults.replaceFails || (faults.noReplaceOverExisting && files.has(to))) {
        throw new DOMException("can't replace", "InvalidModificationError");
      }
      files.delete(from);
      files.set(to, bytes);
    },
    async remove(name) {
      files.delete(name);
    },
    async list() {
      return [...files.keys()];
    },
    async stat(name) {
      const bytes = files.get(name);
      return bytes ? { size: bytes.length, lastModified: times.get(name) ?? 0 } : null;
    },
  };
  return { dir, files, faults };
}

const bytes = (text: string) => new TextEncoder().encode(text);
const text = (data: Uint8Array | null) => (data === null ? null : new TextDecoder().decode(data));
const json = (data: Uint8Array) => {
  try {
    JSON.parse(new TextDecoder().decode(data));
    return true;
  } catch {
    return false;
  }
};
const names = (files: Map<string, Uint8Array>) => [...files.keys()].sort();

describe("the probe", () => {
  it("finds that a browser replaces by moving, and leaves no file behind", async () => {
    const { dir, files } = memory();
    const atomic = new AtomicFiles(dir);
    expect(await atomic.probe()).toBe("move");
    expect(atomic.mode).toBe("move");
    expect(files.size).toBe(0);
  });

  it("finds that one can't replace a file that is there, and uses generations", async () => {
    const { dir, files } = memory({ noReplaceOverExisting: true });
    expect(await new AtomicFiles(dir).probe()).toBe("generations");
    expect(files.size).toBe(0);
  });

  it("uses generations where the move is missing altogether", async () => {
    const { dir, files } = memory({ replaceFails: true });
    expect(await new AtomicFiles(dir).probe()).toBe("generations");
    expect(files.size).toBe(0);
  });

  it("is done by the first write when nobody asked", async () => {
    const { dir } = memory({ noReplaceOverExisting: true });
    const atomic = new AtomicFiles(dir);
    await atomic.write("a.json", bytes("{}"));
    expect(atomic.mode).toBe("generations");
  });
});

describe("a write by moving a temporary file over the old one", () => {
  it("leaves the new bytes and no temporary file", async () => {
    const { dir, files } = memory();
    const atomic = new AtomicFiles(dir, "move");
    await atomic.write("settings.json", bytes("one"));
    await atomic.write("settings.json", bytes("two"));
    expect(text(await atomic.read("settings.json"))).toBe("two");
    expect(names(files)).toEqual(["settings.json"]);
  });

  it("leaves the old file when the quota is full", async () => {
    const memo = memory();
    const atomic = new AtomicFiles(memo.dir, "move");
    await atomic.write("settings.json", bytes("old"));
    memo.faults.writeFails = () => true;
    await expect(atomic.write("settings.json", bytes("new"))).rejects.toThrow();
    expect(text(await atomic.read("settings.json"))).toBe("old");
    expect(names(memo.files)).toEqual(["settings.json"]);
  });

  it("leaves the old file, whole, when the tab dies half way through the write", async () => {
    const memo = memory();
    const atomic = new AtomicFiles(memo.dir, "move");
    await atomic.write("settings.json", bytes('{"v":"old"}'));
    memo.faults.writeTears = (name) => isTemp(name);
    await expect(atomic.write("settings.json", bytes('{"v":"new, and longer"}'))).rejects.toThrow();
    expect(text(await atomic.read("settings.json"))).toBe('{"v":"old"}');
  });

  it("leaves the old file and removes the temporary one when the move fails", async () => {
    const memo = memory();
    const atomic = new AtomicFiles(memo.dir, "move");
    await atomic.write("settings.json", bytes("old"));
    memo.faults.replaceFails = true;
    await expect(atomic.write("settings.json", bytes("new"))).rejects.toThrow();
    expect(text(await atomic.read("settings.json"))).toBe("old");
    expect(names(memo.files)).toEqual(["settings.json"]);
  });

  it("reads nothing where nothing was written", async () => {
    const atomic = new AtomicFiles(memory().dir, "move");
    expect(await atomic.read("settings.json")).toBeNull();
  });
});

describe("generations and a pointer, where a file can't be moved over another", () => {
  const generations = () => memory({ noReplaceOverExisting: true });

  it("reads back the last write, and keeps the generation before it", async () => {
    const { dir, files } = generations();
    const atomic = new AtomicFiles(dir, "generations");
    for (const value of ["1", "2", "3", "4"]) await atomic.write("f.json", bytes(value));
    expect(text(await atomic.read("f.json"))).toBe("4");
    expect(names(files)).toEqual(["f.json.g2", "f.json.g3", "f.json.ptr"]);
    expect(text(files.get("f.json.ptr") ?? null)).toBe("3");
  });

  it("leaves the old generation current when the quota refuses the new one, and removes what was started", async () => {
    const memo = generations();
    const atomic = new AtomicFiles(memo.dir, "generations");
    await atomic.write("f.json", bytes('{"v":1}'));
    memo.faults.writeFails = (name) => name.endsWith(".g1");
    await expect(atomic.write("f.json", bytes('{"v":2}'))).rejects.toThrow();
    expect(text(await atomic.read("f.json", json))).toBe('{"v":1}');
    expect(names(memo.files)).toEqual(["f.json.g0", "f.json.ptr"]);
  });

  it("leaves the old generation current when the new one is torn before the pointer moves", async () => {
    const memo = generations();
    const atomic = new AtomicFiles(memo.dir, "generations");
    await atomic.write("f.json", bytes('{"v":1}'));
    memo.faults.writeTears = (name) => name.endsWith(".g1");
    await expect(atomic.write("f.json", bytes('{"v":2,"more":true}'))).rejects.toThrow();
    expect(text(await atomic.read("f.json", json))).toBe('{"v":1}');
  });

  it("falls back to the newest whole generation when the pointer is torn", async () => {
    const memo = generations();
    const atomic = new AtomicFiles(memo.dir, "generations");
    await atomic.write("f.json", bytes('{"v":1}'));
    await atomic.write("f.json", bytes('{"v":2}'));
    memo.files.set("f.json.ptr", bytes("")); // a pointer cut to nothing
    expect(text(await atomic.read("f.json", json))).toBe('{"v":2}');
    memo.files.set("f.json.ptr", bytes("x9")); // a pointer to nothing
    expect(text(await atomic.read("f.json", json))).toBe('{"v":2}');
  });

  it("passes over a generation that isn't whole for the one before it", async () => {
    const memo = generations();
    const atomic = new AtomicFiles(memo.dir, "generations");
    await atomic.write("f.json", bytes('{"v":1}'));
    await atomic.write("f.json", bytes('{"v":2}'));
    memo.files.set("f.json.g1", bytes('{"v":')); // cut short, though the pointer names it
    expect(text(await atomic.read("f.json", json))).toBe('{"v":1}');
  });

  it("reads a plain file from before the browser changed, and a write then supersedes it", async () => {
    const memo = generations();
    memo.files.set("f.json", bytes('{"v":0}'));
    const atomic = new AtomicFiles(memo.dir, "generations");
    expect(text(await atomic.read("f.json", json))).toBe('{"v":0}');
    await atomic.write("f.json", bytes('{"v":1}'));
    expect(text(await atomic.read("f.json", json))).toBe('{"v":1}');
    expect(memo.files.has("f.json")).toBe(false);
  });

  it("prefers a whole generation to a plain file that is torn, after a change of mode", async () => {
    const memo = generations();
    const atomic = new AtomicFiles(memo.dir, "generations");
    await atomic.write("f.json", bytes('{"v":1}'));
    memo.files.delete("f.json.ptr");
    memo.files.set("f.json", bytes('{"v"'));
    expect(text(await atomic.read("f.json", json))).toBe('{"v":1}');
  });

  it("gives the generation the pointer names when every generation is torn, never none", async () => {
    const memo = generations();
    const atomic = new AtomicFiles(memo.dir, "generations");
    await atomic.write("f.json", bytes('{"v":1}'));
    await atomic.write("f.json", bytes('{"v":2}'));
    for (const name of ["f.json.g0", "f.json.g1"]) memo.files.set(name, bytes("{ no"));
    expect(text(await atomic.read("f.json", json))).toBe("{ no");
  });

  it("takes a first write that crashed before its pointer for no file, so the defaults can be written", async () => {
    const memo = generations();
    const atomic = new AtomicFiles(memo.dir, "generations");
    memo.files.set("f.json.g0", bytes('{"v"')); // torn, and no pointer was ever written
    expect(await atomic.read("f.json", json)).toBeNull();
    await atomic.write("f.json", bytes('{"v":1}'));
    expect(text(await atomic.read("f.json", json))).toBe('{"v":1}');
  });

  it("takes a torn generation no pointer names for none even beside other whole ones", async () => {
    const memo = generations();
    const atomic = new AtomicFiles(memo.dir, "generations");
    await atomic.write("f.json", bytes('{"v":1}'));
    memo.files.set("f.json.g1", bytes('{"v":')); // a second write that crashed before the pointer moved
    expect(text(await atomic.read("f.json", json))).toBe('{"v":1}');
    memo.files.delete("f.json.g0");
    memo.files.delete("f.json.ptr");
    expect(await atomic.read("f.json", json)).toBeNull();
  });

  it("gives a plain file that is torn when nothing else is whole, for the caller to report", async () => {
    const memo = memory();
    memo.files.set("f.json", bytes("{ no"));
    expect(text(await new AtomicFiles(memo.dir, "move").read("f.json", json))).toBe("{ no");
  });

  it("is replaced by a plain file when a later browser can move, and the generations are gone", async () => {
    const memo = generations();
    await new AtomicFiles(memo.dir, "generations").write("f.json", bytes("old"));
    memo.faults.noReplaceOverExisting = false;
    const later = new AtomicFiles(memo.dir, "move");
    expect(text(await later.read("f.json"))).toBe("old");
    await later.write("f.json", bytes("new"));
    expect(text(await later.read("f.json"))).toBe("new");
    expect(names(memo.files)).toEqual(["f.json"]);
  });
});

describe("orphans", () => {
  const ago = (ms: number) => (Date.now() - ms).toString(36);

  it("removes the temporary files of writes that never finished, and only those", async () => {
    const memo = memory();
    const atomic = new AtomicFiles(memo.dir, "move");
    await atomic.write("settings.json", bytes("kept"));
    memo.faults.writeTears = (name) => isTemp(name);
    await expect(atomic.write("settings.json", bytes("torn write"))).rejects.toThrow();
    // A tab that died leaves its temporary file where the removal in `write` never ran.
    memo.files.set(`settings.json.tmp-${ago(ORPHAN_AGE_MS + 1000)}-k3j2h1`, bytes("half"));
    memo.files.set(`budget.xlsx.tmp-${ago(60 * ORPHAN_AGE_MS)}-abc`, bytes("half"));
    memo.files.set("notes.tmp", bytes("not ours"));
    expect((await atomic.removeOrphans()).sort()).toHaveLength(2);
    expect(names(memo.files)).toEqual(["notes.tmp", "settings.json"]);
    expect(text(await atomic.read("settings.json"))).toBe("kept");
  });

  it("leaves the temporary file of a write another tab has in flight, and another tab's probe", async () => {
    const memo = memory();
    const atomic = new AtomicFiles(memo.dir, "move");
    const young = `settings.json.tmp-${ago(2000)}-a1`;
    const probe = `probe-from.tmp-${ago(500)}-b2`;
    const old = `settings.json.tmp-${ago(ORPHAN_AGE_MS * 2)}-c3`;
    for (const name of [young, probe, old]) memo.files.set(name, bytes("x"));
    expect(await atomic.removeOrphans()).toEqual([old]);
    expect(names(memo.files)).toEqual([probe, young].sort());
  });

  it("uses the age it is given, so a start-up can say how long is too long", async () => {
    const memo = memory();
    const atomic = new AtomicFiles(memo.dir, "move");
    memo.files.set(`a.tmp-${ago(1000)}-x`, bytes("x"));
    expect(await atomic.removeOrphans(Date.now(), 500)).toHaveLength(1);
  });

  it("does not take another tab's probe for an orphan, so it still finds the mode", async () => {
    const memo = memory();
    const mine = new AtomicFiles(memo.dir);
    const theirs = new AtomicFiles(memo.dir);
    const probing = theirs.probe();
    await mine.removeOrphans();
    expect(await probing).toBe("move");
  });

  it("knows a temporary file by its name", () => {
    expect(isTemp("a.json.tmp-1x-ab")).toBe(true);
    expect(isTemp("a.json.tmp-1x")).toBe(false);
    expect(isTemp("a.json")).toBe(false);
    expect(isTemp("a.json.g3")).toBe(false);
  });
});

describe("removing a copy", () => {
  it("takes the copy, and any pointer or generation of it, and nothing else", async () => {
    const { dir, files } = memory();
    const atomic = new AtomicFiles(dir, "move");
    await atomic.writeCopy("001 - A.xlsx", bytes("a"));
    await atomic.writeCopy("002 - B.xlsx", bytes("b"));
    files.set("001 - A.xlsx.ptr", bytes("0"));
    files.set("001 - A.xlsx.g0", bytes("old"));
    files.set("001 - A.xlsx.gone", bytes("not a generation"));
    expect(await atomic.removeCopy("001 - A.xlsx")).toBe(true);
    expect(names(files)).toEqual(["001 - A.xlsx.gone", "002 - B.xlsx"]);
    expect(await atomic.read("001 - A.xlsx")).toBeNull();
  });

  it("says when there was nothing to remove", async () => {
    const { dir, files } = memory();
    const atomic = new AtomicFiles(dir, "move");
    await atomic.writeCopy("002 - B.xlsx", bytes("b"));
    expect(await atomic.removeCopy("001 - A.xlsx")).toBe(false);
    expect(names(files)).toEqual(["002 - B.xlsx"]);
  });
});

describe("a copy that can be made again", () => {
  it("replaces the old copy where the browser can move over a file", async () => {
    const { dir, files } = memory();
    const atomic = new AtomicFiles(dir, "move");
    await atomic.writeCopy("a.xlsx", bytes("one"));
    await atomic.writeCopy("a.xlsx", bytes("two"));
    expect(text(files.get("a.xlsx") ?? null)).toBe("two");
    expect(names(files)).toEqual(["a.xlsx"]);
  });

  it("is written in place where files can't be moved at all, and no temporary file is left", async () => {
    const { dir, files } = memory({ replaceFails: true });
    const atomic = new AtomicFiles(dir, "generations");
    await atomic.writeCopy("a.xlsx", bytes("one"));
    await atomic.writeCopy("a.xlsx", bytes("two"));
    expect(text(files.get("a.xlsx") ?? null)).toBe("two");
    expect(names(files)).toEqual(["a.xlsx"]);
  });

  it("replaces it where it can't, by removing the old one first, never leaving half a file under the name", async () => {
    const memo = memory({ noReplaceOverExisting: true });
    const atomic = new AtomicFiles(memo.dir, "generations");
    await atomic.writeCopy("a.xlsx", bytes("one"));
    await atomic.writeCopy("a.xlsx", bytes("two"));
    expect(text(memo.files.get("a.xlsx") ?? null)).toBe("two");
    expect(names(memo.files)).toEqual(["a.xlsx"]);
    memo.faults.writeTears = (name) => isTemp(name);
    await expect(atomic.writeCopy("a.xlsx", bytes("three, torn"))).rejects.toThrow();
    expect(text(memo.files.get("a.xlsx") ?? null)).toBe("two");
    expect(names(memo.files)).toEqual(["a.xlsx"]);
  });
});
