import { BadRequestException, ConflictException } from "@nestjs/common";
import { Prisma, PrismaClient, StationType } from "@prisma/client";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { bptActiveStations, MEDIA_PRICE_SEED, SHOP_TREND_SEED } from "./lobby.service.js";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const run = promisify(execFile);
export const resetPhrase = "СБРОСИТЬ ИГРУ ПОЛНОСТЬЮ";
const operations = [
  "estate_patent_versions", "estate_actions", "estates", "assignments", "account_transfers",
  "investor_payments", "investment_deals", "placement_applications", "media_requests",
  "city_projects", "grants", "employment_offers", "interviews", "career_applications", "career_jobs",
  "shop_purchases", "tender_bids", "bank_loan_applications", "money_transfers", "inspections", "mayor_appeals",
  "team_achievements", "notifications", "match_score_snapshots", "ledger_entries", "game_events",
  "supply_agreements", "medical_events", "patents", "construction_sales", "resource_sales",
  "loans", "owned_objects", "resource_stocks", "quarter_runs", "tenders",
] as const;

export async function resetGame(db: PrismaClient, sessionId: string, full: boolean, challenge: string, actor: string) {
  const directory = resolve(process.env.BPT_BACKUP_DIR || resolve(root, "artifacts", "backups"));
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const archive = resolve(directory, sessionId + "-" + randomUUID() + ".dump");
  return db.$transaction(async tx => {
    // All writers must finish before pg_dump, including the legacy station handlers.
    const tables = await tx.$queryRaw<{ name: string }[]>`SELECT tablename AS name FROM pg_tables WHERE schemaname=current_schema() AND tablename <> '_prisma_migrations' ORDER BY tablename`;
    for (const { name } of tables) {
      if (!/^[a-z_]+$/.test(name)) throw new ConflictException("Неизвестная таблица в схеме игры");
    }
    await tx.$executeRawUnsafe("LOCK TABLE " + tables.map(t => '"' + t.name + '"').join(",") + " IN EXCLUSIVE MODE NOWAIT");
    const approval = await tx.serviceSetting.findUnique({ where: { sessionId_key: { sessionId, key: "resetConfirmation" } } });
    const data = approval?.value as { challenge?: string; actor?: string; full?: boolean; until?: number } | null;
    if (!data || data.challenge !== challenge || data.actor !== actor || data.full !== full || (data.until ?? 0) <= Date.now()) throw new BadRequestException("Подтверждение устарело");
    await run(process.execPath, [resolve(root, "scripts/database-archive.mjs"), "backup", archive], { timeout: 100000, windowsHide: true });
    const where = { sessionId };
    await tx.serviceSetting.delete({ where: { sessionId_key: { sessionId, key: "resetConfirmation" } } });
    await tx.careerSubmission.deleteMany({ where: { participant: where } });
    await tx.personalEntry.deleteMany({ where: { participant: where } });
    await tx.$executeRaw`UPDATE shop_products p SET stock=p.stock+s.quantity FROM
      (SELECT product_id,SUM(quantity)::integer AS quantity FROM shop_purchases WHERE session_id=${sessionId}::uuid GROUP BY product_id) s WHERE p.id=s.product_id`;
    for (const table of operations) await tx.$executeRaw(Prisma.sql`DELETE FROM ${Prisma.raw(table)} WHERE session_id=${sessionId}::uuid`);
    await tx.participantAchievement.deleteMany({ where: { participant: where } });
    await tx.participant.updateMany({ where, data: { personalBalance: 0, careerLevel: 1, careerProgress: 0, professionCode: null } });
    await tx.corporation.updateMany({ where, data: { projectPoints: 0, balance: 0 } });
    await tx.team.updateMany({ where, data: { electronicBalance: 0, violations: 0, unpaidFines: 0 } });
    await tx.investorAccount.updateMany({ where, data: { balance: 0 } });
    await tx.serviceAccount.updateMany({ where, data: { balance: 0 } });
    await tx.mapTile.updateMany({ where, data: { status: "FREE", teamId: null, objectTypeCode: null } });
    await tx.delegatedSession.updateMany({ where: { ...where, revokedAt: null }, data: { revokedAt: new Date() } });
    await tx.projectorState.updateMany({ where, data: { screen: "lobby", automatic: false, changedAt: new Date() } });
    if (full) {
      await tx.participant.deleteMany({ where });
      await tx.corporation.deleteMany({ where });
      await tx.team.deleteMany({ where });
      await tx.shopProduct.deleteMany({ where });
      await tx.shopProduct.createMany({ data: SHOP_TREND_SEED.map(p => ({ ...p, sessionId })) });
      await tx.mediaPrice.deleteMany({ where });
      await tx.mediaPrice.createMany({ data: Object.entries(MEDIA_PRICE_SEED).map(([kind, price]) => ({ sessionId, kind, price })) });
      await tx.serviceSetting.deleteMany({ where });
      await tx.sessionConfig.deleteMany({ where });
      await tx.resourcePrice.deleteMany({ where });
      await tx.priceRule.deleteMany({ where });
      await tx.objectPrice.deleteMany({ where });
      const types = await tx.objectType.findMany({ select: { id: true, purchaseBasePrice: true } });
      await tx.objectPrice.createMany({ data: types.map(t => ({ sessionId, objectTypeId: t.id, currentPrice: t.purchaseBasePrice })) });
      for (const stationType of Object.values(StationType)) await tx.stationReadiness.updateMany({ where: { sessionId, stationType }, data: { enabled: bptActiveStations.has(stationType), required: bptActiveStations.has(stationType) } });
    }
    await tx.gameSession.update({ where: { id: sessionId }, data: { status: "WAITING", currentQuarter: 0, startsAt: null, pausedAt: null, eventSequence: { increment: 1 },
      ...(full ? { quarterDurationSec: 300, totalQuarters: 10, configVersion: 2, scheduledEvents: [], negotiationAfterCycles: [2, 4, 6] } : {}) } });
    await tx.serviceSetting.create({ data: { sessionId, key: "resetRecord:" + challenge, value: { actor, full, archive: basename(archive), at: new Date().toISOString() } } });
    return { archive: basename(archive), status: "WAITING" };
  }, { timeout: 120000 });
}
