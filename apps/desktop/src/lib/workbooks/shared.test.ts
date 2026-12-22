import { packed, unpacked } from "@omnie/finance";
import { beforeEach, describe, expect, it } from "vitest";
import { demoSharedBooks } from "../demo/shared-workbooks.ts";
import { exampleWorkbook } from "../demo/workbook.ts";
import { webSharedBooks } from "../web/workbooks.ts";
import { Desk, NOTHING } from "./desk.ts";
import { maySharedBooks, type SharedBooks, saveShared, settled, sha256Of, toSend, type Working } from "./shared.ts";

// Two people in one workbook, against the demo's store, which has the portal's rules; the file is the demo's own, invented.
const file = await exampleWorkbook();
const [FRONT, RATES, , , OFFER] = [0, 1, 2, 3, 4];
const NAME = "Nyt tag, Prøvevej 12.xlsx";
const CALLED = { name: NAME, project: null };
const at = (sheet: number, name: string) => {
  const [, letter = "A", row = "1"] = /^([A-Z])(\d+)$/.exec(name) ?? [];
  return { sheet, row: Number(row) - 1, column: letter.charCodeAt(0) - 65 };
};
const one = (name: string) => {
  const { row, column } = at(0, name);
  return { fromRow: row, toRow: row, fromColumn: column, toColumn: column };
};
const type = (desk: Desk, sheet: number, name: string, text: string) => {
  const read = desk.understand(text, at(sheet, name));
  if ("problem" in read) throw new Error(read.problem);
  desk.change([{ ...at(sheet, name), ...read }]);
};
const says = (desk: Desk, sheet: number, name: string) => desk.shows(desk.cell(at(sheet, name)));

let books: SharedBooks;
let id: string;
let who = { id: "anna", name: "Anna" };
beforeEach(async () => {
  who = { id: "anna", name: "Anna" };
  books = demoSharedBooks(
    () => new Date("2026-12-22T09:00:00Z"),
    () => who,
  );
  const sent = await toSend(await Desk.open(file), CALLED, file, null);
  if (!sent) throw new Error("too large");
  const got = await books.add(sent);
  if (!got.ok) throw new Error(got.why);
  id = got.value.head.id;
});
async function opened(version?: number): Promise<Working> {
  const got = await books.open(id, version);
  if (!got.ok) throw new Error(got.why);
  const { bytes, kept, head } = got.value;
  return { id, ...CALLED, desk: await Desk.open(bytes, kept), version: version ?? head.version, bytes };
}
const save = (working: Working, name: string) => {
  who = { id: name.toLowerCase(), name };
  return saveShared(books, working);
};

