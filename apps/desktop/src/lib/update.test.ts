import { describe, expect, it } from "vitest";
import {
  busy,
  classify,
  detail,
  due,
  fraction,
  megabytes,
  type Offer,
  plainNotes,
  reduce,
  type UpdateEvent,
  type UpdateState,
} from "./update.ts";

const offer: Offer = { version: "0.13.0", notes: "Nyt", date: "2026-12-20T10:00:00Z" };
const run = (events: readonly UpdateEvent[], from: UpdateState = { kind: "idle" }) => events.reduce(reduce, from);

describe("the update's state", () => {
  it("goes from a check to the newest version, saying whether the person asked", () => {
    expect(run([{ type: "check", manual: false }, { type: "none" }])).toEqual({ kind: "current", manual: false });
    expect(run([{ type: "check", manual: true }, { type: "none" }])).toEqual({ kind: "current", manual: true });
  });

  it("offers a newer version, and installs it only once the person asks", () => {
    const found = run([
      { type: "check", manual: false },
      { type: "found", offer },
    ]);
    expect(found).toEqual({ kind: "available", offer });
    // Nothing but the person's click starts the download.
    expect(run([{ type: "started", total: 10 }, { type: "downloaded" }, { type: "installed" }], found)).toEqual(found);
    expect(run([{ type: "install" }], found)).toEqual({ kind: "downloading", offer, received: 0, total: null });
  });

  it("counts the download, then installs and restarts", () => {
    const states: UpdateState[] = [];
    let s: UpdateState = { kind: "available", offer };
    for (const e of [
      { type: "install" },
      { type: "started", total: 4_000_000 },
      { type: "progress", chunk: 1_000_000 },
      { type: "progress", chunk: 1_500_000 },
      { type: "downloaded" },
      { type: "installed" },
    ] as const) {
      s = reduce(s, e);
      states.push(s);
    }
    expect(states[1]).toEqual({ kind: "downloading", offer, received: 0, total: 4_000_000 });
    expect(states[3]).toEqual({ kind: "downloading", offer, received: 2_500_000, total: 4_000_000 });
    expect(states[4]).toEqual({ kind: "installing", offer });
    expect(states[5]).toEqual({ kind: "restarting", offer });
  });

  it("keeps a download's size unknown when it says none, and ignores a chunk that isn't one", () => {
    const s = run(
      [{ type: "install" }, { type: "started", total: null }, { type: "progress", chunk: Number.NaN }, { type: "progress", chunk: -5 }],
      {
        kind: "available",
        offer,
      },
    );
    expect(s).toEqual({ kind: "downloading", offer, received: 0, total: null });
    expect(reduce(s, { type: "started", total: 0 })).toEqual(s);
  });

  it("says a failed check, and whether the person asked for it", () => {
    expect(
      run([
        { type: "check", manual: true },
        { type: "failed", error: "error sending request for url (https://github.com/x)" },
      ]),
    ).toEqual({
      kind: "failed",
      during: "check",
      manual: true,
      problem: "offline",
      detail: "error sending request for url (https://github.com/x)",
      offer: null,
    });
    expect(
      run([
        { type: "check", manual: false },
        { type: "failed", error: "Could not fetch a valid release JSON from the remote" },
      ]),
    ).toMatchObject({
      during: "check",
      manual: false,
      problem: "no-feed",
    });
  });

  it("keeps the version whose install failed, so it can be tried again", () => {
    const failed = run([{ type: "install" }, { type: "failed", error: "The signature verification failed" }], { kind: "available", offer });
    expect(failed).toMatchObject({ kind: "failed", during: "install", problem: "signature", offer });
    expect(reduce(failed, { type: "install" })).toEqual({ kind: "downloading", offer, received: 0, total: null });
    // A failed check has nothing to try again.
    const checkFailed = run([
      { type: "check", manual: true },
      { type: "failed", error: "x" },
    ]);
    expect(reduce(checkFailed, { type: "install" })).toEqual(checkFailed);
  });

  it("calls a failure past the download the install's, unless it is the signature", () => {
    const installing: UpdateState = { kind: "installing", offer };
    expect(reduce(installing, { type: "failed", error: "error sending request" })).toMatchObject({ problem: "install" });
    expect(
      reduce(installing, { type: "failed", error: "The signature was created with a different key than the one provided" }),
    ).toMatchObject({
      problem: "signature",
    });
  });

  it("never starts a check in the middle of an install, and leaves a late answer alone", () => {
    for (const s of [
      { kind: "downloading", offer, received: 1, total: 2 },
      { kind: "installing", offer },
      { kind: "restarting", offer },
    ] as const) {
      expect(busy(s)).toBe(true);
      expect(reduce(s, { type: "check", manual: true })).toEqual(s);
    }
    const current: UpdateState = { kind: "current", manual: true };
    expect(busy(current)).toBe(false);
    expect(reduce(current, { type: "found", offer })).toEqual(current);
    expect(reduce(current, { type: "none" })).toEqual(current);
    expect(reduce({ kind: "idle" }, { type: "failed", error: "x" })).toEqual({ kind: "idle" });
  });
});

