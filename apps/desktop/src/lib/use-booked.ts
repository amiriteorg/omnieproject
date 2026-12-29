import { useEffect, useMemo, useState } from "react";
import type { BookedTypes, withBooked } from "./booked.ts";
import { api, type Portfolio } from "./ipc.ts";
import type { Placing } from "./kalkyle.ts";
import { localToday } from "./phases.ts";

/** The portfolio with e-conomic's booked costs on the lines of the projects whose Budgetark says otherwise (lib/booked.ts), read
 * once each time the list is: as `shown` is until they are, and for a project whose can't be. `reading` while they are on
 * their way. */
export function useBooked(
  read: Portfolio | null,
  shown: Portfolio | null,
  placing: Placing,
): { readonly data: Portfolio | null; readonly reading: boolean } {
  const [got, setGot] = useState<{ readonly of: Portfolio; readonly types: BookedTypes; readonly put: typeof withBooked } | null>(null);
  useEffect(() => {
    if (!read) return;
    let live = true;
    void (async () => {
      const m = await import("./booked.ts");
      const to = localToday();
      // One after the last is asked for once the page has gone on to a later read of the list.
      const types = await m.readTypes(m.askedFor(read), (key) => (live ? api.economicProject(key, to) : Promise.reject("later")));
      if (live) setGot({ of: read, types, put: m.withBooked });
    })().catch(() => {
      // Its code can't be loaded: the sheets' own lines, marked as theirs.
      if (live) setGot({ of: read, types: new Map(), put: (data) => data });
    });
    return () => {
      live = false;
    };
  }, [read]);
  const data = useMemo(() => (shown && got ? got.put(shown, got.types, placing) : shown), [shown, got, placing]);
  return { data, reading: read !== null && got?.of !== read };
}
