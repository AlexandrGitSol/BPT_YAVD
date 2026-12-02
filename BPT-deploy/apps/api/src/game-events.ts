import { GameEvent, Prisma } from "@prisma/client";

export const eventCodes = ["CITY_GRANT", "DEVELOPMENT_PROGRAM", "CITY_PROJECT", "PERMIT_AUCTION", "INFORMATION_OUTAGE", "CONTRACT_RESET"] as const;
export type EventCode = typeof eventCodes[number];
export type PlannedEvent = { cycle: number; code: EventCode; targetAmount?: number };

export function plannedEvents(value: Prisma.JsonValue): PlannedEvent[] {
  return Array.isArray(value) ? value as PlannedEvent[] : [];
}

export async function moveEventMoney(tx: Prisma.TransactionClient, sessionId: string, teamId: string, amount: number, type: string, key: string) {
  if (!amount) return;
  const existing = await tx.ledgerEntry.findUnique({ where: { sessionId_operationType_idempotencyKey: { sessionId, operationType: type, idempotencyKey: key } } });
  if (existing) return;
  const team = await tx.team.findUniqueOrThrow({ where: { id: teamId } });
  const balanceAfter = team.electronicBalance + amount;
  if (!Number.isSafeInteger(balanceAfter) || balanceAfter < 0 || balanceAfter > 2_147_483_647) throw new Error("Event balance is outside allowed range");
  await tx.team.update({ where: { id: teamId }, data: { electronicBalance: balanceAfter } });
  await tx.ledgerEntry.create({ data: { sessionId, teamId, operationType: type, amountSigned: amount, balanceAfter, idempotencyKey: key } });
}

export async function startScheduledEvent(tx: Prisma.TransactionClient, sessionId: string, event: PlannedEvent) {
  const existing = await tx.gameEvent.findUnique({ where: { sessionId_cycle: { sessionId, cycle: event.cycle } } });
  if (existing) return false;
  const run = await tx.gameEvent.create({ data: { sessionId, cycle: event.cycle, code: event.code, status: ["CITY_PROJECT", "PERMIT_AUCTION", "DEVELOPMENT_PROGRAM"].includes(event.code) ? "OPEN" : "DONE", targetAmount: event.targetAmount ?? null, ...(event.code === "CONTRACT_RESET" ? { recoveryEndsAt: new Date(Date.now() + 180_000) } : {}), ...(["CITY_PROJECT", "PERMIT_AUCTION", "DEVELOPMENT_PROGRAM"].includes(event.code) ? {} : { settledAt: new Date() }) } });
  if (event.code === "CITY_GRANT") {
    const teams = await tx.team.findMany({ where: { sessionId }, select: { id: true } });
    for (const team of teams) await moveEventMoney(tx, sessionId, team.id, 1500, "EVENT_GRANT", `${run.id}:${team.id}`);
  }
  if (event.code === "CONTRACT_RESET") {
    const agreements = await tx.supplyAgreement.findMany({ where: { sessionId, cancelledAt: null } });
    const affected = agreements.filter((item) => item.startsQuarter === null || item.startsQuarter + item.duration > event.cycle && (item.endsQuarter === null || item.endsQuarter > event.cycle));
    if (affected.length) await tx.supplyAgreement.updateMany({ where: { id: { in: affected.map((item) => item.id) } }, data: { cancelledAt: new Date(), cancellationReason: "CONTRACT_RESET", cancellationPenalty: 0, endsQuarter: event.cycle } });
  }
  return true;
}

async function refundEntries(tx: Prisma.TransactionClient, run: GameEvent, entries: { teamId: string; amount: number }[], type: string) {
  for (const entry of entries) await moveEventMoney(tx, run.sessionId, entry.teamId, entry.amount, type, `${run.id}:${entry.teamId}`);
}

async function awardPermit(tx: Prisma.TransactionClient, run: GameEvent, teamId: string) {
  await tx.eventPermit.create({ data: { sessionId: run.sessionId, eventId: run.id, teamId } });
}

