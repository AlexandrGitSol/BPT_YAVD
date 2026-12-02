import { createDecipheriv, createHash } from "node:crypto";
import { PrismaClient } from "@prisma/client";

const db = new PrismaClient();

const secret = process.env.SESSION_SECRET;
if (!secret) throw new Error("SESSION_SECRET is not configured");
const key = createHash("sha256").update(secret).digest();

function decrypt(payload) {
  const raw = Buffer.from(payload, "base64url");
  const decipher = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12));
  decipher.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
}

const onlyAdmin = process.argv.includes("admin");

const sessions = await db.gameSession.findMany({
  where: { status: { in: ["WAITING", "ACTIVE", "PAUSED"] } },
  orderBy: { createdAt: "desc" },
  select: { id: true, status: true, createdAt: true },
});

if (!sessions.length) {
  console.log("Открытых сессий нет (WAITING/ACTIVE/PAUSED).");
  console.log("Создайте сессию: /admin/login -> команда create");
} else if (onlyAdmin) {
  const session = sessions[0];
  const credential = await db.joinCredential.findFirst({
    where: { sessionId: session.id, purpose: "ORGANIZER_JOIN", revokedAt: null },
    select: { secretCipher: true },
  });
  if (!credential) {
    console.log("Код админа не найден для активной сессии.");
  } else {
    console.log("");
    console.log("  КОД АДМИНА: " + decrypt(credential.secretCipher));
    console.log("");
    console.log("  Сессия: " + session.id + " [" + session.status + "]");
    console.log("  Вход:   /admin/login");
    console.log("");
  }
} else {
  for (const session of sessions) {
    console.log(`\nСессия ${session.id} [${session.status}] создана ${session.createdAt.toISOString()}`);
    const credentials = await db.joinCredential.findMany({
      where: { sessionId: session.id, revokedAt: null },
      select: { purpose: true, stationType: true, slot: true, serviceRole: true, usesLimit: true, secretCipher: true, usedCount: true },
    });
    for (const item of credentials) {
      // PUBLIC_DISPLAY с usesLimit=null — это не код, а служебный токен проектора.
      if (item.purpose === "PUBLIC_DISPLAY" && item.usesLimit === null) continue;
      const label = item.purpose === "ORGANIZER_JOIN" ? "КОД АДМИНА"
        : item.purpose === "PLAYER_JOIN" ? "Код игроков"
        : item.purpose === "PUBLIC_DISPLAY" ? "Код проектора"
        : item.purpose === "SERVICE_LOGIN" ? `Код службы ${item.serviceRole === "INVESTOR" ? "Инвестор №" + item.slot : item.serviceRole ?? ""}`.trim()
        : `Код станции ${item.stationType}`;
      const used = item.usedCount > 0 ? " (использован)" : "";
      console.log(`  ${label}: ${decrypt(item.secretCipher)}${used}`);
    }
  }
}

await db.$disconnect();
