import { randomBytes, createHash } from "node:crypto";
import { PrismaClient } from "@prisma/client";

const db = new PrismaClient();
const names = [
  { name: "Команда Альфа", code: "A001", color: "#40a89c", avatar: 0, balance: 28000, players: ["Алексей", "Мария"], buildings: ["HOUSE", "CAFE", "SAWMILL", "FOOD_PLANT", "PARK"] },
  { name: "Команда Бета", code: "B001", color: "#e69137", avatar: 1, balance: 24000, players: ["Дмитрий", "Анна"], buildings: ["HOUSE", "WORKSHOP", "METAL_PLANT", "BAKERY", "BRICK_PLANT"] },
  { name: "Команда Гамма", code: "G001", color: "#5677b8", avatar: 2, balance: 32000, players: ["Илья", "София"], buildings: ["HOUSE", "STORE", "CAFE", "GLASS_PLANT", "POWER_PLANT", "CINEMA", "HOTEL"] },
];

try {
  const session = await db.gameSession.findFirst({ where: { status: { in: ["WAITING", "FINISHED"] }, startsAt: null }, orderBy: { createdAt: "desc" }, select: { id: true, status: true } });
  if (!session) throw new Error("Нет незапущенной сессии");
  const existing = await db.team.count({ where: { sessionId: session.id } });
  if (existing || await db.participant.count({ where: { sessionId: session.id } })) throw new Error("Сессия уже содержит команды или игроков; демо-данные не добавлены");
  const catalog = new Map((await db.objectType.findMany({ where: { active: true } })).map((item) => [item.code, item]));
  const byCode = new Map();
  const teamIds = new Map();
  const firstPlayers = new Map();
  await db.$transaction(async (tx) => {
    if (session.status === "FINISHED") await tx.matchScoreSnapshot.deleteMany({ where: { sessionId: session.id } });
    for (const [teamIndex, item] of names.entries()) {
      const team = await tx.team.create({ data: { sessionId: session.id, name: item.name, code: item.code, color: item.color, avatar: item.avatar, electronicBalance: item.balance } });
      teamIds.set(item.name, team.id);
      for (const [playerIndex, displayName] of item.players.entries()) {
        const sessionTokenHash = createHash("sha256").update(randomBytes(32)).digest("hex");
        const player = await tx.participant.create({ data: { sessionId: session.id, teamId: team.id, displayName, sessionTokenHash } });
        if (playerIndex === 0) firstPlayers.set(item.name, player.id);
      }
      for (const code of item.buildings) {
        const type = catalog.get(code);
        if (!type) throw new Error(`В каталоге нет ${code}`);
        const asset = await tx.ownedObject.create({ data: { sessionId: session.id, teamId: team.id, objectTypeId: type.id, quantity: 1, builtInQuarter: 0, firstProductionQuarter: 1, unitPrice: type.purchaseBasePrice, totalPrice: type.purchaseBasePrice, idempotencyKey: `demo-${teamIndex}-${code}` } });
        byCode.set(`${item.name}:${code}`, asset);
      }
    }
    const supplies = [
      ["Команда Альфа", "SAWMILL", "Команда Альфа", "HOUSE", 0],
      ["Команда Бета", "METAL_PLANT", "Команда Бета", "WORKSHOP", 0],
      ["Команда Гамма", "GLASS_PLANT", "Команда Гамма", "STORE", 0],
      ["Команда Бета", "BRICK_PLANT", "Команда Гамма", "HOTEL", 300],
    ];
    for (const [index, [supplier, sourceCode, recipient, targetCode, pricePerCycle]] of supplies.entries()) {
      await tx.supplyAgreement.create({ data: {
        sessionId: session.id, supplierTeamId: teamIds.get(supplier), recipientTeamId: teamIds.get(recipient), proposedByTeamId: teamIds.get(supplier),
        sourceAssetId: byCode.get(`${supplier}:${sourceCode}`).id, targetAssetId: byCode.get(`${recipient}:${targetCode}`).id,
        targetUnitIndex: 1, pricePerCycle, duration: 3, proposedQuarter: 0, startsQuarter: 1, idempotencyKey: `demo-supply-${index}`,
      } });
    }
    const cafe = byCode.get("Команда Альфа:CAFE");
    await tx.patent.create({ data: { sessionId: session.id, teamId: cafe.teamId, ownedObjectId: cafe.id, name: "Рецептура Альфы", industry: "SERVICES", duration: 3, coefficientBasisPoints: 12500, registeredQuarter: 0, idempotencyKey: "demo-patent-alpha-cafe", actorId: firstPlayers.get("Команда Альфа") } });
    await tx.loan.create({ data: { sessionId: session.id, teamId: teamIds.get("Команда Бета"), principal: 5000, principalRemaining: 5000, rateBasisPoints: 1000, quarters: 3, totalDue: 6500, remaining: 5000, delivery: "cash", issuedQuarter: 1, interestThroughQuarter: 0, idempotencyKey: "demo-loan-beta", actorId: firstPlayers.get("Команда Бета") } });
    await tx.gameSession.update({ where: { id: session.id }, data: { status: "WAITING", lastAdminSeenAt: null, eventSequence: { increment: 1 } } });
  });
  console.log(`Демо-сессия ${session.id}: 3 команды, 6 игроков, 17 зданий, 4 поставки, 1 патент, 1 кредит. Матч в ожидании.`);
} finally {
  await db.$disconnect();
}
