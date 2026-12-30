import { expect, it } from "vitest";
import { afterSave, settleDraft } from "./after-save.ts";

interface Work {
  readonly body: { readonly text: string };
  readonly title: string;
}
const sent: Work = { body: { text: "a " }, title: " One " };
const saved: Work = { body: { text: "a" }, title: "One" };

it("nothing changed since: what was saved", () => {
  expect(afterSave(sent, sent, saved)).toBe(saved);
  expect(afterSave(null, sent, saved)).toBe(saved);
});

it("what is changed since stays, the rest is as saved", () => {
  const body = { text: "ab" };
  expect(afterSave({ ...sent, body }, sent, saved)).toEqual({ body, title: "One" });
  expect(afterSave({ ...sent, title: "Two" }, sent, saved)).toEqual({ body: saved.body, title: "Two" });
});

const moved = (working: Work) => ["id", { working, from: 2 }] as const;

it("a draft of what is saved is gone, and one changed since is kept under the record", () => {
  const drafts = new Map([["new:1", { working: sent, from: 0 }]]);
  settleDraft(drafts, "new:1", sent, saved, moved);
  expect([...drafts]).toEqual([]);
  drafts.set("new:1", { working: { ...sent, title: "Two" }, from: 0 });
  settleDraft(drafts, "new:1", sent, saved, moved);
  expect([...drafts]).toEqual([["id", { working: { body: saved.body, title: "Two" }, from: 2 }]]);
});

it("no draft was left: none is made", () => {
  const drafts = new Map<string, { working: Work; from: number }>();
  settleDraft(drafts, "id", sent, saved, moved);
  expect(drafts.size).toBe(0);
});
