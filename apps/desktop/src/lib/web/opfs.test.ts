import { afterEach, describe, expect, it } from "vitest";
import { removeScopeDir } from "./opfs.ts";

// Clearing a person's files at sign-out (W3b): only their directory goes, with everything in it, and their organization's
// directory once it is empty. An in-memory directory tree stands in for OPFS. Invented IDs only.

type Node = Map<string, Node | string>;
const notFound = () => new DOMException("not found", "NotFoundError");

function dir(name: string, node: Node): unknown {
  return {
    kind: "directory",
    name,
    getDirectoryHandle: async (child: string, options?: { create?: boolean }) => {
      let found = node.get(child);
      if (found === undefined) {
        if (!options?.create) throw notFound();
        found = new Map();
        node.set(child, found);
      }
      if (typeof found === "string") throw new DOMException("a file", "TypeMismatchError");
      return dir(child, found);
    },
    removeEntry: async (child: string, options?: { recursive?: boolean }) => {
      const found = node.get(child);
      if (found === undefined) throw notFound();
      if (typeof found !== "string" && found.size > 0 && !options?.recursive)
        throw new DOMException("not empty", "InvalidModificationError");
      node.delete(child);
    },
    keys: async function* () {
      yield* node.keys();
    },
  };
}

const ORG = "11111111-1111-4111-8111-111111111111";
const tree = (): Node =>
  new Map<string, Node | string>([
    ["local", new Map([["local", new Map([["settings.json", "{}"]])]])],
    [
      ORG,
      new Map<string, Node | string>([
        [
          "u1",
          new Map<string, Node | string>([
            ["settings.json", "{}"],
            ["budgetark", new Map([["001.xlsx", "x"]])],
          ]),
        ],
        ["u2", new Map([["settings.json", "{}"]])],
      ]),
    ],
  ]);

const original = globalThis.navigator;
function storage(root: Node) {
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { storage: { getDirectory: async () => dir("", root) } },
  });
}
afterEach(() => Object.defineProperty(globalThis, "navigator", { configurable: true, value: original }));

describe("removeScopeDir", () => {
  it("removes the person's directory and all in it, and nobody else's", async () => {
    const root = tree();
    storage(root);
    await removeScopeDir([ORG, "u1"]);
    const org = root.get(ORG) as Node;
    expect([...org.keys()]).toEqual(["u2"]);
    expect([...(root.get("local") as Node).keys()]).toEqual(["local"]);
  });

  it("removes the organization's directory once it is empty, so its name doesn't stay", async () => {
    const root = tree();
    storage(root);
    await removeScopeDir([ORG, "u1"]);
    await removeScopeDir([ORG, "u2"]);
    expect([...root.keys()]).toEqual(["local"]);
  });

  it("is no fault where the person or the organization has nothing", async () => {
    const root = tree();
    storage(root);
    await removeScopeDir([ORG, "u9"]);
    await removeScopeDir(["22222222-2222-4222-8222-222222222222", "u1"]);
    expect([...(root.get(ORG) as Node).keys()].sort()).toEqual(["u1", "u2"]);
  });
});
