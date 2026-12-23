import { describe, expect, it } from "vitest";
import { heldRole, holds } from "./held.ts";
import { mayApprove, mayWrite } from "./records.ts";
import { maySharedBooks } from "./workbooks/shared.ts";

describe("the role a page is offered by", () => {
  it("is the person's own, and both where an administrator holds an office role as well", () => {
    expect(heldRole({ role: "sales" })).toBe("sales");
    expect(heldRole({ role: "organization-admin", officeRole: null })).toBe("organization-admin");
    expect(heldRole({ role: "organization-admin", officeRole: "management" })).toBe("organization-admin+management");
    expect(holds("organization-admin+sales", ["sales"])).toBe(true);
    expect(holds("organization-admin+sales", ["organization-admin"])).toBe(true);
    expect(holds("organization-admin", ["sales"])).toBe(false);
    expect(holds(null, ["sales"])).toBe(false);
  });

  it("offers an administrator only what the office role beside it may do", () => {
    expect(mayWrite("organization-admin")).toBe(false);
    expect(mayWrite("organization-admin+sales", "quote")).toBe(true);
    expect(mayApprove("organization-admin+sales")).toBe(false);
    expect(mayApprove("organization-admin+management")).toBe(true);
    expect(maySharedBooks("organization-admin+sales", "erase")).toBe(true);
    expect(maySharedBooks("organization-admin+sales", "write")).toBe(true);
    expect(maySharedBooks("organization-admin", "read")).toBe(false);
  });
});
