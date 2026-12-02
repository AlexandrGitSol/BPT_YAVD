import { PrismaClient } from "@prisma/client";

const db = new PrismaClient();
const result = await db.participant.deleteMany({
  where: { deviceIdHash: { not: null }, displayName: null, teamId: null },
});
console.log(`removed ${result.count} phantom test participant(s)`);
await db.$disconnect();
