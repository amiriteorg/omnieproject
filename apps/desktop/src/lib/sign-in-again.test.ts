import { afterEach, describe, expect, it } from "vitest";
import { type Asking, drawAsks } from "./ask-first.ts";
import { type PagePerson, signedInFor, signInAgain, signingInAgain, signsInAs } from "./sign-in-again.ts";

const words = { title: "Du er blevet logget ud", body: "", action: "Log ind", cancel: "Ikke nu", doing: "", problem: {} };
const person = { userId: "u1", orgId: "o1", words } as unknown as PagePerson;
const Dialog = (() => null) as Asking["Dialog"];
const PUT = { method: "PUT", body: "{}" };
const stops: (() => void)[] = [];
afterEach(() => {
  for (const stop of stops.splice(0)) stop();
});

/** The dialog ready, and each question answered as `answers` says, in turn. */
async function asking(answers: boolean[]) {
  const asked: string[] = [];
  stops.push(
    drawAsks((a) => {
      asked.push(a.question.text);
      const yes = answers.shift();
      if (yes !== undefined) setTimeout(() => a.answer(yes), 0);
    }),
    signsInAs(person, async () => Dialog),
  );
  await new Promise((r) => setTimeout(r, 0));
  return asked;
}
/** A portal that answers with each status in turn, then 200. */
function answering(...statuses: number[]) {
  const sent: string[] = [];
  const fetch = signedInFor(async (url, init) => {
    sent.push(`${init.method ?? "GET"} ${url}`);
    return new Response("{}", { status: statuses.shift() ?? 200 });
  });
  return { sent, fetch };
}

describe("a save when the session has run out", () => {
  it("asks the person to sign in, and is sent again", async () => {
    const asked = await asking([true]);
    const { sent, fetch } = answering(401);
    expect((await fetch("/a", PUT)).status).toBe(200);
    expect(sent).toEqual(["PUT /a", "PUT /a"]);
    expect(asked).toEqual([words.title]);
    expect(signingInAgain()).toBe(false);
  });

  it("asks once for several at the same time", async () => {
    const asked = await asking([true]);
    const { sent, fetch } = answering(401, 401);
    const got = await Promise.all([fetch("/a", PUT), fetch("/b", PUT)]);
    expect(got.map((r) => r.status)).toEqual([200, 200]);
    expect(sent).toHaveLength(4);
    expect(asked).toHaveLength(1);
  });

  it("is refused as before where they don't sign in", async () => {
    await asking([false]);
    const { sent, fetch } = answering(401);
    expect((await fetch("/a", PUT)).status).toBe(401);
    expect(sent).toHaveLength(1);
  });

  it("is sent again once only: refused twice, it is refused", async () => {
    const asked = await asking([true]);
    const { sent, fetch } = answering(401, 401);
    expect((await fetch("/a", PUT)).status).toBe(401);
    expect([sent.length, asked.length]).toEqual([2, 1]);
  });

  it("asks for nothing on a read, on another refusal, or with no dialog ready", async () => {
    const asked = await asking([]);
    expect((await answering(401).fetch("/a", {})).status).toBe(401);
    expect((await answering(403).fetch("/a", PUT)).status).toBe(403);
    for (const stop of stops.splice(0)) stop();
    expect((await answering(401).fetch("/a", PUT)).status).toBe(401);
    expect(await signInAgain()).toBe(false);
    expect(asked).toEqual([]);
  });
});
