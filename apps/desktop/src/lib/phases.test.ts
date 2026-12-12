import { PHASES as DOMAIN_PHASES } from "@omnie/domain/workspace";
import { describe, expect, it } from "vitest";
import {
  checkDate,
  currentPhase,
  exportPhases,
  historyOf,
  inPhaseFilter,
  isPhase,
  localToday,
  PHASE_FILTERS,
  PHASES,
  type PhaseChange,
  phaseCounts,
  phaseName,
} from "./phases.ts";

// Invented projects and dates.
const change = (id: number, project: string, phase: PhaseChange["phase"], from: string): PhaseChange => ({
  id,
  project,
  projectName: "Strandvejen 12",
  phase,
  from,
  at: "2026-12-11T10:40:12Z",
});

describe("the lifecycle", () => {
  it("is the domain's, with a Danish and an English name for every phase", () => {
    expect(PHASES).toBe(DOMAIN_PHASES);
    expect(PHASES).toHaveLength(10);
    for (const p of PHASES) {
      expect(phaseName("da", p), p).toMatch(/\S/);
      expect(phaseName("en", p), p).toMatch(/\S/);
    }
    expect(phaseName("da", "udfoerelse")).toBe("Udførelse");
    expect(phaseName("en", "udfoerelse")).toBe("In execution");
    expect(isPhase("garanti")).toBe(true);
    for (const not of ["", "Garanti", "udførelse", "none", "all"]) expect(isPhase(not), not).toBe(false);
  });
});

describe("a project's phase", () => {
  const changes = [
    change(1, "036", "solgt", "2026-03-02"),
    change(2, "036", "udfoerelse", "2026-09-14"),
    change(3, "041", "tilbud", "2026-11-30"),
    // Recorded later, dated earlier: in the history, not the phase.
    change(4, "036", "opstart", "2026-08-01"),
    // Two on one date: the one recorded last is the phase.
    change(5, "041", "solgt", "2026-11-30"),
  ];

  it("is the change with the latest date, and of two on one date the one recorded last", () => {
    expect(currentPhase(changes, "036")?.phase).toBe("udfoerelse");
    expect(currentPhase(changes, "041")?.phase).toBe("solgt");
  });

  it("is none where none is set, never a guessed one", () => {
    expect(currentPhase(changes, "038")).toBeNull();
    expect(currentPhase([], "036")).toBeNull();
  });

  it("has its history newest first", () => {
    expect(historyOf(changes, "036").map((c) => c.id)).toEqual([2, 4, 1]);
    expect(historyOf(changes, "041").map((c) => c.id)).toEqual([5, 3]);
    expect(historyOf(changes, "038")).toEqual([]);
  });
});

describe("the date a phase takes effect", () => {
  const today = "2026-12-15";

  it("is today or earlier", () => {
    for (const fine of [today, "2026-12-14", "2026-01-01", "2024-02-29", "1990-01-01"]) {
      expect(checkDate(fine, today), fine).toEqual({ ok: true, date: fine });
    }
    expect(checkDate(" 2026-12-01 ", today)).toEqual({ ok: true, date: "2026-12-01" });
  });

  it("is never a date still to come", () => {
    for (const future of ["2026-12-16", "2027-01-01", "9999-12-31"]) {
      expect(checkDate(future, today), future).toEqual({ ok: false, problem: "future" });
    }
  });

  it("is refused, in words, when it is no date", () => {
    expect(checkDate("", today)).toEqual({ ok: false, problem: "empty" });
    expect(checkDate("  ", today)).toEqual({ ok: false, problem: "empty" });
    for (const not of ["15-12-2026", "15.12.2026", "2026-2-1", "2026-02-30", "2026-13-01", "2026-12-00", "0000-00-00", "abc"]) {
      expect(checkDate(not, today), not).toEqual({ ok: false, problem: "not-a-date" });
    }
  });

  it('before 1990, however long before, is too early, not "no date"', () => {
    for (const early of ["1989-12-31", "1969-12-31", "1900-01-01", "0050-06-15", "0001-01-01"]) {
      expect(checkDate(early, today), early).toEqual({ ok: false, problem: "too-early" });
    }
    expect(checkDate("1900-02-29", today)).toEqual({ ok: false, problem: "not-a-date" });
  });

  it("defaults to today on this computer, in its own time", () => {
    expect(localToday(new Date(2026, 11, 15, 0, 5))).toBe("2026-12-15");
    expect(localToday(new Date(2026, 0, 2, 23, 59))).toBe("2026-01-02");
  });
});

describe("the list's phase filter", () => {
  it("holds every project, those without a phase, or one phase's", () => {
    expect(PHASE_FILTERS).toEqual(["all", "none", ...PHASES]);
    expect(inPhaseFilter("all", null)).toBe(true);
    expect(inPhaseFilter("all", "garanti")).toBe(true);
    expect(inPhaseFilter("none", null)).toBe(true);
    expect(inPhaseFilter("none", "garanti")).toBe(false);
    expect(inPhaseFilter("garanti", "garanti")).toBe(true);
    expect(inPhaseFilter("garanti", null)).toBe(false);
    expect(inPhaseFilter("garanti", "solgt")).toBe(false);
  });

  it("counts each project once, by its phase now", () => {
    const counts = phaseCounts(
      ["036", "038", "041"],
      [change(1, "036", "solgt", "2026-03-02"), change(2, "036", "udfoerelse", "2026-09-14"), change(3, "041", "udfoerelse", "2026-11-30")],
    );
    expect(counts.all).toBe(3);
    expect(counts.none).toBe(1);
    expect(counts.udfoerelse).toBe(2);
    expect(counts.solgt).toBe(0);
    expect(Object.keys(counts).sort()).toEqual([...PHASE_FILTERS].sort());
  });
});

describe("exportPhases", () => {
  const at = "2026-12-11T10:00:00Z";
  const c = (id: number, phase: PhaseChange["phase"], from: string): PhaseChange => ({
    id,
    project: "036",
    projectName: "",
    phase,
    from,
    at,
  });
  // Numbered out of date order: the phase now is by date.
  const changes = [c(1, "solgt", "2026-03-02"), c(2, "udfoerelse", "2026-09-14"), c(3, "opstart", "2026-05-04")];

  it("gives no column before the phases are read, when they can't be, or while no project has one", () => {
    expect(exportPhases({ ready: false, problem: null, changes }, "da", "Ingen fase")).toBeNull();
    expect(exportPhases({ ready: true, problem: "phases-unreadable", changes }, "da", "Ingen fase")).toBeNull();
    expect(exportPhases({ ready: true, problem: null, changes: [] }, "da", "Ingen fase")).toBeNull();
  });

  it("says each project's phase now, by date, and the word for none where none is set", () => {
    const of = exportPhases({ ready: true, problem: null, changes }, "da", "Ingen fase");
    expect(of?.("036")).toBe("Udførelse");
    expect(of?.("038")).toBe("Ingen fase");
    expect(exportPhases({ ready: true, problem: null, changes }, "en", "No phase")?.("036")).toBe("In execution");
  });
});
