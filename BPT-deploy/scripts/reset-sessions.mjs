import { PrismaClient } from "@prisma/client";

const db = new PrismaClient();
const sessions = await db.gameSession.deleteMany({});
console.log(`deleted sessions: ${sessions.count}`);
await db.$disconnect();
