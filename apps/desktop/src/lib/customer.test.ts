import { beforeEach, describe, expect, it } from "vitest";
import { CustomerField, REST } from "./customer.ts";
import { demoRecords } from "./demo/records.ts";
import type { Records } from "./records.ts";

const WHO = "Eksempel Boligforening\nPrøvevej 12";
let n = 0;
describe("who an offer is to", () => {
  let records: Records;
  let id: string;
  beforeEach(async () => {
    records = demoRecords();
    const list = await records.list("calculation");
    id = list.ok ? (list.value.records[0]?.id ?? "") : "";
  });
  const field = (writes = true) => new CustomerField(records, writes, `place-${++n}`, () => undefined);
  const kept = async () => {
    const got = await records.customer(id);
    return got.ok ? got.value.text : got.failure.code;
  };

  it("is kept once typing rests, and is there for the next who opens it", async () => {
    const mine = field();
    await mine.on(id);
    mine.type("Eks");
    mine.type(WHO);
    expect([mine.state.status, await kept()]).toEqual(["keeping", null]);
    await new Promise((rested) => setTimeout(rested, REST + 100));
    expect([mine.state.status, await kept()]).toEqual(["kept", WHO]);
    const next = field();
    await next.on(id);
    expect(next.state).toMatchObject({ text: WHO, status: "kept" });
  });

  it("typed before the calculation is saved, is kept with it", async () => {
    const mine = field();
    mine.type(WHO);
    expect(mine.state.status).toBe("with-calculation");
    await mine.on(id);
    await mine.keep();
    expect(await kept()).toBe(WHO);
  });

  it("never writes over a colleague's unseen: the person chooses", async () => {
    const [mine, theirs] = [field(), field()];
    await mine.on(id);
    await theirs.on(id);
    theirs.type("Deres");
    await theirs.keep();
    mine.type("Min");
    await mine.keep();
    expect(mine.state).toMatchObject({ text: "Min", status: "theirs", theirs: { text: "Deres" } });
    expect(await kept()).toBe("Deres");
    await mine.choose(false);
    expect([await kept(), mine.state.status]).toEqual(["Min", "kept"]);
    theirs.type("Deres igen");
    await theirs.keep();
    await theirs.choose(true);
    expect(theirs.state).toMatchObject({ text: "Min", status: "kept" });
  });

  it("is blanked for good, by one who may only read calculations too", async () => {
    const mine = field();
    await mine.on(id);
    mine.type(WHO);
    await mine.keep();
    const admin = field(false);
    await admin.on(id);
    expect(admin.state.text).toBe(WHO);
    expect(await admin.erase()).toBe(true);
    expect([await kept(), admin.state.text]).toEqual([null, ""]);
  });

  it("stays on the page alone for one who may not write", async () => {
    const reader = field(false);
    await reader.on(id);
    reader.type(WHO);
    await reader.keep();
    expect([reader.state.status, reader.state.text, await kept()]).toEqual(["only-here", WHO, null]);
  });

  it("says when it couldn't be kept, and is kept at the next try", async () => {
    const mine = field();
    await mine.on(id);
    const keep = records.keepCustomer;
    records.keepCustomer = async () => ({ ok: false, failure: { code: "network" } });
    mine.type(WHO);
    await mine.keep();
    expect(mine.state).toMatchObject({ text: WHO, status: "failed" });
    records.keepCustomer = keep;
    await mine.keep();
    expect(await kept()).toBe(WHO);
  });
});
