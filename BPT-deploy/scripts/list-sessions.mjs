import { PrismaClient } from "@prisma/client";

const db = new PrismaClient();
const sessions = await db.gameSession.findMany({
  select: { id: true, name: true, status: true, createdAt: true, startsAt: true, _count: { select: { participants: true, teams: true } } },
  orderBy: { createdAt: "desc" },
});
for (const s of sessions) {
  console.log(`${s.id} | ${s.name} | ${s.status} | created=${s.createdAt.toISOString()} | players=${s._count.participants} | teams=${s._count.teams}`);
}
await db.$disconnect();