async function finishAuction(tx: Prisma.TransactionClient, run: GameEvent, entries: { teamId: string; amount: number }[], finalRound: boolean) {
  const candidates = finalRound ? entries.filter((entry) => run.finalistTeamIds.includes(entry.teamId)) : entries;
  const maximum = Math.max(0, ...candidates.map((entry) => entry.amount));
  const leaders = candidates.filter((entry) => entry.amount === maximum && maximum > 0);
  if (leaders.length > 1 && !finalRound) {
    await tx.gameEvent.update({ where: { id: run.id }, data: { status: "TIE", finalistTeamIds: leaders.map((entry) => entry.teamId), tieEndsAt: new Date(Date.now() + 60_000) } });
    return;
  }
  const winner = leaders.length === 1 ? leaders[0] : null;
  await refundEntries(tx, run, entries.filter((entry) => entry.teamId !== winner?.teamId), "EVENT_AUCTION_REFUND");
  if (winner) await awardPermit(tx, run, winner.teamId);
  await tx.gameEvent.update({ where: { id: run.id }, data: { status: winner ? "DONE" : "CANCELLED", settledAt: new Date() } });
}

export async function settleScheduledEvent(tx: Prisma.TransactionClient, sessionId: string, quarter: number) {
  const runs = await tx.gameEvent.findMany({ where: { sessionId, OR: [{ cycle: quarter, status: "OPEN" }, { code: "DEVELOPMENT_PROGRAM", cycle: quarter - 1, status: "OPEN" }] } });
  for (const run of runs) {
    if (run.code === "DEVELOPMENT_PROGRAM") {
      const teams = await tx.team.findMany({ where: { sessionId }, select: { id: true } });
      for (const team of teams) await moveEventMoney(tx, sessionId, team.id, 500, "EVENT_DEVELOPMENT", `${run.id}:${quarter}:${team.id}`);
      if (quarter === run.cycle + 1) await tx.gameEvent.update({ where: { id: run.id }, data: { status: "DONE", settledAt: new Date() } });
    } else if (run.code === "CITY_PROJECT") {
      const entries = await tx.gameEventEntry.findMany({ where: { eventId: run.id }, orderBy: { teamId: "asc" } });
      const total = entries.reduce((sum, entry) => sum + entry.amount, 0);
      if (total >= (run.targetAmount ?? Infinity)) {
        let excess = total - (run.targetAmount ?? total);
        for (const entry of entries) {
          const refund = Math.min(excess, Math.floor((total - (run.targetAmount ?? total)) * entry.amount / total));
          if (refund) await moveEventMoney(tx, sessionId, entry.teamId, refund, "EVENT_PROJECT_EXCESS", `${run.id}:${entry.teamId}`);
          excess -= refund;
          await awardPermit(tx, run, entry.teamId);
        }
        if (excess) await moveEventMoney(tx, sessionId, entries[0].teamId, excess, "EVENT_PROJECT_REMAINDER", `${run.id}:${entries[0].teamId}`);
        await tx.gameEvent.update({ where: { id: run.id }, data: { status: "DONE", settledAt: new Date() } });
      } else {
        await refundEntries(tx, run, entries, "EVENT_PROJECT_REFUND");
        await tx.gameEvent.update({ where: { id: run.id }, data: { status: "CANCELLED", settledAt: new Date() } });
      }
    } else if (run.code === "PERMIT_AUCTION") {
      const entries = await tx.gameEventEntry.findMany({ where: { eventId: run.id } });
      await finishAuction(tx, run, entries, false);
    }
  }
  return runs.length > 0;
}

export async function resolveDueAuctionTies(tx: Prisma.TransactionClient, sessionId: string, now: Date) {
  const ties = await tx.gameEvent.findMany({ where: { sessionId, status: "TIE", tieEndsAt: { lte: now } } });
  for (const run of ties) {
    const entries = await tx.gameEventEntry.findMany({ where: { eventId: run.id } });
    await finishAuction(tx, run, entries, true);
  }
  return ties.length > 0;
}

export async function cancelOpenEvents(tx: Prisma.TransactionClient, sessionId: string) {
  const runs = await tx.gameEvent.findMany({ where: { sessionId, status: { in: ["OPEN", "TIE"] } }, include: { entries: true } });
  for (const run of runs) {
    if (run.code === "CITY_PROJECT" || run.code === "PERMIT_AUCTION") await refundEntries(tx, run, run.entries, "EVENT_EARLY_FINISH_REFUND");
    await tx.gameEvent.update({ where: { id: run.id }, data: { status: "CANCELLED", settledAt: new Date() } });
  }
}

export async function claimExtraLot(tx: Prisma.TransactionClient, sessionId: string, teamId: string, objectTypeId: string, excess: number) {
  if (excess <= 0) return;
  const permits = await tx.eventPermit.findMany({ where: { sessionId, teamId, usedAt: null }, orderBy: { id: "asc" }, take: excess });
  if (permits.length < excess) throw new Error("No construction permit available");
  for (const permit of permits) await tx.eventPermit.update({ where: { id: permit.id }, data: { objectTypeId, usedAt: new Date() } });
}
