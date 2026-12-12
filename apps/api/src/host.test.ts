import { describe, expect, it } from "vitest";
import { hostGuard, localHosts } from "./host.ts";

describe("host guard", () => {
  const guarded = hostGuard(localHosts("127.0.0.1", 4791), () => new Response("figures"));
  const call = (host: string | null) =>
    guarded(new Request("http://127.0.0.1:4791/api/v1/portfolio", host ? { headers: { Host: host } } : {}));

  it("answers requests addressed to this machine", async () => {
    for (const host of ["127.0.0.1:4791", "localhost:4791", "LOCALHOST:4791", "[::1]:4791"])
      expect((await call(host)).status, host).toBe(200);
  });

  it("refuses any other host, as a rebound domain would send", async () => {
    for (const host of ["evil.example:4791", "evil.example", "127.0.0.1:9999", "localhost"])
      expect((await call(host)).status, host).toBe(421);
  });
});
