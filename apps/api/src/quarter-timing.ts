export const sessionOverrunMs = 60 * 60 * 1000;
export const negotiationDurationMs = 3 * 60 * 1000;
export const defaultNegotiationAfterCycles = [2, 4, 6];

export function negotiationCount(totalQuarters: number, afterCycles = defaultNegotiationAfterCycles) {
  return afterCycles.filter((after) => after < totalQuarters).length;
}

export function matchDurationMs(quarterDurationSec: number, totalQuarters: number, afterCycles = defaultNegotiationAfterCycles) {
  return quarterDurationSec * 1000 * totalQuarters + negotiationCount(totalQuarters, afterCycles) * negotiationDurationMs;
}

export function matchPhaseAt(startsAt: Date, quarterDurationSec: number, totalQuarters: number, at: Date, afterCycles = defaultNegotiationAfterCycles) {
  let elapsed = at.getTime() - startsAt.getTime();
  if (elapsed < 0) return null;
  const cycleMs = quarterDurationSec * 1000;
  for (let quarter = 1; quarter <= totalQuarters; quarter++) {
    if (elapsed < cycleMs) return { kind: "CYCLE" as const, quarter, remainingMs: cycleMs - elapsed, durationMs: cycleMs };
    elapsed -= cycleMs;
    if (quarter < totalQuarters && afterCycles.includes(quarter)) {
      if (elapsed < negotiationDurationMs) return { kind: "NEGOTIATION" as const, quarter, remainingMs: negotiationDurationMs - elapsed, durationMs: negotiationDurationMs };
      elapsed -= negotiationDurationMs;
    }
  }
  return null;
}

export function quarterAt(startsAt: Date, quarterDurationSec: number, totalQuarters: number, at: Date, afterCycles = defaultNegotiationAfterCycles) {
  const phase = matchPhaseAt(startsAt, quarterDurationSec, totalQuarters, at, afterCycles);
  if (!phase || phase.kind !== "CYCLE") return null;
  return { quarter: phase.quarter, inFirstHalf: phase.remainingMs > phase.durationMs / 2, firstProductionQuarter: phase.quarter + 1 };
}

export function completedQuarters(startsAt: Date, quarterDurationSec: number, totalQuarters: number, at: Date, afterCycles = defaultNegotiationAfterCycles) {
  let elapsed = at.getTime() - startsAt.getTime();
  if (elapsed < 0) return 0;
  let completed = 0;
  for (let quarter = 1; quarter <= totalQuarters; quarter++) {
    const cycleMs = quarterDurationSec * 1000;
    if (elapsed < cycleMs) break;
    elapsed -= cycleMs;
    completed = quarter;
    if (quarter < totalQuarters && afterCycles.includes(quarter)) {
      if (elapsed < negotiationDurationMs) break;
      elapsed -= negotiationDurationMs;
    }
  }
  return completed;
}

export function sessionExpired(startsAt: Date, quarterDurationSec: number, totalQuarters: number, at: Date, afterCycles = defaultNegotiationAfterCycles) {
  return at.getTime() - startsAt.getTime() >= matchDurationMs(quarterDurationSec, totalQuarters, afterCycles) + sessionOverrunMs;
}
