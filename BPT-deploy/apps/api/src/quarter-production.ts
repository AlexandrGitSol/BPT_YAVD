import { settleEstates } from "./estate.js";
import { Prisma, QuarterRunStatus } from "@prisma/client";
import { calculateCycleIncome } from "./bpt-income.js";

export async function settleQuarter(tx: Prisma.TransactionClient, sessionId: string, quarterNumber: number, ruleVersion: number) {
  const run = await tx.quarterRun.upsert({
    where: { sessionId_quarterNumber: { sessionId, quarterNumber } },
    create: { sessionId, quarterNumber, status: QuarterRunStatus.STARTED, ruleVersion },
    update: {},
  });
  if (run.status === QuarterRunStatus.COMMITTED) return false;

  const [assets, patents, supplies] = await Promise.all([
    tx.ownedObject.findMany({ where: { sessionId, firstProductionQuarter: { lte: quarterNumber } }, include: { objectType: true } }),
    tx.patent.findMany({ where: { sessionId, registeredQuarter: { lt: quarterNumber } } }),
    tx.supplyAgreement.findMany({ where: { sessionId, startsQuarter: { lte: quarterNumber } } }),
  ]);
  const income = calculateCycleIncome(
    assets.map((asset) => ({ id: asset.id, teamId: asset.teamId, code: asset.objectType.code, quantity: asset.quantity, firstProductionQuarter: asset.firstProductionQuarter, netIncome: asset.objectType.incomePerCycle, listedIncome: Number((asset.objectType.productionRules as { listedIncome?: number }).listedIncome ?? asset.objectType.incomePerCycle) })),
    patents.map((patent) => ({ ownedObjectId: patent.ownedObjectId, registeredQuarter: patent.registeredQuarter, duration: patent.duration, coefficientBasisPoints: patent.coefficientBasisPoints })),
    quarterNumber,
    supplies.filter((item): item is typeof item & { startsQuarter: number } => item.startsQuarter !== null).map((item) => ({ sourceAssetId: item.sourceAssetId, targetAssetId: item.targetAssetId, targetUnitIndex: item.targetUnitIndex, startsQuarter: item.startsQuarter, endsQuarter: item.endsQuarter, duration: item.duration })),
  );
  for (const [teamId, amount] of income) {
    if (!amount) continue;
    const team = await tx.team.findUniqueOrThrow({ where: { id: teamId } });
    const balanceAfter = team.electronicBalance + amount;
    if (!Number.isSafeInteger(balanceAfter) || balanceAfter < -2_147_483_648 || balanceAfter > 2_147_483_647) throw new Error("Cycle balance exceeds integer range");
    await tx.team.update({ where: { id: teamId }, data: { electronicBalance: balanceAfter } });
    await tx.ledgerEntry.create({ data: { sessionId, teamId, quarterRunId: run.id, operationType: "BUILDING_INCOME", amountSigned: amount, balanceAfter, idempotencyKey: `${quarterNumber}:${teamId}` } });
  }
  await settleEstates(tx, sessionId, quarterNumber);
  await tx.quarterRun.update({ where: { id: run.id }, data: { status: QuarterRunStatus.COMMITTED, finishedAt: new Date() } });
  return true;
}
