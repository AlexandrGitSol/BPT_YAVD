import { delegatedActor } from "./delegation.js";
import { payInvestors } from "./investor-payments.js";
import { randomBytes, randomInt, createHash, createHmac, createCipheriv, createDecipheriv } from "node:crypto";
import { networkInterfaces } from "node:os";
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, OnModuleDestroy, OnModuleInit, UnauthorizedException } from "@nestjs/common";
import { CredentialPurpose, MatchSnapshotPhase, Prisma, PrismaClient, ServiceRole, SessionStatus, StationType } from "@prisma/client";
import type { Server, Socket } from "socket.io";
import { completedQuarters, matchPhaseAt, quarterAt, sessionExpired } from "./quarter-timing.js";
import { settleQuarter } from "./quarter-production.js";
import { applyLoanPayment, loanPayoff, loanQuote } from "./loan-math.js";
import { calculateMatchResults } from "./match-results.js";
import { calculateCycleIncome, requiredSupplier } from "./bpt-income.js";
import { cancelOpenEvents, claimExtraLot, eventCodes, moveEventMoney, plannedEvents, resolveDueAuctionTies, settleScheduledEvent, startScheduledEvent } from "./game-events.js";

const stations = Object.values(StationType);
export const bptActiveStations: ReadonlySet<StationType> = new Set([StationType.BANK, StationType.CONSTRUCTION, StationType.ATM, StationType.PATENT_OFFICE]);
const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const letters = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const digits = "23456789";
const openSessionStatuses: SessionStatus[] = [SessionStatus.WAITING, SessionStatus.ACTIVE, SessionStatus.PAUSED];
const adminPresenceStaleMs = 30_000;

/** Стартовый каталог магазина: «тренды» из регламента (цена в коинах). */
export const SHOP_TREND_SEED = [
  { name: "Тренд на ЗОЖ", category: "Тренд", description: "Компания устраивает марафон приседаний в количестве 20.", price: 15, stock: 1 },
  { name: "Тренд на культурный код", category: "Тренд", description: "Компания проводит городской флешмоб: вся команда исполняет танец.", price: 15, stock: 1 },
  { name: "Тренд на экологию", category: "Тренд", description: "Компания за 2 минуты собирает 10 предметов мусора или сортирует материалы.", price: 15, stock: 1 },
  { name: "Тренд на бодрое утро", category: "Тренд", description: "Компания проводит командную зарядку для другой компании.", price: 15, stock: 1 },
  { name: "Тренд на креатив", category: "Тренд", description: "Компания придумывает рекламный слоган и презентует его администрации.", price: 15, stock: 1 },
  { name: "Тренд на единство", category: "Тренд", description: "Вся компания делает общее фото с оригинальной командной позой.", price: 15, stock: 1 },
  { name: "Тренд на добрые дела", category: "Тренд", description: "Компания выполняет небольшое полезное действие для другой компании.", price: 15, stock: 1 },
  { name: "Тренд на популярность", category: "Тренд", description: "Компания придумывает кричалку и исполняет её перед жителями города.", price: 15, stock: 1 },
];

/** Базовые цены публикаций в Медиа. */
export const MEDIA_PRICE_SEED = { post: 5000, news: 10000, interview: 15000, report: 20000 };
type Actor = { role: "ORGANIZER" | "PLAYER" | "STAFF" | "SERVICE"; sessionId: string; id: string; stationType?: StationType; serviceRole?: ServiceRole };

@Injectable()
export class LobbyService implements OnModuleInit, OnModuleDestroy {
  private readonly db = new PrismaClient();
  private io?: Server;
  private clockTick?: ReturnType<typeof setInterval>;
  private clockSyncing = false;
  private presenceTick?: ReturnType<typeof setInterval>;
  private presenceSyncing = false;
  private readonly encryptionKey = createHash("sha256").update(this.requiredEnv("SESSION_SECRET")).digest();
  private readonly codePepper = this.requiredEnv("PLAYER_JOIN_CODE_PEPPER");

  private requiredEnv(name: string) {
    const value = process.env[name];
    if (!value) throw new Error(`${name} must be configured`);
    return value;
  }