describe("what went wrong, in a word", () => {
  it.each([
    ["error sending request for url (https://github.com/WCKDai/omnie-releases/releases/latest/download/latest.json)", "offline"],
    ["operation timed out", "timeout"],
    ["error resolving DNS", "offline"],
    ["Could not fetch a valid release JSON from the remote", "no-feed"],
    ["error decoding response body", "no-feed"],
    ["missing field `version` at line 1 column 2", "no-feed"],
    ["`Download request failed with status: 404 Not Found`", "unavailable"],
    ["The signature verification failed", "signature"],
    ["The signature was created with a different key than the one provided", "signature"],
    ["The update was signed for version 0.12.0 but the update endpoint announced version 0.13.0. …", "signature"],
    ["the platform `darwin-aarch64` was not found in the response `platforms` object", "no-platform"],
    [
      'None of the fallback platforms `["windows-x86_64-nsis", "windows-x86_64"]` were found in the response `platforms` object',
      "no-platform",
    ],
    ["failed to install the update and to restore the previous app, which was left at /tmp/x", "install"],
    ["Authentication failed or was cancelled", "install"],
    ["Permission denied (os error 13)", "install"],
    ["something else entirely", "unknown"],
  ] as const)("%s → %s", (message, problem) => {
    expect(classify(message)).toBe(problem);
    expect(classify(new Error(message))).toBe(problem);
  });

  it("takes the code the Rust side gives, with its message", () => {
    const timedOut = { problem: "timeout", detail: "error sending request for url (https://github.com/x): operation timed out" };
    expect(classify(timedOut)).toBe("timeout");
    expect(detail(timedOut)).toBe(timedOut.detail);
    expect(classify({ problem: "signature", detail: "The signature verification failed" })).toBe("signature");
    // A code it doesn't know is read from the message instead.
    expect(classify({ problem: "something-new", detail: "error sending request for url (x)" })).toBe("offline");
    expect(
      run([
        { type: "check", manual: true },
        { type: "failed", error: timedOut },
      ]),
    ).toMatchObject({
      kind: "failed",
      during: "check",
      problem: "timeout",
      detail: timedOut.detail,
    });
  });

  it("keeps the updater's own words for a report, on one line and cut short", () => {
    expect(detail("a\n  b")).toBe("a b");
    expect(detail(new Error("boom"))).toBe("boom");
    expect(detail("x".repeat(400))).toHaveLength(300);
    expect(detail("x".repeat(400)).endsWith("…")).toBe(true);
  });
});

describe("when the automatic check is due", () => {
  const now = new Date("2026-12-15T12:00:00Z");

  it("is never due while switched off", () => {
    expect(due(false, null, now)).toBe(false);
    expect(due(false, "2026-01-01T00:00:00Z", now)).toBe(false);
  });

  it("is due when never checked, or a day or more ago", () => {
    expect(due(true, null, now)).toBe(true);
    expect(due(true, "2026-12-14T12:00:00Z", now)).toBe(true);
    expect(due(true, "2026-12-14T12:00:01Z", now)).toBe(false);
    expect(due(true, "2026-12-15T11:00:00Z", now)).toBe(false);
  });

  it("counts a time it can't read, or one in the future, as never", () => {
    expect(due(true, "not a time", now)).toBe(true);
    expect(due(true, "2027-01-01T00:00:00Z", now)).toBe(true);
  });
});

describe("the download's progress", () => {
  it("is a fraction from 0 to 1 once its size is known", () => {
    expect(fraction(0, null)).toBeNull();
    expect(fraction(5, 0)).toBeNull();
    expect(fraction(1, 4)).toBe(0.25);
    expect(fraction(9, 4)).toBe(1);
    expect(fraction(-1, 4)).toBe(0);
  });

  it("is said in megabytes to one decimal", () => {
    expect(megabytes(0)).toBe("0.0");
    expect(megabytes(12_345_678)).toBe("12.3");
    expect(megabytes(-3)).toBe("0.0");
  });
});

describe("release notes", () => {
  it.each([
    ["a run of [", "[".repeat(256 * 1024)],
    ["links that never close", "[a](".repeat(64 * 1024)],
    ["long link text that never closes", `[${"a".repeat(199)}](${"b".repeat(499)}`.repeat(370)],
    ["bold that never closes", "**a".repeat(87 * 1024)],
    ["code that never closes", "`a".repeat(128 * 1024)],
  ])("take linear time, even for 256 KB of %s (a hostile feed)", (_, body) => {
    const started = performance.now();
    plainNotes(body);
    expect(performance.now() - started).toBeLessThan(250);
  });

  it("are plain text: no Markdown marks, a list item as a bullet", () => {
    expect(plainNotes("### Nyt\n\n- **Opdateringer:** Omnie søger selv.\n- `scripts/x.sh` and [a link](https://x)\r\n\n\n\nEnd")).toBe(
      "Nyt\n\n• Opdateringer: Omnie søger selv.\n• scripts/x.sh and a link\n\nEnd",
    );
    expect(plainNotes("[a [nested](x) link] and [text](https://example.com/a(b))")).toBe(
      "[a nested link] and [text](https://example.com/a(b))",
    );
    expect(plainNotes(undefined)).toBe("");
    expect(plainNotes(null)).toBe("");
  });
});