describe("a workbook the office shares", () => {
  it("is opened by another as it was left, and saved without its file being sent again", async () => {
    const mine = await opened();
    type(mine.desk, RATES, "B4", "400");
    mine.desk.dress(RATES, one("B4"), { bold: true });
    mine.desk.widen(RATES, [{ column: 0, width: 50 }]);
    expect(typeof (await toSend(mine.desk, CALLED, mine.bytes, await sha256Of(mine.bytes)))?.file).toBe("string");
    expect(await save(mine, "Anna")).toMatchObject({ kind: "saved", head: { version: 2, updatedByName: "Anna" }, with: null });
    const { desk } = await opened();
    expect(says(desk, RATES, "B4")).toBe("400,00");
    expect(desk.look(at(RATES, "B4")).bold).toBe(true);
    expect(desk.sheets[RATES]?.widths.get(0)).toBe(50);
    expect(says((await opened(1)).desk, RATES, "B4")).toBe("385,00");
  });

  it("two people in different cells both keep theirs, formulas following from both", async () => {
    const [anna, bo] = [await opened(), await opened()];
    type(anna.desk, RATES, "B4", "400");
    anna.desk.dress(RATES, one("B4"), { color: "#aa0000" });
    type(bo.desk, RATES, "B7", "30");
    // Each made a first look of their own: the same number, not the same look.
    bo.desk.dress(FRONT, one("B3"), { fill: "#00ff00" });
    bo.desk.widen(FRONT, [{ column: 0, width: 44 }]);
    await save(anna, "Anna");
    const got = await save(bo, "Bo");
    if (got.kind !== "saved") throw new Error(got.kind);
    expect(got).toMatchObject({ head: { version: 3, updatedByName: "Bo" }, with: "Anna" });
    const now = await opened();
    for (const desk of [got.desk, now.desk]) {
      expect([says(desk, RATES, "B4"), says(desk, RATES, "B7")]).toEqual(["400,00", "30,0%"]);
      expect(desk.look(at(RATES, "B4")).color).toBe("#aa0000");
      expect(desk.look(at(FRONT, "B3")).fill).toBe("#00ff00");
      expect(desk.look(at(RATES, "B7")).color).not.toBe("#aa0000");
      expect(desk.sheets[FRONT]?.widths.get(0)).toBe(44);
    }
    // As one person writing both would have it.
    const alone = await Desk.open(file);
    type(alone, RATES, "B4", "400");
    type(alone, RATES, "B7", "30");
    expect(says(now.desk, OFFER, "D12")).toBe(says(alone, OFFER, "D12"));
    expect(says(now.desk, OFFER, "D12")).not.toBe(says(await Desk.open(file), OFFER, "D12"));
  });

  it("the same cell is never written over unsaid: both are shown, and the person chooses", async () => {
    const [anna, bo] = [await opened(), await opened()];
    type(anna.desk, RATES, "B4", "400");
    type(anna.desk, RATES, "B5", "250");
    type(bo.desk, RATES, "B4", "410");
    type(bo.desk, RATES, "B5", "250");
    type(bo.desk, FRONT, "B9", "6");
    await save(anna, "Anna");
    const got = await save(bo, "Bo");
    if (got.kind !== "clash") throw new Error(got.kind);
    // What both changed to the same isn't asked about.
    expect(got.clash.cells.map((c) => c.key)).toEqual(["1:3:1"]);
    expect([says(got.clash.mine, RATES, "B4"), says(got.clash.theirs, RATES, "B4")]).toEqual(["410,00", "400,00"]);
    expect((await opened()).version).toBe(2);

    const stays = settled(got.clash, new Set(["1:3:1"]));
    expect(await save({ ...stays, id, ...CALLED }, "Bo")).toMatchObject({ kind: "saved", head: { version: 3 }, with: null });
    const { desk } = await opened();
    expect([says(desk, RATES, "B4"), says(desk, FRONT, "B9")]).toEqual(["400,00", "6"]);
  });

  it("choosing one's own puts it in", async () => {
    const [anna, bo] = [await opened(), await opened()];
    type(anna.desk, RATES, "B4", "400");
    type(bo.desk, RATES, "B4", "410");
    await save(anna, "Anna");
    const got = await save(bo, "Bo");
    if (got.kind !== "clash") throw new Error(got.kind);
    await save({ ...settled(got.clash, new Set()), id, ...CALLED }, "Bo");
    expect(says((await opened()).desk, RATES, "B4")).toBe("410,00");
    // Anna's stands in the version she saved.
    expect(says((await opened(2)).desk, RATES, "B4")).toBe("400,00");
  });

  it("a cell put back to what the file says is a change too", async () => {
    const first = await opened();
    type(first.desk, RATES, "B4", "400");
    await save(first, "Anna");
    const [anna, bo] = [await opened(), await opened()];
    type(anna.desk, RATES, "B4", "385");
    type(bo.desk, RATES, "B7", "30");
    await save(bo, "Bo");
    await save(anna, "Anna");
    expect([says((await opened()).desk, RATES, "B4"), says((await opened()).desk, RATES, "B7")]).toEqual(["385,00", "30,0%"]);
  });

  it("rows put in are a file of their own, opened by the next as they are; laid with nobody else's", async () => {
    const [anna, bo] = [await opened(), await opened()];
    await anna.desk.shape({ kind: "insert", axis: "row", sheet: RATES, at: 3, count: 1 });
    type(anna.desk, RATES, "A4", "Timeløn, formand");
    type(anna.desk, RATES, "B4", "450");
    type(bo.desk, RATES, "B4", "410");
    const kept = await save(anna, "Anna");
    if (kept.kind !== "saved") throw new Error(kept.kind);
    const next = await opened();
    expect([says(next.desk, RATES, "B4"), says(next.desk, RATES, "B5")]).toEqual(["450,00", "385,00"]);
    expect(next.desk.proof).toEqual(anna.desk.proof);
    expect(await save(bo, "Bo")).toMatchObject({ kind: "apart", head: { version: 2 } });
    expect((await opened()).version).toBe(2);
    // Worked on from there, with no file sent again.
    const more = { ...next, desk: kept.desk, bytes: kept.bytes, version: 2 };
    type(more.desk, RATES, "B4", "460");
    expect(typeof (await toSend(more.desk, CALLED, more.bytes, await sha256Of(more.bytes)))?.file).toBe("string");
    expect(await save(more, "Anna")).toMatchObject({ kind: "saved", head: { version: 3 } });
  });

  it("an older version saved again is the newest, and the ones between are still there", async () => {
    const first = await opened();
    type(first.desk, RATES, "B4", "400");
    await save(first, "Anna");
    const old = { ...(await opened(1)), version: 2 };
    expect(await save(old, "Bo")).toMatchObject({ kind: "saved", head: { version: 3 } });
    expect(says((await opened()).desk, RATES, "B4")).toBe("385,00");
    expect(says((await opened(2)).desk, RATES, "B4")).toBe("400,00");
  });

  it("more changed than is kept beside a file is written into one", async () => {
    const mine = await opened();
    const words = "x".repeat(400);
    mine.desk.change(
      Array.from({ length: 4000 }, (_, i) => ({ sheet: RATES, row: 100 + i, column: 0, content: { value: `${i} ${words}` } })),
    );
    const got = await save(mine, "Anna");
    if (got.kind !== "saved") throw new Error(got.kind);
    expect(got.desk).not.toBe(mine.desk);
    for (const desk of [got.desk, (await opened()).desk]) {
      expect(says(desk, RATES, "A4100")).toBe(`3999 ${words}`);
      expect(desk.kept().cells).toEqual([]);
      expect(says(desk, OFFER, "D12")).toBe(says(mine.desk, OFFER, "D12"));
    }
  });

  it("one erased meanwhile is said to be gone", async () => {
    const mine = await opened();
    type(mine.desk, RATES, "B4", "400");
    await books.erase(id, "Kunden bad om det");
    expect(await save(mine, "Anna")).toEqual({ kind: "failed", why: "gone" });
    expect(await books.list()).toMatchObject({ value: { books: [], erased: [{ id, note: "Kunden bad om det" }] } });
  });

  it("is offered as the portal allows", () => {
    const who = (role: string | null) => (["read", "write", "erase"] as const).filter((what) => maySharedBooks(role, what));
    expect(who("sales")).toEqual(["read", "write"]);
    expect(who("auditor")).toEqual(["read"]);
    expect(who("organization-admin")).toEqual(["erase"]);
    expect([who("fitter"), who(null)]).toEqual([[], []]);
  });
});

