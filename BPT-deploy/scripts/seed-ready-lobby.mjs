import { createHash, randomBytes } from "node:crypto";
import { PrismaClient } from "@prisma/client";

const db = new PrismaClient();
const teams = [
  { key: "alpha", name: "Команда Альфа", code: "A001", color: "#40a89c", avatar: 0, balance: 28000, players: ["Алексей", "Мария"], buildings: ["HOUSE", "CAFE", "SAWMILL", "FOOD_PLANT", "PARK"] },
  { key: "beta", name: "Команда Бета", code: "B001", color: "#e69137", avatar: 1, balance: 24000, players: ["Дмитрий", "Анна"], buildings: ["HOUSE", "WORKSHOP", "METAL_PLANT", "BAKERY", "BRICK_PLANT"] },
  { key: "gamma", name: "Команда Гамма", code: "G001", color: "#5677b8", avatar: 2, balance: 32000, players: ["Илья", "София"], buildings: ["HOUSE", "STORE", "CAFE", "GLASS_PLANT", "POWER_PLANT", "CINEMA", "HOTEL"] },
];
const supplyLinks = [
  ["alpha", "SAWMILL", "alpha", "HOUSE", 0],
  ["beta", "METAL_PLANT", "beta", "WORKSHOP", 0],
  ["gamma", "GLASS_PLANT", "gamma", "STORE", 0],
  ["beta", "BRICK_PLANT", "gamma", "HOTEL", 300],
];

try {
  const open = await db.gameSession.findMany({ where: { status: "WAITING" }, select: { id: true } });
  if (open.length !== 1) throw new Error(`Ожидалась одна сессия в лобби, найдено: ${open.length}`);
  const sessionId = open[0].id;
  const catalog = new Map((await db.objectType.findMany({ where: { active: true } })).map((item) => [item.code, item]));
  for (const team of teams) for (const code of team.buildings) if (!catalog.has(code)) throw new Error(`Нет объекта в каталоге: ${code}`);

  await db.$transaction(async (tx) => {
    const session = await tx.gameSession.findUniqueOrThrow({ where: { id: sessionId }, include: { participants: true, teams: true } });
    if (session.status !== "WAITING" || session.teams.length || session.participants.some((person) => person.teamId)) {
      throw new Error("Лобби уже изменилось; демо-наполнение не добавлено");
    }
    const teamIds = new Map();
    const firstPlayers = new Map();
    const assets = new Map();
    for (const [teamIndex, item] of teams.entries()) {
      const team = await tx.team.create({ data: { sessionId, name: item.name, code: item.code, color: item.color, avatar: item.avatar, electronicBalance: item.balance } });
      teamIds.set(item.key, team.id);
      for (const [playerIndex, displayName] of item.players.entries()) {
        const sessionTokenHash = createHash("sha256").update(randomBytes(32)).digest("hex");
        const player = await tx.participant.create({ data: { sessionId, teamId: team.id, displayName, sessionTokenHash } });
        if (playerIndex === 0) firstPlayers.set(item.key, player.id);
      }
      for (const code of item.buildings) {
        const type = catalog.get(code);
        const asset = await tx.ownedObject.create({ data: {
          sessionId, teamId: team.id, objectTypeId: type.id, quantity: 1, builtInQuarter: 0, firstProductionQuarter: 1,
          unitPrice: type.purchaseBasePrice, totalPrice: type.purchaseBasePrice, idempotencyKey: `demo-${teamIndex}-${code}`,
        } });
        assets.set(`${item.key}:${code}`, asset);
      }
    }
    for (const [index, [supplier, sourceCode, recipient, targetCode, pricePerCycle]] of supplyLinks.entries()) {
      await tx.supplyAgreement.create({ data: {
        sessionId, supplierTeamId: teamIds.get(supplier), recipientTeamId: teamIds.get(recipient), proposedByTeamId: teamIds.get(supplier),
        sourceAssetId: assets.get(`${supplier}:${sourceCode}`).id, targetAssetId: assets.get(`${recipient}:${targetCode}`).id,
        targetUnitIndex: 1, pricePerCycle, duration: 3, proposedQuarter: 0, startsQuarter: 1, idempotencyKey: `demo-supply-${index}`,
      } });
    }
    const cafe = assets.get("alpha:CAFE");
    await tx.patent.create({ data: {
      sessionId, teamId: cafe.teamId, ownedObjectId: cafe.id, name: "Рецептура Альфы", industry: "SERVICES", duration: 3,
      coefficientBasisPoints: 12500, registeredQuarter: 0, idempotencyKey: "demo-patent-alpha-cafe", actorId: firstPlayers.get("alpha"),
    } });
    await tx.loan.create({ data: {
      sessionId, teamId: teamIds.get("beta"), principal: 5000, principalRemaining: 5000, rateBasisPoints: 1000, quarters: 3,
      totalDue: 6500, remaining: 5000, delivery: "cash", issuedQuarter: 1, interestThroughQuarter: 0,
      idempotencyKey: "demo-loan-beta", actorId: firstPlayers.get("beta"),
    } });
    await tx.stationReadiness.updateMany({ where: { sessionId, enabled: true }, data: { ready: true } });
    await tx.gameSession.update({ where: { id: sessionId }, data: { eventSequence: { increment: 1 } } });
  }, { timeout: 15000 });

  console.log(`Лобби ${sessionId} готово: 3 команды, 6 демо-игроков, 17 объектов, 4 связи, патент, кредит. Ранее вошедшие игроки сохранены. Матч не запущен.`);
} finally {
  await db.$disconnect();
}
