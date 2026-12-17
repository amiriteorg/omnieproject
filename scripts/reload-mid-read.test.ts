import { describe, expect, it } from "vitest";
import { classifySave } from "../apps/desktop/e2e/reload-mid-read.mjs";

describe("commitments after a reload during a save", () => {
  const prior = { id: "c1", description: "Prior order", amount: "100", line: null, month: null };
  const added = { ...prior, id: "c2", description: "New order", amount: "250" };
  const snapshot = (revision: number, rows: (typeof prior)[]) => JSON.stringify({ revision, projects: { "plan:036": rows } });
  const before = snapshot(4, [prior]);

  it("accepts the old bytes or exactly the expected addition one revision later", () => {
    expect(classifySave(before, before, added.description)).toBe("old");
    expect(classifySave(before, snapshot(5, [prior, added]), added.description)).toBe("new");
  });

  it.each([undefined, "", "{", "null", "{}", '{"revision":4,"projects":[]}', '{"revision":4,"projects":{"plan:036":[{}]}}'])(
    "rejects equal invalid reads (%s)",
    (invalid) => {
      expect(classifySave(invalid, invalid, added.description)).toBe("torn");
    },
  );

  it("rejects one broken read, a skipped revision or a change to the prior order", () => {
    expect(classifySave(before, "{", added.description)).toBe("torn");
    expect(classifySave("{", before, added.description)).toBe("torn");
    expect(classifySave(before, snapshot(6, [prior, added]), added.description)).toBe("torn");
    expect(classifySave(before, snapshot(5, [{ ...prior, amount: "1" }, added]), added.description)).toBe("torn");
  });
});
