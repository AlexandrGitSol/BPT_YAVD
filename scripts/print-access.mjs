import { createDecipheriv, createHash } from "node:crypto";
import { createInterface } from "node:readline/promises";
import { readFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";

const SERVICE_LABELS = {
  SUPERADMIN: "Супер-администратор",
  BANK_ADMIN: "Банк",
  SHOP_ADMIN: "Магазин",
  SCIENCE_ADMIN: "Наука",
  MEDIA_ADMIN: "Медиа",
  SMM: "SMM",
  CAREER_ADMIN: "Карьера",
  CAREER_HEAD: "Собеседования",
  INVESTOR: "Инвестор",
  INVESTOR_ADMIN: "Фонд инвестиций",
  ADMINISTRATION_ADMIN: "Администрация",
  CITYBUILD_ADMIN: "Градостроительство",
  INSPECTOR: "Инспектор",
  SERVICE: "Городская служба",
  FINANCE: "Финансы",
};

const STATION_LABELS = {
  BANK: "Банк",
  CONSTRUCTION: "Строительство",
  ATM: "Банкомат",
  PATENT_OFFICE: "Наука",
  MEDICINE: "Медицина",
  ENTERPRISES: "Предприятия",
  MAYOR: "Мэр города",
};

const secret = process.env.SESSION_SECRET;
if (!secret) {
  console.error("Не задан SESSION_SECRET в .env");
  process.exit(1);
}
const key = createHash("sha256").update(secret).digest();

function decrypt(payload) {
  const raw = Buffer.from(payload, "base64url");
  const decipher = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12));
  decipher.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
}

function publicUrl() {
  try {
    const env = readFileSync(".env", "utf8");
    const match = env.match(/^SKYLINE_PUBLIC_BASE_URL="?([^"\r\n]+)"?/m);
    return match ? match[1].trim() : null;
  } catch {
    return null;
  }
}

const db = new PrismaClient();

const sessions = await db.gameSession.findMany({
  where: { status: { in: ["WAITING", "ACTIVE", "PAUSED"] } },
  orderBy: { createdAt: "desc" },
  select: { id: true, status: true, createdAt: true, currentQuarter: true, totalQuarters: true },
});

const line = "=".repeat(58);
console.log("");
console.log(line);
console.log("   Я В ДЕЛЕ — БПТ · доступ к игре");
console.log(line);

if (!sessions.length) {
  console.log("");
  console.log("  Активной сессии нет.");
  const creationCode = process.env.BPT_ORGANIZER_CREATE_CODE || (process.env.BPT_PUBLIC_HOST !== "1" ? "create" : null);
  const base = publicUrl() || "http://localhost:8080";
  if (creationCode) console.log("  Код создания сессии организатором .... " + creationCode);
  console.log("  Вход организатора: " + base + "/admin/login");
  if (creationCode && process.stdin.isTTY) {
    const prompt = createInterface({ input: process.stdin, output: process.stdout });
    const answer = await prompt.question("  Создать новую сессию и показать коды всех ролей? Введите 1 для создания или нажмите Enter для выхода: ");
    prompt.close();
    if (answer.trim() === "1") {
      const response = await fetch("http://127.0.0.1:" + (process.env.SKYLINE_PROXY_PORT || "8080") + "/api/admin/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: creationCode }), signal: AbortSignal.timeout(15000) });
      if (!response.ok) throw new Error("Сервер отклонил создание сессии: HTTP " + response.status);
      const created = await response.json();
      sessions.push(await db.gameSession.findUniqueOrThrow({ where: { id: created.sessionId } }));
    }
  }
  console.log("");
  console.log(line);
  if (!sessions.length) { await db.$disconnect(); process.exit(0); }
}

const session = sessions[0];
const url = publicUrl();

console.log("");
console.log("  ССЫЛКА ДЛЯ ВСЕХ УЧАСТНИКОВ:");
console.log(`  ${url ?? "http://localhost:8080"}`);
if (url) console.log(`  (локально: http://localhost:8080)`);
console.log("");
console.log(`  Сессия: ${session.status} · цикл ${session.currentQuarter} из ${session.totalQuarters}`);

const credentials = await db.joinCredential.findMany({
  where: { sessionId: session.id, revokedAt: null },
  select: { purpose: true, stationType: true, slot: true, serviceRole: true, usesLimit: true, secretCipher: true, usedCount: true },
});

const value = (item) => decrypt(item.secretCipher);

const player = credentials.find((c) => c.purpose === "PLAYER_JOIN");
const organizer = credentials.find((c) => c.purpose === "ORGANIZER_JOIN");
const projector = credentials.find((c) => c.purpose === "PUBLIC_DISPLAY" && c.usesLimit === 1);
const stations = credentials.filter((c) => c.purpose === "STAFF_LOGIN" && c.stationType);
const services = credentials.filter((c) => c.purpose === "SERVICE_LOGIN" && c.serviceRole);

console.log("");
console.log("  --- ВХОД ---");
if (organizer) {
  console.log(`  Организатор (админ) .... ${value(organizer)}`);
  console.log(`                          /admin/login`);
}
if (player) {
  console.log(`  Игроки ................ ${value(player)}`);
  console.log(`                          главная страница (5 цифр)`);
}
if (projector) {
  console.log(`  Проектор .............. ${value(projector)}`);
  console.log(`                          /projector/login`);
}

if (stations.length) {
  console.log("");
  console.log("  --- ИГРОТЕХИ (одноразовый код на устройство) ---");
  for (const station of stations) {
    const label = STATION_LABELS[station.stationType] ?? station.stationType;
    const used = station.usedCount > 0 ? "  (использован)" : "";
    console.log(`  ${label.padEnd(22, ".")} ${value(station)}${used}`);
  }
}

if (services.length) {
  console.log("");
  console.log("  --- СЛУЖБЫ ПЛАТФОРМЫ (/service-login) ---");
  for (const service of services) {
    const label = service.serviceRole === "INVESTOR" ? "Инвестор №" + service.slot : SERVICE_LABELS[service.serviceRole] ?? service.serviceRole;
    const used = service.usedCount > 0 ? "  (использован)" : "";
    console.log(`  ${label.padEnd(22, ".")} ${value(service)}${used}`);
  }
}

console.log("");
console.log(line);
console.log("  Коды админа и служб также видны в панели организатора");
console.log("  (раздел «Доступы» и вкладка «Коды служб» на /platform).");
console.log(line);
console.log("");

await db.$disconnect();
