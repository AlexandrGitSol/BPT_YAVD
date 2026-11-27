import { describe, expect, it } from "vitest";
import { completedQuarters, matchDurationMs, matchPhaseAt, quarterAt, sessionExpired } from "./quarter-timing.js";

const start = new Date("2026-10-15T12:00:00.000Z");
const at = (seconds: number) => new Date(start.getTime() + seconds * 1000);

describe("quarter timing", () => {
  it("starts every new building in the next cycle", () => {
    expect(quarterAt(start, 300, 10, at(149))?.firstProductionQuarter).toBe(2);
    expect(quarterAt(start, 300, 10, at(449))?.firstProductionQuarter).toBe(3);
  });

  it("blocks operations during negotiation and resumes in the next cycle", () => {
    expect(quarterAt(start, 300, 10, at(150))).toEqual({ quarter: 1, inFirstHalf: false, firstProductionQuarter: 2 });
    expect(quarterAt(start, 300, 10, at(299))?.firstProductionQuarter).toBe(2);
    expect(quarterAt(start, 300, 10, at(300))?.firstProductionQuarter).toBe(3);
    expect(quarterAt(start, 300, 10, at(600))).toBeNull();
    expect(matchPhaseAt(start, 300, 10, at(600))?.kind).toBe("NEGOTIATION");
    expect(quarterAt(start, 300, 10, at(780))?.quarter).toBe(3);
  });

  it("rejects purchases outside scheduled play and tracks completed quarters", () => {
    expect(quarterAt(start, 300, 10, at(-1))).toBeNull();
    expect(quarterAt(start, 300, 10, at(3540))).toBeNull();
    expect(completedQuarters(start, 300, 10, at(299))).toBe(0);
    expect(completedQuarters(start, 300, 10, at(300))).toBe(1);
    expect(completedQuarters(start, 300, 10, at(3540))).toBe(10);
    expect(sessionExpired(start, 300, 10, at(7139))).toBe(false);
    expect(sessionExpired(start, 300, 10, at(7140))).toBe(true);
  });

  it("uses moved negotiation rounds for the phase and production boundary", () => {
    const schedule = [1, 4, 7];
    expect(matchPhaseAt(start, 300, 10, at(300), schedule)?.kind).toBe("NEGOTIATION");
    expect(quarterAt(start, 300, 10, at(390), schedule)).toBeNull();
    expect(completedQuarters(start, 300, 10, at(390), schedule)).toBe(1);
    expect(quarterAt(start, 300, 10, at(480), schedule)?.quarter).toBe(2);
    expect(matchPhaseAt(start, 300, 10, at(780), schedule)?.kind).toBe("CYCLE");
    expect(completedQuarters(start, 300, 10, at(780), schedule)).toBe(2);
  });

  it("runs consecutive cycles when no negotiations are scheduled", () => {
    expect(matchDurationMs(300, 7, [])).toBe(35 * 60 * 1000);
    expect(matchPhaseAt(start, 300, 7, at(300), [])).toMatchObject({ kind: "CYCLE", quarter: 2 });
    expect(quarterAt(start, 300, 7, at(300), [])?.quarter).toBe(2);
    expect(completedQuarters(start, 300, 7, at(300), [])).toBe(1);
    expect(matchPhaseAt(start, 300, 7, at(2100), [])).toBeNull();
  });
});
