import { randomBytes, randomUUID, scryptSync } from "node:crypto";
import { readFile } from "node:fs/promises";
import { PrismaClient, ServiceRole } from "@prisma/client";

const [sessionId, filename] = process.argv.slice(2);
if (!sessionId || !filename) throw new Error("Укажите ID сессии и путь к JSON со списком аккаунтов.");
const rows = JSON.parse(await readFile(filename, "utf8"));
if (!Array.isArray(rows) || !rows.length) throw new Error("Ожидается непустой массив аккаунтов.");
const names = new Set();
const services = new Set();
const groups = new Map();
for (const row of rows) {
  if (typeof row.login !== "string" || !/^[\p{L}\p{N}_.-]{1,80}$/u.test(row.login)) throw new Error("Недопустимый логин.");
  row.login = row.login.toUpperCase();
  if (names.has(row.login)) throw new Error("Повтор логина " + row.login);
  names.add(row.login);
  if (typeof row.password !== "string" || row.password.length < 10 || row.password.length > 200) throw new Error("Пароль должен содержать от 10 до 200 символов. Логин " + row.login);
  if (row.serviceRole) {
    row.slot ??= 1;
    if (!Object.hasOwn(ServiceRole, row.serviceRole) || !Number.isInteger(row.slot) || row.slot < 1 || row.slot > (row.serviceRole === "INVESTOR" ? 10 : 1)) throw new Error("Недопустимая служба у " + row.login);
    const key = row.serviceRole + row.slot;
    if (services.has(key)) throw new Error("Два логина назначены одной службе " + key);
    services.add(key);
  } else {
    if (!row.name?.trim() || !row.corporation?.trim()) throw new Error("Укажите имя и корпорацию у " + row.login);
    row.corporation = row.corporation.trim();
    groups.set(row.corporation, (groups.get(row.corporation) ?? 0) + 1);
    if (groups.get(row.corporation) > 15 || groups.size > 42) throw new Error("Превышено число корпораций или участников в корпорации.");
  }
  const salt = randomBytes(16).toString("hex");
  row.hash = salt + "." + scryptSync(row.password, salt, 64).toString("hex");
  delete row.password;
}
const db = new PrismaClient();
try {
  await db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM game_sessions WHERE id = ${sessionId}::uuid FOR UPDATE`;
    const session = await tx.gameSession.findUniqueOrThrow({ where: { id: sessionId } });
    if (session.status !== "WAITING") throw new Error("Импорт доступен до запуска игры.");
    const teams = new Map();
    for (const name of groups.keys()) {
      let team = await tx.team.findFirst({ where: { sessionId, name } });
      if (!team) team = await tx.team.create({ data: { sessionId, name, code: randomBytes(5).toString("hex").toUpperCase() } });
      const corp = await tx.corporation.upsert({ where: { sessionId_name: { sessionId, name } }, create: { sessionId, name }, update: {} });
      await tx.corporationMember.upsert({ where: { corporationId_teamId: { corporationId: corp.id, teamId: team.id } }, create: { corporationId: corp.id, teamId: team.id, role: "owner" }, update: {} });
      teams.set(name, team.id);
    }
    const count = await tx.corporation.count({ where: { sessionId } });
    if (count > 42) throw new Error("В сессии больше 42 корпораций.");
    for (const row of rows) {
      const existing = await tx.platformLogin.findUnique({ where: { sessionId_login: { sessionId, login: row.login } }, include: { participant: true, credential: true } });
      if (existing) {
        const matches = row.serviceRole ? existing.credential?.serviceRole === row.serviceRole && existing.credential.slot === row.slot
          : existing.participant?.teamId === teams.get(row.corporation) && existing.participant?.displayName === row.name.trim();
        if (!matches) throw new Error("Аккаунт уже связан с другой записью: " + row.login);
        continue;
      }
      const data = { sessionId, login: row.login, passwordHash: row.hash };
      if (row.serviceRole) {
        const credential = await tx.joinCredential.findFirstOrThrow({ where: { sessionId, purpose: "SERVICE_LOGIN", serviceRole: row.serviceRole, slot: row.slot, revokedAt: null } });
        data.credentialId = credential.id;
      } else {
        const teamId = teams.get(row.corporation);
        if (await tx.participant.count({ where: { teamId } }) >= 15) throw new Error("В корпорации заняты все места: " + row.corporation);
        const player = await tx.participant.create({ data: { sessionId, teamId, displayName: row.name.trim(), sessionTokenHash: randomUUID() } });
        data.participantId = player.id;
      }
      await tx.platformLogin.create({ data });
    }
  }, { timeout: 120000 });
  console.log("Проверено и импортировано аккаунтов:", rows.length);
} finally { await db.$disconnect(); }