describe("the portal's, from the page", () => {
  const ORG = "org-1";
  const ID = "00000000-0000-4000-8000-000000000001";
  const HEAD = {
    ...{ id: ID, name: NAME, project: null, version: 1, sheets: 7, formulas: 157, same: 157 },
    ...{ createdAt: "2026-12-22T09:00:00Z", createdByName: "Anna", updatedAt: "2026-12-22T09:00:00Z", updatedByName: "Anna" },
  };
  const SHOWN = { version: 1, at: HEAD.createdAt, by: "anna", byName: "Anna", note: null, sha256: "0".repeat(64) };
  const portal = (answer: (url: string, init: RequestInit) => Response) => {
    const asked: { url: string; init: RequestInit }[] = [];
    const it = webSharedBooks(ORG, async (url, init) => {
      asked.push({ url, init });
      return answer(url, init);
    });
    return { it, asked };
  };
  const json = (body: unknown, status = 200, org = ORG) => Response.json(body, { status, headers: { "omnie-organization": org } });

  it("sends a file with what is said of it, its name in no address, and names the organization", async () => {
    const { it: books, asked } = portal(() => json({ workbook: HEAD, file: "a".repeat(64) }, 201));
    const sent = await toSend(await Desk.open(file), CALLED, file, null);
    if (!sent) throw new Error("too large");
    expect(await books.add(sent)).toEqual({ ok: true, value: { head: HEAD, file: "a".repeat(64) } });
    expect(asked[0]?.url).toBe("/api/workbooks");
    expect(new Headers(asked[0]?.init.headers).get("omnie-organization")).toBe(ORG);
    const read = unpacked(asked[0]?.init.body as Uint8Array);
    expect(read?.said).toEqual({ about: sent.about, changes: { cells: [], looks: [] } });
    expect(read?.file).toEqual(new Uint8Array(file));
  });

  it("opens one, and takes no answer that isn't one", async () => {
    const said = { workbook: HEAD, shown: SHOWN, file: "a".repeat(64), changes: { cells: [], looks: [] } };
    const open = (body: object, bytes: Uint8Array = file) => portal(() => new Response(packed(body, bytes))).it.open(ID);
    expect(await open(said)).toMatchObject({ ok: true, value: { head: HEAD, kept: NOTHING } });
    const wrong = { ok: false, why: "unexpected" };
    expect(await open({ ...said, changes: { cells: [{ s: 0, r: 0, c: 0, look: 0, x: 1 }], looks: [] } })).toEqual(wrong);
    expect(await open({ ...said, workbook: { ...HEAD, version: 0 } })).toEqual(wrong);
    expect(await open(said, new Uint8Array([1, 2, 3, 4]))).toEqual(wrong);
    expect(await portal(() => new Response("<html>")).it.open(ID)).toEqual(wrong);
    expect(await portal(() => json({})).it.open("../records-audit")).toEqual({ ok: false, why: "gone" });
  });

  it("says a colleague's save in between, and why anything else wasn't done", async () => {
    const sent = {
      about: { name: NAME, project: null, sheets: 1, formulas: 0, same: 0 },
      changes: { cells: [], looks: [] },
      file: "a".repeat(64),
      bytes: file,
    };
    const answered = (status: number, body: object, org = ORG) => portal(() => json(body, status, org)).it.save(ID, 1, sent);
    expect(await answered(409, { error: "workbook_conflict", workbook: { ...HEAD, version: 2 } })).toEqual({
      ok: true,
      value: { kept: false, head: { ...HEAD, version: 2 } },
    });
    expect(await answered(409, { error: "organization_changed" })).toEqual({ ok: false, why: "organization-changed" });
    expect(await answered(200, { workbook: HEAD, file: "a".repeat(64) }, "org-2")).toEqual({ ok: false, why: "organization-changed" });
    for (const [status, error, why] of [
      [401, "unauthorized", "signed-out"],
      [403, "forbidden", "forbidden"],
      [404, "not_found", "gone"],
      [413, "workbook_too_large", "too-large"],
      [413, "workbook_store_full", "full"],
      [503, "store_unavailable", "unavailable"],
      [500, "internal", "unexpected"],
    ] as const)
      expect(await answered(status, { error }), error).toEqual({ ok: false, why });
    const down = webSharedBooks(ORG, () => Promise.reject(new TypeError("offline")));
    expect(await down.list()).toEqual({ ok: false, why: "network" });
  });
});