  async onModuleInit() {
    await this.db.stationReadiness.updateMany({ where: { session: { status: SessionStatus.WAITING } }, data: { ready: false } });
    this.clockTick = setInterval(() => { void this.advanceDueSessions().catch((error) => console.error("Match clock sync failed", error)); }, 1000);
    this.presenceTick = setInterval(() => { void this.syncAdminPresence().catch((error) => console.error("Admin presence sync failed", error)); }, 5000);
    void this.advanceDueSessions().catch((error) => console.error("Match clock sync failed", error));
  }
  async onModuleDestroy() { if (this.clockTick) clearInterval(this.clockTick); if (this.presenceTick) clearInterval(this.presenceTick); await this.db.$disconnect(); }
  attachSocketServer(io: Server) { this.io = io; }
  private token() { return randomBytes(32).toString("base64url"); }
  private tokenHash(value: string) { return createHash("sha256").update(value).digest("hex"); }
  private codeHash(value: string) { return createHmac("sha256", this.codePepper).update(value).digest("hex"); }
  private code(length: number) { return Array.from({ length }, () => alphabet[randomInt(alphabet.length)]).join(""); }
  private playerName(value: unknown) {
    if (typeof value !== "string") throw new BadRequestException("Введите имя игрока");
    const name = value.trim().replace(/\s+/g, " ");
    if (!name || name.length > 32 || /[\p{Cc}\p{Cf}]/u.test(name)) throw new BadRequestException("Имя игрока должно содержать от 1 до 32 символов");
    return name;
  }
  private async lockSession(tx: Prisma.TransactionClient, sessionId: string) {
    await tx.$queryRaw`SELECT id FROM game_sessions WHERE id = ${sessionId}::uuid FOR UPDATE`;
  }
  private staffCode() {
    const chars = [letters[randomInt(letters.length)], digits[randomInt(digits.length)], ...this.code(4)];
    for (let index = chars.length - 1; index > 0; index--) {
      const other = randomInt(index + 1);
      [chars[index], chars[other]] = [chars[other], chars[index]];
    }
    return chars.join("");
  }
  private encrypt(value: string) {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.encryptionKey, iv);
    const data = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64url");
  }
  private decrypt(value: string) {
    const raw = Buffer.from(value, "base64url");
    const decipher = createDecipheriv("aes-256-gcm", this.encryptionKey, raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
  }

  private playerJoinOrigin() {
    const configured = process.env.SKYLINE_PUBLIC_BASE_URL?.replace(/\/$/, "");
    if (configured) return configured;
    const addresses = Object.values(networkInterfaces()).flat().filter((item) => item?.family === "IPv4" && !item.internal && /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(item.address));
    const address = addresses.find((item) => item?.address.startsWith("192.168.")) ?? addresses.find((item) => item?.address.startsWith("10.")) ?? addresses[0];
    return `http://${address?.address ?? "127.0.0.1"}:${process.env.SKYLINE_PROXY_PORT ?? "8081"}`;
  }

  async createSession(command: string) {
    if (command !== "create") throw new UnauthorizedException("Неверная команда");
    const organizerToken = this.token();
    const organizerCode = this.code(10);
    const playerCode = String(randomInt(100000)).padStart(5, "0");
    const projectorCode = this.staffCode();
    const projectorToken = this.token();
    const staffCodes = stations.map((stationType) => ({ stationType, code: this.staffCode() }));
    try {
      const session = await this.db.$transaction(async (tx) => {
        const created = await tx.gameSession.create({ data: {
          name: "SKYLINE", status: SessionStatus.WAITING, quarterDurationSec: 300, totalQuarters: 10, configVersion: 2,
          organizerTokenHash: this.tokenHash(organizerToken),
        } });
        await tx.investorAccount.createMany({ data: Array.from({ length: 10 }, (_, index) => ({ sessionId: created.id, number: index + 1 })) });
        await tx.joinCredential.createMany({ data: [
          { sessionId: created.id, purpose: CredentialPurpose.PLAYER_JOIN, secretHash: this.codeHash(playerCode), secretCipher: this.encrypt(playerCode) },
          { sessionId: created.id, purpose: CredentialPurpose.ORGANIZER_JOIN, secretHash: this.codeHash(organizerCode), secretCipher: this.encrypt(organizerCode) },
          { sessionId: created.id, purpose: CredentialPurpose.PUBLIC_DISPLAY, secretHash: this.codeHash(projectorCode), secretCipher: this.encrypt(projectorCode), usesLimit: 1 },
          { sessionId: created.id, purpose: CredentialPurpose.PUBLIC_DISPLAY, secretHash: this.tokenHash(projectorToken), secretCipher: this.encrypt(projectorToken) },
          ...staffCodes.map(({ stationType, code }) => ({ sessionId: created.id, purpose: CredentialPurpose.STAFF_LOGIN, stationType, secretHash: this.codeHash(code), secretCipher: this.encrypt(code), usesLimit: 1 })),
          ...Object.values(ServiceRole).flatMap(serviceRole => Array.from({ length: serviceRole === "INVESTOR" ? 10 : 1 }, (_, index) => {
            const code = this.staffCode();
            return { sessionId: created.id, purpose: CredentialPurpose.SERVICE_LOGIN, serviceRole, slot: index + 1, secretHash: this.codeHash(code), secretCipher: this.encrypt(code), usesLimit: 1 };
          })),
        ] });
        await tx.projectorState.create({ data: { sessionId: created.id } });
        await tx.stationReadiness.createMany({ data: stations.map((stationType) => ({ sessionId: created.id, stationType, enabled: bptActiveStations.has(stationType), required: bptActiveStations.has(stationType) })) });
        const objects = await tx.objectType.findMany({ select: { id: true, purchaseBasePrice: true } });
        await tx.objectPrice.createMany({ data: objects.map((item) => ({ sessionId: created.id, objectTypeId: item.id, currentPrice: item.purchaseBasePrice })) });
        // Магазин: стартовый набор «трендов» из регламента организаторов.
        await tx.shopProduct.createMany({ data: SHOP_TREND_SEED.map((item) => ({ sessionId: created.id, ...item })) });
        // Цены публикаций по умолчанию.
        await tx.mediaPrice.createMany({ data: Object.entries(MEDIA_PRICE_SEED).map(([kind, price]) => ({ sessionId: created.id, kind, price })) });
        return created;
      });
      return { token: organizerToken, sessionId: session.id, role: "ORGANIZER", snapshot: await this.snapshot(organizerToken) };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new ConflictException("Сессия уже создана");
      throw error;
    }
  }

  async resumeOrganizer(token: string) {
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw new UnauthorizedException("Неверный код организатора");
    const hash = this.tokenHash(token);
    const [primary, additional] = await Promise.all([
      this.db.gameSession.findUnique({ where: { organizerTokenHash: hash }, select: { id: true, status: true } }),
      this.db.organizerSession.findUnique({ where: { sessionTokenHash: hash }, include: { gameSession: { select: { status: true } } } }),
    ]);
    const sessionId = primary?.id ?? (additional && !additional.revokedAt ? additional.gameSessionId : null);
    const status = primary?.status ?? additional?.gameSession.status;
    if (!sessionId || !status || !openSessionStatuses.includes(status)) throw new UnauthorizedException("Сессия организатора не найдена или закрыта");
    return { token, sessionId, role: "ORGANIZER", snapshot: await this.snapshot(token) };
  }

  async loginOrganizerCode(codeInput: string) {
    const code = codeInput.trim().toUpperCase();
    if (!/^[A-Z0-9]{10}$/.test(code)) throw new UnauthorizedException("Неверный код организатора");
    const credential = await this.db.joinCredential.findFirst({ where: {
      purpose: CredentialPurpose.ORGANIZER_JOIN, secretHash: this.codeHash(code), revokedAt: null,
      session: { status: { in: openSessionStatuses } },
    } });
    if (!credential) throw new UnauthorizedException("Неверный код организатора");
    const token = this.token();
    await this.db.$transaction(async (tx) => {
      await this.lockSession(tx, credential.sessionId);
      const current = await tx.joinCredential.findUniqueOrThrow({ where: { id: credential.id }, include: { session: { select: { status: true } } } });
      if (current.revokedAt || !openSessionStatuses.includes(current.session.status)) throw new UnauthorizedException("Код организатора больше не действует");
      await tx.organizerSession.create({ data: { gameSessionId: credential.sessionId, credentialId: credential.id, sessionTokenHash: this.tokenHash(token) } });
      await tx.joinCredential.update({ where: { id: credential.id }, data: { usedCount: { increment: 1 } } });
    });
    return { token, sessionId: credential.sessionId, role: "ORGANIZER", snapshot: await this.snapshot(token) };
  }

  async loginStaff(codeInput: string) {
    const code = codeInput.trim().toUpperCase();
    if (!/^[A-Z0-9]{6}$/.test(code)) throw new UnauthorizedException("Неверный код администратора");
    const credential = await this.db.joinCredential.findFirst({
      where: { purpose: CredentialPurpose.STAFF_LOGIN, secretHash: this.codeHash(code), revokedAt: null, session: { status: { in: [SessionStatus.WAITING, SessionStatus.ACTIVE, SessionStatus.PAUSED] } } },
    });
    if (!credential?.stationType) throw new UnauthorizedException("Неверный код администратора");
    const station = await this.db.stationReadiness.findUnique({ where: { sessionId_stationType: { sessionId: credential.sessionId, stationType: credential.stationType } } });
    if (!station?.enabled) throw new ForbiddenException("Структура отключена");
    const token = this.token();
    try {
      await this.db.$transaction(async (tx) => {
        await this.lockSession(tx, credential.sessionId);
        const currentStation = await tx.stationReadiness.findUnique({ where: { sessionId_stationType: { sessionId: credential.sessionId, stationType: credential.stationType! } } });
        if (!currentStation?.enabled) throw new ForbiddenException("Структура отключена");
        const used = await tx.joinCredential.updateMany({ where: { id: credential.id, secretHash: this.codeHash(code), usedCount: 0, revokedAt: null }, data: { usedCount: 1 } });
        if (!used.count) throw new ConflictException("Код уже использован. Восстановите вход на исходном устройстве");
        await tx.staffSession.upsert({
          where: { gameSessionId_stationType: { gameSessionId: credential.sessionId, stationType: credential.stationType! } },
          create: { gameSessionId: credential.sessionId, stationType: credential.stationType!, credentialId: credential.id, sessionTokenHash: this.tokenHash(token) },
          update: { credentialId: credential.id, sessionTokenHash: this.tokenHash(token), joinedAt: new Date(), revokedAt: null },
        });
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new ConflictException("Структура уже занята");
      throw error;
    }
    await this.publish(credential.sessionId);
    return { token, sessionId: credential.sessionId, role: "STAFF", stationType: credential.stationType, snapshot: await this.snapshot(token) };
  }

  async joinPlayer(codeInput: string, deviceId: string) {
    const code = codeInput.trim();
    if (!/^\d{5}$/.test(code)) throw new BadRequestException("Введите пятизначный код сессии");
    if (!/^[0-9a-f-]{36}$/i.test(deviceId)) throw new BadRequestException("Не удалось определить устройство");
    const credential = await this.db.joinCredential.findFirst({ where: {
      purpose: CredentialPurpose.PLAYER_JOIN, secretHash: this.codeHash(code), revokedAt: null,
      session: { status: { in: [SessionStatus.WAITING, SessionStatus.ACTIVE] } },
    } });
    if (!credential) throw new NotFoundException("Сессия не найдена или уже началась");
    const deviceIdHash = this.codeHash(`${credential.sessionId}:${deviceId}`);
    const existing = await this.db.participant.findUnique({ where: { deviceIdHash } });
    if (existing?.disqualifiedAt) throw new ForbiddenException("Участник дисквалифицирован");
    if (existing) throw new ConflictException("Это устройство уже участвует. Восстановите сохранённый вход");
    const token = this.token();
    let participant;
    try {
      participant = await this.db.participant.create({ data: { sessionId: credential.sessionId, sessionTokenHash: this.tokenHash(token), deviceIdHash } });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new ConflictException("Это устройство уже участвует");
      throw error;
    }
    await this.publish(credential.sessionId);
    return { token, sessionId: credential.sessionId, participantId: participant.id, role: "PLAYER", snapshot: await this.snapshot(token) };
  }

  async actor(token: string): Promise<Actor> {
    if (!token || token.length < 32) throw new UnauthorizedException("Токен отсутствует");
    const hash = this.tokenHash(token);
    const [organizer, additionalOrganizer, player, staff, service] = await Promise.all([
      this.db.gameSession.findUnique({ where: { organizerTokenHash: hash } }),
      this.db.organizerSession.findUnique({ where: { sessionTokenHash: hash } }),
      this.db.participant.findUnique({ where: { sessionTokenHash: hash } }),
      this.db.staffSession.findUnique({ where: { sessionTokenHash: hash } }),
      this.db.serviceSession.findUnique({ where: { sessionTokenHash: hash } }),
    ]);
    if (organizer) return { role: "ORGANIZER", sessionId: organizer.id, id: organizer.id };
    if (additionalOrganizer && !additionalOrganizer.revokedAt) return { role: "ORGANIZER", sessionId: additionalOrganizer.gameSessionId, id: additionalOrganizer.id };
    if (player) return { role: "PLAYER", sessionId: player.sessionId, id: player.id };
    if (staff && !staff.revokedAt) return { role: "STAFF", sessionId: staff.gameSessionId, id: staff.id, stationType: staff.stationType };
    if (service && !service.revokedAt) return { role: "SERVICE", sessionId: service.gameSessionId, id: service.id, serviceRole: service.serviceRole };
    const delegated = await delegatedActor(this.db, hash);
    if (delegated) return delegated;
    throw new UnauthorizedException("Сессия устройства не найдена");
  }

  private async requireRole(token: string, role: Actor["role"]) {
    const actor = await this.actor(token);
    if (actor.role !== role) throw new ForbiddenException("Недостаточно прав");
    return actor;
  }

  private async recordScoreSnapshot(tx: Prisma.TransactionClient, sessionId: string, quarter: number, phase: MatchSnapshotPhase) {
    const existing = await tx.matchScoreSnapshot.count({ where: { sessionId, phase, quarterNumber: quarter } });
    if (existing) return;
    const [teams, buildings, loans] = await Promise.all([
      tx.team.findMany({ where: { sessionId }, select: { id: true, name: true, electronicBalance: true, unpaidFines: true, violations: true } }),
      tx.ownedObject.findMany({ where: { sessionId }, select: { teamId: true, quantity: true, totalPrice: true, unitPrice: true, objectType: { select: { purchaseBasePrice: true } } } }),
      tx.loan.findMany({ where: { sessionId, remaining: { gt: 0 } } }),
    ]);
    const results = calculateMatchResults(
      teams.map((team) => ({ id: team.id, name: team.name, balance: team.electronicBalance, unpaidFines: team.unpaidFines, violations: team.violations, assetsCount: buildings.filter((item) => item.teamId === team.id).reduce((sum, item) => sum + item.quantity, 0) })),
      buildings.map((item) => ({ teamId: item.teamId, purchaseTotal: item.totalPrice ?? item.quantity * (item.unitPrice ?? item.objectType.purchaseBasePrice) })),
      loans.map((item) => ({ teamId: item.teamId, amount: loanPayoff(item, quarter).due })),
    );
    if (!results.length) return;
    await tx.matchScoreSnapshot.createMany({ data: results.map((item) => ({
      sessionId, teamId: item.teamId, phase, quarterNumber: quarter, ruleVersion: 2, teamName: item.name,
      balance: item.balance, assetsCount: item.assetsCount, stockUnits: item.stockUnits,
      buildingPoints: item.buildingPoints, resourcePoints: item.resourcePoints,
      debt: item.debt, debtDeduction: item.debtDeduction, unpaidFines: item.unpaidFines, violations: item.violations, score: item.score, rank: item.rank, isWinner: item.isWinner,
    })) });
  }

  async snapshot(token: string) {
    const actor = await this.actor(token);
    if (actor.role === "ORGANIZER") await Promise.all([this.ensureProjectorAccess(actor.sessionId), this.ensureOrganizerJoinCode(actor.sessionId)]);
    const session = await this.db.gameSession.findUnique({ where: { id: actor.sessionId }, include: {
      teams: { orderBy: { createdAt: "asc" }, include: { participants: { orderBy: { joinedAt: "asc" } }, ownedObjects: { select: { quantity: true, objectType: { select: { code: true } } } } } },
      participants: { orderBy: { joinedAt: "asc" } }, stationReadiness: { orderBy: { stationType: "asc" } },
      staffSessions: { where: { revokedAt: null } },
      credentials: actor.role === "ORGANIZER" ? true : false,
      gameEvents: { include: { entries: true, permits: true }, orderBy: { cycle: "asc" } },
      eventPermits: true,
    } });
    if (!session) throw new NotFoundException("Сессия не найдена");
    if (actor.role === "STAFF" && session.status !== SessionStatus.FINISHED && !session.stationReadiness.find((item) => item.stationType === actor.stationType)?.enabled) throw new ForbiddenException("Структура отключена");
    const teams = session.teams.map((team) => ({
      id: team.id, name: team.name, code: team.code, color: team.color, avatar: team.avatar,
      balance: team.electronicBalance, assetsCount: team.ownedObjects.reduce((sum, asset) => sum + asset.quantity, 0),
      buildings: Object.fromEntries([...new Set(team.ownedObjects.map((asset) => asset.objectType.code))].map((code) => [code, team.ownedObjects.filter((asset) => asset.objectType.code === code).reduce((sum, asset) => sum + asset.quantity, 0)])),
      members: team.participants.filter((person) => !person.disqualifiedAt).length,
      participants: team.participants.filter((person) => !person.disqualifiedAt).map((person) => ({ id: person.id, teamId: team.id, displayName: person.displayName || `Игрок ${person.id.slice(0, 4)}`, disqualified: false })),
    }));
    const player = actor.role === "PLAYER" ? session.participants.find((person) => person.id === actor.id) : undefined;
    const phaseNow = session.startsAt ? matchPhaseAt(session.startsAt, session.quarterDurationSec, session.totalQuarters, session.status === SessionStatus.PAUSED && session.pausedAt ? session.pausedAt : new Date(), session.negotiationAfterCycles) : null;
    const informationHidden = actor.role === "PLAYER" && session.gameEvents.some((event) => event.code === "INFORMATION_OUTAGE" && event.cycle === phaseNow?.quarter && phaseNow?.kind === "CYCLE");
    const assets = player?.teamId ? await this.db.ownedObject.findMany({
      where: { sessionId: session.id, teamId: player.teamId }, orderBy: { createdAt: "asc" },
      include: { objectType: { include: { yields: { include: { resourceType: true } } } } },
    }) : [];
    const playerPatents = player?.teamId ? await this.db.patent.findMany({ where: { sessionId: session.id, teamId: player.teamId } }) : [];
    const incomeAssets = player?.teamId ? await this.db.ownedObject.findMany({ where: { sessionId: session.id }, include: { objectType: true } }) : [];
    const incomeSupplies = player?.teamId ? await this.db.supplyAgreement.findMany({ where: { sessionId: session.id, startsQuarter: { not: null } } }) : [];
    const playerLoan = player?.teamId ? await this.db.loan.findFirst({ where: { sessionId: session.id, teamId: player.teamId, remaining: { gt: 0 } }, orderBy: { createdAt: "desc" } }) : null;
    const transactionTeamId = actor.role === "PLAYER" ? player?.teamId : null;
    const showTransactions = actor.role === "STAFF" && (actor.stationType === StationType.ATM || actor.stationType === StationType.BANK) || !!transactionTeamId;
    const transactions = showTransactions
      ? await this.db.ledgerEntry.findMany({ where: { sessionId: session.id, ...(transactionTeamId ? { teamId: transactionTeamId } : {}), operationType: { in: ["ATM_DEPOSIT", "ATM_WITHDRAW"] } }, orderBy: { createdAt: "desc" }, take: 3 })
      : [];
    const savedScores = session.status === SessionStatus.FINISHED
      ? await this.db.matchScoreSnapshot.findMany({ where: { sessionId: session.id }, orderBy: [{ quarterNumber: "asc" }, { phase: "asc" }, { rank: "asc" }, { teamName: "asc" }] }) : [];
    const scoreView = (item: typeof savedScores[number]) => ({
      teamId: item.teamId, name: item.teamName, balance: item.balance, assetsCount: item.assetsCount,
      stockUnits: item.stockUnits, buildingPoints: item.buildingPoints, resourcePoints: item.resourcePoints,
      debt: item.debt, debtDeduction: item.debtDeduction, unpaidFines: item.unpaidFines, violations: item.violations, score: item.score, rank: item.rank, isWinner: item.isWinner,
    });
    const results = session.status === SessionStatus.FINISHED ? savedScores.filter((item) => item.phase === MatchSnapshotPhase.FINAL).map(scoreView) : null;
    const resultHistory = session.status === SessionStatus.FINISHED ? savedScores.map((item) => ({ phase: item.phase, quarter: item.quarterNumber, recordedAt: item.recordedAt.toISOString(), ...scoreView(item) })) : null;
    return {
      sessionId: session.id, status: session.status, currentQuarter: session.currentQuarter,
      quarterDurationSec: session.quarterDurationSec, totalQuarters: session.totalQuarters, startsAt: session.startsAt?.toISOString() ?? null, pausedAt: session.pausedAt?.toISOString() ?? null,
      negotiationAfterCycles: session.negotiationAfterCycles,
      scheduledEvents: actor.role === "ORGANIZER" ? session.scheduledEvents : undefined,
      gameEvents: session.gameEvents.map((event) => ({ id: event.id, code: event.code, cycle: event.cycle, status: event.status, targetAmount: event.targetAmount, totalAmount: event.code === "PERMIT_AUCTION" && ["OPEN", "TIE"].includes(event.status) ? 0 : event.entries.reduce((sum, entry) => sum + entry.amount, 0), participants: event.entries.length, ownAmount: player?.teamId ? event.entries.find((entry) => entry.teamId === player.teamId)?.amount ?? 0 : 0, startedAt: event.startedAt.toISOString(), settledAt: event.settledAt?.toISOString() ?? null, tieEndsAt: event.tieEndsAt?.toISOString() ?? null, recoveryEndsAt: event.recoveryEndsAt?.toISOString() ?? null, finalist: player?.teamId ? event.finalistTeamIds.includes(player.teamId) : false, winnerTeamId: event.status === "DONE" && event.code === "PERMIT_AUCTION" ? event.permits[0]?.teamId ?? null : null })),
      permitCount: player?.teamId ? session.eventPermits.filter((permit) => permit.teamId === player.teamId && !permit.usedAt).length : 0,
      permitsByTeam: actor.role === "PLAYER" ? undefined : Object.fromEntries(session.teams.map((team) => [team.id, session.eventPermits.filter((permit) => permit.teamId === team.id && !permit.usedAt).length])),
      matchPhase: session.status === SessionStatus.PAUSED ? "PAUSED" : session.startsAt ? matchPhaseAt(session.startsAt, session.quarterDurationSec, session.totalQuarters, new Date(), session.negotiationAfterCycles)?.kind ?? "OVERTIME" : "WAITING",
      serverTime: Date.now(), sequence: session.eventSequence, role: actor.role, results, resultHistory,
      stationType: actor.stationType ?? null, serviceRole: actor.serviceRole ?? null, participantId: player?.id ?? null, teamId: player?.teamId ?? null,
      disqualified: !!player?.disqualifiedAt, teams,
      assets: assets.map((asset) => ({ id: asset.id, code: asset.objectType.code, label: asset.objectType.label, category: asset.objectType.category, quantity: asset.quantity, purchaseTotal: asset.totalPrice ?? asset.quantity * (asset.unitPrice ?? asset.objectType.purchaseBasePrice), incomePerCycle: asset.objectType.incomePerCycle, utilityCost: asset.objectType.utilityCost, supplierCode: asset.objectType.supplierCode, builtInQuarter: asset.builtInQuarter, firstProductionQuarter: asset.firstProductionQuarter, yields: asset.objectType.yields.map((item) => ({ code: item.resourceType.code, label: item.resourceType.label, unitsPerQuarter: item.unitsPerQuarter })) })),
      incomePreview: informationHidden ? null : player?.teamId ? calculateCycleIncome(incomeAssets.map((asset) => ({ id: asset.id, teamId: asset.teamId, code: asset.objectType.code, quantity: asset.quantity, firstProductionQuarter: asset.firstProductionQuarter, netIncome: asset.objectType.incomePerCycle, listedIncome: Number((asset.objectType.productionRules as { listedIncome?: number }).listedIncome ?? asset.objectType.incomePerCycle) })), playerPatents.map((patent) => ({ ownedObjectId: patent.ownedObjectId, registeredQuarter: patent.registeredQuarter, duration: patent.duration, coefficientBasisPoints: patent.coefficientBasisPoints })), Math.max(1, session.currentQuarter), incomeSupplies.filter((item): item is typeof item & { startsQuarter: number } => item.startsQuarter !== null).map((item) => ({ sourceAssetId: item.sourceAssetId, targetAssetId: item.targetAssetId, targetUnitIndex: item.targetUnitIndex, startsQuarter: item.startsQuarter, endsQuarter: item.endsQuarter, duration: item.duration }))).get(player.teamId) ?? 0 : 0,
      loan: playerLoan ? { id: playerLoan.id, principal: playerLoan.principal, total: playerLoan.totalDue, remaining: loanPayoff(playerLoan, session.currentQuarter).due, accruedInterest: loanPayoff(playerLoan, session.currentQuarter).interest, paymentPerQuarter: loanQuote(playerLoan.principal, playerLoan.rateBasisPoints, playerLoan.quarters).paymentPerQuarter } : null,
      transactions: transactions.map((item) => ({ id: item.id, teamId: item.teamId, type: item.operationType === "ATM_DEPOSIT" ? "deposit" : "withdraw", amount: Math.abs(item.amountSigned), createdAt: item.createdAt.toISOString() })),
      stations: session.stationReadiness.map((item) => ({ type: item.stationType, enabled: item.enabled, ready: item.ready, assigned: session.staffSessions.some((staff) => staff.stationType === item.stationType) })),
      participants: actor.role === "ORGANIZER" ? session.participants.map((person) => ({ id: person.id, teamId: person.teamId, displayName: person.displayName || `Игрок ${person.id.slice(0, 4)}`, disqualified: !!person.disqualifiedAt })) : undefined,
      codes: actor.role === "ORGANIZER" ? {
        player: session.credentials.find((item) => item.purpose === CredentialPurpose.PLAYER_JOIN)?.secretCipher && this.decrypt(session.credentials.find((item) => item.purpose === CredentialPurpose.PLAYER_JOIN)!.secretCipher),
        organizer: this.decrypt(session.credentials.find((item) => item.purpose === CredentialPurpose.ORGANIZER_JOIN && !item.revokedAt)!.secretCipher),
        projector: this.decrypt(session.credentials.find((item) => item.purpose === CredentialPurpose.PUBLIC_DISPLAY && item.usesLimit === 1)!.secretCipher),
        staff: Object.fromEntries(session.credentials.filter((item) => item.purpose === CredentialPurpose.STAFF_LOGIN && item.stationType).map((item) => [item.stationType!, this.decrypt(item.secretCipher)])),
      } : undefined,
    };
  }

  async createTeam(token: string, input: { name: string; color: string; avatar: number; playerName: string }) {
    const actor = await this.requireRole(token, "PLAYER");
    const name = input.name?.trim();
    const playerName = this.playerName(input.playerName);
    if (!name || name.length > 25 || !/^#[0-9a-fA-F]{6}$/.test(input.color) || !Number.isInteger(input.avatar) || input.avatar < 0 || input.avatar > 19) throw new BadRequestException("Проверьте название, цвет и аватар");
    try {
      await this.db.$transaction(async (tx) => {
        const claimed = await tx.participant.updateMany({ where: { id: actor.id, teamId: null, disqualifiedAt: null, session: { status: { in: [SessionStatus.WAITING, SessionStatus.ACTIVE] } } }, data: { lastSeenAt: new Date() } });
        if (!claimed.count) throw new ConflictException("Команда уже выбрана или вход закрыт");
        const team = await tx.team.create({ data: { sessionId: actor.sessionId, name, color: input.color, avatar: input.avatar, code: this.code(4) } });
        await tx.participant.update({ where: { id: actor.id }, data: { teamId: team.id, displayName: playerName } });
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new ConflictException("Название команды уже занято");
      throw error;
    }
    await this.publish(actor.sessionId);
    return this.snapshot(token);
  }

  async joinTeam(token: string, teamId: string, playerNameInput: unknown) {
    const actor = await this.requireRole(token, "PLAYER");
    const playerName = this.playerName(playerNameInput);
    const team = await this.db.team.findFirst({ where: { id: teamId, sessionId: actor.sessionId } });
    if (!team) throw new NotFoundException("Команда не найдена");
    const claimed = await this.db.participant.updateMany({ where: { id: actor.id, teamId: null, disqualifiedAt: null, session: { status: { in: [SessionStatus.WAITING, SessionStatus.ACTIVE] } } }, data: { teamId, displayName: playerName } });
    if (!claimed.count) throw new ConflictException("Команда уже выбрана или вход закрыт");
    await this.publish(actor.sessionId);
    return this.snapshot(token);
  }

  async leaveTeam(token: string) {
    const actor = await this.requireRole(token, "PLAYER");
    await this.db.participant.updateMany({ where: { id: actor.id, session: { status: SessionStatus.WAITING }, disqualifiedAt: null }, data: { teamId: null } });
    await this.publish(actor.sessionId);
    return this.snapshot(token);
  }

  async setStation(token: string, stationType: StationType, enabled: boolean) {
    const actor = await this.requireRole(token, "ORGANIZER");
    if (!stations.includes(stationType) || typeof enabled !== "boolean") throw new BadRequestException("Неверная структура");
    await this.db.$transaction(async (tx) => {
      await this.lockSession(tx, actor.sessionId);
      const session = await tx.gameSession.findUniqueOrThrow({ where: { id: actor.sessionId } });
      if (session.status !== SessionStatus.WAITING) throw new ConflictException("Настройки заблокированы после старта");
      if (!enabled) {
        const staff = await tx.staffSession.findFirst({ where: { gameSessionId: actor.sessionId, stationType, revokedAt: null } });
        if (staff) throw new ConflictException("Сначала исключите администратора структуры");
      }
      await tx.stationReadiness.update({ where: { sessionId_stationType: { sessionId: actor.sessionId, stationType } }, data: { enabled, required: enabled, ready: false } });
    });
    await this.publish(actor.sessionId);
    return this.snapshot(token);
  }

  async kickStaff(token: string, stationType: StationType) {
    const actor = await this.requireRole(token, "ORGANIZER");
    if (!stations.includes(stationType)) throw new BadRequestException("Неверная структура");
    const newCode = this.staffCode();
    const staff = await this.db.$transaction(async (tx) => {
      await this.lockSession(tx, actor.sessionId);
      const current = await tx.staffSession.findUnique({ where: { gameSessionId_stationType: { gameSessionId: actor.sessionId, stationType } } });
      if (!current || current.revokedAt) throw new ConflictException("Администратор структуры не подключён");
      await tx.staffSession.update({ where: { id: current.id }, data: { revokedAt: new Date() } });
      await tx.joinCredential.update({ where: { id: current.credentialId }, data: { secretHash: this.codeHash(newCode), secretCipher: this.encrypt(newCode), usedCount: 0 } });
      await tx.stationReadiness.update({ where: { sessionId_stationType: { sessionId: actor.sessionId, stationType } }, data: { ready: false } });
      return current;
    });
    for (const socket of this.io?.sockets.sockets.values() ?? []) {
      if (socket.data.actor?.id !== staff.id) continue;
      socket.emit("access:revoked");
      socket.disconnect(true);
    }
    await this.publish(actor.sessionId);
    return this.snapshot(token);
  }

  async movePlayer(token: string, participantId: string, teamId: string) {
    const actor = await this.requireRole(token, "ORGANIZER");
    const team = await this.db.team.findFirst({ where: { id: teamId, sessionId: actor.sessionId } });
    if (!team) throw new NotFoundException("Команда не найдена");
    const updated = await this.db.participant.updateMany({ where: { id: participantId, sessionId: actor.sessionId, disqualifiedAt: null }, data: { teamId } });
    if (!updated.count) throw new NotFoundException("Игрок не найден");
    await this.publish(actor.sessionId);
    return this.snapshot(token);
  }

  async disqualifyPlayer(token: string, participantId: string) {
    const actor = await this.requireRole(token, "ORGANIZER");
    const updated = await this.db.participant.updateMany({ where: { id: participantId, sessionId: actor.sessionId, disqualifiedAt: null }, data: { disqualifiedAt: new Date(), teamId: null } });
    if (!updated.count) throw new NotFoundException("Игрок не найден");
    await this.publish(actor.sessionId);
    return this.snapshot(token);
  }

  async updateSettings(token: string, input: { totalQuarters?: unknown; quarterDurationMin?: unknown }) {
    const actor = await this.requireRole(token, "ORGANIZER");
    const totalQuarters = input?.totalQuarters;
    const quarterDurationMin = input?.quarterDurationMin;
    if (!Number.isInteger(totalQuarters) || (totalQuarters as number) < 7 || (totalQuarters as number) > 30 ||
        !Number.isInteger(quarterDurationMin) || (quarterDurationMin as number) < 5 || (quarterDurationMin as number) > 10) {
      throw new BadRequestException("Укажите 7–30 циклов и 5–10 минут на цикл");
    }
    await this.db.$transaction(async (tx) => {
      await this.lockSession(tx, actor.sessionId);
      const session = await tx.gameSession.findUniqueOrThrow({ where: { id: actor.sessionId } });
      if (session.status !== SessionStatus.WAITING) throw new ConflictException("Время матча можно изменить только до старта");
      if (session.negotiationAfterCycles.some((cycle) => cycle >= (totalQuarters as number)) || (session.scheduledEvents as { cycle: number }[]).some((event) => event.cycle > (totalQuarters as number))) throw new BadRequestException("Перенесите события и переговоры в пределы нового числа циклов");
      await tx.gameSession.update({ where: { id: actor.sessionId }, data: { totalQuarters: totalQuarters as number, quarterDurationSec: (quarterDurationMin as number) * 60 } });
    });
    await this.publish(actor.sessionId);
    return this.snapshot(token);
  }

  async updateTimeline(token: string, input: { negotiationAfterCycles?: unknown; scheduledEvents?: unknown }) {
    const actor = await this.requireRole(token, "ORGANIZER");
    const negotiations = input?.negotiationAfterCycles;
    const events = input?.scheduledEvents;
    const allowed = new Set<string>(eventCodes);
    if (!Array.isArray(negotiations) || negotiations.length > 29 || !Array.isArray(events) || events.length > 6 ||
        !events.every((event) => event && typeof event === "object" && !Array.isArray(event) && Object.keys(event).sort().join(",") === (event.code === "CITY_PROJECT" ? "code,cycle,targetAmount" : "code,cycle") && Number.isInteger(event.cycle) && allowed.has(event.code) && (event.code !== "CITY_PROJECT" || Number.isInteger(event.targetAmount) && event.targetAmount >= 1000 && event.targetAmount <= 100000 && event.targetAmount % 500 === 0)) ||
        new Set(events.map((event) => event.code)).size !== events.length || new Set(events.map((event) => event.cycle)).size !== events.length) {
      throw new BadRequestException("Проверьте расписание переговоров и событий: не более одного на каждый промежуток или цикл");
    }
    await this.db.$transaction(async (tx) => {
      await this.lockSession(tx, actor.sessionId);
      const session = await tx.gameSession.findUniqueOrThrow({ where: { id: actor.sessionId } });
      if (session.status !== SessionStatus.WAITING) throw new ConflictException("Расписание нельзя менять после начала матча");
      if (negotiations.length > session.totalQuarters - 1 || !negotiations.every((cycle) => Number.isInteger(cycle) && cycle >= 1 && cycle < session.totalQuarters) || new Set(negotiations).size !== negotiations.length ||
          !events.every((event) => event.cycle >= 1 && event.cycle <= session.totalQuarters && (!["DEVELOPMENT_PROGRAM", "CITY_PROJECT", "PERMIT_AUCTION", "CONTRACT_RESET"].includes(event.code) || event.cycle < session.totalQuarters))) throw new BadRequestException("Событие или переговоры находятся за пределами матча");
      await tx.gameSession.update({ where: { id: actor.sessionId }, data: { negotiationAfterCycles: [...negotiations].sort((a, b) => a - b), scheduledEvents: events as Prisma.InputJsonValue } });
    });
    await this.publish(actor.sessionId);
    return this.snapshot(token);
  }

  async contributeToEvent(token: string, eventId: string, amountInput: unknown) {
    const actor = await this.requireRole(token, "PLAYER");
    const amount = amountInput;
    if (!Number.isInteger(amount) || (amount as number) < 500 || (amount as number) > 100_000 || (amount as number) % 500 !== 0) throw new BadRequestException("Укажите сумму кратную 500 ₽");
    let changed = false;
    await this.db.$transaction(async (tx) => {
      await this.lockSession(tx, actor.sessionId);
      const session = await tx.gameSession.findUniqueOrThrow({ where: { id: actor.sessionId } });
      if (session.status !== SessionStatus.ACTIVE || !session.startsAt) throw new ConflictException("Событие сейчас недоступно");
      const now = new Date();
      const phase = matchPhaseAt(session.startsAt, session.quarterDurationSec, session.totalQuarters, now, session.negotiationAfterCycles);
      const participant = await tx.participant.findUniqueOrThrow({ where: { id: actor.id } });
      if (!participant.teamId || participant.disqualifiedAt) throw new ForbiddenException("Нужна действующая команда");
      const event = await tx.gameEvent.findFirst({ where: { id: eventId, sessionId: actor.sessionId } });
      if (!event || event.status !== "OPEN" && event.status !== "TIE" || !["CITY_PROJECT", "PERMIT_AUCTION"].includes(event.code)) throw new ConflictException("Приём взносов завершён");
      const tie = event.status === "TIE";
      if (tie) {
        if (!event.tieEndsAt || now >= event.tieEndsAt || !event.finalistTeamIds.includes(participant.teamId)) throw new ConflictException("Повторный раунд завершён или команда не участвует");
      } else if (phase?.kind !== "CYCLE" || phase.quarter !== event.cycle) throw new ConflictException("Приём открыт только в цикле события");
      if (event.code === "CITY_PROJECT" && (amount as number) > (event.targetAmount ?? 0)) throw new BadRequestException("Взнос не может превышать цель сбора");
      const prior = await tx.gameEventEntry.findUnique({ where: { eventId_teamId: { eventId: event.id, teamId: participant.teamId } } });
      if (prior && (amount as number) <= prior.amount) {
        if (prior.amount === amount) return;
        throw new BadRequestException("Можно только увеличить сумму");
      }
      const delta = (amount as number) - (prior?.amount ?? 0);
      const team = await tx.team.findUniqueOrThrow({ where: { id: participant.teamId } });
      if (team.electronicBalance < delta) throw new ConflictException("Недостаточно средств на балансе");
      const entry = prior ? await tx.gameEventEntry.update({ where: { id: prior.id }, data: { amount: amount as number, isTieBid: tie || prior.isTieBid } }) : await tx.gameEventEntry.create({ data: { eventId: event.id, teamId: participant.teamId, amount: amount as number, isTieBid: tie } });
      await moveEventMoney(tx, actor.sessionId, participant.teamId, -delta, event.code === "CITY_PROJECT" ? "EVENT_PROJECT_PLEDGE" : "EVENT_AUCTION_BID", `${entry.id}:${amount}`);
      changed = true;
    });
    if (changed) await this.publish(actor.sessionId);
    return this.snapshot(token);
  }

  async atmTransaction(token: string, input: { teamId?: unknown; amount?: unknown; type?: unknown; idempotencyKey?: unknown }) {
    const actor = await this.requireRole(token, "STAFF");
    if (actor.stationType !== StationType.ATM && actor.stationType !== StationType.BANK) throw new ForbiddenException("Недостаточно прав для банкомата");
    const { teamId, amount, type, idempotencyKey } = input ?? {};
    if (typeof teamId !== "string" || !/^[0-9a-f-]{36}$/i.test(teamId) ||
        !Number.isInteger(amount) || (amount as number) <= 0 || (amount as number) > 1_000_000_000 || (amount as number) % 500 !== 0 ||
        (type !== "deposit" && type !== "withdraw") || typeof idempotencyKey !== "string" || !/^[0-9a-f-]{36}$/i.test(idempotencyKey)) {
      throw new BadRequestException("Проверьте команду и сумму: она должна быть положительной и кратной 500 ₽");
    }
    const operationType = type === "deposit" ? "ATM_DEPOSIT" : "ATM_WITHDRAW";
    const changed = await this.db.$transaction(async (tx) => {
      await this.lockSession(tx, actor.sessionId);
      const session = await tx.gameSession.findUniqueOrThrow({ where: { id: actor.sessionId } });
      const staff = await tx.staffSession.findUniqueOrThrow({ where: { id: actor.id } });
      if (session.status !== SessionStatus.ACTIVE || staff.revokedAt || !session.startsAt || !quarterAt(session.startsAt, session.quarterDurationSec, session.totalQuarters, new Date(), session.negotiationAfterCycles)) throw new ConflictException("Операции недоступны во время переговоров и вне игрового цикла");
      const previous = await tx.ledgerEntry.findUnique({ where: { sessionId_operationType_idempotencyKey: { sessionId: actor.sessionId, operationType, idempotencyKey } } });
      if (previous) {
        if (previous.teamId !== teamId || Math.abs(previous.amountSigned) !== amount) throw new ConflictException("Ключ операции уже использован");
        return false;
      }
      const team = await tx.team.findFirst({ where: { id: teamId, sessionId: actor.sessionId } });
      if (!team) throw new NotFoundException("Команда не найдена");
      const signed = type === "deposit" ? amount as number : -(amount as number);
      const balanceAfter = team.electronicBalance + signed;
      if (balanceAfter < 0) throw new ConflictException("Недостаточно средств на балансе команды");
      if (balanceAfter > 2_147_483_647) throw new ConflictException("Превышен лимит баланса");
      await tx.team.update({ where: { id: teamId }, data: { electronicBalance: balanceAfter } });
      await tx.ledgerEntry.create({ data: { sessionId: actor.sessionId, teamId, operationType, amountSigned: signed, balanceAfter, idempotencyKey, actorId: actor.id } });
      return true;
    });
    if (changed) await this.publish(actor.sessionId);
    return this.snapshot(token);
  }

  async start(token: string) {
    const actor = await this.requireRole(token, "ORGANIZER");
    await this.db.$transaction(async (tx) => {
      const current = await tx.gameSession.findUniqueOrThrow({ where: { id: actor.sessionId } });
      if (current.status !== SessionStatus.WAITING) throw new ConflictException("Матч уже начался");
      const updated = await tx.gameSession.updateMany({ where: { id: actor.sessionId, status: SessionStatus.WAITING }, data: { status: SessionStatus.ACTIVE, startsAt: new Date(), currentQuarter: 1 } });
      if (!updated.count) throw new ConflictException("Матч уже начался");
      await tx.projectorState.upsert({ where: { sessionId: actor.sessionId }, create: { sessionId: actor.sessionId, screen: "overview" }, update: { screen: "overview", changedAt: new Date() } });
      await tx.quarterRun.create({ data: { sessionId: actor.sessionId, quarterNumber: 1, status: "STARTED", ruleVersion: current.configVersion } });
      await payInvestors(tx, actor.sessionId, 1);
      await this.recordScoreSnapshot(tx, actor.sessionId, 0, MatchSnapshotPhase.START);
      const firstEvent = plannedEvents(current.scheduledEvents).find((event) => event.cycle === 1);
      if (firstEvent) await startScheduledEvent(tx, actor.sessionId, firstEvent);
    });
    await this.publish(actor.sessionId, true);
    return this.snapshot(token);
  }

  async pause(token: string) {
    const actor = await this.requireRole(token, "ORGANIZER");
    await this.db.$transaction(async (tx) => {
      await this.lockSession(tx, actor.sessionId);
      const session = await tx.gameSession.findUniqueOrThrow({ where: { id: actor.sessionId } });
      if (session.status !== SessionStatus.ACTIVE || !session.startsAt) throw new ConflictException("Пауза доступна только во время матча");
      const pausedAt = new Date();
      await tx.gameSession.update({ where: { id: actor.sessionId }, data: { status: SessionStatus.PAUSED, pausedAt } });
    });
    await this.publish(actor.sessionId);
    return this.snapshot(token);
  }

  async resume(token: string) {
    const actor = await this.requireRole(token, "ORGANIZER");
    await this.db.$transaction(async (tx) => {
      await this.lockSession(tx, actor.sessionId);
      const session = await tx.gameSession.findUniqueOrThrow({ where: { id: actor.sessionId } });
      if (session.status !== SessionStatus.PAUSED || !session.startsAt || !session.pausedAt) throw new ConflictException("Матч не на паузе");
      const resumedAt = new Date();
      const durationMs = resumedAt.getTime() - session.pausedAt.getTime();
      await tx.gameSession.update({ where: { id: actor.sessionId }, data: { status: SessionStatus.ACTIVE, pausedAt: null, startsAt: new Date(session.startsAt.getTime() + durationMs) } });
      const timedEvents = await tx.gameEvent.findMany({ where: { sessionId: actor.sessionId, OR: [{ status: "TIE" }, { code: "CONTRACT_RESET", recoveryEndsAt: { gt: session.pausedAt } }] } });
      for (const event of timedEvents) await tx.gameEvent.update({ where: { id: event.id }, data: {
        ...(event.tieEndsAt ? { tieEndsAt: new Date(event.tieEndsAt.getTime() + durationMs) } : {}),
        ...(event.recoveryEndsAt ? { recoveryEndsAt: new Date(event.recoveryEndsAt.getTime() + durationMs) } : {}),
      } });
      const projector = await tx.projectorState.findUnique({ where: { sessionId: actor.sessionId } });
      if (projector?.automatic) await tx.projectorState.update({ where: { sessionId: actor.sessionId }, data: {
        changedAt: projector.changedAt <= session.pausedAt ? new Date(projector.changedAt.getTime() + durationMs) : resumedAt,
      } });
    });
    await this.publish(actor.sessionId);
    return this.snapshot(token);
  }

  async constructionCatalog(token: string) {
    const actor = await this.actor(token);
    if (actor.role !== "STAFF" || actor.stationType !== StationType.CONSTRUCTION) throw new ForbiddenException("Доступно только строительству");
    const station = await this.db.stationReadiness.findUnique({ where: { sessionId_stationType: { sessionId: actor.sessionId, stationType: StationType.CONSTRUCTION } } });
    if (!station?.enabled) throw new ForbiddenException("Строительство отключено");
    return this.objectCatalog(actor.sessionId);
  }

  async marketCatalog(token: string) {
    const actor = await this.requireRole(token, "PLAYER");
    const player = await this.db.participant.findUniqueOrThrow({ where: { id: actor.id } });
    if (!player.teamId || player.disqualifiedAt) throw new ForbiddenException("Нужна действующая команда");
    return this.objectCatalog(actor.sessionId);
  }

  async supplyOverview(token: string) {
    const actor = await this.requireRole(token, "PLAYER");
    const player = await this.db.participant.findUniqueOrThrow({ where: { id: actor.id } });
    if (!player.teamId || player.disqualifiedAt) throw new ForbiddenException("Нужна действующая команда");
    const [assets, agreements, reservations] = await Promise.all([
      this.db.ownedObject.findMany({ where: { sessionId: actor.sessionId, OR: [{ teamId: player.teamId }, { objectType: { code: { in: [...new Set([...Object.values(requiredSupplier), ...Object.keys(requiredSupplier), "PARK"])] } } }] }, include: { objectType: true, team: true }, orderBy: { createdAt: "asc" } }),
      this.db.supplyAgreement.findMany({ where: { sessionId: actor.sessionId, OR: [{ supplierTeamId: player.teamId }, { recipientTeamId: player.teamId }] }, include: { sourceAsset: { include: { objectType: true } }, targetAsset: { include: { objectType: true } }, supplierTeam: true, recipientTeam: true }, orderBy: { createdAt: "desc" } }),
      this.db.supplyAgreement.findMany({ where: { sessionId: actor.sessionId, startsQuarter: { not: null } }, select: { targetAssetId: true, targetUnitIndex: true, startsQuarter: true, endsQuarter: true, duration: true } }),
    ]);
    return {
      assets: assets.map((asset) => ({ id: asset.id, code: asset.objectType.code, label: asset.objectType.label, teamId: asset.teamId, teamName: asset.team.name, quantity: asset.quantity, firstProductionQuarter: asset.firstProductionQuarter, incomePerCycle: asset.objectType.incomePerCycle })),
      reservations,
      agreements: agreements.map((item) => ({ id: item.id, supplierTeamId: item.supplierTeamId, supplierTeamName: item.supplierTeam.name, recipientTeamId: item.recipientTeamId, recipientTeamName: item.recipientTeam.name, proposedByTeamId: item.proposedByTeamId ?? item.recipientTeamId, sourceAssetId: item.sourceAssetId, sourceCode: item.sourceAsset.objectType.code, sourceLabel: item.sourceAsset.objectType.label, targetAssetId: item.targetAssetId, targetCode: item.targetAsset.objectType.code, targetLabel: item.targetAsset.objectType.label, targetUnitIndex: item.targetUnitIndex, pricePerCycle: item.pricePerCycle, duration: item.duration, proposedQuarter: item.proposedQuarter, startsQuarter: item.startsQuarter, endsQuarter: item.endsQuarter, cancelled: !!item.cancelledAt, cancelledByTeamId: item.cancelledByTeamId, cancellationReason: item.cancellationReason, cancellationPenalty: item.cancellationPenalty })),
    };
  }

  private async checkSupplyCapacity(tx: Prisma.TransactionClient, sessionId: string, source: { id: string; quantity: number }, targetAssetId: string, targetUnitIndex: number, startsQuarter: number, duration: number, excludeId?: string) {
    const existing = await tx.supplyAgreement.findMany({ where: { sessionId, startsQuarter: { not: null }, ...(excludeId ? { id: { not: excludeId } } : {}) } });
    for (let quarter = startsQuarter; quarter < startsQuarter + duration; quarter++) {
      const active = existing.filter((item) => item.startsQuarter! <= quarter && quarter < item.startsQuarter! + item.duration && (item.endsQuarter === null || quarter < item.endsQuarter));
      if (active.some((item) => item.targetAssetId === targetAssetId && item.targetUnitIndex === targetUnitIndex)) throw new ConflictException("Это здание уже снабжается в выбранный срок");
      if (active.filter((item) => item.sourceAssetId === source.id).length >= source.quantity * 2) throw new ConflictException("Мощность завода занята: не более двух зданий на завод");
    }
  }

  async proposeSupply(token: string, input: { sourceAssetId?: unknown; targetAssetId?: unknown; targetUnitIndex?: unknown; duration?: unknown; pricePerCycle?: unknown; idempotencyKey?: unknown }) {
    const actor = await this.requireRole(token, "PLAYER");
    const { sourceAssetId, targetAssetId, targetUnitIndex, duration, pricePerCycle, idempotencyKey } = input ?? {};
    if (typeof sourceAssetId !== "string" || typeof targetAssetId !== "string" || !Number.isInteger(targetUnitIndex) || !Number.isInteger(duration) || !Number.isInteger(pricePerCycle) || (duration as number) < 1 || (pricePerCycle as number) < 0 || (pricePerCycle as number) > 1_000_000 || typeof idempotencyKey !== "string" || !/^[A-Za-z0-9_-]{8,128}$/.test(idempotencyKey)) throw new BadRequestException("Проверьте здания, срок и цену поставки");
    await this.db.$transaction(async (tx) => {
      await this.lockSession(tx, actor.sessionId);
      const player = await tx.participant.findUniqueOrThrow({ where: { id: actor.id } });
      if (!player.teamId || player.disqualifiedAt) throw new ForbiddenException("Нужна действующая команда");
      const previous = await tx.supplyAgreement.findUnique({ where: { sessionId_idempotencyKey: { sessionId: actor.sessionId, idempotencyKey } } });
      if (previous) {
        if ((previous.proposedByTeamId ?? previous.recipientTeamId) !== player.teamId || previous.sourceAssetId !== sourceAssetId || previous.targetAssetId !== targetAssetId || previous.targetUnitIndex !== targetUnitIndex || previous.duration !== duration || previous.pricePerCycle !== pricePerCycle) throw new ConflictException("Ключ операции уже использован");
        return;
      }
      const session = await tx.gameSession.findUniqueOrThrow({ where: { id: actor.sessionId } });
      const now = new Date();
      const phase = session.startsAt && matchPhaseAt(session.startsAt, session.quarterDurationSec, session.totalQuarters, now, session.negotiationAfterCycles);
      if (session.status !== SessionStatus.ACTIVE || !phase || phase.quarter >= session.totalQuarters || (duration as number) > session.totalQuarters - phase.quarter) throw new ConflictException("Поставка не успеет начать работу в этом матче");
      const [source, target] = await Promise.all([
        tx.ownedObject.findFirst({ where: { id: sourceAssetId, sessionId: actor.sessionId }, include: { objectType: true } }),
        tx.ownedObject.findFirst({ where: { id: targetAssetId, sessionId: actor.sessionId }, include: { objectType: true } }),
      ]);
      if (!source || !target) throw new NotFoundException("Здание не найдено");
      if (source.teamId !== player.teamId && target.teamId !== player.teamId) throw new ForbiddenException("Можно связывать только объекты своей команды с подходящими объектами других команд");
      if (source.objectType.code !== requiredSupplier[target.objectType.code] || (targetUnitIndex as number) < 1 || (targetUnitIndex as number) > target.quantity) throw new BadRequestException("Завод не подходит для этого здания");
      if (source.firstProductionQuarter > phase.quarter + 1 || target.firstProductionQuarter > phase.quarter + 1) throw new ConflictException("Здания ещё не готовы к поставке");
      const own = source.teamId === target.teamId;
      const recovery = await tx.gameEvent.findFirst({ where: { sessionId: actor.sessionId, code: "CONTRACT_RESET", cycle: phase.quarter, recoveryEndsAt: { gt: now } } });
      if (own && phase.kind !== "CYCLE" || !own && phase.kind !== "NEGOTIATION" && !(phase.kind === "CYCLE" && recovery)) throw new ConflictException(own ? "Свои поставки оформляются во время цикла" : "Межкомандные поставки оформляются только на переговорах");
      if (own && pricePerCycle !== 0) throw new BadRequestException("Своей команде плата не начисляется");
      if (own) await this.checkSupplyCapacity(tx, actor.sessionId, source, target.id, targetUnitIndex as number, phase.quarter + 1, duration as number);
      await tx.supplyAgreement.create({ data: { sessionId: actor.sessionId, supplierTeamId: source.teamId, recipientTeamId: target.teamId, proposedByTeamId: player.teamId, sourceAssetId, targetAssetId, targetUnitIndex: targetUnitIndex as number, duration: duration as number, pricePerCycle: pricePerCycle as number, proposedQuarter: phase.quarter, startsQuarter: own ? phase.quarter + 1 : null, idempotencyKey } });
    });
    await this.publish(actor.sessionId);
    return this.supplyOverview(token);
  }

  async acceptSupply(token: string, id: string) {
    const actor = await this.requireRole(token, "PLAYER");
    let changed = false;
    await this.db.$transaction(async (tx) => {
      await this.lockSession(tx, actor.sessionId);
      const player = await tx.participant.findUniqueOrThrow({ where: { id: actor.id } });
      const agreement = await tx.supplyAgreement.findFirst({ where: { id, sessionId: actor.sessionId }, include: { sourceAsset: true } });
      if (!agreement) throw new NotFoundException("Предложение не найдено");
      const approverTeamId = (agreement.proposedByTeamId ?? agreement.recipientTeamId) === agreement.supplierTeamId ? agreement.recipientTeamId : agreement.supplierTeamId;
      if (!player.teamId || player.disqualifiedAt || approverTeamId !== player.teamId) throw new ForbiddenException("Подтвердить может только другая сторона договора");
      if (agreement.cancelledAt) throw new ConflictException("Предложение отменено");
      if (agreement.startsQuarter !== null) return;
      const session = await tx.gameSession.findUniqueOrThrow({ where: { id: actor.sessionId } });
      const now = new Date();
      const phase = session.startsAt && matchPhaseAt(session.startsAt, session.quarterDurationSec, session.totalQuarters, now, session.negotiationAfterCycles);
      const recovery = phase?.kind === "CYCLE" ? await tx.gameEvent.findFirst({ where: { sessionId: actor.sessionId, code: "CONTRACT_RESET", cycle: phase.quarter, recoveryEndsAt: { gt: now } } }) : null;
      if (session.status !== SessionStatus.ACTIVE || !phase || phase.quarter !== agreement.proposedQuarter || phase.kind !== "NEGOTIATION" && !recovery) throw new ConflictException("Подтверждение доступно только в текущем раунде переговоров");
      await this.checkSupplyCapacity(tx, actor.sessionId, agreement.sourceAsset, agreement.targetAssetId, agreement.targetUnitIndex, phase.quarter + 1, agreement.duration);
      await tx.supplyAgreement.update({ where: { id }, data: { startsQuarter: phase.quarter + 1 } });
      changed = true;
    });
    if (changed) await this.publish(actor.sessionId);
    return this.supplyOverview(token);
  }

  async cancelSupply(token: string, id: string) {
    const actor = await this.requireRole(token, "PLAYER");
    let changed = false;
    await this.db.$transaction(async (tx) => {
      await this.lockSession(tx, actor.sessionId);
      const player = await tx.participant.findUniqueOrThrow({ where: { id: actor.id } });
      const agreement = await tx.supplyAgreement.findFirst({ where: { id, sessionId: actor.sessionId } });
      if (!agreement) throw new NotFoundException("Договор не найден");
      if (!player.teamId || player.disqualifiedAt || ![agreement.supplierTeamId, agreement.recipientTeamId].includes(player.teamId)) throw new ForbiddenException("Нет доступа к договору");
      if (agreement.cancelledAt) return;
      const session = await tx.gameSession.findUniqueOrThrow({ where: { id: actor.sessionId } });
      const phase = session.startsAt && matchPhaseAt(session.startsAt, session.quarterDurationSec, session.totalQuarters, new Date(), session.negotiationAfterCycles);
      if (session.status !== SessionStatus.ACTIVE || !phase) throw new ConflictException("Матч не активен");
      if (agreement.startsQuarter !== null && phase.quarter >= agreement.startsQuarter + agreement.duration) throw new ConflictException("Срок договора уже завершился");
      const early = agreement.startsQuarter !== null && agreement.supplierTeamId !== agreement.recipientTeamId && phase.quarter + 1 < agreement.startsQuarter + agreement.duration;
      const penalty = early ? 2000 : 0;
      if (penalty) {
        const otherTeamId = agreement.supplierTeamId === player.teamId ? agreement.recipientTeamId : agreement.supplierTeamId;
        const [payer, payee] = await Promise.all([
          tx.team.findUniqueOrThrow({ where: { id: player.teamId } }),
          tx.team.findUniqueOrThrow({ where: { id: otherTeamId } }),
        ]);
        if (payer.electronicBalance < penalty) throw new ConflictException("Недостаточно средств для штрафа 2 000 ₽");
        if (payee.electronicBalance > 2147483647 - penalty) throw new ConflictException("Баланс получателя превышает допустимый предел");
        await tx.team.update({ where: { id: payer.id }, data: { electronicBalance: payer.electronicBalance - penalty } });
        await tx.team.update({ where: { id: payee.id }, data: { electronicBalance: payee.electronicBalance + penalty } });
        await tx.ledgerEntry.create({ data: { sessionId: actor.sessionId, teamId: payer.id, actorId: actor.id, operationType: "SUPPLY_EARLY_TERMINATION", amountSigned: -penalty, balanceAfter: payer.electronicBalance - penalty, idempotencyKey: `${id}:out` } });
        await tx.ledgerEntry.create({ data: { sessionId: actor.sessionId, teamId: payee.id, actorId: actor.id, operationType: "SUPPLY_EARLY_TERMINATION", amountSigned: penalty, balanceAfter: payee.electronicBalance + penalty, idempotencyKey: `${id}:in` } });
      }
      await tx.supplyAgreement.update({ where: { id }, data: { cancelledAt: new Date(), cancelledByTeamId: player.teamId, cancellationReason: "TEAM_TERMINATION", cancellationPenalty: penalty, endsQuarter: agreement.startsQuarter === null ? null : phase.quarter + 1 } });
      changed = true;
    });
    if (changed) await this.publish(actor.sessionId);
    return this.supplyOverview(token);
  }

  async marketResources(token: string) {
    const actor = await this.requireRole(token, "PLAYER");
    const player = await this.db.participant.findUniqueOrThrow({ where: { id: actor.id } });
    if (!player.teamId || player.disqualifiedAt) throw new ForbiddenException("Нужна действующая команда");
    const [resources, prices, stocks] = await Promise.all([
      this.db.resourceType.findMany({ orderBy: { code: "asc" } }),
      this.db.resourcePrice.findMany({ where: { sessionId: actor.sessionId } }),
      this.db.resourceStock.findMany({ where: { sessionId: actor.sessionId, teamId: player.teamId } }),
    ]);
    return resources.map((resource) => ({
      code: resource.code,
      label: resource.label,
      quantity: stocks.find((stock) => stock.resourceTypeId === resource.id)?.quantity ?? 0,
      currentUnitPrice: prices.find((price) => price.resourceTypeId === resource.id)?.currentUnitPrice ?? resource.baseUnitPrice,
    }));
  }

  async sellResources(token: string, input: { resourceCode?: unknown; quantity?: unknown; expectedUnitPrice?: unknown; idempotencyKey?: unknown }) {
    const actor = await this.requireRole(token, "PLAYER");
    const { resourceCode, quantity, expectedUnitPrice, idempotencyKey } = input ?? {};
    if (typeof resourceCode !== "string" || !resourceCode || !Number.isInteger(quantity) || (quantity as number) < 1 || (quantity as number) > 1_000_000 || !Number.isInteger(expectedUnitPrice) || (expectedUnitPrice as number) <= 0 || typeof idempotencyKey !== "string" || !/^[A-Za-z0-9_-]{8,128}$/.test(idempotencyKey)) throw new BadRequestException("Проверьте ресурс, количество и цену");
    let changed = false;
    await this.db.$transaction(async (tx) => {
      await this.lockSession(tx, actor.sessionId);
      const participant = await tx.participant.findUniqueOrThrow({ where: { id: actor.id } });
      if (!participant.teamId || participant.disqualifiedAt) throw new ForbiddenException("Нужна действующая команда");
      const resource = await tx.resourceType.findUnique({ where: { code: resourceCode } });
      if (!resource) throw new NotFoundException("Ресурс не найден");
      const previous = await tx.resourceSale.findUnique({ where: { sessionId_idempotencyKey: { sessionId: actor.sessionId, idempotencyKey } } });
      if (previous) {
        if (previous.teamId !== participant.teamId || previous.resourceTypeId !== resource.id || previous.quantity !== quantity || previous.unitPrice !== expectedUnitPrice) throw new ConflictException("Ключ операции уже использован");
        return;
      }
      const session = await tx.gameSession.findUniqueOrThrow({ where: { id: actor.sessionId } });
      if (session.status !== SessionStatus.ACTIVE || !session.startsAt || !quarterAt(session.startsAt, session.quarterDurationSec, session.totalQuarters, new Date(), session.negotiationAfterCycles)) throw new ConflictException("Продажа доступна только во время матча");
      const [team, stock, price] = await Promise.all([
        tx.team.findFirst({ where: { id: participant.teamId, sessionId: actor.sessionId } }),
        tx.resourceStock.findUnique({ where: { sessionId_teamId_resourceTypeId: { sessionId: actor.sessionId, teamId: participant.teamId, resourceTypeId: resource.id } } }),
        tx.resourcePrice.findUnique({ where: { sessionId_resourceTypeId: { sessionId: actor.sessionId, resourceTypeId: resource.id } } }),
      ]);
      if (!team || !stock || stock.quantity < (quantity as number)) throw new ConflictException("Недостаточно ресурсов на складе");
      const unitPrice = price?.currentUnitPrice ?? resource.baseUnitPrice;
      if (unitPrice <= 0) throw new ConflictException("Для ресурса не установлена цена");
      if (unitPrice !== expectedUnitPrice) throw new ConflictException("Цена изменилась. Проверьте её и повторите продажу");
      const totalPrice = unitPrice * (quantity as number);
      const balanceAfter = team.electronicBalance + totalPrice;
      if (!Number.isSafeInteger(totalPrice) || totalPrice > 2_147_483_647 || !Number.isSafeInteger(balanceAfter) || balanceAfter > 2_147_483_647) throw new ConflictException("Превышен лимит баланса");
      await tx.resourceStock.update({ where: { sessionId_teamId_resourceTypeId: { sessionId: actor.sessionId, teamId: team.id, resourceTypeId: resource.id } }, data: { quantity: { decrement: quantity as number } } });
      await tx.team.update({ where: { id: team.id }, data: { electronicBalance: balanceAfter } });
      await tx.resourceSale.create({ data: { sessionId: actor.sessionId, teamId: team.id, resourceTypeId: resource.id, quantity: quantity as number, unitPrice, totalPrice, idempotencyKey, actorId: actor.id } });
      await tx.ledgerEntry.create({ data: { sessionId: actor.sessionId, teamId: team.id, operationType: "RESOURCE_SALE", amountSigned: totalPrice, balanceAfter, idempotencyKey, actorId: actor.id } });
      changed = true;
    });
    if (changed) await this.publish(actor.sessionId);
    return this.snapshot(token);
  }

  private async objectCatalog(sessionId: string) {
    const [types, counts, objectPrices, resourcePrices] = await Promise.all([
      this.db.objectType.findMany({ where: { active: true }, include: { yields: { include: { resourceType: true } } }, orderBy: { code: "asc" } }),
      this.db.ownedObject.groupBy({ by: ["objectTypeId"], where: { sessionId }, _sum: { quantity: true } }),
      this.db.objectPrice.findMany({ where: { sessionId } }),
      this.db.resourcePrice.findMany({ where: { sessionId } }),
    ]);
    return types.map((type) => ({
      id: type.id, code: type.code, category: type.category,
      label: type.label, buyoutPrice: type.buyoutPrice, incomePerCycle: type.incomePerCycle, lotLimit: type.lotLimit,
      utilityCost: type.utilityCost, supplierCode: type.supplierCode, cityLimit: type.cityLimit,
      cityRemaining: Math.max(0, type.cityLimit - (counts.find((count) => count.objectTypeId === type.id)?._sum.quantity ?? 0)),
      currentPrice: objectPrices.find((item) => item.objectTypeId === type.id)?.currentPrice ?? type.purchaseBasePrice,
      builtCount: counts.find((count) => count.objectTypeId === type.id)?._sum.quantity ?? 0,
      yields: type.yields.map((item) => ({ code: item.resourceType.code, label: item.resourceType.label, unitsPerQuarter: item.unitsPerQuarter, currentUnitPrice: resourcePrices.find((price) => price.resourceTypeId === item.resourceTypeId)?.currentUnitPrice ?? item.resourceType.baseUnitPrice })),
    }));
  }

  async marketPurchase(token: string, input: { objectTypeId?: unknown; quantity?: unknown; idempotencyKey?: unknown }) {
    const actor = await this.requireRole(token, "PLAYER");
    const { objectTypeId, quantity, idempotencyKey } = input ?? {};
    if (typeof objectTypeId !== "string" || !Number.isInteger(quantity) || (quantity as number) < 1 || (quantity as number) > 20 || typeof idempotencyKey !== "string" || !/^[A-Za-z0-9_-]{8,128}$/.test(idempotencyKey)) throw new BadRequestException("Проверьте объект и количество");
    let changed = false;
    await this.db.$transaction(async (tx) => {
      await this.lockSession(tx, actor.sessionId);
      const previous = await tx.ownedObject.findUnique({ where: { sessionId_idempotencyKey: { sessionId: actor.sessionId, idempotencyKey } } });
      if (previous) {
        if (previous.objectTypeId !== objectTypeId || previous.quantity !== quantity) throw new ConflictException("Ключ операции уже использован");
        const participant = await tx.participant.findUniqueOrThrow({ where: { id: actor.id } });
        if (previous.teamId !== participant.teamId) throw new ConflictException("Ключ операции принадлежит другой команде");
        const payment = await tx.ledgerEntry.findUnique({ where: { sessionId_operationType_idempotencyKey: { sessionId: actor.sessionId, operationType: "MARKET_OBJECT_PURCHASE", idempotencyKey } } });
        if (!payment) throw new ConflictException("Ключ операции уже использован строительством");
        return;
      }
      const session = await tx.gameSession.findUniqueOrThrow({ where: { id: actor.sessionId } });
      if (session.status !== SessionStatus.ACTIVE || !session.startsAt) throw new ConflictException("Рынок доступен только в активном матче");
      const timing = quarterAt(session.startsAt, session.quarterDurationSec, session.totalQuarters, new Date(), session.negotiationAfterCycles);
      if (!timing) throw new ConflictException("Матч завершён");
      const participant = await tx.participant.findUniqueOrThrow({ where: { id: actor.id } });
      if (!participant.teamId || participant.disqualifiedAt) throw new ForbiddenException("Нужна действующая команда");
      const [team, objectType, count, price] = await Promise.all([
        tx.team.findFirst({ where: { id: participant.teamId, sessionId: actor.sessionId } }),
        tx.objectType.findFirst({ where: { id: objectTypeId, active: true } }),
        tx.ownedObject.aggregate({ where: { sessionId: actor.sessionId, objectTypeId }, _sum: { quantity: true } }),
        tx.objectPrice.findUnique({ where: { sessionId_objectTypeId: { sessionId: actor.sessionId, objectTypeId } } }),
      ]);
      if (!team || !objectType) throw new NotFoundException("Команда или объект не найдены");
      const usedPermits = await tx.eventPermit.count({ where: { sessionId: actor.sessionId, objectTypeId, usedAt: { not: null } } });
      const excess = (count._sum.quantity ?? 0) + (quantity as number) - objectType.lotLimit - usedPermits;
      if (excess > 0) {
        const available = await tx.eventPermit.count({ where: { sessionId: actor.sessionId, teamId: team.id, usedAt: null } });
        if (available < excess) throw new ConflictException("Лоты закончились. Нужно универсальное разрешение");
        await claimExtraLot(tx, actor.sessionId, team.id, objectTypeId, excess);
      }
      const unitPrice = price?.currentPrice ?? objectType.purchaseBasePrice;
      const totalPrice = unitPrice * (quantity as number);
      if (!Number.isSafeInteger(totalPrice) || totalPrice <= 0 || totalPrice > 2_147_483_647) throw new ConflictException("Цена объекта недоступна");
      if (team.electronicBalance < totalPrice) throw new ConflictException("Недостаточно средств на балансе");
      const balanceAfter = team.electronicBalance - totalPrice;
      await tx.team.update({ where: { id: team.id }, data: { electronicBalance: balanceAfter } });
      await tx.ownedObject.create({ data: { sessionId: actor.sessionId, teamId: team.id, objectTypeId, quantity: quantity as number, unitPrice, totalPrice, builtInQuarter: timing.quarter, firstProductionQuarter: timing.firstProductionQuarter, idempotencyKey } });
      await tx.ledgerEntry.create({ data: { sessionId: actor.sessionId, teamId: team.id, operationType: "MARKET_OBJECT_PURCHASE", amountSigned: -totalPrice, balanceAfter, idempotencyKey, actorId: actor.id } });
      changed = true;
    });
    if (changed) await this.publish(actor.sessionId);
    return this.snapshot(token);
  }

  private async requireTenderEditor(token: string) {
    const actor = await this.actor(token);
    if (actor.role === "ORGANIZER") return actor;
    if (actor.role !== "STAFF" || actor.stationType !== StationType.ENTERPRISES) throw new ForbiddenException("Тендеры создаёт организатор или игротех предприятий");
    const station = await this.db.stationReadiness.findUnique({ where: { sessionId_stationType: { sessionId: actor.sessionId, stationType: StationType.ENTERPRISES } } });
    if (!station?.enabled) throw new ForbiddenException("Предприятия отключены");
    return actor;
  }

  private async settleTender(tx: Prisma.TransactionClient, tenderId: string, percentage: 125 | 75) {
    const tender = await tx.tender.findUniqueOrThrow({ where: { id: tenderId }, include: { contributions: true } });
    if (tender.paidAt) return;
    const prices = await tx.resourcePrice.findMany({ where: { sessionId: tender.sessionId } });
    const resourceTypes = await tx.resourceType.findMany({ select: { id: true, baseUnitPrice: true } });
    const values = new Map<string, number>();
    for (const entry of tender.contributions) {
      const unitPrice = prices.find((item) => item.resourceTypeId === entry.resourceTypeId)?.currentUnitPrice
        ?? resourceTypes.find((item) => item.id === entry.resourceTypeId)?.baseUnitPrice ?? 0;
      values.set(entry.teamId, (values.get(entry.teamId) ?? 0) + entry.quantity * unitPrice);
    }
        for (const [teamId, value] of values) {
      const amount = Math.round(value * percentage / 100);
      if (!Number.isSafeInteger(amount) || amount < 0) throw new ConflictException("Сумма выплаты по тендеру недоступна");
      if (!amount) continue;
      const team = await tx.team.findUniqueOrThrow({ where: { id: teamId } });
      const balanceAfter = team.electronicBalance + amount;
      if (balanceAfter > 2_147_483_647) throw new ConflictException("Превышен лимит баланса команды");
      await tx.team.update({ where: { id: teamId }, data: { electronicBalance: balanceAfter } });
      await tx.ledgerEntry.create({ data: { sessionId: tender.sessionId, teamId, operationType: "TENDER_PAYOUT", amountSigned: amount, balanceAfter, idempotencyKey: `${tenderId}:${teamId}` } });
    }
    await tx.tender.update({ where: { id: tenderId }, data: { paidAt: new Date(), closedAt: new Date() } });
  }

  private async settleOpenTenders(tx: Prisma.TransactionClient, sessionId: string, completedQuarter: number, force = false) {
    const tenders = await tx.tender.findMany({ where: { sessionId, paidAt: null, ...(force ? {} : { deadlineQuarter: { lte: completedQuarter } }) }, include: { requirements: true, contributions: true } });
    for (const tender of tenders) {
      const complete = tender.requirements.every((item) => tender.contributions.filter((entry) => entry.resourceTypeId === item.resourceTypeId).reduce((sum, entry) => sum + entry.quantity, 0) >= item.requiredUnits);
      await this.settleTender(tx, tender.id, complete ? 125 : 75);
    }
  }

  async tenders(token: string) {
    const actor = await this.actor(token);
    const participant = actor.role === "PLAYER" ? await this.db.participant.findUniqueOrThrow({ where: { id: actor.id } }) : null;
    if (participant?.disqualifiedAt) throw new ForbiddenException("Участник исключён");
    const [session, tenders] = await Promise.all([
      this.db.gameSession.findUniqueOrThrow({ where: { id: actor.sessionId } }),
      this.db.tender.findMany({ where: { sessionId: actor.sessionId }, orderBy: { createdAt: "desc" }, include: { requirements: { include: { resourceType: true } }, contributions: true } }),
    ]);
    return tenders.map((tender) => {
      const requirements = tender.requirements.map((requirement) => {
        const matching = tender.contributions.filter((item) => item.resourceTypeId === requirement.resourceTypeId);
        return { resourceCode: requirement.resourceType.code, label: requirement.resourceType.label, required: requirement.requiredUnits, collected: matching.reduce((sum, item) => sum + item.quantity, 0), team: matching.filter((item) => item.teamId === participant?.teamId).reduce((sum, item) => sum + item.quantity, 0) };
      });
      const complete = requirements.every((item) => item.collected >= item.required);
      return { id: tender.id, title: tender.title, objectTypeCode: tender.objectTypeCode, deadlineQuarter: tender.deadlineQuarter, paidAt: tender.paidAt?.toISOString() ?? null, status: complete ? "COMPLETED" : tender.closedAt || session.status === SessionStatus.FINISHED || session.currentQuarter > tender.deadlineQuarter ? "CLOSED" : "ACTIVE", requirements };
    });
  }

  async createTender(token: string, input: { title?: unknown; objectTypeCode?: unknown; deadlineQuarter?: unknown; requirements?: unknown; idempotencyKey?: unknown }) {
    const actor = await this.requireTenderEditor(token);
    const { title, objectTypeCode, deadlineQuarter, requirements, idempotencyKey } = input ?? {};
    const entries = Array.isArray(requirements) ? requirements as { resourceCode?: unknown; requiredUnits?: unknown }[] : [];
    if (typeof title !== "string" || !title.trim() || title.trim().length > 80 || (objectTypeCode !== null && objectTypeCode !== undefined && typeof objectTypeCode !== "string") || !Number.isInteger(deadlineQuarter) || entries.length < 1 || entries.length > 6 || entries.some((item) => typeof item.resourceCode !== "string" || !Number.isInteger(item.requiredUnits) || (item.requiredUnits as number) < 1 || (item.requiredUnits as number) > 1_000_000) || new Set(entries.map((item) => item.resourceCode)).size !== entries.length || typeof idempotencyKey !== "string" || !/^[A-Za-z0-9_-]{8,128}$/.test(idempotencyKey)) throw new BadRequestException("Проверьте название, срок и требования тендера");
    let changed = false;
    await this.db.$transaction(async (tx) => {
      await this.lockSession(tx, actor.sessionId);
      const previous = await tx.tender.findUnique({ where: { sessionId_idempotencyKey: { sessionId: actor.sessionId, idempotencyKey } }, include: { requirements: { include: { resourceType: true } } } });
      if (previous) {
        const sameRequirements = previous.requirements.length === entries.length && entries.every((entry) => previous.requirements.some((requirement) => requirement.resourceType.code === entry.resourceCode && requirement.requiredUnits === entry.requiredUnits));
        if (previous.title !== title.trim() || previous.deadlineQuarter !== deadlineQuarter || (previous.objectTypeCode ?? null) !== (objectTypeCode ?? null) || !sameRequirements) throw new ConflictException("Ключ операции уже использован");
        return;
      }
      const session = await tx.gameSession.findUniqueOrThrow({ where: { id: actor.sessionId } });
      if (session.status !== SessionStatus.WAITING && session.status !== SessionStatus.ACTIVE) throw new ConflictException("Матч завершён");
      if ((deadlineQuarter as number) < Math.max(1, session.currentQuarter) || (deadlineQuarter as number) > session.totalQuarters) throw new BadRequestException("Срок тендера вне игры");
      if (actor.role === "STAFF") {
        const staff = await tx.staffSession.findUniqueOrThrow({ where: { id: actor.id } });
        const station = await tx.stationReadiness.findUniqueOrThrow({ where: { sessionId_stationType: { sessionId: actor.sessionId, stationType: StationType.ENTERPRISES } } });
        if (staff.revokedAt || !station.enabled) throw new ForbiddenException("Нет доступа к предприятиям");
      }
      const resources = await tx.resourceType.findMany({ where: { code: { in: entries.map((item) => item.resourceCode as string) } } });
      if (resources.length !== entries.length) throw new BadRequestException("Неизвестный ресурс");
      if (objectTypeCode && !await tx.objectType.findUnique({ where: { code: objectTypeCode as string } })) throw new BadRequestException("Неизвестный объект");
      await tx.tender.create({ data: { sessionId: actor.sessionId, title: title.trim(), objectTypeCode: objectTypeCode as string | undefined, deadlineQuarter: deadlineQuarter as number, actorId: actor.id, idempotencyKey, requirements: { create: entries.map((item) => ({ resourceTypeId: resources.find((resource) => resource.code === item.resourceCode)!.id, requiredUnits: item.requiredUnits as number })) } } });
      changed = true;
    });
    if (changed) await this.publish(actor.sessionId);
    return this.tenders(token);
  }

  async contributeTender(token: string, tenderId: string, input: { resourceCode?: unknown; quantity?: unknown; idempotencyKey?: unknown }) {
    const actor = await this.requireRole(token, "PLAYER");
    const { resourceCode, quantity, idempotencyKey } = input ?? {};
    if (typeof tenderId !== "string" || typeof resourceCode !== "string" || !Number.isInteger(quantity) || (quantity as number) < 1 || (quantity as number) > 1_000_000 || typeof idempotencyKey !== "string" || !/^[A-Za-z0-9_-]{8,128}$/.test(idempotencyKey)) throw new BadRequestException("Проверьте вклад в тендер");
    let changed = false;
    await this.db.$transaction(async (tx) => {
      await this.lockSession(tx, actor.sessionId);
      const tender = await tx.tender.findFirst({ where: { id: tenderId, sessionId: actor.sessionId }, include: { requirements: { include: { resourceType: true } } } });
      if (!tender) throw new NotFoundException("Тендер не найден");
      const participant = await tx.participant.findUniqueOrThrow({ where: { id: actor.id } });
      if (!participant.teamId || participant.disqualifiedAt) throw new ForbiddenException("Нужна действующая команда");
      const requirement = tender.requirements.find((item) => item.resourceType.code === resourceCode);
      if (!requirement) throw new BadRequestException("Ресурс не нужен для тендера");
      const previous = await tx.tenderContribution.findUnique({ where: { tenderId_idempotencyKey: { tenderId, idempotencyKey } } });
      if (previous) {
        if (previous.teamId !== participant.teamId || previous.resourceTypeId !== requirement.resourceTypeId || previous.quantity !== quantity) throw new ConflictException("Ключ операции уже использован");
        return;
      }
      const session = await tx.gameSession.findUniqueOrThrow({ where: { id: actor.sessionId } });
      const timing = session.startsAt ? quarterAt(session.startsAt, session.quarterDurationSec, session.totalQuarters, new Date(), session.negotiationAfterCycles) : null;
      if (session.status !== SessionStatus.ACTIVE || !timing || timing.quarter > tender.deadlineQuarter || tender.closedAt) throw new ConflictException("Приём ресурсов завершён");
      const collected = await tx.tenderContribution.aggregate({ where: { tenderId, resourceTypeId: requirement.resourceTypeId }, _sum: { quantity: true } });
      if ((quantity as number) > requirement.requiredUnits - (collected._sum.quantity ?? 0)) throw new ConflictException("Требуется меньше ресурсов");
      const stock = await tx.resourceStock.findUnique({ where: { sessionId_teamId_resourceTypeId: { sessionId: actor.sessionId, teamId: participant.teamId, resourceTypeId: requirement.resourceTypeId } } });
      if (!stock || stock.quantity < (quantity as number)) throw new ConflictException("Недостаточно ресурсов на складе");
      await tx.resourceStock.update({ where: { sessionId_teamId_resourceTypeId: { sessionId: actor.sessionId, teamId: participant.teamId, resourceTypeId: requirement.resourceTypeId } }, data: { quantity: { decrement: quantity as number } } });
      await tx.tenderContribution.create({ data: { tenderId, teamId: participant.teamId, resourceTypeId: requirement.resourceTypeId, quantity: quantity as number, idempotencyKey } });
      const contributions = await tx.tenderContribution.findMany({ where: { tenderId } });
      const complete = tender.requirements.every((item) => contributions.filter((entry) => entry.resourceTypeId === item.resourceTypeId).reduce((sum, entry) => sum + entry.quantity, 0) >= item.requiredUnits);
      if (complete) await this.settleTender(tx, tenderId, 125);
      changed = true;
    });
    if (changed) await this.publish(actor.sessionId);
    return this.tenders(token);
  }

  async closeTender(token: string, tenderId: string) {
    const actor = await this.requireTenderEditor(token);
    let changed = false;
    await this.db.$transaction(async (tx) => {
      await this.lockSession(tx, actor.sessionId);
      const tender = await tx.tender.findFirst({ where: { id: tenderId, sessionId: actor.sessionId } });
      if (!tender) throw new NotFoundException("Тендер не найден");
      if (tender.closedAt) return;
      const session = await tx.gameSession.findUniqueOrThrow({ where: { id: actor.sessionId } });
      if (session.status !== SessionStatus.ACTIVE) throw new ConflictException("Тендер можно закрыть только во время матча");
      await this.settleTender(tx, tenderId, 75);
      changed = true;
    });
    if (changed) await this.publish(actor.sessionId);
    return this.tenders(token);
  }

  private async requireStation(token: string, stationType: StationType) {
    const actor = await this.requireRole(token, "STAFF");
    if (actor.stationType !== stationType) throw new ForbiddenException("Нет доступа к структуре");
    const station = await this.db.stationReadiness.findUnique({ where: { sessionId_stationType: { sessionId: actor.sessionId, stationType } } });
    if (!station?.enabled) throw new ForbiddenException("Структура отключена");
    return actor;
  }

  async patents(token: string) {
    const actor = await this.requireStation(token, StationType.PATENT_OFFICE);
    const items = await this.db.patent.findMany({ where: { sessionId: actor.sessionId }, orderBy: { createdAt: "desc" }, include: { ownedObject: { include: { objectType: true } } } });
    return items.map((item) => ({ id: item.id, teamId: item.teamId, ownedObjectId: item.ownedObjectId, objectLabel: item.ownedObject?.objectType.label ?? null, name: item.name, industry: item.industry, duration: item.duration, coefficient: item.coefficientBasisPoints / 10000, registeredQuarter: item.registeredQuarter }));
  }

  async scienceTeamAssets(token: string, teamId: string) {
    const actor = await this.requireStation(token, StationType.PATENT_OFFICE);
    const assets = await this.db.ownedObject.findMany({ where: { sessionId: actor.sessionId, teamId }, include: { objectType: true }, orderBy: { createdAt: "asc" } });
    return assets.map((asset) => ({
      id: asset.id, code: asset.objectType.code, label: asset.objectType.label, category: asset.objectType.category,
      quantity: asset.quantity, builtInQuarter: asset.builtInQuarter, incomePerCycle: asset.objectType.incomePerCycle,
      listedIncome: Number((asset.objectType.productionRules as { listedIncome?: number }).listedIncome ?? asset.objectType.incomePerCycle),
    }));
  }

  async registerPatent(token: string, input: { teamId?: unknown; ownedObjectId?: unknown; name?: unknown; industry?: unknown; duration?: unknown; coefficient?: unknown; idempotencyKey?: unknown }) {
    const actor = await this.requireStation(token, StationType.PATENT_OFFICE);
    const { teamId, ownedObjectId, name, duration, coefficient, idempotencyKey } = input ?? {};
    const coefficientHundredths = typeof coefficient === "number" && Number.isFinite(coefficient) ? Math.round((coefficient + Number.EPSILON) * 100) : NaN;
    if (typeof teamId !== "string" || typeof ownedObjectId !== "string" || typeof name !== "string" || name.trim().length < 3 || name.trim().length > 80 || !Number.isInteger(duration) || (duration as number) < 1 || (duration as number) > 4 || typeof coefficient !== "number" || coefficient < 1 || coefficient > 2 || !Number.isInteger(coefficientHundredths) || typeof idempotencyKey !== "string" || !/^[A-Za-z0-9_-]{8,128}$/.test(idempotencyKey)) throw new BadRequestException("Проверьте объект, срок и коэффициент патента от 1 до 2");
    const coefficientBasisPoints = coefficientHundredths * 100;
    let changed = false;
    await this.db.$transaction(async (tx) => {
      await this.lockSession(tx, actor.sessionId);
      const previous = await tx.patent.findUnique({ where: { sessionId_idempotencyKey: { sessionId: actor.sessionId, idempotencyKey } } });
      if (previous) {
        if (previous.teamId !== teamId || previous.ownedObjectId !== ownedObjectId || previous.name !== name.trim() || previous.duration !== duration || previous.coefficientBasisPoints !== coefficientBasisPoints) throw new ConflictException("Ключ операции уже использован");
        return;
      }
      const session = await tx.gameSession.findUniqueOrThrow({ where: { id: actor.sessionId } });
      if (session.status !== SessionStatus.ACTIVE || !session.startsAt || !quarterAt(session.startsAt, session.quarterDurationSec, session.totalQuarters, new Date(), session.negotiationAfterCycles)) throw new ConflictException("Патенты регистрируются только в игровом цикле");
      const station = await tx.stationReadiness.findUniqueOrThrow({ where: { sessionId_stationType: { sessionId: actor.sessionId, stationType: StationType.PATENT_OFFICE } } });
      const staff = await tx.staffSession.findUniqueOrThrow({ where: { id: actor.id } });
      if (!station.enabled || staff.revokedAt) throw new ForbiddenException("Нет доступа к науке");
      const team = await tx.team.findFirst({ where: { id: teamId, sessionId: actor.sessionId } });
      if (!team) throw new NotFoundException("Команда не найдена");
      const asset = await tx.ownedObject.findFirst({ where: { id: ownedObjectId, teamId, sessionId: actor.sessionId }, include: { objectType: true } });
      if (!asset) throw new NotFoundException("Постройка команды не найдена");
      if (asset.objectType.incomePerCycle <= 0) throw new ConflictException("Патент можно применить только к доходному зданию");
      const quarter = Math.max(1, session.currentQuarter);
      const all = await tx.patent.findMany({ where: { sessionId: actor.sessionId, teamId }, select: { registeredQuarter: true, duration: true, ownedObjectId: true } });
      const activePatents = all.filter((patent) => quarter <= patent.registeredQuarter + patent.duration);
      if (activePatents.length >= 2) throw new ConflictException("У команды уже два действующих патента");
      if (activePatents.some((patent) => patent.ownedObjectId === ownedObjectId)) throw new ConflictException("На этой постройке уже действует патент");
      await tx.patent.create({ data: { sessionId: actor.sessionId, teamId, ownedObjectId, name: name.trim(), industry: asset.objectType.category, duration: duration as number, coefficientBasisPoints, registeredQuarter: quarter, idempotencyKey, actorId: actor.id } });
      changed = true;
    });
    if (changed) await this.publish(actor.sessionId);
    return this.patents(token);
  }

  async medicalEvents(token: string) {
    const actor = await this.requireStation(token, StationType.MEDICINE);
    const items = await this.db.medicalEvent.findMany({ where: { sessionId: actor.sessionId }, include: { teams: true }, orderBy: { createdAt: "desc" } });
    return items.map((item) => ({ id: item.id, title: item.title, duration: item.duration, status: item.status, teamIds: item.teams.map((team) => team.teamId), createdAt: item.createdAt, startedAt: item.startedAt, finishedAt: item.finishedAt }));
  }

  async createMedicalEvent(token: string, input: { idempotencyKey?: unknown }) {
    const actor = await this.requireStation(token, StationType.MEDICINE);
    const key = input?.idempotencyKey;
    if (typeof key !== "string" || !/^[A-Za-z0-9_-]{8,128}$/.test(key)) throw new BadRequestException("Некорректный ключ операции");
    let changed = false;
    await this.db.$transaction(async (tx) => {
      await this.lockSession(tx, actor.sessionId);
      if (await tx.medicalEvent.findUnique({ where: { sessionId_idempotencyKey: { sessionId: actor.sessionId, idempotencyKey: key } } })) return;
      const session = await tx.gameSession.findUniqueOrThrow({ where: { id: actor.sessionId } });
      if (session.status === SessionStatus.FINISHED || session.status === SessionStatus.PAUSED) throw new ConflictException("События недоступны во время паузы или после матча");
      const station = await tx.stationReadiness.findUniqueOrThrow({ where: { sessionId_stationType: { sessionId: actor.sessionId, stationType: StationType.MEDICINE } } });
      const staff = await tx.staffSession.findUniqueOrThrow({ where: { id: actor.id } });
      if (!station.enabled || staff.revokedAt) throw new ForbiddenException("Нет доступа к медицине");
      await tx.medicalEvent.create({ data: { sessionId: actor.sessionId, idempotencyKey: key, actorId: actor.id } });
      changed = true;
    });
    if (changed) await this.publish(actor.sessionId);
    return this.medicalEvents(token);
  }

  async updateMedicalEvent(token: string, id: string, input: { title?: unknown; duration?: unknown; teamIds?: unknown }) {
    const actor = await this.requireStation(token, StationType.MEDICINE);
    const { title, duration, teamIds } = input ?? {};
    if (typeof title !== "string" || title.trim().length > 80 || !Number.isInteger(duration) || (duration as number) < 1 || (duration as number) > 20 || !Array.isArray(teamIds) || teamIds.some((teamId) => typeof teamId !== "string") || new Set(teamIds).size !== teamIds.length) throw new BadRequestException("Проверьте параметры события");
    await this.db.$transaction(async (tx) => {
      await this.lockSession(tx, actor.sessionId);
      const event = await tx.medicalEvent.findFirst({ where: { id, sessionId: actor.sessionId } });
      if (!event) throw new NotFoundException("Событие не найдено");
      if (event.status !== "draft") throw new ConflictException("Можно изменить только черновик");
      const session = await tx.gameSession.findUniqueOrThrow({ where: { id: actor.sessionId } });
      if (session.status === SessionStatus.FINISHED || session.status === SessionStatus.PAUSED) throw new ConflictException("События недоступны во время паузы или после матча");
      const teams = await tx.team.findMany({ where: { sessionId: actor.sessionId, id: { in: teamIds as string[] } } });
      if (teams.length !== teamIds.length) throw new BadRequestException("Команда не найдена");
      await tx.medicalEventTeam.deleteMany({ where: { eventId: id } });
      await tx.medicalEvent.update({ where: { id }, data: { title: title.trim(), duration: duration as number, teams: { create: teams.map((team) => ({ teamId: team.id })) } } });
    });
    await this.publish(actor.sessionId);
    return this.medicalEvents(token);
  }

  async transitionMedicalEvent(token: string, id: string, target: "active" | "finished") {
    const actor = await this.requireStation(token, StationType.MEDICINE);
    let changed = false;
    await this.db.$transaction(async (tx) => {
      await this.lockSession(tx, actor.sessionId);
      const event = await tx.medicalEvent.findFirst({ where: { id, sessionId: actor.sessionId }, include: { teams: true } });
      if (!event) throw new NotFoundException("Событие не найдено");
      if (event.status === target) return;
      if (target === "active" && (event.status !== "draft" || event.title.length < 3 || !event.teams.length)) throw new ConflictException("Заполните параметры события");
      if (target === "finished" && event.status !== "active") throw new ConflictException("Событие ещё не запущено");
      const session = await tx.gameSession.findUniqueOrThrow({ where: { id: actor.sessionId } });
      if (session.status !== SessionStatus.ACTIVE) throw new ConflictException("Матч не идёт");
      await tx.medicalEvent.update({ where: { id }, data: target === "active" ? { status: target, startedAt: new Date() } : { status: target, finishedAt: new Date() } });
      changed = true;
    });
    if (changed) await this.publish(actor.sessionId);
    return this.medicalEvents(token);
  }

  async recordAssetPurchase(token: string, input: { teamId?: unknown; objectTypeId?: unknown; quantity?: unknown; unitPrice?: unknown; idempotencyKey?: unknown }) {
    const actor = await this.requireRole(token, "STAFF");
    if (actor.stationType !== StationType.CONSTRUCTION) throw new ForbiddenException("Покупки подтверждает строительство");
    const { teamId, objectTypeId, quantity, unitPrice, idempotencyKey } = input ?? {};
    const totalPrice = Number(quantity) * Number(unitPrice);
    if (typeof teamId !== "string" || typeof objectTypeId !== "string" || !Number.isInteger(quantity) || (quantity as number) < 1 || (quantity as number) > 100 || !Number.isInteger(unitPrice) || (unitPrice as number) <= 0 || (unitPrice as number) > 1_000_000 || !Number.isSafeInteger(totalPrice) || totalPrice > 2_147_483_647 || typeof idempotencyKey !== "string" || !/^[A-Za-z0-9_-]{8,128}$/.test(idempotencyKey)) throw new BadRequestException("Проверьте количество и цену сделки за объект");
    let changed = false;
    await this.db.$transaction(async (tx) => {
      await this.lockSession(tx, actor.sessionId);
      const previous = await tx.ownedObject.findUnique({ where: { sessionId_idempotencyKey: { sessionId: actor.sessionId, idempotencyKey } } });
      if (previous) {
        if (previous.teamId !== teamId || previous.objectTypeId !== objectTypeId || previous.quantity !== quantity || previous.unitPrice !== unitPrice) throw new ConflictException("Ключ операции уже использован для другой покупки");
        return;
      }
      const session = await tx.gameSession.findUniqueOrThrow({ where: { id: actor.sessionId } });
      const staff = await tx.staffSession.findUnique({ where: { id: actor.id } });
      const station = await tx.stationReadiness.findUnique({ where: { sessionId_stationType: { sessionId: actor.sessionId, stationType: StationType.CONSTRUCTION } } });
      if (session.status !== SessionStatus.ACTIVE || !session.startsAt || staff?.revokedAt || !station?.enabled) throw new ConflictException("Покупки доступны только в активном матче");
      const timing = quarterAt(session.startsAt, session.quarterDurationSec, session.totalQuarters, new Date(), session.negotiationAfterCycles);
      if (!timing) throw new ConflictException("Все кварталы завершились");
      const [team, objectType, count] = await Promise.all([
        tx.team.findFirst({ where: { id: teamId, sessionId: actor.sessionId } }),
        tx.objectType.findFirst({ where: { id: objectTypeId, active: true } }),
        tx.ownedObject.aggregate({ where: { sessionId: actor.sessionId, objectTypeId }, _sum: { quantity: true } }),
      ]);
      if (!team || !objectType) throw new NotFoundException("Команда или тип постройки не найдены");
      const usedPermits = await tx.eventPermit.count({ where: { sessionId: actor.sessionId, objectTypeId, usedAt: { not: null } } });
      const excess = (count._sum.quantity ?? 0) + (quantity as number) - objectType.lotLimit - usedPermits;
      if (excess > 0) {
        const available = await tx.eventPermit.count({ where: { sessionId: actor.sessionId, teamId: team.id, usedAt: null } });
        if (available < excess) throw new ConflictException("Лоты закончились. Нужно универсальное разрешение");
        await claimExtraLot(tx, actor.sessionId, team.id, objectTypeId, excess);
      }
      await tx.ownedObject.create({ data: { sessionId: actor.sessionId, teamId, objectTypeId, quantity: quantity as number, unitPrice: unitPrice as number, totalPrice, builtInQuarter: timing.quarter, firstProductionQuarter: timing.firstProductionQuarter, idempotencyKey } });
      changed = true;
    });
    if (changed) await this.publish(actor.sessionId);
    return this.snapshot(token);
  }

  async recordAssetSale(token: string, input: { teamId?: unknown; objectTypeId?: unknown; quantity?: unknown; unitPrice?: unknown; idempotencyKey?: unknown }) {
    const actor = await this.requireStation(token, StationType.CONSTRUCTION);
    const { teamId, objectTypeId, quantity, unitPrice, idempotencyKey } = input ?? {};
    const totalPrice = Number(quantity) * Number(unitPrice);
    if (typeof teamId !== "string" || typeof objectTypeId !== "string" || !Number.isInteger(quantity) || (quantity as number) < 1 || (quantity as number) > 100 || !Number.isInteger(unitPrice) || (unitPrice as number) < 1 || (unitPrice as number) > 1_000_000 || !Number.isSafeInteger(totalPrice) || totalPrice > 2_147_483_647 || typeof idempotencyKey !== "string" || !/^[A-Za-z0-9_-]{8,128}$/.test(idempotencyKey)) throw new BadRequestException("Проверьте количество и наличную цену выкупа");
    let changed = false;
    await this.db.$transaction(async (tx) => {
      await this.lockSession(tx, actor.sessionId);
      const previous = await tx.constructionSale.findUnique({ where: { sessionId_idempotencyKey: { sessionId: actor.sessionId, idempotencyKey } } });
      if (previous) {
        if (previous.teamId !== teamId || previous.objectTypeId !== objectTypeId || previous.quantity !== quantity || previous.unitPrice !== unitPrice) throw new ConflictException("Ключ операции уже использован для другой продажи");
        return;
      }
      const session = await tx.gameSession.findUniqueOrThrow({ where: { id: actor.sessionId } });
      const staff = await tx.staffSession.findUnique({ where: { id: actor.id } });
      const station = await tx.stationReadiness.findUnique({ where: { sessionId_stationType: { sessionId: actor.sessionId, stationType: StationType.CONSTRUCTION } } });
      if (session.status !== SessionStatus.ACTIVE || !session.startsAt || staff?.revokedAt || !station?.enabled || !quarterAt(session.startsAt, session.quarterDurationSec, session.totalQuarters, new Date(), session.negotiationAfterCycles)) throw new ConflictException("Продажи доступны только во время игрового цикла");
      const [team, objectType, assets] = await Promise.all([
        tx.team.findFirst({ where: { id: teamId, sessionId: actor.sessionId } }),
        tx.objectType.findFirst({ where: { id: objectTypeId, active: true } }),
        tx.ownedObject.findMany({ where: { sessionId: actor.sessionId, teamId, objectTypeId }, include: { objectType: true, patents: { select: { id: true } }, supplySources: { select: { id: true } }, supplyTargets: { select: { id: true } } }, orderBy: { createdAt: "desc" } }),
      ]);
      if (!team || !objectType) throw new NotFoundException("Команда или тип постройки не найдены");
      if (assets.reduce((sum, asset) => sum + asset.quantity, 0) < (quantity as number)) throw new ConflictException("У команды нет такого количества зданий");
      let remaining = quantity as number;
      for (const asset of assets) {
        if (!remaining) break;
        if (asset.patents.length || asset.supplySources.length || asset.supplyTargets.length) continue;
        const sold = Math.min(remaining, asset.quantity);
        if (sold === asset.quantity) await tx.ownedObject.delete({ where: { id: asset.id } });
        else {
          const nextQuantity = asset.quantity - sold;
          const originalTotal = asset.totalPrice ?? asset.quantity * (asset.unitPrice ?? asset.objectType.purchaseBasePrice);
          await tx.ownedObject.update({ where: { id: asset.id }, data: { quantity: nextQuantity, totalPrice: Math.round(originalTotal * nextQuantity / asset.quantity) } });
        }
        remaining -= sold;
      }
      if (remaining) throw new ConflictException("Часть зданий привязана к патенту или договору снабжения и не может быть продана");
      await tx.constructionSale.create({ data: { sessionId: actor.sessionId, teamId, objectTypeId, quantity: quantity as number, unitPrice: unitPrice as number, totalPrice, idempotencyKey, actorId: actor.id } });
      changed = true;
    });
    if (changed) await this.publish(actor.sessionId);
    return this.snapshot(token);
  }

  private async bankActor(token: string) {
    const actor = await this.requireRole(token, "STAFF");
    if (actor.stationType !== StationType.BANK) throw new ForbiddenException("Доступно только банку");
    const station = await this.db.stationReadiness.findUnique({ where: { sessionId_stationType: { sessionId: actor.sessionId, stationType: StationType.BANK } } });
    if (!station?.enabled) throw new ForbiddenException("Банк отключён");
    return actor;
  }

  async bankLoans(token: string) {
    const actor = await this.bankActor(token);
    const [session, loans] = await Promise.all([
      this.db.gameSession.findUniqueOrThrow({ where: { id: actor.sessionId } }),
      this.db.loan.findMany({ where: { sessionId: actor.sessionId }, orderBy: { createdAt: "desc" }, include: { payments: { orderBy: { createdAt: "desc" } } } }),
    ]);
    return loans.map((loan) => ({
      id: loan.id, teamId: loan.teamId, principal: loan.principal, rate: loan.rateBasisPoints / 100,
      quarters: loan.quarters, total: loan.totalDue, remaining: loan.remaining ? loanPayoff(loan, session.currentQuarter).due : 0, delivery: loan.delivery,
      issuedQuarter: loan.issuedQuarter, createdAt: loan.createdAt.toISOString(),
      paymentPerQuarter: loanQuote(loan.principal, loan.rateBasisPoints, loan.quarters).paymentPerQuarter,
      payments: loan.payments.map((payment) => ({ id: payment.id, amount: payment.amount, remainingAfter: payment.remainingAfter, createdAt: payment.createdAt.toISOString() })),
    }));
  }

  async issueLoan(token: string, input: { teamId?: unknown; principal?: unknown; rate?: unknown; quarters?: unknown; delivery?: unknown; idempotencyKey?: unknown }) {
    const actor = await this.bankActor(token);
    const { teamId, principal, rate, quarters, delivery, idempotencyKey } = input ?? {};
    const rateBasisPoints = Number(rate) * 100;
    if (typeof teamId !== "string" || !Number.isInteger(principal) || (principal as number) < 500 || (principal as number) > 1_000_000 || (principal as number) % 500 !== 0 || !Number.isInteger(rateBasisPoints) || rateBasisPoints < 0 || rateBasisPoints > 2000 || !Number.isInteger(quarters) || (quarters as number) < 1 || (quarters as number) > 10 || (delivery !== "cash" && delivery !== "balance") || typeof idempotencyKey !== "string" || !/^[A-Za-z0-9_-]{8,128}$/.test(idempotencyKey)) throw new BadRequestException("Проверьте условия кредита");
    const quote = loanQuote(principal as number, rateBasisPoints, quarters as number);
    let changed = false;
    await this.db.$transaction(async (tx) => {
      await this.lockSession(tx, actor.sessionId);
      const previous = await tx.loan.findUnique({ where: { sessionId_idempotencyKey: { sessionId: actor.sessionId, idempotencyKey } } });
      if (previous) {
        if (previous.teamId !== teamId || previous.principal !== principal || previous.rateBasisPoints !== rateBasisPoints || previous.quarters !== quarters || previous.delivery !== delivery) throw new ConflictException("Ключ операции уже использован");
        return;
      }
      const session = await tx.gameSession.findUniqueOrThrow({ where: { id: actor.sessionId } });
      const staff = await tx.staffSession.findUniqueOrThrow({ where: { id: actor.id } });
      const station = await tx.stationReadiness.findUniqueOrThrow({ where: { sessionId_stationType: { sessionId: actor.sessionId, stationType: StationType.BANK } } });
      if (session.status !== SessionStatus.ACTIVE || !session.startsAt || staff.revokedAt || !station.enabled) throw new ConflictException("Кредиты доступны только в активном матче");
      const timing = quarterAt(session.startsAt, session.quarterDurationSec, session.totalQuarters, new Date(), session.negotiationAfterCycles);
      if (!timing) throw new ConflictException("Матч завершён");
      const team = await tx.team.findFirst({ where: { id: teamId, sessionId: actor.sessionId } });
      if (!team) throw new NotFoundException("Команда не найдена");
      const activeLoan = await tx.loan.findFirst({ where: { sessionId: actor.sessionId, teamId, remaining: { gt: 0 } } });
      if (activeLoan) throw new ConflictException("У команды уже есть активный кредит");
      const loan = await tx.loan.create({ data: { sessionId: actor.sessionId, teamId, principal: principal as number, principalRemaining: principal as number, rateBasisPoints, quarters: quarters as number, totalDue: quote.totalDue, remaining: principal as number, delivery, issuedQuarter: timing.quarter, interestThroughQuarter: timing.quarter - 1, idempotencyKey, actorId: actor.id } });
      if (delivery === "balance") {
        const balanceAfter = team.electronicBalance + (principal as number);
        if (balanceAfter > 2_147_483_647) throw new ConflictException("Превышен лимит баланса");
        await tx.team.update({ where: { id: teamId }, data: { electronicBalance: balanceAfter } });
        await tx.ledgerEntry.create({ data: { sessionId: actor.sessionId, teamId, operationType: "BANK_LOAN_DISBURSEMENT", amountSigned: principal as number, balanceAfter, idempotencyKey, actorId: actor.id } });
      }
      changed = true;
    });
    if (changed) await this.publish(actor.sessionId);
    return this.bankLoans(token);
  }

  async repayLoan(token: string, loanId: string, input: { amount?: unknown; idempotencyKey?: unknown }) {
    const actor = await this.actor(token);
    if (actor.role === "STAFF" && actor.stationType !== StationType.BANK || actor.role === "ORGANIZER") throw new ForbiddenException("Погашение доступно банку и команде-заёмщику");
    const { amount, idempotencyKey } = input ?? {};
    if (typeof loanId !== "string" || !Number.isInteger(amount) || (amount as number) <= 0 || typeof idempotencyKey !== "string" || !/^[A-Za-z0-9_-]{8,128}$/.test(idempotencyKey)) throw new BadRequestException("Проверьте сумму погашения");
    let changed = false;
    await this.db.$transaction(async (tx) => {
      await this.lockSession(tx, actor.sessionId);
      const loan = await tx.loan.findFirst({ where: { id: loanId, sessionId: actor.sessionId } });
      if (!loan) throw new NotFoundException("Кредит не найден");
      if (actor.role === "PLAYER") {
        const participant = await tx.participant.findUniqueOrThrow({ where: { id: actor.id } });
        if (participant.disqualifiedAt || participant.teamId !== loan.teamId) throw new ForbiddenException("Погасить кредит может только команда-заёмщик");
      }
      const previous = await tx.loanPayment.findUnique({ where: { loanId_idempotencyKey: { loanId, idempotencyKey } } });
      if (previous) {
        if (previous.amount !== amount) throw new ConflictException("Ключ операции уже использован");
        return;
      }
      const session = await tx.gameSession.findUniqueOrThrow({ where: { id: actor.sessionId } });
      if (session.status !== SessionStatus.ACTIVE || !session.startsAt || !quarterAt(session.startsAt, session.quarterDurationSec, session.totalQuarters, new Date(), session.negotiationAfterCycles)) throw new ConflictException("Погашение доступно только в игровом цикле");
      if (actor.role === "STAFF") {
        const staff = await tx.staffSession.findUniqueOrThrow({ where: { id: actor.id } });
        const station = await tx.stationReadiness.findUniqueOrThrow({ where: { sessionId_stationType: { sessionId: actor.sessionId, stationType: StationType.BANK } } });
        if (staff.revokedAt || !station.enabled) throw new ForbiddenException("Банк недоступен");
      }
      const payoff = loanPayoff(loan, session.currentQuarter);
      if ((amount as number) > payoff.due) throw new ConflictException("Сумма больше суммы досрочного погашения");
      const payment = applyLoanPayment(payoff, amount as number);
      if (actor.role === "PLAYER") {
        const team = await tx.team.findUniqueOrThrow({ where: { id: loan.teamId } });
        if (team.electronicBalance < (amount as number)) throw new ConflictException("Недостаточно средств на балансе команды");
        const balanceAfter = team.electronicBalance - (amount as number);
        await tx.team.update({ where: { id: team.id }, data: { electronicBalance: balanceAfter } });
        await tx.ledgerEntry.create({ data: { sessionId: actor.sessionId, teamId: team.id, operationType: "PLAYER_LOAN_REPAYMENT", amountSigned: -(amount as number), balanceAfter, idempotencyKey, actorId: actor.id } });
      }
      await tx.loan.update({ where: { id: loanId }, data: { remaining: payment.remaining, principalRemaining: payment.principalRemaining, accruedInterest: payment.accruedInterest, interestThroughQuarter: payoff.throughQuarter } });
      await tx.loanPayment.create({ data: { loanId, amount: amount as number, remainingAfter: payment.remaining, idempotencyKey, actorId: actor.id } });
      changed = true;
    });
    if (changed) await this.publish(actor.sessionId);
    return actor.role === "PLAYER" ? this.snapshot(token) : this.bankLoans(token);
  }

  async finish(token: string) {
    const actor = await this.requireRole(token, "ORGANIZER");
    await this.db.$transaction(async (tx) => {
      await this.lockSession(tx, actor.sessionId);
      const session = await tx.gameSession.findUniqueOrThrow({ where: { id: actor.sessionId } });
      if (session.status === SessionStatus.FINISHED) return;
      await cancelOpenEvents(tx, actor.sessionId);
      await this.recordScoreSnapshot(tx, actor.sessionId, session.currentQuarter, MatchSnapshotPhase.FINAL);
      await tx.gameSession.update({ where: { id: actor.sessionId }, data: { status: SessionStatus.FINISHED, pausedAt: null } });
    });
    await this.publish(actor.sessionId);
    return this.snapshot(token);
  }

  private async projectorCredential(displayToken: string) {
    if (displayToken.length < 32) throw new UnauthorizedException("Projector token is missing");
    const credential = await this.db.joinCredential.findFirst({ where: {
      purpose: CredentialPurpose.PUBLIC_DISPLAY, usesLimit: null, secretHash: this.tokenHash(displayToken), revokedAt: null,
    } });
    if (!credential) throw new UnauthorizedException("Invalid projector token");
    return credential.sessionId;
  }

  private async ensureProjectorAccess(sessionId: string) {
    const existing = await this.db.joinCredential.findMany({ where: { sessionId, purpose: CredentialPurpose.PUBLIC_DISPLAY, revokedAt: null } });
    const display = existing.find((item) => item.usesLimit === null);
    const code = existing.find((item) => item.usesLimit === 1);
    if (display && code) return { displayToken: this.decrypt(display.secretCipher), code: this.decrypt(code.secretCipher) };
    return this.db.$transaction(async (tx) => {
      await this.lockSession(tx, sessionId);
      await tx.projectorState.upsert({ where: { sessionId }, create: { sessionId }, update: {} });
      const current = await tx.joinCredential.findMany({ where: { sessionId, purpose: CredentialPurpose.PUBLIC_DISPLAY, revokedAt: null } });
      let currentDisplay = current.find((item) => item.usesLimit === null);
      let currentCode = current.find((item) => item.usesLimit === 1);
      if (!currentDisplay) {
        const value = this.token();
        currentDisplay = await tx.joinCredential.create({ data: {
          sessionId, purpose: CredentialPurpose.PUBLIC_DISPLAY,
          secretHash: this.tokenHash(value), secretCipher: this.encrypt(value),
        } });
      }
      if (!currentCode) {
        const value = this.staffCode();
        currentCode = await tx.joinCredential.create({ data: {
          sessionId, purpose: CredentialPurpose.PUBLIC_DISPLAY, usesLimit: 1,
          secretHash: this.codeHash(value), secretCipher: this.encrypt(value),
        } });
      }
      return { displayToken: this.decrypt(currentDisplay.secretCipher), code: this.decrypt(currentCode.secretCipher) };
    });
  }

  private async ensureOrganizerJoinCode(sessionId: string) {
    const existing = await this.db.joinCredential.findFirst({ where: { sessionId, purpose: CredentialPurpose.ORGANIZER_JOIN, revokedAt: null } });
    if (existing) return;
    await this.db.$transaction(async (tx) => {
      await this.lockSession(tx, sessionId);
      const current = await tx.joinCredential.findFirst({ where: { sessionId, purpose: CredentialPurpose.ORGANIZER_JOIN, revokedAt: null } });
      if (current) return;
      const code = this.code(10);
      await tx.joinCredential.create({ data: { sessionId, purpose: CredentialPurpose.ORGANIZER_JOIN, secretHash: this.codeHash(code), secretCipher: this.encrypt(code) } });
    });
  }

  async loginProjector(codeInput: unknown) {
    if (typeof codeInput !== "string") throw new BadRequestException("Enter the projector code");
    const code = codeInput.trim().toUpperCase();
    if (!/^[A-Z0-9]{6}$/.test(code)) throw new UnauthorizedException("Invalid projector code");
    const credential = await this.db.joinCredential.findFirst({ where: {
      purpose: CredentialPurpose.PUBLIC_DISPLAY, usesLimit: 1, secretHash: this.codeHash(code), revokedAt: null,
      session: { status: { in: [SessionStatus.WAITING, SessionStatus.ACTIVE, SessionStatus.PAUSED, SessionStatus.FINISHED] } },
    } });
    if (!credential) throw new UnauthorizedException("Invalid projector code");
    const access = await this.ensureProjectorAccess(credential.sessionId);
    return { token: access.displayToken, sessionId: credential.sessionId };
  }

  private async projectorSelection(sessionId: string) {
    const [state, session, teams, eventRuns] = await Promise.all([
      this.db.projectorState.findUnique({ where: { sessionId } }),
      this.db.gameSession.findUniqueOrThrow({ where: { id: sessionId }, select: { status: true, currentQuarter: true, totalQuarters: true, quarterDurationSec: true, negotiationAfterCycles: true, startsAt: true, pausedAt: true } }),
      this.db.team.findMany({ where: { sessionId }, orderBy: { createdAt: "asc" }, select: { id: true, name: true, color: true, participants: { where: { disqualifiedAt: null }, orderBy: { joinedAt: "asc" }, select: { displayName: true } } } }),
      this.db.gameEvent.findMany({ where: { sessionId }, orderBy: { startedAt: "desc" }, take: 6, include: { entries: true, permits: true } }),
    ]);
    const waiting = session.status === SessionStatus.WAITING;
    const joinCredential = waiting ? await this.db.joinCredential.findFirst({ where: { sessionId, purpose: CredentialPurpose.PLAYER_JOIN, revokedAt: null }, select: { secretCipher: true } }) : null;
    const screens = waiting ? [{ key: "lobby", label: "Ожидание матча" }] : [
      { key: "overview", label: "Отрасли" },
      { key: "sector:CITY", label: "Город" },
      { key: "sector:SERVICES", label: "Услуги" },
      { key: "sector:PRODUCTION", label: "Производство" },
      ...(session.status === SessionStatus.FINISHED ? [{ key: "results", label: "Итоги матча" }] : []),
      ...teams.map((item) => ({ key: `team:${item.id}`, label: item.name })),
    ];
    const selected = waiting ? "lobby" : screens.some((item) => item.key === state?.screen) ? state!.screen : "overview";
    const automatic = !waiting && (state?.automatic ?? false);
    const elapsed = automatic && state ? Math.max(0, (session.pausedAt?.getTime() ?? Date.now()) - state.changedAt.getTime()) : 0;
    const steps = Math.floor(elapsed / 15000);
    const index = (screens.findIndex((item) => item.key === selected) + steps) % screens.length;
    const now = Date.now();
    const announcements = eventRuns.flatMap((event) => {
      const items: { event: typeof event; phase: "start" | "tie" | "result"; at: number }[] = [{ event, phase: "start", at: event.startedAt.getTime() }];
      if (event.status === "TIE" && event.tieEndsAt) items.push({ event, phase: "tie", at: event.tieEndsAt.getTime() - 60_000 });
      if (event.settledAt) items.push({ event, phase: "result", at: event.settledAt.getTime() });
      return items;
    }).sort((a, b) => Math.floor(a.at / 1000) === Math.floor(b.at / 1000)
      ? Number(a.phase === "result") - Number(b.phase === "result") || b.event.cycle - a.event.cycle
      : a.at - b.at);
    let announcementEnd = 0;
    const currentAnnouncement = session.status === SessionStatus.ACTIVE ? announcements.find((item) => {
      const starts = Math.max(item.at, announcementEnd);
      announcementEnd = starts + 12_000;
      return now >= starts && now < announcementEnd;
    }) : undefined;
    const event = currentAnnouncement?.event;
    const winnerTeamId = event?.permits[0]?.teamId;
    const spotlight = event ? { key: `${event.id}:${currentAnnouncement.phase}`, phase: currentAnnouncement.phase, code: event.code, cycle: event.cycle, status: event.status, targetAmount: event.targetAmount,
      totalAmount: event.code === "PERMIT_AUCTION" && event.status !== "DONE" ? 0 : event.entries.reduce((sum, entry) => sum + entry.amount, 0),
      participants: event.entries.length, winnerTeamName: winnerTeamId ? teams.find((team) => team.id === winnerTeamId)?.name ?? null : null } : null;
    return {
      sessionId,
      screen: automatic ? screens[index].key : selected,
      automatic,
      nextSwitchAt: automatic && state ? state.changedAt.getTime() + (steps + 1) * 15000 : null,
      playerJoinCode: joinCredential ? this.decrypt(joinCredential.secretCipher) : null,
      joinOrigin: this.playerJoinOrigin(),
      lobbyTeams: waiting ? teams.map((team) => ({ id: team.id, name: team.name, color: team.color, members: team.participants.map((person) => person.displayName || "Игрок") })) : [],
      screens, spotlight, status: session.status, currentQuarter: session.currentQuarter, totalQuarters: session.totalQuarters,
      quarterDurationSec: session.quarterDurationSec, negotiationAfterCycles: session.negotiationAfterCycles, startsAt: session.startsAt?.toISOString() ?? null, pausedAt: session.pausedAt?.toISOString() ?? null,
      serverTime: Date.now(),
    };
  }

  async projectorAdmin(token: string) {
    const actor = await this.requireRole(token, "ORGANIZER");
    const { displayToken } = await this.ensureProjectorAccess(actor.sessionId);
    return { ...await this.projectorSelection(actor.sessionId), displayToken };
  }

  async projectorAdminState(token: string) {
    const actor = await this.requireRole(token, "ORGANIZER");
    return this.projectorSelection(actor.sessionId);
  }

  async setProjector(token: string, input: { screen?: unknown; automatic?: unknown }) {
    const actor = await this.requireRole(token, "ORGANIZER");
    if (input.screen === undefined && input.automatic === undefined) throw new BadRequestException("Nothing to update");
    if (input.automatic !== undefined && typeof input.automatic !== "boolean") throw new BadRequestException("Invalid automatic setting");
    if (input.screen !== undefined) {
      if (typeof input.screen !== "string") throw new BadRequestException("Invalid screen");
      const selection = await this.projectorSelection(actor.sessionId);
      if (!selection.screens.some((item) => item.key === input.screen)) throw new BadRequestException("Screen is not available");
    }
    const currentScreen = input.automatic === false && input.screen === undefined
      ? (await this.projectorSelection(actor.sessionId)).screen : undefined;
    await this.db.projectorState.upsert({
      where: { sessionId: actor.sessionId },
      create: { sessionId: actor.sessionId, screen: typeof input.screen === "string" ? input.screen : currentScreen ?? "overview", automatic: input.automatic === true },
      update: { ...(typeof input.screen === "string" || currentScreen ? { screen: input.screen as string ?? currentScreen } : {}), ...(typeof input.automatic === "boolean" ? { automatic: input.automatic } : {}), changedAt: new Date() },
    });
    return this.projectorSelection(actor.sessionId);
  }

  async projectorState(displayToken: string) {
    return this.projectorSelection(await this.projectorCredential(displayToken));
  }

  async projectorData(displayToken: string) {
    const sessionId = await this.projectorCredential(displayToken);
    const [session, objectTypes, teams, runs, patents, scores, supplies] = await Promise.all([
      this.db.gameSession.findUniqueOrThrow({ where: { id: sessionId }, select: { currentQuarter: true, status: true } }),
      this.db.objectType.findMany({ where: { active: true }, select: { code: true, category: true } }),
      this.db.team.findMany({
        where: { sessionId }, orderBy: { createdAt: "asc" },
        include: { ownedObjects: { include: { objectType: true } } },
      }),
      this.db.quarterRun.findMany({ where: { sessionId, status: "COMMITTED" }, orderBy: { quarterNumber: "desc" }, take: 5, include: { ledgerEntries: { where: { operationType: "BUILDING_INCOME" } } } }),
      this.db.patent.findMany({ where: { sessionId } }),
      this.db.matchScoreSnapshot.findMany({ where: { sessionId, phase: MatchSnapshotPhase.FINAL }, orderBy: [{ rank: "asc" }, { teamName: "asc" }], select: { teamId: true, teamName: true, rank: true, score: true, buildingPoints: true, debt: true, unpaidFines: true, isWinner: true } }),
      this.db.supplyAgreement.findMany({ where: { sessionId, startsQuarter: { not: null } } }),
    ]);
    const sectors = [{ code: "CITY", label: "Город", category: "Город" }, { code: "SERVICES", label: "Услуги", category: "Услуги" }, { code: "PRODUCTION", label: "Производство", category: "Производство" }];
    const incomeByTeam = calculateCycleIncome(teams.flatMap((team) => team.ownedObjects.map((asset) => ({ id: asset.id, teamId: team.id, code: asset.objectType.code, quantity: asset.quantity, firstProductionQuarter: asset.firstProductionQuarter, netIncome: asset.objectType.incomePerCycle, listedIncome: Number((asset.objectType.productionRules as { listedIncome?: number }).listedIncome ?? asset.objectType.incomePerCycle) }))), patents.map((item) => ({ ownedObjectId: item.ownedObjectId, registeredQuarter: item.registeredQuarter, duration: item.duration, coefficientBasisPoints: item.coefficientBasisPoints })), session.currentQuarter, supplies.filter((item): item is typeof item & { startsQuarter: number } => item.startsQuarter !== null).map((item) => ({ sourceAssetId: item.sourceAssetId, targetAssetId: item.targetAssetId, targetUnitIndex: item.targetUnitIndex, startsQuarter: item.startsQuarter, endsQuarter: item.endsQuarter, duration: item.duration })));
    return {
      status: session.status, quarter: session.currentQuarter,
      results: scores,
      sectors: sectors.map((sector) => ({ code: sector.code, label: sector.label, objectCodes: objectTypes.filter((item) => item.category === sector.category).map((item) => item.code) })),
      teams: teams.map((team) => {
        const production: Record<string, number> = {};
        const buildings: Record<string, number> = {};
        for (const asset of team.ownedObjects) {
          buildings[asset.objectType.code] = (buildings[asset.objectType.code] ?? 0) + asset.quantity;
          if (asset.firstProductionQuarter > session.currentQuarter || session.status === SessionStatus.WAITING) continue;
          const code = sectors.find((item) => item.category === asset.objectType.category)?.code ?? "CITY";
          production[code] = (production[code] ?? 0) + asset.quantity * asset.objectType.incomePerCycle;
        }
        const totalIncome = incomeByTeam.get(team.id) ?? 0;
        production.SERVICES = (production.SERVICES ?? 0) + totalIncome - Object.values(production).reduce((sum, amount) => sum + amount, 0);
        return { id: team.id, name: team.name, color: team.color, avatar: team.avatar, production, buildings, assetsCount: team.ownedObjects.reduce((sum, asset) => sum + asset.quantity, 0) };
      }),
      history: runs.reverse().map((run) => ({ quarter: run.quarterNumber, teams: Object.fromEntries(teams.map((team) => [team.id, run.ledgerEntries.filter((line) => line.teamId === team.id).reduce((sum, line) => sum + line.amountSigned, 0)])) })),
    };
  }

  async connect(socket: Socket) {
    const token = typeof socket.handshake.auth.token === "string" ? socket.handshake.auth.token : "";
    const actor = await this.actor(token);
    socket.data.actor = actor;
    socket.data.token = token;
    if (actor.role !== "PLAYER") {
      socket.data.adminPresence = await this.db.$transaction(async (tx) => {
        await this.lockSession(tx, actor.sessionId);
        const session = await tx.gameSession.findUniqueOrThrow({ where: { id: actor.sessionId }, select: { status: true } });
        if (!openSessionStatuses.includes(session.status)) return false;
        await tx.adminPresence.create({ data: { socketId: socket.id, sessionId: actor.sessionId, actorId: actor.id, role: actor.role } });
        await tx.gameSession.update({ where: { id: actor.sessionId }, data: { lastAdminSeenAt: new Date() } });
        return true;
      });
    }
    socket.data.platformOnly = socket.handshake.auth.screen === "platform" && actor.role !== "STAFF";
    socket.join(actor.sessionId);
    if (actor.role === "STAFF") await this.updateReadiness(actor, true);
    if (socket.data.platformOnly) socket.emit("platform:ready");
    else socket.emit("lobby:snapshot", await this.snapshot(token));
    socket.on("skyline:ping", (ack?: (response: { ok: boolean; serverTime: number }) => void) => ack?.({ ok: true, serverTime: Date.now() }));
    socket.on("disconnect", () => { void this.disconnect(actor, socket.id).catch((error) => console.error("Admin disconnect failed", error)); });
    if (!socket.connected) await this.disconnect(actor, socket.id);
  }

  private async disconnect(actor: Actor, socketId: string) {
    if (actor.role !== "PLAYER") {
      await this.db.$transaction(async (tx) => {
        await this.lockSession(tx, actor.sessionId);
        await tx.adminPresence.deleteMany({ where: { socketId } });
        await tx.gameSession.updateMany({ where: { id: actor.sessionId, status: { in: openSessionStatuses } }, data: { lastAdminSeenAt: new Date() } });
      });
    }
    if (actor.role !== "STAFF") return;
    const stillOnline = [...(this.io?.sockets.sockets.values() ?? [])].some((socket) => socket.id !== socketId && socket.connected && socket.data.actor?.id === actor.id);
    if (!stillOnline) await this.updateReadiness(actor, false);
  }

  private async updateReadiness(actor: Actor, ready: boolean) {
    if (!actor.stationType) return;
    await this.db.stationReadiness.updateMany({ where: { sessionId: actor.sessionId, stationType: actor.stationType, enabled: true }, data: { ready, lastSeenAt: new Date() } });
    await this.publish(actor.sessionId);
  }

  private async syncAdminPresence() {
    if (this.presenceSyncing) return;
    this.presenceSyncing = true;
    try {
      const now = new Date();
      const sockets = [...(this.io?.sockets.sockets.values() ?? [])].filter((socket) => socket.connected && socket.data.adminPresence === true);
      if (sockets.length) {
        await this.db.adminPresence.updateMany({ where: { socketId: { in: sockets.map((socket) => socket.id) } }, data: { lastSeenAt: now } });
        await this.db.gameSession.updateMany({ where: { id: { in: [...new Set(sockets.map((socket) => (socket.data.actor as Actor).sessionId))] }, status: { in: openSessionStatuses } }, data: { lastAdminSeenAt: now } });
      }
      const cutoff = new Date(now.getTime() - adminPresenceStaleMs);
      await this.db.adminPresence.deleteMany({ where: { lastSeenAt: { lt: cutoff } } });
    } finally {
      this.presenceSyncing = false;
    }
  }

  private async settleSupplyPayments(tx: Prisma.TransactionClient, sessionId: string, quarter: number) {
    const agreements = await tx.supplyAgreement.findMany({ where: { sessionId, startsQuarter: { lte: quarter }, pricePerCycle: { gt: 0 } } });
    let paid = false;
    for (const item of agreements) {
      if (item.startsQuarter === null || quarter >= item.startsQuarter + item.duration || item.endsQuarter !== null && quarter >= item.endsQuarter || item.supplierTeamId === item.recipientTeamId) continue;
      const key = `${item.id}:${quarter}`;
      const existing = await tx.ledgerEntry.count({ where: { sessionId, operationType: "SUPPLY_PAYMENT", idempotencyKey: { in: [`${key}:out`, `${key}:in`] } } });
      if (existing === 2) continue;
      if (existing) throw new Error("Incomplete supply payment ledger");
      for (const [teamId, amount, suffix] of [[item.recipientTeamId, -item.pricePerCycle, "out"], [item.supplierTeamId, item.pricePerCycle, "in"]] as const) {
        const team = await tx.team.findUniqueOrThrow({ where: { id: teamId } });
        const balanceAfter = team.electronicBalance + amount;
        if (!Number.isSafeInteger(balanceAfter) || balanceAfter < -2_147_483_648 || balanceAfter > 2_147_483_647) throw new ConflictException("Баланс превышает допустимый диапазон");
        await tx.team.update({ where: { id: teamId }, data: { electronicBalance: balanceAfter } });
        await tx.ledgerEntry.create({ data: { sessionId, teamId, operationType: "SUPPLY_PAYMENT", amountSigned: amount, balanceAfter, idempotencyKey: `${key}:${suffix}` } });
      }
      paid = true;
    }
    return paid;
  }

  private async advanceDueSessions() {
    if (this.clockSyncing) return;
    this.clockSyncing = true;
    try {
      const active = await this.db.gameSession.findMany({ where: { status: SessionStatus.ACTIVE, startsAt: { not: null } }, select: { id: true } });
      for (const session of active) {
        const changed = await this.db.$transaction(async (tx) => {
          await this.lockSession(tx, session.id);
          const current = await tx.gameSession.findUniqueOrThrow({ where: { id: session.id } });
          if (current.status !== SessionStatus.ACTIVE || !current.startsAt) return false;
          const at = new Date();
          const due = completedQuarters(current.startsAt, current.quarterDurationSec, current.totalQuarters, at, current.negotiationAfterCycles);
          const phase = matchPhaseAt(current.startsAt, current.quarterDurationSec, current.totalQuarters, at, current.negotiationAfterCycles);
          const schedule = plannedEvents(current.scheduledEvents);
          let produced = false;
          let paid = false;
          let eventChanged = await resolveDueAuctionTies(tx, current.id, at);
          for (let quarter = 1; quarter <= due; quarter++) {
            const scheduled = schedule.find((event) => event.cycle === quarter);
            if (scheduled) eventChanged = await startScheduledEvent(tx, current.id, scheduled) || eventChanged;
            paid = await this.settleSupplyPayments(tx, current.id, quarter) || paid;
            if (!await settleQuarter(tx, current.id, quarter, current.configVersion)) continue;
            produced = true;
            eventChanged = await settleScheduledEvent(tx, current.id, quarter) || eventChanged;
            await this.recordScoreSnapshot(tx, current.id, quarter, MatchSnapshotPhase.QUARTER);
            if (quarter < current.totalQuarters) await tx.quarterRun.upsert({ where: { sessionId_quarterNumber: { sessionId: current.id, quarterNumber: quarter + 1 } }, create: { sessionId: current.id, quarterNumber: quarter + 1, status: "STARTED", ruleVersion: current.configVersion }, update: {} });
          }
          const startedQuarter = phase?.quarter ?? due;
          for (let quarter = Math.max(1, current.currentQuarter); quarter <= startedQuarter; quarter++) {
            await payInvestors(tx, current.id, quarter);
          }
          if (phase?.kind === "CYCLE") {
            const scheduled = schedule.find((event) => event.cycle === phase.quarter);
            if (scheduled) eventChanged = await startScheduledEvent(tx, current.id, scheduled) || eventChanged;
            paid = await this.settleSupplyPayments(tx, current.id, phase.quarter) || paid;
          }
          const nextQuarter = Math.min(current.totalQuarters, Math.max(1, due + 1));
          const finished = sessionExpired(current.startsAt, current.quarterDurationSec, current.totalQuarters, at, current.negotiationAfterCycles);
          if (!produced && !paid && !eventChanged && !finished && nextQuarter === current.currentQuarter) return false;
          if (finished) await this.recordScoreSnapshot(tx, current.id, nextQuarter, MatchSnapshotPhase.FINAL);
          await tx.gameSession.update({ where: { id: current.id }, data: { currentQuarter: nextQuarter, ...(finished ? { status: SessionStatus.FINISHED } : {}) } });
          return true;
        });
        if (changed) await this.publish(session.id);
      }
    } finally { this.clockSyncing = false; }
  }

  private async publish(sessionId: string, started = false) {
    if (!this.io) return;
    await this.db.gameSession.update({ where: { id: sessionId }, data: { eventSequence: { increment: 1 } } });
    for (const socket of this.io.sockets.sockets.values()) {
      if (socket.data.actor?.sessionId !== sessionId) continue;
      try {
        if (socket.data.platformOnly) { socket.emit("platform:changed"); continue; }
        const state = await this.snapshot(socket.data.token);
        socket.emit("lobby:snapshot", state);
        if (started) socket.emit("match:started", state);
      } catch { socket.disconnect(true); }
    }
  }
}
