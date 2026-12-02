import { resetGame, resetPhrase } from "./reset-game.js";
import { delegatedActor } from "./delegation.js";
import { activeEstatePatents, patentsForEstate, reverseEstateTransfer, estateIncome, tradeEstate, wearRate } from "./estate.js";
import { accountDirectory, ownAccount, transferFunds } from "./account-transfers.js";
import { matchPhaseAt } from "./quarter-timing.js";
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomUUID, scrypt, timingSafeEqual, randomInt } from "node:crypto";
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, UnauthorizedException } from "@nestjs/common";
import { Prisma, PrismaClient, ServiceRole } from "@prisma/client";
import { investmentReturn, isValidServiceCode, loanTotalDue, normalizeDecision } from "./platform-math.js";

const uuid = /^[0-9a-f-]{36}$/i;

export type PlatformActor =
  | { role: "ORGANIZER"; sessionId: string; id: string }
  | { role: "SERVICE"; sessionId: string; id: string; serviceRole: ServiceRole; slot: number }
  | { role: "PLAYER"; sessionId: string; id: string; teamId: string | null };

type Json = Record<string, unknown>;

@Injectable()
export class PlatformService {
  readonly db = new PrismaClient();

  private readonly encryptionKey = createHash("sha256").update(this.env("SESSION_SECRET")).digest();
  private readonly codePepper = this.env("PLAYER_JOIN_CODE_PEPPER");

  private env(name: string) {
    const value = process.env[name];
    if (!value) throw new Error(`${name} must be configured`);
    return value;
  }

  private tokenHash(value: string) {
    return createHash("sha256").update(value).digest("hex");
  }

  codeHash(value: string) {
    return createHmac("sha256", this.codePepper).update(value).digest("hex");
  }

  private token() {
    return randomBytes(32).toString("base64url");
  }

  private alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

  serviceCode(length = 6) {
    return Array.from({ length }, () => this.alphabet[randomInt(this.alphabet.length)]).join("");
  }

  // ---------- auth ----------

  private readonly loginAttempts = new Map<string, { count: number; until: number }>();

  async loginAccount(input: Json, address: string) {
    const login = this.text(input.login, "логин", 80).toUpperCase();
    const password = input.password;
    if (typeof password !== "string" || password.length > 200) throw new UnauthorizedException("Неверный логин или пароль");
    const now = Date.now();
    const attemptKey = address + ":" + login;
    const attempts = this.loginAttempts.get(attemptKey);
    if (!attempts || attempts.until <= now) {
      for (const [key, bucket] of this.loginAttempts) if (bucket.until <= now) this.loginAttempts.delete(key);
      this.loginAttempts.set(attemptKey, { count: 1, until: now + 60_000 });
    } else if (++attempts.count > 12) throw new UnauthorizedException("Повторите вход через минуту");
    const account = await this.db.platformLogin.findFirst({
      where: { login, session: { status: { in: ["WAITING", "ACTIVE", "PAUSED"] } } },
      include: { credential: true, participant: { select: { disqualifiedAt: true } } },
    });
    const [salt, digest] = (account?.passwordHash ?? "00000000000000000000000000000000." + "0".repeat(128)).split(".");
    const actual = await new Promise<Buffer>((resolve, reject) => scrypt(password, salt, 64, (err, key) => err ? reject(err) : resolve(key)));
    if (!timingSafeEqual(actual, Buffer.from(digest, "hex")) || !account || account.participant?.disqualifiedAt) throw new UnauthorizedException("Неверный логин или пароль");
    const token = this.token();
    const sessionTokenHash = this.tokenHash(token);
    const sessionId = account.sessionId;
    if (account.participantId) {
      await this.db.participant.update({ where: { id: account.participantId }, data: { sessionTokenHash } });
      return { role: "PLAYER", sessionId, token };
    }
    const credential = account.credential;
    if (!credential?.serviceRole || credential.revokedAt) throw new UnauthorizedException("Служебный аккаунт недоступен");
    const identity = { gameSessionId: sessionId, serviceRole: credential.serviceRole, slot: credential.slot };
    await this.db.serviceSession.upsert({
      where: { gameSessionId_serviceRole_slot: identity },
      create: { ...identity, credentialId: credential.id, sessionTokenHash },
      update: { credentialId: credential.id, sessionTokenHash, revokedAt: null, joinedAt: new Date() },
    });
    return { role: "SERVICE", serviceRole: credential.serviceRole, sessionId, token };
  }

  async loginService(codeInput: unknown) {
    if (typeof codeInput !== "string") throw new BadRequestException("Введите код службы");
    if (!isValidServiceCode(codeInput)) throw new UnauthorizedException("Неверный код службы");
    const code = codeInput.trim().toUpperCase();
    const credential = await this.db.joinCredential.findFirst({
      where: { purpose: "SERVICE_LOGIN", secretHash: this.codeHash(code), revokedAt: null, session: { status: { in: ["WAITING", "ACTIVE", "PAUSED"] } } },
    });
    if (!credential?.serviceRole) throw new UnauthorizedException("Неверный код службы");
    const token = this.token();
    await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM game_sessions WHERE id = ${credential.sessionId}::uuid FOR UPDATE`;
      const used = await tx.joinCredential.updateMany({ where: { id: credential.id, usedCount: 0, revokedAt: null }, data: { usedCount: 1 } });
      if (!used.count) throw new ConflictException("Код уже использован. Попросите организатора перевыпустить его");
      await tx.serviceSession.upsert({
        where: { gameSessionId_serviceRole_slot: { slot: credential.slot, gameSessionId: credential.sessionId, serviceRole: credential.serviceRole! } },
        create: { slot: credential.slot, gameSessionId: credential.sessionId, serviceRole: credential.serviceRole!, credentialId: credential.id, sessionTokenHash: this.tokenHash(token) },
        update: { credentialId: credential.id, sessionTokenHash: this.tokenHash(token), joinedAt: new Date(), revokedAt: null },
      });
    });
    return { token, sessionId: credential.sessionId, role: "SERVICE", serviceRole: credential.serviceRole };
  }

  async actor(token: string): Promise<PlatformActor> {
    if (!token || token.length < 32) throw new UnauthorizedException("Токен отсутствует");
    const hash = this.tokenHash(token);
    const player = await this.db.participant.findUnique({ where: { sessionTokenHash: hash }, select: { sessionId: true, id: true, teamId: true, disqualifiedAt: true } });
    if (player?.disqualifiedAt) throw new ForbiddenException("Участник дисквалифицирован");
    if (player) return { role: "PLAYER", sessionId: player.sessionId, id: player.id, teamId: player.teamId };
    const [organizer, organizerSession, service] = await Promise.all([
      this.db.gameSession.findUnique({ where: { organizerTokenHash: hash }, select: { id: true } }),
      this.db.organizerSession.findUnique({ where: { sessionTokenHash: hash }, select: { gameSessionId: true, revokedAt: true } }),
      this.db.serviceSession.findUnique({ where: { sessionTokenHash: hash }, select: { gameSessionId: true, id: true, serviceRole: true, slot: true, revokedAt: true } }),
    ]);
    if (organizer) return { role: "ORGANIZER", sessionId: organizer.id, id: organizer.id };
    if (organizerSession && !organizerSession.revokedAt) return { role: "ORGANIZER", sessionId: organizerSession.gameSessionId, id: "organizer" };
    if (service && !service.revokedAt) return { role: "SERVICE", sessionId: service.gameSessionId, id: service.id, serviceRole: service.serviceRole, slot: service.slot };
    const delegated = await delegatedActor(this.db, hash);
    if (delegated) return delegated;
    throw new UnauthorizedException("Сессия устройства не найдена");
  }

  private async require(token: string, roles: PlatformActor["role"][], serviceRoles?: ServiceRole[]) {
    const actor = await this.actor(token);
    if (!roles.includes(actor.role)) throw new ForbiddenException("Недостаточно прав");
    if (actor.role === "SERVICE" && serviceRoles && !serviceRoles.includes(actor.serviceRole)) throw new ForbiddenException("Недостаточно прав для этой службы");
    return actor;
  }

  private async team(actor: PlatformActor, teamId?: string) {
    const id = teamId ?? (actor.role === "PLAYER" ? actor.teamId : null);
    if (!id) throw new BadRequestException("Не указана команда");
    const team = await this.db.team.findFirst({ where: { id, sessionId: actor.sessionId } });
    if (!team) throw new NotFoundException("Команда не найдена");
    return team;
  }

  // ---------- money ----------

  private async move(tx: Prisma.TransactionClient, sessionId: string, teamId: string, amount: number, type: string, key: string, actorId?: string) {
    if (!amount) return;
    const existing = await tx.ledgerEntry.findUnique({ where: { sessionId_operationType_idempotencyKey: { sessionId, operationType: type, idempotencyKey: key } } });
    if (existing) return;
    const team = await tx.team.findUniqueOrThrow({ where: { id: teamId } });
    const balanceAfter = team.electronicBalance + amount;
    if (!Number.isSafeInteger(balanceAfter) || balanceAfter < 0 || balanceAfter > 2_147_483_647) throw new ConflictException("Операция выходит за допустимый диапазон баланса");
    await tx.team.update({ where: { id: teamId }, data: { electronicBalance: balanceAfter } });
    await tx.ledgerEntry.create({ data: { sessionId, teamId, operationType: type, amountSigned: amount, balanceAfter, idempotencyKey: key, actorId } });
  }

  private async lockSession(tx: Prisma.TransactionClient, sessionId: string) {
    await tx.$queryRaw`SELECT id FROM game_sessions WHERE id = ${sessionId}::uuid FOR UPDATE`;
  }
  private session(actor: PlatformActor) {
    return this.db.gameSession.findUniqueOrThrow({ where: { id: actor.sessionId } });
  }

  private async ensureOpen(actor: PlatformActor) {
    const session = await this.session(actor);
    if (session.status === "FINISHED") throw new ConflictException("Сессия завершена");
    return session;
  }

  private id(value: unknown, label = "идентификатор") {
    if (typeof value !== "string" || !uuid.test(value)) throw new BadRequestException(`Некорректный ${label}`);
    return value;
  }

  private money(value: unknown, label = "сумма", { min = 1, max = 1_000_000_000 } = {}) {
    if (!Number.isInteger(value) || (value as number) < min || (value as number) > max) throw new BadRequestException(`Некорректная ${label}`);
    return value as number;
  }

  private text(value: unknown, label = "текст", max = 200) {
    if (typeof value !== "string") throw new BadRequestException(`Введите ${label}`);
    const trimmed = value.trim();
    if (!trimmed || trimmed.length > max) throw new BadRequestException(`Введите ${label}`);
    return trimmed;
  }

  private optionalText(value: unknown, max = 500) {
    if (value === undefined || value === null) return "";
    if (typeof value !== "string") throw new BadRequestException("Некорректный текст");
    return value.trim().slice(0, max);
  }

  private async notify(sessionId: string, title: string, body: string, teamId?: string | null, audience = "ALL") {
    await this.db.notification.create({ data: { sessionId, title, body, teamId: teamId ?? null, audience } });
  }

  private async publish(sessionId: string, change?: "funds" | "publication") {
    if (!change) for (const suffix of ["all", "1", "2"]) this.pendingMaps.delete(sessionId + ":" + suffix);
    const io = (globalThis as { __skylineIo?: { sockets: { sockets: Map<string, { data: { actor?: { sessionId?: string }; token?: string; platformOnly?: boolean }; emit: (event: string, payload: unknown) => void }> } } }).__skylineIo;
    if (!io) return;
    await this.db.gameSession.update({ where: { id: sessionId }, data: { eventSequence: { increment: 1 } } });
    const lobby = (globalThis as { __skylineLobby?: { snapshot: (token: string) => Promise<unknown> } }).__skylineLobby;
    for (const socket of io.sockets.sockets.values()) {
      if (socket.data.actor?.sessionId !== sessionId) continue;
      try {
        if (socket.data.platformOnly) { socket.emit("platform:changed", { change }); continue; }
        if (lobby && socket.data.token) socket.emit("lobby:snapshot", await lobby.snapshot(socket.data.token));
      } catch { /* keep other sockets alive */ }
    }
  }

  // ================= ФАЗА 1: БАНК =================

  async bankOverview(token: string) {
    const actor = await this.require(token, ["SERVICE", "ORGANIZER"], ["BANK_ADMIN", "SUPERADMIN"]);
    const [applications, loans, transfers, prices] = await Promise.all([
      this.db.bankLoanApplication.findMany({ where: { sessionId: actor.sessionId }, orderBy: { createdAt: "desc" }, take: 100 }),
      this.db.loan.findMany({ where: { sessionId: actor.sessionId }, orderBy: { createdAt: "desc" }, take: 100 }),
      this.db.moneyTransfer.findMany({ where: { sessionId: actor.sessionId }, orderBy: { createdAt: "desc" }, take: 100 }),
      this.db.serviceSetting.findUnique({ where: { sessionId_key: { sessionId: actor.sessionId, key: "bank" } } }),
    ]);
    const teams = await this.db.team.findMany({ where: { sessionId: actor.sessionId }, select: { id: true, name: true, electronicBalance: true } });
    const byTeam = new Map(teams.map((team) => [team.id, team]));
    return {
      applications: applications.map((item) => ({ ...item, teamName: byTeam.get(item.teamId)?.name ?? "—", createdAt: item.createdAt.toISOString(), decidedAt: item.decidedAt?.toISOString() ?? null })),
      loans: loans.map((item) => ({ ...item, teamName: byTeam.get(item.teamId)?.name ?? "—", createdAt: item.createdAt.toISOString() })),
      transfers: transfers.map((item) => ({ ...item, fromName: byTeam.get(item.fromTeamId)?.name ?? "—", toName: byTeam.get(item.toTeamId)?.name ?? "—", createdAt: item.createdAt.toISOString(), reversedAt: item.reversedAt?.toISOString() ?? null })),
      settings: (prices?.value as Json | undefined) ?? { rateBasisPoints: 1000, terms: [1, 2, 3, 4, 5] },
      teams,
    };
  }

  async bankApply(token: string, input: Json) {
    const actor = await this.require(token, ["PLAYER"]);
    await this.ensureOpen(actor);
    const team = await this.team(actor);
    const principal = this.money(input.principal, "сумма кредита", { min: 1000, max: 10_000_000 });
    const quarters = this.money(input.quarters, "срок", { min: 1, max: 20 });
    const purpose = this.optionalText(input.purpose, 300);
    const key = this.id(input.idempotencyKey, "ключ операции");
    const existing = await this.db.bankLoanApplication.findUnique({ where: { sessionId_idempotencyKey: { sessionId: actor.sessionId, idempotencyKey: key } } });
    if (existing) return { id: existing.id, status: existing.status };
    const pending = await this.db.bankLoanApplication.count({ where: { sessionId: actor.sessionId, teamId: team.id, status: "PENDING" } });
    if (pending >= 3) throw new ConflictException("У команды уже есть 3 заявки на рассмотрении");
    const settings = await this.db.serviceSetting.findUnique({ where: { sessionId_key: { sessionId: actor.sessionId, key: "bank" } } });
    const rateBasisPoints = Number((settings?.value as Json | undefined)?.rateBasisPoints ?? 1000);
    const application = await this.db.bankLoanApplication.create({ data: { sessionId: actor.sessionId, teamId: team.id, principal, quarters, rateBasisPoints, purpose, idempotencyKey: key } });
    await this.notify(actor.sessionId, "Новая заявка на кредит", `${team.name}: ${principal} ₽ на ${quarters} цикл(ов)`, null, "BANK");
    await this.publish(actor.sessionId);
    return { id: application.id, status: application.status };
  }

  async bankDecide(token: string, id: string, input: Json) {
    const actor = await this.require(token, ["SERVICE", "ORGANIZER"], ["BANK_ADMIN", "SUPERADMIN"]);
    const applicationId = this.id(id, "идентификатор заявки");
    const decision = normalizeDecision(input.decision, ["APPROVE", "REJECT"]);
    const note = this.optionalText(input.note, 300);
    const result = await this.db.$transaction(async (tx) => {
      await this.lockSession(tx, actor.sessionId);
      const application = await tx.bankLoanApplication.findFirst({ where: { id: applicationId, sessionId: actor.sessionId } });
      if (!application) throw new NotFoundException("Заявка не найдена");
      if (application.status !== "PENDING") throw new ConflictException("Заявка уже рассмотрена");
      const session = await tx.gameSession.findUniqueOrThrow({ where: { id: actor.sessionId } });
      if (decision === "REJECT") {
        await tx.bankLoanApplication.update({ where: { id: application.id }, data: { status: "REJECTED", decidedAt: new Date(), decidedBy: actor.id } });
        return { status: "REJECTED" };
      }
      const rate = input.rateBasisPoints === undefined ? application.rateBasisPoints : this.money(input.rateBasisPoints, "ставка", { min: 0, max: 10_000 });
      const quarters = input.quarters === undefined ? application.quarters : this.money(input.quarters, "срок", { min: 1, max: 20 });
      const principal = application.principal;
      const totalDue = loanTotalDue(principal, rate, quarters);
      const loan = await tx.loan.create({ data: {
        sessionId: actor.sessionId, teamId: application.teamId, principal, rateBasisPoints: rate, quarters, totalDue,
        remaining: totalDue, principalRemaining: principal, delivery: "BANK", issuedQuarter: Math.max(1, session.currentQuarter),
        idempotencyKey: `app:${application.id}`, actorId: actor.id,
      } });
      await this.move(tx, actor.sessionId, application.teamId, principal, "BANK_LOAN_DISBURSEMENT", `app:${application.id}`, actor.id);
      await tx.bankLoanApplication.update({ where: { id: application.id }, data: { status: "APPROVED", decidedAt: new Date(), decidedBy: actor.id, loanId: loan.id } });
      return { status: "APPROVED", loanId: loan.id, totalDue };
    });
    await this.notify(actor.sessionId, result.status === "APPROVED" ? "Кредит одобрен" : "Кредит отклонён", note || "Решение банка", null, "BANK");
    await this.publish(actor.sessionId);
    return result;
  }

  async bankSettings(token: string, input: Json) {
    const actor = await this.require(token, ["SERVICE", "ORGANIZER"], ["BANK_ADMIN", "SUPERADMIN"]);
    const rateBasisPoints = input.rateBasisPoints === undefined ? undefined : this.money(input.rateBasisPoints, "ставка", { min: 0, max: 10_000 });
    const terms = Array.isArray(input.terms) ? input.terms.filter((value): value is number => Number.isInteger(value) && (value as number) >= 1 && (value as number) <= 20) : undefined;
    const current = await this.db.serviceSetting.findUnique({ where: { sessionId_key: { sessionId: actor.sessionId, key: "bank" } } });
    const next = { ...((current?.value as Json | undefined) ?? { rateBasisPoints: 1000, terms: [1, 2, 3, 4, 5] }), ...(rateBasisPoints === undefined ? {} : { rateBasisPoints }), ...(terms ? { terms } : {}) };
    await this.db.serviceSetting.upsert({ where: { sessionId_key: { sessionId: actor.sessionId, key: "bank" } }, create: { sessionId: actor.sessionId, key: "bank", value: next }, update: { value: next } });
    return next;
  }

  async bankTransactions(token: string) {
    const actor = await this.require(token, ["SERVICE", "ORGANIZER"], ["BANK_ADMIN", "SUPERADMIN"]);
    const entries = await this.db.ledgerEntry.findMany({ where: { sessionId: actor.sessionId }, orderBy: { createdAt: "desc" }, take: 200 });
    const teams = await this.db.team.findMany({ where: { sessionId: actor.sessionId }, select: { id: true, name: true } });
    const byTeam = new Map(teams.map((team) => [team.id, team.name]));
    return entries.map((entry) => ({ id: entry.id, teamId: entry.teamId, teamName: byTeam.get(entry.teamId) ?? "—", operationType: entry.operationType, amountSigned: entry.amountSigned, balanceAfter: entry.balanceAfter, createdAt: entry.createdAt.toISOString() }));
  }

  async wallets(token: string, summary = false) {
    const actor = await this.actor(token);
    const own = ownAccount(actor);
    const admin = own === "service:SUPERADMIN";
    const history = await this.db.accountTransfer.findMany({
      where: { sessionId: actor.sessionId, ...(admin ? {} : { OR: [{ source: own }, { destination: own }] }) },
      include: { reversal: { select: { id: true } } }, orderBy: { createdAt: "desc" }, take: 200,
    });
    const accounts = await accountDirectory(this.db, actor.sessionId, summary ? new Set([own, ...history.flatMap(t => [t.source, t.destination])]) : undefined);
    return { own, admin, accounts: accounts.map(a => ({ id: a.id, name: a.name, ...(admin || a.id === own ? { balance: a.balance } : {}) })), history };
  }

  async sendFunds(token: string, input: Json) {
    const actor = await this.actor(token);
    const own = ownAccount(actor);
    const result = await this.db.$transaction(async tx => {
      await this.lockSession(tx, actor.sessionId);
      const session = await tx.gameSession.findUniqueOrThrow({ where: { id: actor.sessionId } });
      if (session.status === "FINISHED") throw new ConflictException("Игра завершена");
      return transferFunds(tx, {
        sessionId: actor.sessionId, source: own, destination: this.text(input.destination, "получатель", 80),
        amount: this.money(input.amount), comment: this.optionalText(input.comment, 300),
        actor: actor.role + ":" + actor.id, quarter: session.currentQuarter, operationKey: this.id(input.key, "ключ операции"),
      });
    });
    await this.publish(actor.sessionId, "funds");
    return result;
  }

  async cancelFunds(token: string, id: string, input: Json) {
    const actor = await this.require(token, ["SERVICE", "ORGANIZER"], ["SUPERADMIN"]);
    const comment = this.text(input.reason, "причина отмены", 300);
    const result = await this.db.$transaction(async tx => {
      await this.lockSession(tx, actor.sessionId);
      const original = await tx.accountTransfer.findFirst({ where: { id: this.id(id, "операция"), sessionId: actor.sessionId }, include: { reversal: true } });
      if (!original || original.reversal || original.reversalOf) throw new ConflictException("Операция недоступна для отмены");
      if (original.operationKey.startsWith("estate:")) await reverseEstateTransfer(tx, actor.sessionId, original.operationKey);
      if (original.operationKey.startsWith("offer:")) await tx.assignment.update({ where: { id: original.operationKey.slice(6) }, data: { status: "REVERSED" } });
      const session = await tx.gameSession.findUniqueOrThrow({ where: { id: actor.sessionId } });
      return transferFunds(tx, { sessionId: actor.sessionId, source: original.destination, destination: original.source, amount: original.amount,
        comment, actor: actor.role + ":" + actor.id, quarter: session.currentQuarter, operationKey: "reverse:" + id, reversalOf: id });
    });
    await this.publish(actor.sessionId);
    return result;
  }

  async transfer(token: string, input: Json) {
    const actor = await this.require(token, ["PLAYER", "SERVICE", "ORGANIZER"], ["BANK_ADMIN", "SUPERADMIN", "CAREER_ADMIN", "FINANCE"]);
    await this.ensureOpen(actor);
    const fromTeamId = actor.role === "PLAYER" ? this.team(actor).then((team) => team.id) : this.id(input.fromTeamId, "счёт списания");
    const from = await fromTeamId;
    const toTeamId = this.id(input.toTeamId, "счёт получателя");
    if (from === toTeamId) throw new BadRequestException("Нельзя перевести на тот же счёт");
    const amount = this.money(input.amount, "сумма перевода");
    const comment = this.optionalText(input.comment, 200);
    const key = this.id(input.idempotencyKey, "ключ операции");
    const transfer = await this.db.$transaction(async (tx) => {
      await tx.team.findFirstOrThrow({ where: { id: toTeamId, sessionId: actor.sessionId } });
      const existing = await tx.moneyTransfer.findUnique({ where: { sessionId_idempotencyKey: { sessionId: actor.sessionId, idempotencyKey: key } } });
      if (existing) return existing;
      await this.move(tx, actor.sessionId, from, -amount, "TRANSFER_OUT", `${key}:out`, actor.id);
      await this.move(tx, actor.sessionId, toTeamId, amount, "TRANSFER_IN", `${key}:in`, actor.id);
      return tx.moneyTransfer.create({ data: { sessionId: actor.sessionId, fromTeamId: from, toTeamId, amount, comment, actorId: actor.id, idempotencyKey: key } });
    });
    await this.publish(actor.sessionId);
    return { id: transfer.id, amount: transfer.amount };
  }

  async reverseTransfer(token: string, id: string) {
    const actor = await this.require(token, ["ORGANIZER", "SERVICE"], ["SUPERADMIN"]);
    const transferId = this.id(id, "идентификатор перевода");
    const result = await this.db.$transaction(async (tx) => {
      const transfer = await tx.moneyTransfer.findFirst({ where: { id: transferId, sessionId: actor.sessionId } });
      if (!transfer) throw new NotFoundException("Перевод не найден");
      if (transfer.reversedAt) throw new ConflictException("Перевод уже отменён");
      await this.move(tx, actor.sessionId, transfer.toTeamId, -transfer.amount, "TRANSFER_REVERSAL_OUT", `${transfer.id}:rev-out`, actor.id);
      await this.move(tx, actor.sessionId, transfer.fromTeamId, transfer.amount, "TRANSFER_REVERSAL_IN", `${transfer.id}:rev-in`, actor.id);
      await tx.moneyTransfer.update({ where: { id: transfer.id }, data: { reversedAt: new Date(), reversedBy: actor.id } });
      return { reversed: true };
    });
    await this.publish(actor.sessionId);
    return result;
  }

  // ================= ФАЗА 2: ПРОЕКТЫ И ГРАНТЫ =================

  private async offerCustomers(db: Prisma.TransactionClient, actor: PlatformActor) {
    if (actor.role !== "PLAYER" || !actor.teamId) return [];
    const memberships = await db.corporationMember.findMany({ where: { teamId: actor.teamId, role: "owner", corporation: { sessionId: actor.sessionId } }, select: { corporation: { select: { id: true, name: true } } } });
    return memberships.map(row => ({ id: "corp:" + row.corporation.id, name: row.corporation.name }));
  }

  async assignments(token: string, kind: string) {
    const actor = await this.actor(token);
    const customer = ownAccount(actor);
    const payers = kind === "OFFER" ? await this.offerCustomers(this.db, actor) : [];
    const customers = [customer, ...payers.map(payer => payer.id)];
    const projectAdmin = actor.role === "ORGANIZER" || actor.role === "SERVICE" && ["SUPERADMIN", "ADMINISTRATION_ADMIN"].includes(actor.serviceRole);
    if (!["PROJECT", "OFFER"].includes(kind)) throw new BadRequestException("Некорректный вид задания");
    const corporations = actor.role === "PLAYER" && actor.teamId
      ? (await this.db.corporationMember.findMany({ where: { teamId: actor.teamId }, select: { corporationId: true } })).map(item => item.corporationId) : [];
    const items = await this.db.assignment.findMany({ where: { sessionId: actor.sessionId, kind,
      ...(projectAdmin && kind === "PROJECT" ? {} : { OR: [{ customer: { in: customers } }, { participantId: actor.id.match(uuid) ? actor.id : undefined, ...(actor.role !== "PLAYER" ? { id: { in: [] } } : {}) }, { corporationId: { in: corporations } }] }),
    }, orderBy: { createdAt: "desc" } });
    const accounts = await accountDirectory(this.db, actor.sessionId);
    return { payers, canCreate: kind === "OFFER" || projectAdmin, targets: accounts.filter(a => a.id.startsWith(kind === "OFFER" ? "player:" : "corp:") && a.id !== customer).map(a => ({ id: a.id.split(":")[1], name: a.name })),
      items: items.map(item => ({ ...item, canWork: item.participantId === actor.id || corporations.includes(item.corporationId ?? ""),
        canReview: kind === "PROJECT" ? projectAdmin : customers.includes(item.customer) })) };
  }

  async createAssignment(token: string, input: Json) {
    const actor = await this.actor(token);
    const kind = input.kind;
    if (kind !== "PROJECT" && kind !== "OFFER") throw new BadRequestException("Выберите вид задания");
    if (kind === "PROJECT" && !(actor.role === "ORGANIZER" || actor.role === "SERVICE" && ["SUPERADMIN", "ADMINISTRATION_ADMIN"].includes(actor.serviceRole))) throw new ForbiddenException("Проект регистрирует Администрация");
    const target = this.id(input.target, "исполнитель");
    if (kind === "OFFER" && target === actor.id) throw new BadRequestException("Выберите другого исполнителя");
    if (!Array.isArray(input.steps) || !input.steps.length || input.steps.length > 50) throw new BadRequestException("Укажите от 1 до 50 этапов");
    const checklist = input.steps.map(step => ({ text: this.text(step, "этап", 300), done: false }));
    const data = { sessionId: actor.sessionId, kind, customer: ownAccount(actor), title: this.text(input.title, "название", 140),
      description: this.text(input.description, "описание", 2000), reward: this.money(input.reward, "награда", { min: kind === "OFFER" ? 1 : 0, max: 100_000_000 }),
      operationKey: this.id(input.key, "ключ"), checklist, status: kind === "OFFER" ? "OFFERED" : "ACTIVE" };
    await this.ensureOpen(actor);
    const item = await this.db.$transaction(async tx => {
      await this.lockSession(tx, actor.sessionId);
      const where = { id: target, sessionId: actor.sessionId };
      if (kind === "OFFER") await tx.participant.findFirstOrThrow({ where: { ...where, disqualifiedAt: null } });
      else await tx.corporation.findFirstOrThrow({ where });
      if (kind === "OFFER" && input.customer && input.customer !== data.customer) {
        const permitted = await this.offerCustomers(tx, actor);
        const payer = permitted.find(account => account.id === input.customer);
        if (!payer) throw new ForbiddenException("Нет полномочий заказчика");
        data.customer = payer.id;
      }
      return tx.assignment.create({ data: { ...data, ...(kind === "OFFER" ? { participantId: target } : { corporationId: target }) } });
    });
    await this.publish(actor.sessionId);
    return item;
  }

  async changeAssignment(token: string, id: string, input: Json) {
    const actor = await this.actor(token);
    await this.db.$transaction(async tx => {
      await this.lockSession(tx, actor.sessionId);
      const session = await tx.gameSession.findUniqueOrThrow({ where: { id: actor.sessionId } });
      if (session.status === "FINISHED") throw new ConflictException("Игра завершена");
      const item = await tx.assignment.findFirstOrThrow({ where: { id: this.id(id, "задание"), sessionId: actor.sessionId } });
      const project = item.kind === "PROJECT";
      const executor = actor.role === "PLAYER" && (project ? !!actor.teamId && !!await tx.corporationMember.count({ where: { corporationId: item.corporationId!, teamId: actor.teamId } }) : actor.id === item.participantId);
      const reviewer = project ? actor.role === "ORGANIZER" || actor.role === "SERVICE" && ["SUPERADMIN", "ADMINISTRATION_ADMIN"].includes(actor.serviceRole) : ownAccount(actor) === item.customer || (item.customer.startsWith("corp:") && (await this.offerCustomers(tx, actor)).some(account => account.id === item.customer));
      const checklist = item.checklist as { text: string; done: boolean }[];
      const action = input.action;
      if (action === "ACCEPT" || action === "DECLINE") {
        if (!executor || item.status !== "OFFERED") throw new ConflictException("Предложение недоступно");
        await tx.assignment.update({ where: { id }, data: { status: action === "ACCEPT" ? "ACTIVE" : "DECLINED" } });
      } else if (action === "CHECK" || action === "SUBMIT") {
        if (!executor || item.status !== "ACTIVE") throw new ConflictException("Задание недоступно для выполнения");
        if (action === "CHECK") {
          const index = this.money(input.index, "номер пункта", { min: 0, max: checklist.length - 1 });
          if (typeof input.done !== "boolean") throw new BadRequestException("Укажите состояние пункта");
          checklist[index].done = input.done;
          await tx.assignment.update({ where: { id }, data: { checklist } });
        } else {
          if (!checklist.every(step => step.done)) throw new ConflictException("Завершите все пункты");
          await tx.assignment.update({ where: { id }, data: { status: "REVIEW", submittedAt: new Date() } });
        }
      } else if (action === "APPROVE" || action === "RETURN" || action === "REJECT") {
        if (!reviewer || item.status !== "REVIEW") throw new ConflictException("Работа недоступна для проверки");
        if (action === "APPROVE") {
          if (project) {
            await tx.corporation.update({ where: { id: item.corporationId! }, data: { projectPoints: { increment: item.reward } } });
            const members = await tx.corporationMember.findMany({ where: { corporationId: item.corporationId! }, select: { teamId: true } });
            await tx.notification.createMany({ data: members.map(member => ({ sessionId: actor.sessionId, teamId: member.teamId, audience: "TEAM", title: "Проект подтверждён", body: item.title + " · начислено баллов: " + item.reward })) });
          }
          else await transferFunds(tx, { sessionId: actor.sessionId, source: item.customer, destination: "player:" + item.participantId, amount: item.reward,
            actor: actor.role + ":" + actor.id, quarter: session.currentQuarter, operationKey: "offer:" + id, comment: item.title });
          await tx.assignment.update({ where: { id }, data: { status: "COMPLETED", completedAt: new Date() } });
        } else {
          const comment = this.text(input.comment, "комментарий", 500);
          await tx.assignment.update({ where: { id }, data: { status: action === "RETURN" ? "ACTIVE" : "REJECTED", comment } });
        }
      } else throw new BadRequestException("Неизвестное действие");
    });
    await this.publish(actor.sessionId);
    return { ok: true };
  }

  async projects(token: string) {
    const actor = await this.require(token, ["PLAYER", "SERVICE", "ORGANIZER"], ["ADMINISTRATION_ADMIN", "CITYBUILD_ADMIN", "SUPERADMIN"]);
    const where = actor.role === "PLAYER" ? { sessionId: actor.sessionId, teamId: actor.teamId ?? undefined } : { sessionId: actor.sessionId };
    const projects = await this.db.cityProject.findMany({ where, orderBy: { createdAt: "desc" }, take: 200 });
    const teams = await this.db.team.findMany({ where: { sessionId: actor.sessionId }, select: { id: true, name: true } });
    const byTeam = new Map(teams.map((team) => [team.id, team.name]));
    return projects.map((item) => ({ ...item, teamName: byTeam.get(item.teamId) ?? "—", createdAt: item.createdAt.toISOString(), decidedAt: item.decidedAt?.toISOString() ?? null }));
  }

  async createProject(token: string, input: Json) {
    const actor = await this.require(token, ["PLAYER"]);
    await this.ensureOpen(actor);
    const team = await this.team(actor);
    const title = this.text(input.title, "название проекта", 120);
    const description = this.optionalText(input.description, 1000);
    const projectType = this.optionalText(input.projectType, 60) || "Экономический";
    const budget = this.money(input.budget, "бюджет", { min: 0, max: 10_000_000 });
    const key = this.id(input.idempotencyKey, "ключ операции");
    const project = await this.db.cityProject.create({ data: { sessionId: actor.sessionId, teamId: team.id, title, description, projectType, budget, idempotencyKey: key } });
    await this.notify(actor.sessionId, "Новый проект города", `${team.name}: ${title}`, null, "ADMINISTRATION");
    await this.publish(actor.sessionId);
    return { id: project.id, status: project.status };
  }

  async decideProject(token: string, id: string, input: Json) {
    const actor = await this.require(token, ["SERVICE", "ORGANIZER"], ["ADMINISTRATION_ADMIN", "CITYBUILD_ADMIN", "SUPERADMIN"]);
    const projectId = this.id(id, "идентификатор проекта");
    const decision = normalizeDecision(input.decision, ["APPROVE", "REJECT"]);
    const note = this.optionalText(input.note, 300);
    const grantAmount = input.grantAmount === undefined ? 0 : this.money(input.grantAmount, "грант", { min: 0, max: 10_000_000 });
    const result = await this.db.$transaction(async (tx) => {
      await this.lockSession(tx, actor.sessionId);
      const project = await tx.cityProject.findFirst({ where: { id: projectId, sessionId: actor.sessionId } });
      if (!project) throw new NotFoundException("Проект не найден");
      if (project.status !== "PENDING") throw new ConflictException("Проект уже рассмотрен");
      await tx.cityProject.update({ where: { id: project.id }, data: { status: input.decision === "APPROVE" ? "APPROVED" : "REJECTED", reviewerNote: note, decidedAt: new Date() } });
      if (input.decision === "APPROVE" && grantAmount > 0) {
        await tx.grant.create({ data: { sessionId: actor.sessionId, teamId: project.teamId, projectId: project.id, amount: grantAmount, reason: `Грант по проекту «${project.title}»`, idempotencyKey: `project:${project.id}` } });
        await this.move(tx, actor.sessionId, project.teamId, grantAmount, "PROJECT_GRANT", `project:${project.id}`, actor.id);
      }
      return { status: input.decision === "APPROVE" ? "APPROVED" : "REJECTED", grantAmount };
    });
    await this.notify(actor.sessionId, "Решение по проекту", result.status === "APPROVED" ? `Одобрен, грант ${result.grantAmount} ₽` : "Отклонён", null, "ADMINISTRATION");
    await this.publish(actor.sessionId);
    return result;
  }

  async grants(token: string, input: Json) {
    const actor = await this.require(token, ["SERVICE", "ORGANIZER"], ["ADMINISTRATION_ADMIN", "CITYBUILD_ADMIN", "SUPERADMIN"]);
    if (input.teamId === undefined) {
      const items = await this.db.grant.findMany({ where: { sessionId: actor.sessionId }, orderBy: { createdAt: "desc" }, take: 200 });
      const teams = await this.db.team.findMany({ where: { sessionId: actor.sessionId }, select: { id: true, name: true } });
      const byTeam = new Map(teams.map((team) => [team.id, team.name]));
      return items.map((item) => ({ ...item, teamName: byTeam.get(item.teamId) ?? "—", createdAt: item.createdAt.toISOString() }));
    }
    const teamId = this.id(input.teamId, "команда");
    const amount = this.money(input.amount, "сумма гранта", { min: 1, max: 10_000_000 });
    const reason = this.optionalText(input.reason, 300) || "Грант";
    const key = this.id(input.idempotencyKey, "ключ операции");
    await this.db.$transaction(async (tx) => {
      await tx.grant.create({ data: { sessionId: actor.sessionId, teamId, amount, reason, idempotencyKey: key } });
      await this.move(tx, actor.sessionId, teamId, amount, "GRANT", key, actor.id);
    });
    await this.publish(actor.sessionId);
    return { ok: true };
  }

  // ================= ФАЗА 3: КАРЬЕРА =================

  async careerJobs(token: string) {
    const actor = await this.require(token, ["PLAYER", "SERVICE", "ORGANIZER"], ["CAREER_ADMIN", "SUPERADMIN"]);
    const jobs = await this.db.careerJob.findMany({ where: { sessionId: actor.sessionId }, orderBy: { createdAt: "desc" } });
    const applications = actor.role === "PLAYER"
      ? await this.db.careerApplication.findMany({ where: { sessionId: actor.sessionId, teamId: actor.teamId ?? undefined } })
      : await this.db.careerApplication.findMany({ where: { sessionId: actor.sessionId }, orderBy: { createdAt: "desc" }, take: 200 });
    const teams = await this.db.team.findMany({ where: { sessionId: actor.sessionId }, select: { id: true, name: true } });
    const byTeam = new Map(teams.map((team) => [team.id, team.name]));
    return {
      jobs,
      applications: applications.map((item) => ({ ...item, teamName: byTeam.get(item.teamId) ?? "—", createdAt: item.createdAt.toISOString(), decidedAt: item.decidedAt?.toISOString() ?? null })),
    };
  }

  async createCareerJob(token: string, input: Json) {
    const actor = await this.require(token, ["SERVICE", "ORGANIZER"], ["CAREER_ADMIN", "SUPERADMIN"]);
    const title = this.text(input.title, "название вакансии", 120);
    const profession = this.text(input.profession, "профессия", 60);
    const level = ["junior", "middle", "senior"].includes(String(input.level)) ? String(input.level) : "junior";
    const salary = this.money(input.salary, "зарплата", { min: 0, max: 10_000_000 });
    const slots = input.slots === undefined ? 1 : this.money(input.slots, "количество мест", { min: 1, max: 50 });
    const job = await this.db.careerJob.create({ data: { sessionId: actor.sessionId, title, profession, level, salary, slots } });
    await this.publish(actor.sessionId);
    return job;
  }

  async applyCareerJob(token: string, id: string, input: Json) {
    const actor = await this.require(token, ["PLAYER"]);
    await this.ensureOpen(actor);
    const team = await this.team(actor);
    const jobId = this.id(id, "идентификатор вакансии");
    const key = this.id(input.idempotencyKey, "ключ операции");
    const job = await this.db.careerJob.findFirst({ where: { id: jobId, sessionId: actor.sessionId, status: "OPEN" } });
    if (!job) throw new NotFoundException("Вакансия не найдена или закрыта");
    const application = await this.db.careerApplication.create({ data: { sessionId: actor.sessionId, jobId: job.id, teamId: team.id, note: this.optionalText(input.note, 300), idempotencyKey: key } });
    await this.notify(actor.sessionId, "Заявка на вакансию", `${team.name} → ${job.title}`, null, "CAREER");
    await this.publish(actor.sessionId);
    return { id: application.id, status: application.status };
  }

  async decideCareerApplication(token: string, id: string, input: Json) {
    const actor = await this.require(token, ["SERVICE", "ORGANIZER"], ["CAREER_ADMIN", "SUPERADMIN"]);
    const applicationId = this.id(id, "идентификатор заявки");
    if (input.decision !== "APPROVE" && input.decision !== "REJECT") throw new BadRequestException("Укажите решение: APPROVE или REJECT");
    const result = await this.db.$transaction(async (tx) => {
      await this.lockSession(tx, actor.sessionId);
      const application = await tx.careerApplication.findFirst({ where: { id: applicationId, sessionId: actor.sessionId } });
      if (!application) throw new NotFoundException("Заявка не найдена");
      if (application.status !== "PENDING") throw new ConflictException("Заявка уже рассмотрена");
      await tx.careerApplication.update({ where: { id: application.id }, data: { status: input.decision === "APPROVE" ? "APPROVED" : "REJECTED", decidedAt: new Date() } });
      if (input.decision === "APPROVE") {
        const job = await tx.careerJob.findUniqueOrThrow({ where: { id: application.jobId } });
        const accepted = await tx.careerApplication.count({ where: { jobId: job.id, status: "APPROVED" } });
        if (accepted >= job.slots) await tx.careerJob.update({ where: { id: job.id }, data: { status: "CLOSED" } });
      }
      return { status: input.decision === "APPROVE" ? "APPROVED" : "REJECTED" };
    });
    await this.publish(actor.sessionId);
    return result;
  }

  async careerOffers(token: string, input: Json) {
    const actor = await this.require(token, ["PLAYER", "SERVICE", "ORGANIZER"], ["CAREER_ADMIN", "SUPERADMIN"]);
    if (input.action === "CREATE") {
      if (actor.role !== "PLAYER") throw new ForbiddenException("Офферы отправляют команды");
      await this.ensureOpen(actor);
      const from = await this.team(actor);
      const toTeamId = this.id(input.toTeamId, "команда");
      if (from.id === toTeamId) throw new BadRequestException("Нельзя отправить оффер своей команде");
      const profession = this.text(input.profession, "профессия", 60);
      const level = ["junior", "middle", "senior"].includes(String(input.level)) ? String(input.level) : "junior";
      const salary = this.money(input.salary, "зарплата", { min: 0, max: 10_000_000 });
      const key = this.id(input.idempotencyKey, "ключ операции");
      const offer = await this.db.employmentOffer.create({ data: { sessionId: actor.sessionId, fromTeamId: from.id, toTeamId, profession, level, salary, message: this.optionalText(input.message, 300), idempotencyKey: key } });
      await this.notify(actor.sessionId, "Новый оффер", `${from.name}: ${profession}, ${salary} ₽/цикл`, toTeamId, "CAREER");
      await this.publish(actor.sessionId);
      return offer;
    }
    const where = actor.role === "PLAYER"
      ? (actor.teamId ? { sessionId: actor.sessionId, OR: [{ fromTeamId: actor.teamId }, { toTeamId: actor.teamId }] } : null)
      : { sessionId: actor.sessionId };
    if (!where) return [];
    const offers = await this.db.employmentOffer.findMany({ where, orderBy: { createdAt: "desc" }, take: 200 });
    const teams = await this.db.team.findMany({ where: { sessionId: actor.sessionId }, select: { id: true, name: true } });
    const byTeam = new Map(teams.map((team) => [team.id, team.name]));
    return offers.map((item) => ({ ...item, fromName: byTeam.get(item.fromTeamId) ?? "—", toName: byTeam.get(item.toTeamId) ?? "—", createdAt: item.createdAt.toISOString(), decidedAt: item.decidedAt?.toISOString() ?? null }));
  }

  async decideOffer(token: string, id: string, input: Json) {
    const actor = await this.require(token, ["PLAYER"]);
    const offerId = this.id(id, "идентификатор оффера");
    if (input.decision !== "ACCEPT" && input.decision !== "DECLINE") throw new BadRequestException("Укажите решение: ACCEPT или DECLINE");
    const result = await this.db.$transaction(async (tx) => {
      await this.lockSession(tx, actor.sessionId);
      const offer = await tx.employmentOffer.findFirst({ where: { id: offerId, sessionId: actor.sessionId } });
      if (!offer) throw new NotFoundException("Оффер не найден");
      if (offer.toTeamId !== (actor.role === "PLAYER" ? actor.teamId : null)) throw new ForbiddenException("Оффер адресован другой команде");
      if (offer.status !== "PENDING") throw new ConflictException("Оффер уже рассмотрен");
      await tx.employmentOffer.update({ where: { id: offer.id }, data: { status: input.decision === "ACCEPT" ? "ACCEPTED" : "DECLINED", decidedAt: new Date() } });
      return { status: input.decision === "ACCEPT" ? "ACCEPTED" : "DECLINED" };
    });
    await this.publish(actor.sessionId);
    return result;
  }

  async interviews(token: string, input: Json) {
    const actor = await this.require(token, ["PLAYER", "SERVICE", "ORGANIZER"], ["CAREER_ADMIN", "CAREER_HEAD", "SUPERADMIN"]);
    if (input.action === "CREATE") {
      if (actor.role !== "PLAYER") throw new ForbiddenException("Запрос отправляет команда");
      await this.ensureOpen(actor);
      const team = await this.team(actor);
      const profession = this.text(input.profession, "профессия", 60);
      const essay = this.text(input.essay, "мини-эссе", 3000);
      const profile = await this.db.participant.findUniqueOrThrow({ where: { id: actor.id } });
      const selected = await this.db.profession.findFirst({ where: { OR: [{ name: profession }, { code: profession }] } });
      if (!selected) throw new BadRequestException("Выберите профессию из справочника");
      const targetLevel = ["junior", "middle", "senior"][profile.careerLevel - 1];
      const key = this.id(input.idempotencyKey, "ключ операции");
      const interview = await this.db.interview.create({ data: { sessionId: actor.sessionId, teamId: team.id, participantId: actor.id, essay, profession: selected.name, targetLevel, idempotencyKey: key } });
      await this.notify(actor.sessionId, "Запрос на собеседование", `${team.name}: ${profession} → ${targetLevel}`, null, "CAREER");
      await this.publish(actor.sessionId);
      return interview;
    }
    const where = { sessionId: actor.sessionId, participantId: actor.role === "PLAYER" ? actor.id : undefined };
    const items = await this.db.interview.findMany({ where, orderBy: { createdAt: "desc" }, take: 200 });
    const teams = await this.db.team.findMany({ where: { sessionId: actor.sessionId }, select: { id: true, name: true } });
    const byTeam = new Map(teams.map((team) => [team.id, team.name]));
    return items.map((item) => ({ ...item, teamName: byTeam.get(item.teamId) ?? "—", createdAt: item.createdAt.toISOString(), decidedAt: item.decidedAt?.toISOString() ?? null, scheduledAt: item.scheduledAt?.toISOString() ?? null }));
  }

  async decideInterview(token: string, id: string, input: Json) {
    const actor = await this.require(token, ["SERVICE", "ORGANIZER"], ["CAREER_ADMIN", "CAREER_HEAD", "SUPERADMIN"]);
    const interviewId = this.id(id, "идентификатор собеседования");
    if (input.decision !== "PASS" && input.decision !== "FAIL") throw new BadRequestException("Укажите решение: PASS или FAIL");
    const score = input.score === undefined ? undefined : this.money(input.score, "оценка", { min: 0, max: 100 });
    const comment = this.optionalText(input.comment, 300);
    await this.db.$transaction(async tx => {
      await this.lockSession(tx, actor.sessionId);
      const interview = await tx.interview.findFirst({ where: { id: interviewId, sessionId: actor.sessionId, status: "PENDING" } });
      if (!interview) throw new ConflictException("Собеседование уже рассмотрено");
      if (input.decision === "PASS" && interview.participantId) {
        const profession = await tx.profession.findFirstOrThrow({ where: { name: interview.profession } });
        await tx.participant.update({ where: { id: interview.participantId }, data: { professionCode: profession.code } });
      }
      await tx.interview.update({ where: { id: interviewId }, data: { status: input.decision === "PASS" ? "PASSED" : "FAILED", score, comment, decidedAt: new Date() } });
    });
    await this.publish(actor.sessionId);
    return { status: input.decision === "PASS" ? "PASSED" : "FAILED" };
  }

  // ================= ФАЗА 4: МЕДИА И МАГАЗИН =================

  async media(token: string, input: Json) {
    const actor = await this.require(token, ["PLAYER", "SERVICE", "ORGANIZER"], ["MEDIA_ADMIN", "SMM", "SUPERADMIN"]);
    const prices = await this.db.mediaPrice.findMany({ where: { sessionId: actor.sessionId } });
    const where = actor.role === "PLAYER" ? { sessionId: actor.sessionId, teamId: actor.teamId ?? undefined } : { sessionId: actor.sessionId };
    const requests = await this.db.mediaRequest.findMany({ where, orderBy: { createdAt: "desc" }, take: 200 });
    const teams = await this.db.team.findMany({ where: { sessionId: actor.sessionId }, select: { id: true, name: true } });
    const byTeam = new Map(teams.map((team) => [team.id, team.name]));
    return {
      publicationIncome: actor.role === "PLAYER" ? undefined : (await this.db.mediaRequest.aggregate({ where: { sessionId: actor.sessionId, refundedAt: null }, _sum: { price: true } }))._sum.price ?? 0,
      serviceBalance: actor.role === "PLAYER" ? undefined : (await this.db.serviceAccount.findUnique({ where: { sessionId_role: { sessionId: actor.sessionId, role: "MEDIA_ADMIN" } } }))?.balance ?? 0,
      prices: Object.fromEntries(prices.map((item) => [item.kind, item.price])),
      requests: requests.map((item) => ({ ...item, teamName: byTeam.get(item.teamId) ?? "—", createdAt: item.createdAt.toISOString(), publishedAt: item.publishedAt?.toISOString() ?? null })),
    };
  }

  async mediaPrices(token: string, input: Json) {
    const actor = await this.require(token, ["SERVICE", "ORGANIZER"], ["MEDIA_ADMIN", "SUPERADMIN"]);
    const kind = this.text(input.kind, "тип публикации", 40);
    const price = this.money(input.price, "цена", { min: 0, max: 10_000_000 });
    await this.db.mediaPrice.upsert({ where: { sessionId_kind: { sessionId: actor.sessionId, kind } }, create: { sessionId: actor.sessionId, kind, price }, update: { price } });
    return { kind, price };
  }

  async mediaRequest(token: string, input: Json) {
    const actor = await this.require(token, ["PLAYER"]);
    await this.ensureOpen(actor);
    const team = await this.team(actor);
    const kind = this.text(input.kind, "тип публикации", 40);
    const title = this.text(input.title, "заголовок", 140);
    const body = this.optionalText(input.body, 2000);
    const key = this.id(input.idempotencyKey, "ключ операции");
    const priceRow = await this.db.mediaPrice.findUnique({ where: { sessionId_kind: { sessionId: actor.sessionId, kind } } });
    if (!priceRow) throw new BadRequestException("Услуга с таким тарифом отсутствует");
    const price = priceRow.price;
    const request = await this.db.$transaction(async (tx) => {
      await this.lockSession(tx, actor.sessionId);
      const previous = await tx.mediaRequest.findUnique({ where: { sessionId_idempotencyKey: { sessionId: actor.sessionId, idempotencyKey: key } } });
      if (previous) {
        if (previous.teamId !== team.id || previous.kind !== kind) throw new ConflictException("Ключ уже использован для другой публикации");
        return previous;
      }
      if (price > 0) {
        await this.move(tx, actor.sessionId, team.id, -price, "MEDIA_PUBLICATION", key, actor.id);
        await tx.serviceAccount.upsert({
          where: { sessionId_role: { sessionId: actor.sessionId, role: "MEDIA_ADMIN" } },
          create: { sessionId: actor.sessionId, role: "MEDIA_ADMIN", balance: price },
          update: { balance: { increment: price } },
        });
      }
      return tx.mediaRequest.create({ data: { sessionId: actor.sessionId, teamId: team.id, kind, title, body, price, idempotencyKey: key } });
    });
    await this.notify(actor.sessionId, "Заявка на публикацию", `${team.name}: ${title}`, null, "MEDIA");
    await this.publish(actor.sessionId);
    return { id: request.id, status: request.status, price: request.price };
  }

  async editPublication(token: string, id: string, input: Json) {
    const actor = await this.require(token, ["SERVICE", "ORGANIZER"], ["MEDIA_ADMIN", "SMM", "SUPERADMIN"]);
    const title = this.text(input.title, "заголовок", 140);
    const body = this.text(input.body, "текст публикации", 2000);
    const result = await this.db.mediaRequest.updateMany({ where: { id: this.id(id, "публикация"), sessionId: actor.sessionId, status: "PUBLISHED" }, data: { title, body } });
    if (!result.count) throw new NotFoundException("Опубликованный материал не найден");
    await this.publish(actor.sessionId, "publication");
    return { title, body };
  }

  private async refundPublication(tx: Prisma.TransactionClient, request: { id: string; sessionId: string; teamId: string; price: number }, actorId: string) {
    await this.move(tx, request.sessionId, request.teamId, request.price, "MEDIA_REFUND", request.id + ":refund", actorId);
    const debit = await tx.serviceAccount.updateMany({ where: { sessionId: request.sessionId, role: "MEDIA_ADMIN", balance: { gte: request.price } }, data: { balance: { decrement: request.price } } });
    if (!debit.count) throw new ConflictException("На счёте МЕДИА недостаточно средств для возврата");
    await tx.mediaRequest.update({ where: { id: request.id }, data: { refundedAt: new Date() } });
  }

  async refundMedia(token: string, id: string) {
    const actor = await this.require(token, ["SERVICE", "ORGANIZER"], ["SUPERADMIN"]);
    await this.db.$transaction(async tx => {
      await this.lockSession(tx, actor.sessionId);
      const request = await tx.mediaRequest.findFirst({ where: { id: this.id(id, "публикация"), sessionId: actor.sessionId } });
      if (!request) throw new NotFoundException("Заявка не найдена");
      if (!request.refundedAt && request.price) await this.refundPublication(tx, request, actor.id);
    });
    await this.publish(actor.sessionId);
    return { refunded: true };
  }

  async decideMedia(token: string, id: string, input: Json) {
    const actor = await this.require(token, ["SERVICE", "ORGANIZER"], ["MEDIA_ADMIN", "SMM", "SUPERADMIN"]);
    const requestId = this.id(id, "идентификатор заявки");
    if (input.decision !== "APPROVE" && input.decision !== "REJECT") throw new BadRequestException("Укажите решение: APPROVE или REJECT");
    const note = this.optionalText(input.note, 300);
    const result = await this.db.$transaction(async (tx) => {
      await this.lockSession(tx, actor.sessionId);
      const request = await tx.mediaRequest.findFirst({ where: { id: requestId, sessionId: actor.sessionId } });
      if (!request) throw new NotFoundException("Заявка не найдена");
      if (request.status !== "PENDING") throw new ConflictException("Заявка уже рассмотрена");
      if (input.decision === "REJECT" && request.price > 0 && !request.refundedAt) {
        await this.refundPublication(tx, request, actor.id);
      }
      await tx.mediaRequest.update({ where: { id: request.id }, data: { status: input.decision === "APPROVE" ? "PUBLISHED" : "REJECTED", reviewerNote: note, publishedAt: input.decision === "APPROVE" ? new Date() : null } });
      return { status: input.decision === "APPROVE" ? "PUBLISHED" : "REJECTED" };
    });
    await this.publish(actor.sessionId);
    return result;
  }

  async shop(token: string) {
    const actor = await this.require(token, ["PLAYER", "SERVICE", "ORGANIZER"], ["SHOP_ADMIN", "SUPERADMIN"]);
    const products = await this.db.shopProduct.findMany({ where: { sessionId: actor.sessionId }, orderBy: { createdAt: "desc" } });
    const purchases = actor.role === "PLAYER"
      ? await this.db.shopPurchase.findMany({ where: { sessionId: actor.sessionId, teamId: actor.teamId ?? undefined }, orderBy: { createdAt: "desc" }, take: 100 })
      : await this.db.shopPurchase.findMany({ where: { sessionId: actor.sessionId }, orderBy: { createdAt: "desc" }, take: 200 });
    return { products, purchases: purchases.map((item) => ({ ...item, createdAt: item.createdAt.toISOString() })) };
  }

  async shopProduct(token: string, input: Json) {
    const actor = await this.require(token, ["SERVICE", "ORGANIZER"], ["SHOP_ADMIN", "SUPERADMIN"]);
    if (input.action === "DELETE") {
      const id = this.id(input.id, "идентификатор товара");
      await this.db.shopProduct.updateMany({ where: { id, sessionId: actor.sessionId }, data: { active: false } });
      return { ok: true };
    }
    if (input.action === "UPDATE") {
      const id = this.id(input.id, "идентификатор товара");
      const data: { name?: string; category?: string; price?: number; stock?: number; active?: boolean } = {};
      if (input.name !== undefined) data.name = this.text(input.name, "название", 120);
      if (input.category !== undefined) data.category = this.text(input.category, "категория", 60);
      if (input.price !== undefined) data.price = this.money(input.price, "цена", { min: 0, max: 10_000_000 });
      if (input.stock !== undefined) data.stock = this.money(input.stock, "остаток", { min: 0, max: 1_000_000 });
      if (input.active !== undefined) data.active = Boolean(input.active);
      const updated = await this.db.shopProduct.updateMany({ where: { id, sessionId: actor.sessionId }, data });
      if (!updated.count) throw new NotFoundException("Товар не найден");
      return { ok: true };
    }
    const name = this.text(input.name, "название", 120);
    const category = this.optionalText(input.category, 60) || "Товар";
    const price = this.money(input.price, "цена", { min: 0, max: 10_000_000 });
    const stock = input.stock === undefined ? 0 : this.money(input.stock, "остаток", { min: 0, max: 1_000_000 });
    const product = await this.db.shopProduct.create({ data: { sessionId: actor.sessionId, name, category, price, stock } });
    await this.publish(actor.sessionId);
    return product;
  }

  async shopBuy(token: string, id: string, input: Json) {
    const actor = await this.require(token, ["PLAYER"]);
    await this.ensureOpen(actor);
    const team = await this.team(actor);
    const productId = this.id(id, "идентификатор товара");
    const quantity = this.money(input.quantity ?? 1, "количество", { min: 1, max: 999 });
    const key = this.id(input.idempotencyKey, "ключ операции");
    const purchase = await this.db.$transaction(async (tx) => {
      const product = await tx.shopProduct.findFirst({ where: { id: productId, sessionId: actor.sessionId, active: true } });
      if (!product) throw new NotFoundException("Товар не найден");
      if (product.stock < quantity) throw new ConflictException(`Осталось только ${product.stock} шт.`);
      const total = product.price * quantity;
      await tx.shopProduct.update({ where: { id: product.id }, data: { stock: { decrement: quantity } } });
      await this.move(tx, actor.sessionId, team.id, -total, "SHOP_PURCHASE", key, actor.id);
      return tx.shopPurchase.create({ data: { sessionId: actor.sessionId, teamId: team.id, productId: product.id, quantity, unitPrice: product.price, totalPrice: total, idempotencyKey: key } });
    });
    await this.publish(actor.sessionId);
    return { id: purchase.id, total: purchase.totalPrice };
  }

  // ================= ФАЗА 5: КАРТА, ИНВЕСТИЦИИ, ПРОВЕРКИ, ПРОЧЕЕ =================

  async estates(token: string) {
    const actor = await this.actor(token);
    const sessionId = actor.sessionId;
    const [assets, catalog, corporations, wear] = await Promise.all([
      this.db.estate.findMany({ where: { sessionId, retired: false }, include: { template: true, owner: true, tile: true, orders: { where: { status: "OPEN" } } } }),
      this.db.objectType.findMany({ where: { active: true }, include: { prices: { where: { sessionId } } } }),
      actor.role === "PLAYER" && actor.teamId ? this.db.corporation.findMany({ where: { sessionId, members: { some: { teamId: actor.teamId } } }, select: { id: true, name: true, balance: true } }) : [],
      wearRate(this.db, sessionId),
    ]);
    const session = await this.session(actor);
    const patents = await activeEstatePatents(this.db, sessionId, Math.max(1, session.currentQuarter));
    return { corporations, canReview: actor.role === "ORGANIZER" || actor.role === "SERVICE" && ["SUPERADMIN", "CITYBUILD_ADMIN"].includes(actor.serviceRole),
      assets: assets.map(a => ({ id: a.id, ownerId: a.ownerId, owner: a.owner.name, tenantId: a.tenantId, name: a.template.label, tile: a.tile, level: a.level, cycles: a.operatingCycles, price: a.purchasePrice, baseIncome: a.baseIncome, patents: patentsForEstate(patents, a).map(p => ({ name: p.name, bonus: p.bonus })), income: estateIncome(a.baseIncome, a.level, a.operatingCycles, wear, patentsForEstate(patents, a).reduce((sum, p) => sum + p.bonus, 0)), order: a.orders[0] ?? null })),
      catalog: catalog.map(t => ({ id: t.id, name: t.label, price: t.prices[0]?.currentPrice ?? t.purchaseBasePrice })) };
  }

  async estateAction(token: string, input: Json) {
    const actor = await this.actor(token);
    const result = await this.db.$transaction(tx => tradeEstate(tx, actor, input));
    await this.publish(actor.sessionId);
    return result;
  }

  private readonly pendingMaps = new Map<string, ReturnType<PlatformService["readMap"]>>();
  async mapTiles(token: string, number?: string) {
    const actor = await this.require(token, ["PLAYER", "SERVICE", "ORGANIZER"], ["CITYBUILD_ADMIN", "SUPERADMIN"]);
    if (number !== undefined && number !== "1" && number !== "2") throw new BadRequestException("Выберите карту 1 или 2");
    const key = actor.sessionId + ":" + (number ?? "all");
    const pending = this.pendingMaps.get(key);
    if (pending) return pending;
    const read = this.readMap(actor.sessionId, number ? Number(number) : undefined);
    this.pendingMaps.set(key, read);
    try { return await read; } finally { if (this.pendingMaps.get(key) === read) this.pendingMaps.delete(key); }
  }
  private async readMap(sessionId: string, mapNumber?: number) {
    const tiles = await this.db.mapTile.findMany({ where: { sessionId, mapNumber }, orderBy: [{ mapNumber: "asc" }, { y: "asc" }, { x: "asc" }] });
    const placements = await this.db.placementApplication.findMany({ where: { sessionId: sessionId }, orderBy: { createdAt: "desc" }, take: 200 });
    const teams = await this.db.team.findMany({ where: { sessionId: sessionId }, select: { id: true, name: true } });
    const byTeam = new Map(teams.map((team) => [team.id, team.name]));
    return { tiles, placements: placements.map((item) => ({ ...item, teamName: byTeam.get(item.teamId) ?? "—", createdAt: item.createdAt.toISOString(), decidedAt: item.decidedAt?.toISOString() ?? null })) };
  }

  async seedMap(token: string) {
    const actor = await this.require(token, ["ORGANIZER", "SERVICE"], ["CITYBUILD_ADMIN", "SUPERADMIN"]);
    await this.db.$executeRaw`SELECT bpt_seed_city_maps(${actor.sessionId}::uuid)`;
    return { total: await this.db.mapTile.count({ where: { sessionId: actor.sessionId } }) };
  }

  async placementApply(token: string, input: Json) {
    const actor = await this.require(token, ["PLAYER"]);
    await this.ensureOpen(actor);
    const team = await this.team(actor);
    const tileId = this.id(input.tileId, "участок");
    const objectTypeCode = this.text(input.objectTypeCode, "тип здания", 40);
    const key = this.id(input.idempotencyKey, "ключ операции");
    const application = await this.db.$transaction(async tx => {
      await this.lockSession(tx, actor.sessionId);
      const claimed = await tx.mapTile.updateMany({ where: { id: tileId, sessionId: actor.sessionId, status: "FREE" }, data: { status: "RESERVED" } });
      if (!claimed.count) throw new ConflictException("Участок недоступен");
      return tx.placementApplication.create({ data: { sessionId: actor.sessionId, teamId: team.id, tileId, objectTypeCode, idempotencyKey: key } });
    });
    await this.notify(actor.sessionId, "Заявка на размещение", `${team.name}: ${objectTypeCode}`, null, "CITYBUILD");
    await this.publish(actor.sessionId);
    return { id: application.id, status: application.status };
  }

  async decidePlacement(token: string, id: string, input: Json) {
    const actor = await this.require(token, ["SERVICE", "ORGANIZER"], ["CITYBUILD_ADMIN", "SUPERADMIN"]);
    const applicationId = this.id(id, "идентификатор заявки");
    if (input.decision !== "APPROVE" && input.decision !== "REJECT") throw new BadRequestException("Укажите решение: APPROVE или REJECT");
    const note = this.optionalText(input.reviewerNote, 300);
    const result = await this.db.$transaction(async (tx) => {
      await this.lockSession(tx, actor.sessionId);
      const application = await tx.placementApplication.findFirst({ where: { id: applicationId, sessionId: actor.sessionId } });
      if (!application) throw new NotFoundException("Заявка не найдена");
      if (application.status !== "PENDING") throw new ConflictException("Заявка уже рассмотрена");
      await tx.placementApplication.update({ where: { id: application.id }, data: { status: input.decision === "APPROVE" ? "APPROVED" : "REJECTED", reviewerNote: note, decidedAt: new Date() } });
      await tx.mapTile.update({ where: { id: application.tileId }, data: input.decision === "APPROVE" ? { status: "BUILT", teamId: application.teamId, objectTypeCode: application.objectTypeCode } : { status: "FREE" } });
      return { status: input.decision === "APPROVE" ? "APPROVED" : "REJECTED" };
    });
    await this.publish(actor.sessionId);
    return result;
  }

  async corporations(token: string, input: Json) {
    const actor = await this.require(token, ["PLAYER", "SERVICE", "ORGANIZER"], ["INVESTOR", "INVESTOR_ADMIN", "SUPERADMIN", "FINANCE"]);
    if (input.action === "CREATE") {
      if (actor.role !== "PLAYER") throw new ForbiddenException("Корпорации создают команды");
      const team = await this.team(actor);
      const name = this.text(input.name, "название корпорации", 80);
      const corporation = await this.db.corporation.create({ data: { sessionId: actor.sessionId, name, balance: 0 } });
      await this.db.corporationMember.create({ data: { corporationId: corporation.id, teamId: team.id, role: "owner" } });
      return corporation;
    }
    const corporations = await this.db.corporation.findMany({ where: { sessionId: actor.sessionId }, include: { members: true, investments: true, assignments: { where: { kind: "PROJECT", status: "ACTIVE" }, select: { id: true, title: true } } }, orderBy: { createdAt: "desc" } });
    const teams = await this.db.team.findMany({ where: { sessionId: actor.sessionId }, select: { id: true, name: true } });
    const byTeam = new Map(teams.map((team) => [team.id, team.name]));
    return corporations.map((item) => ({ ...item, createdAt: item.createdAt.toISOString(), members: item.members.map((member) => ({ ...member, teamName: byTeam.get(member.teamId) ?? "—" })), investments: item.investments.filter(deal => actor.role !== "SERVICE" || actor.serviceRole !== "INVESTOR" || deal.investorNumber === actor.slot).map((deal) => ({ ...deal, createdAt: deal.createdAt.toISOString() })) }));
  }

  async invest(token: string, input: Json) {
    const actor = await this.require(token, ["PLAYER", "SERVICE"], ["INVESTOR"]);
    await this.ensureOpen(actor);
    const team = actor.role === "PLAYER" ? await this.team(actor) : null;
    const projectId = input.projectId ? this.id(input.projectId, "проект") : null;
    const investorNumber = actor.role === "SERVICE" ? actor.slot : null;
    const corporationId = this.id(input.corporationId, "корпорация");
    const amount = this.money(input.amount, "сумма инвестиции", { min: 1000, max: 100_000_000 });
    const cycles = input.cycles === undefined ? 1 : this.money(input.cycles, "срок", { min: 1, max: 20 });
    const key = this.id(input.idempotencyKey, "ключ операции");
    const deal = await this.db.$transaction(async (tx) => {
      const corporation = await tx.corporation.findFirst({ where: { id: corporationId, sessionId: actor.sessionId } });
      if (!corporation) throw new NotFoundException("Корпорация не найдена");
      await this.lockSession(tx, actor.sessionId);
      const previous = await tx.investmentDeal.findUnique({ where: { sessionId_idempotencyKey: { sessionId: actor.sessionId, idempotencyKey: key } } });
      if (previous) {
        if (previous.projectId !== projectId || previous.investorNumber !== investorNumber || previous.investorTeamId !== (team?.id ?? null) || previous.corporationId !== corporationId || previous.amount !== amount || previous.cycles !== cycles) throw new ConflictException("Ключ уже использован для другой сделки");
        return previous;
      }
      if (projectId && !await tx.assignment.count({ where: { id: projectId, sessionId: actor.sessionId, corporationId, kind: "PROJECT", status: "ACTIVE" } })) throw new ConflictException("Проект закрыт или принадлежит другой корпорации");
      if (team) await this.move(tx, actor.sessionId, team.id, -amount, "INVESTMENT_OUT", key, actor.id);
      else if (investorNumber) {
        const debit = await tx.investorAccount.updateMany({ where: { sessionId: actor.sessionId, number: investorNumber, balance: { gte: amount } }, data: { balance: { decrement: amount } } });
        if (!debit.count) throw new ConflictException("Недостаточно средств");
      }
      await tx.corporation.update({ where: { id: corporation.id }, data: { balance: { increment: amount } } });
      return tx.investmentDeal.create({ data: { sessionId: actor.sessionId, corporationId: corporation.id, projectId, investorTeamId: team?.id, investorNumber, amount, returnPerCycle: investmentReturn(amount), cycles, idempotencyKey: key } });
    });
    await this.publish(actor.sessionId, "funds");
    return deal;
  }

  async investorAccounts(token: string) {
    const actor = await this.require(token, ["ORGANIZER", "SERVICE"], ["SUPERADMIN", "INVESTOR_ADMIN", "INVESTOR"]);
    return this.db.investorAccount.findMany({ where: { sessionId: actor.sessionId, number: actor.role === "SERVICE" && actor.serviceRole === "INVESTOR" ? actor.slot : undefined }, select: { number: true, balance: true }, orderBy: { number: "asc" } });
  }

  async portfolio(token: string) {
    const actor = await this.require(token, ["PLAYER", "SERVICE", "ORGANIZER"], ["INVESTOR", "INVESTOR_ADMIN", "SUPERADMIN"]);
    if (actor.role === "PLAYER" && !actor.teamId) return [];
    const where = { sessionId: actor.sessionId, ...(actor.role === "PLAYER" ? { investorTeamId: actor.teamId } : actor.role === "SERVICE" && actor.serviceRole === "INVESTOR" ? { investorNumber: actor.slot } : {}) };
    const deals = await this.db.investmentDeal.findMany({ where, include: { project: { select: { title: true } }, corporation: { select: { name: true } } }, orderBy: [{ createdAt: "desc" }, { id: "desc" }] });
    return deals.map((item) => ({ ...item, createdAt: item.createdAt.toISOString() }));
  }

  async inspections(token: string, input: Json) {
    const actor = await this.require(token, ["SERVICE", "ORGANIZER"], ["INSPECTOR", "SUPERADMIN"]);
    if (input.action === "CREATE") {
      const teamId = this.id(input.teamId, "команда");
      const result = input.result === "VIOLATION" ? "VIOLATION" : "OK";
      const comment = this.optionalText(input.comment, 300);
      const fineAmount = result === "VIOLATION" ? this.money(input.fineAmount ?? 0, "штраф", { min: 0, max: 10_000_000 }) : 0;
      const key = this.id(input.idempotencyKey, "ключ операции");
      await this.db.$transaction(async (tx) => {
        await tx.inspection.create({ data: { sessionId: actor.sessionId, teamId, result, comment, fineAmount, idempotencyKey: key } });
        if (fineAmount > 0) {
          await this.move(tx, actor.sessionId, teamId, -fineAmount, "INSPECTION_FINE", key, actor.id);
          await tx.team.update({ where: { id: teamId }, data: { unpaidFines: { increment: fineAmount }, violations: { increment: 1 } } });
        }
      });
      await this.publish(actor.sessionId);
      return { ok: true };
    }
    const items = await this.db.inspection.findMany({ where: { sessionId: actor.sessionId }, orderBy: { createdAt: "desc" }, take: 200 });
    const teams = await this.db.team.findMany({ where: { sessionId: actor.sessionId }, select: { id: true, name: true } });
    const byTeam = new Map(teams.map((team) => [team.id, team.name]));
    return items.map((item) => ({ ...item, teamName: byTeam.get(item.teamId) ?? "—", createdAt: item.createdAt.toISOString() }));
  }

  async appeals(token: string, input: Json) {
    const actor = await this.require(token, ["PLAYER", "SERVICE", "ORGANIZER"], ["ADMINISTRATION_ADMIN", "SUPERADMIN"]);
    if (input.action === "CREATE") {
      if (actor.role !== "PLAYER") throw new ForbiddenException("Обращения пишут команды");
      await this.ensureOpen(actor);
      const team = await this.team(actor);
      const subject = this.text(input.subject, "тема", 140);
      const body = this.optionalText(input.body, 2000);
      const key = this.id(input.idempotencyKey, "ключ операции");
      const appeal = await this.db.mayorAppeal.create({ data: { sessionId: actor.sessionId, teamId: team.id, subject, body, idempotencyKey: key } });
      await this.notify(actor.sessionId, "Обращение к мэру", `${team.name}: ${subject}`, null, "ADMINISTRATION");
      await this.publish(actor.sessionId);
      return { id: appeal.id, status: appeal.status };
    }
    const where = actor.role === "PLAYER" ? { sessionId: actor.sessionId, teamId: actor.teamId ?? undefined } : { sessionId: actor.sessionId };
    const items = await this.db.mayorAppeal.findMany({ where, orderBy: { createdAt: "desc" }, take: 200 });
    const teams = await this.db.team.findMany({ where: { sessionId: actor.sessionId }, select: { id: true, name: true } });
    const byTeam = new Map(teams.map((team) => [team.id, team.name]));
    return items.map((item) => ({ ...item, teamName: byTeam.get(item.teamId) ?? "—", createdAt: item.createdAt.toISOString(), decidedAt: item.decidedAt?.toISOString() ?? null }));
  }

  async decideAppeal(token: string, id: string, input: Json) {
    const actor = await this.require(token, ["SERVICE", "ORGANIZER"], ["ADMINISTRATION_ADMIN", "SUPERADMIN"]);
    const appealId = this.id(id, "идентификатор обращения");
    if (input.decision !== "RESOLVE" && input.decision !== "REJECT") throw new BadRequestException("Укажите решение: RESOLVE или REJECT");
    const response = this.optionalText(input.response, 1000);
    const result = await this.db.mayorAppeal.updateMany({ where: { id: appealId, sessionId: actor.sessionId, status: "PENDING" }, data: { status: input.decision === "RESOLVE" ? "RESOLVED" : "REJECTED", response, decidedAt: new Date() } });
    if (!result.count) throw new ConflictException("Обращение уже рассмотрено");
    await this.publish(actor.sessionId);
    return { ok: true };
  }

  async achievements(token: string, input: Json) {
    const actor = await this.require(token, ["PLAYER", "SERVICE", "ORGANIZER"], ["SUPERADMIN"]);
    if (input.action === "CREATE") {
      if (actor.role === "PLAYER") throw new ForbiddenException();
      const code = this.text(input.code, "код достижения", 40).toUpperCase();
      const title = this.text(input.title, "название", 120);
      const description = this.optionalText(input.description, 300);
      const points = input.points === undefined ? 0 : this.money(input.points, "очки", { min: 0, max: 100_000 });
      const achievement = await this.db.achievement.upsert({ where: { code }, create: { code, title, description, points }, update: { title, description, points } });
      return achievement;
    }
    if (input.action === "AWARD") {
      if (actor.role === "PLAYER") throw new ForbiddenException();
      const achievementId = this.id(input.achievementId, "достижение");
      const teamId = this.id(input.teamId, "команда");
      const achievement = await this.db.achievement.findUniqueOrThrow({ where: { id: achievementId } });
      if (achievement.code === "ПРОФЕССИОНАЛЬНАЯ_ВЕРШИНА") throw new ConflictException("Личная награда присваивается при повышении до Senior");
      await this.db.team.findFirstOrThrow({ where: { id: teamId, sessionId: actor.sessionId } });
      await this.db.teamAchievement.upsert({ where: { achievementId_teamId: { achievementId, teamId } }, create: { achievementId, teamId, sessionId: actor.sessionId }, update: {} });
      return { ok: true };
    }
    const [items, awards, personalAwards] = await Promise.all([
      this.db.achievement.findMany({ orderBy: { createdAt: "asc" } }),
      this.db.teamAchievement.findMany({ where: { sessionId: actor.sessionId, ...(actor.role === "PLAYER" ? { teamId: actor.teamId ?? actor.id } : {}) } }),
      this.db.participantAchievement.findMany({ where: { participant: { sessionId: actor.sessionId }, ...(actor.role === "PLAYER" ? { participantId: actor.id } : {}) } }),
    ]);
    return { items, awards: [...awards, ...personalAwards] };
  }

  async notifications(token: string) {
    const actor = await this.require(token, ["PLAYER", "SERVICE", "ORGANIZER"], ["SUPERADMIN"]);
    const where = actor.role === "PLAYER"
      ? { sessionId: actor.sessionId, OR: [{ teamId: null, audience: { not: { startsWith: "player:" } } }, { audience: "player:" + actor.id }, ...(actor.teamId ? [{ teamId: actor.teamId, audience: { not: { startsWith: "player:" } } }] : [])] }
      : { sessionId: actor.sessionId };
    const items = await this.db.notification.findMany({ where, orderBy: { createdAt: "desc" }, take: 50 });
    return items.map((item) => ({ ...item, createdAt: item.createdAt.toISOString(), readAt: item.readAt?.toISOString() ?? null }));
  }

  async markNotificationsRead(token: string) {
    const actor = await this.require(token, ["PLAYER", "SERVICE", "ORGANIZER"], ["SUPERADMIN"]);
    const where = actor.role === "PLAYER"
      ? { sessionId: actor.sessionId, readAt: null, OR: [{ teamId: null, audience: { not: { startsWith: "player:" } } }, { audience: "player:" + actor.id }, ...(actor.teamId ? [{ teamId: actor.teamId, audience: { not: { startsWith: "player:" } } }] : [])] }
      : { sessionId: actor.sessionId, readAt: null };
    await this.db.notification.updateMany({ where, data: { readAt: new Date() } });
    return { ok: true };
  }

  async switchService(token: string, input: Json) {
    const actor = await this.require(token, ["SERVICE", "ORGANIZER"], ["SUPERADMIN"]);
    const role = String(input.role) as ServiceRole;
    const slot = this.money(input.slot ?? 1, "номер", { min: 1, max: role === "INVESTOR" ? 10 : 1 });
    if (!Object.hasOwn(ServiceRole, role) || role === "SUPERADMIN") throw new BadRequestException("Выберите службу");
    await this.ensureOpen(actor);
    const child = "delegated_" + this.token();
    await this.db.delegatedSession.create({ data: { sessionId: actor.sessionId, tokenHash: this.tokenHash(child), parentHash: this.tokenHash(token),
      actor: actor.role + ":" + actor.id, role, slot, expiresAt: new Date(Date.now() + 3600000), audit: { create: { operation: "Вход в службу", status: 201 } } } });
    return { token: child, sessionId: actor.sessionId, role: "SERVICE", serviceRole: role };
  }

  async returnFromService(token: string) {
    const result = await this.db.delegatedSession.updateMany({ where: { tokenHash: this.tokenHash(token), revokedAt: null }, data: { revokedAt: new Date() } });
    if (!result.count) throw new ConflictException("Режим службы уже завершён");
    return { ok: true };
  }

  async delegationAudit(token: string) {
    const actor = await this.require(token, ["SERVICE", "ORGANIZER"], ["SUPERADMIN"]);
    return this.db.delegationAudit.findMany({ where: { delegation: { sessionId: actor.sessionId } }, include: { delegation: { select: { actor: true, role: true, slot: true } } }, orderBy: { createdAt: "desc" }, take: 200 });
  }

  async reset(token: string, input: Json) {
    const actor = await this.require(token, ["SERVICE", "ORGANIZER"], ["SUPERADMIN"]);
    if (input.mode !== "PROGRESS" && input.mode !== "FULL") throw new BadRequestException("Укажите вид сброса");
    const full = input.mode === "FULL";
    const identity = this.tokenHash(token);
    const sessionId = actor.sessionId;
    if (input.action === "PREVIEW") {
      const challenge = randomUUID();
      const value = { challenge, actor: identity, full, until: Date.now() + 300000 };
      await this.db.serviceSetting.upsert({ where: { sessionId_key: { sessionId, key: "resetConfirmation" } }, create: { sessionId, key: "resetConfirmation", value }, update: { value } });
      return { challenge, phrase: full ? resetPhrase : null, details: "Текущая сессия вернётся в лобби. Будут обнулены балансы, циклы, карьера и баллы проектов, освобождены участки и удалены операции, здания, договоры, заявки, награды и уведомления. Перед сбросом сервер создаст архив PostgreSQL. " + (full ? "Будут также удалены участники, команды и корпорации этой сессии. Каталог магазина, цены и параметры игры вернутся к исходным. Служебные доступы и общие справочники сохранятся." : "Состав участников, команды, корпорации, настройки, доступы и каталоги сохранятся.") };
    }
    if (input.action !== "CONFIRM" || input.confirmed !== true || (full && input.phrase !== resetPhrase)) throw new BadRequestException("Требуется подтверждение сброса");
    const result = await resetGame(this.db, sessionId, full, this.id(input.challenge, "подтверждение"), identity);
    await this.publish(sessionId);
    return result;
  }

  async settings(token: string) {
    const actor = await this.require(token, ["ORGANIZER", "SERVICE"], ["SUPERADMIN"]);
    const rows = await this.db.serviceSetting.findMany({ where: { sessionId: actor.sessionId } });
    return Object.fromEntries(rows.map((row) => [row.key, row.value]));
  }

  async updateSettings(token: string, input: Json) {
    const actor = await this.require(token, ["ORGANIZER", "SERVICE"], ["SUPERADMIN"]);
    const key = this.text(input.key, "ключ настройки", 60);
    if (key.startsWith("reset")) throw new BadRequestException("Служебное имя настройки");
    if (key === "estateWearPercent") this.money(input.value, "износ", { min: 0, max: 100 });
    if (key === "careerTaskReward") this.money(input.value, "оплата работы", { min: 0, max: 1_000_000 });
    if (key === "investorCyclePayment") this.money(input.value, "выплата инвестору", { min: 0, max: 1_000_000 });
    if (input.value === undefined) throw new BadRequestException("Укажите значение");
    await this.db.serviceSetting.upsert({ where: { sessionId_key: { sessionId: actor.sessionId, key } }, create: { sessionId: actor.sessionId, key, value: input.value as object }, update: { value: input.value as object } });
    return { key, value: input.value };
  }


  // ================= НАУКА =================

  async saveEstatePatent(token: string, input: Json) {
    const actor = await this.require(token, ["SERVICE", "ORGANIZER"], ["SCIENCE_ADMIN", "SUPERADMIN"]);
    const sessionId = actor.sessionId;
    const corporationId = this.id(input.corporationId, "корпорация");
    const estateId = input.estateId ? this.id(input.estateId, "здание") : null;
    const category = this.text(input.category, "категория", 100);
    const bonus = this.money(input.bonus, "процент", { min: 0, max: 100 });
    const name = this.text(input.name, "название", 140);
    const description = this.text(input.description, "описание", 2000);
    const result = await this.db.$transaction(async tx => {
      await this.lockSession(tx, sessionId);
      const session = await tx.gameSession.findUniqueOrThrow({ where: { id: sessionId } });
      if (session.status === "FINISHED") throw new ConflictException("Игра завершена");
      await tx.corporation.findFirstOrThrow({ where: { sessionId, id: corporationId } });
      if (estateId) await tx.estate.findFirstOrThrow({ where: { sessionId, ownerId: corporationId, id: estateId, retired: false, template: { category } } });
      else await tx.objectType.findFirstOrThrow({ where: { category, active: true } });
      const previous = input.patentId ? await tx.estatePatentVersion.findFirstOrThrow({ where: { sessionId, patentId: this.id(input.patentId, "патент") }, orderBy: { version: "desc" } }) : null;
      if (previous && input.version !== previous.version) throw new ConflictException("Патент изменился, обновите данные");
      const effectiveQuarter = Math.max(1, session.currentQuarter);
      const lastQuarter = input.lastQuarter ? this.money(input.lastQuarter, "последний цикл", { min: 1, max: 1000 }) : null;
      return tx.estatePatentVersion.create({ data: { sessionId, patentId: previous?.patentId ?? randomUUID(), version: (previous?.version ?? 0) + 1,
        corporationId, estateId, category, name, description, bonus, active: input.active !== false, effectiveQuarter, lastQuarter, actor: actor.id } });
    });
    await this.publish(sessionId);
    return result;
  }

  async science(token: string) {
    const actor = await this.require(token, ["SERVICE", "ORGANIZER"], ["SCIENCE_ADMIN", "SUPERADMIN"]);
    const [patents, objectTypes] = await Promise.all([
      this.db.patent.findMany({ where: { sessionId: actor.sessionId }, orderBy: { createdAt: "desc" }, take: 200, include: { ownedObject: { include: { objectType: true } } } }),
      this.db.objectType.findMany({ where: { active: true }, select: { code: true, label: true, category: true, incomePerCycle: true } }),
    ]);
    const teams = await this.db.team.findMany({ where: { sessionId: actor.sessionId }, select: { id: true, name: true } });
    const byTeam = new Map(teams.map((team) => [team.id, team.name]));
    return {
      estateVersions: await this.db.estatePatentVersion.findMany({ where: { sessionId: actor.sessionId }, orderBy: { createdAt: "desc" } }),
      corporations: await this.db.corporation.findMany({ where: { sessionId: actor.sessionId }, select: { id: true, name: true } }),
      estates: await this.db.estate.findMany({ where: { sessionId: actor.sessionId, retired: false }, select: { id: true, ownerId: true, template: { select: { category: true, label: true } } } }),
      patents: patents.map((item) => ({
        id: item.id,
        teamId: item.teamId,
        teamName: byTeam.get(item.teamId) ?? "—",
        name: item.name,
        industry: item.industry,
        duration: item.duration,
        coefficient: item.coefficientBasisPoints / 10_000,
        registeredQuarter: item.registeredQuarter,
        objectLabel: item.ownedObject?.objectType.label ?? null,
      })),
      objectTypes,
    };
  }

  // ================= ГОРОДСКИЕ ТЕНДЕРЫ (100 из документа) =================

  async cityTenders(token: string) {
    const actor = await this.require(token, ["PLAYER", "SERVICE", "ORGANIZER"], ["ADMINISTRATION_ADMIN", "SUPERADMIN"]);
    const [catalog, bids] = await Promise.all([
      this.db.cityTenderCatalog.findMany({ where: { active: true }, orderBy: { number: "asc" } }),
      this.db.tenderBid.findMany({ where: { sessionId: actor.sessionId }, orderBy: { createdAt: "desc" }, take: 300 }),
    ]);
    const teams = await this.db.team.findMany({ where: { sessionId: actor.sessionId }, select: { id: true, name: true } });
    const byTeam = new Map(teams.map((team) => [team.id, team.name]));
    const takenCatalogIds = new Set(bids.filter((bid) => bid.status === "APPROVED").map((bid) => bid.catalogId));
    const myBids = actor.role === "PLAYER" ? bids.filter((bid) => bid.teamId === actor.teamId) : bids;
    return {
      catalog: catalog.map((item) => ({
        ...item,
        taken: takenCatalogIds.has(item.id),
        bidsCount: bids.filter((bid) => bid.catalogId === item.id).length,
        myBid: actor.role === "PLAYER" ? bids.find((bid) => bid.catalogId === item.id && bid.teamId === actor.teamId) ?? null : null,
      })),
      bids: myBids.map((item) => ({
        ...item,
        createdAt: item.createdAt.toISOString(),
        decidedAt: item.decidedAt?.toISOString() ?? null,
        teamName: byTeam.get(item.teamId) ?? "—",
        catalog: catalog.find((entry) => entry.id === item.catalogId) ?? null,
      })),
    };
  }

  async submitTenderBid(token: string, input: Json) {
    const actor = await this.require(token, ["PLAYER"]);
    await this.ensureOpen(actor);
    const team = await this.team(actor);
    const catalogId = this.id(input.catalogId, "тендер");
    const solution = this.text(input.solution, "решение по тендеру", 4000);
    const key = this.id(input.idempotencyKey, "ключ операции");
    const catalog = await this.db.cityTenderCatalog.findUnique({ where: { id: catalogId } });
    if (!catalog || !catalog.active) throw new NotFoundException("Тендер не найден");
    const taken = await this.db.tenderBid.findFirst({ where: { sessionId: actor.sessionId, catalogId, status: "APPROVED" } });
    if (taken) throw new ConflictException("Этот тендер уже выигран другой компанией");
    const duplicate = await this.db.tenderBid.findFirst({ where: { sessionId: actor.sessionId, catalogId, teamId: team.id, status: { in: ["PENDING", "APPROVED"] } } });
    if (duplicate) throw new ConflictException("Заявка по этому тендеру уже подана");
    const bid = await this.db.tenderBid.create({ data: { sessionId: actor.sessionId, catalogId, teamId: team.id, solution, idempotencyKey: key } });
    await this.notify(actor.sessionId, "Заявка на тендер", team.name + ": №" + catalog.number + " " + catalog.title, null, "ADMINISTRATION");
    await this.publish(actor.sessionId);
    return { id: bid.id, status: bid.status, budget: catalog.budget };
  }

  async decideTenderBid(token: string, id: string, input: Json) {
    const actor = await this.require(token, ["SERVICE", "ORGANIZER"], ["ADMINISTRATION_ADMIN", "SUPERADMIN"]);
    const bidId = this.id(id, "идентификатор заявки");
    const decision = normalizeDecision(input.decision, ["APPROVE", "REJECT"]);
    const note = this.optionalText(input.note, 500);
    const result = await this.db.$transaction(async (tx) => {
      await this.lockSession(tx, actor.sessionId);
      const bid = await tx.tenderBid.findFirst({ where: { id: bidId, sessionId: actor.sessionId }, include: { catalog: true } });
      if (!bid) throw new NotFoundException("Заявка не найдена");
      if (bid.status !== "PENDING") throw new ConflictException("Заявка уже рассмотрена");
      if (decision === "REJECT") {
        await tx.tenderBid.update({ where: { id: bid.id }, data: { status: "REJECTED", reviewerNote: note, decidedAt: new Date(), decidedBy: actor.id } });
        return { status: "REJECTED", payout: 0 };
      }
      // Правило из документа: один тендер может выиграть только одна компания.
      const winner = await tx.tenderBid.findFirst({ where: { sessionId: actor.sessionId, catalogId: bid.catalogId, status: "APPROVED" } });
      if (winner) throw new ConflictException("Тендер уже выигран другой компанией");
      const payout = bid.catalog.budget;
      await tx.tenderBid.update({ where: { id: bid.id }, data: { status: "APPROVED", payout, reviewerNote: note, decidedAt: new Date(), decidedBy: actor.id } });
      await this.move(tx, actor.sessionId, bid.teamId, payout, "CITY_TENDER_PAYOUT", "bid:" + bid.id, actor.id);
      return { status: "APPROVED", payout };
    });
    await this.notify(actor.sessionId, result.status === "APPROVED" ? "Тендер выигран" : "Заявка отклонена", note || "Решение администрации", null, "ADMINISTRATION");
    await this.publish(actor.sessionId);
    return result;
  }

  // ================= ПРОФЕССИИ И ЗАДАНИЯ =================

  async submitWork(token: string, input: Json) {
    const actor = await this.require(token, ["PLAYER"]);
    const answer = this.text(input.answer, "ответ", 6000);
    const taskId = this.id(input.taskId, "задание");
    const result = await this.db.$transaction(async tx => {
      await this.lockSession(tx, actor.sessionId);
      const session = await tx.gameSession.findUniqueOrThrow({ where: { id: actor.sessionId } });
      const phase = session.startsAt && matchPhaseAt(session.startsAt, session.quarterDurationSec, session.totalQuarters, new Date(), session.negotiationAfterCycles);
      if (session.status !== "ACTIVE" || phase?.kind !== "CYCLE") throw new ConflictException("Дождитесь активного цикла");
      const player = await tx.participant.findUniqueOrThrow({ where: { id: actor.id } });
      const task = await tx.professionTask.findUniqueOrThrow({ where: { id: taskId }, include: { profession: true } });
      const previous = await tx.careerSubmission.findUnique({ where: { participantId_taskId: { participantId: actor.id, taskId } } });
      if (previous?.status === "REVISION") return tx.careerSubmission.update({ where: { id: previous.id }, data: { answer, status: "PENDING" } });
      const ordinal = await tx.professionTask.count({ where: { professionId: task.professionId, level: task.level, number: { lte: task.number } } });
      if (previous || task.level !== player.careerLevel || task.profession.code !== player.professionCode || ordinal > (task.level === 3 ? 7 : 5)) throw new ConflictException("Это задание недоступно");
      const occupied = await tx.careerSubmission.count({ where: { participantId: actor.id, OR: [{ quarter: phase.quarter }, { status: { in: ["PENDING", "REVISION"] } }] } });
      if (occupied) throw new ConflictException("Уже есть работа в этом цикле или на проверке");
      const setting = await tx.serviceSetting.findUnique({ where: { sessionId_key: { sessionId: actor.sessionId, key: "careerTaskReward" } } });
      const reward = typeof setting?.value === "number" ? setting.value : 1000;
      return tx.careerSubmission.create({ data: { participantId: actor.id, taskId, quarter: phase.quarter, reward, answer } });
    });
    await this.publish(actor.sessionId);
    return result;
  }

  async reviewWork(token: string, id: string, input: Json) {
    const actor = await this.require(token, ["ORGANIZER", "SERVICE"], ["CAREER_ADMIN", "SUPERADMIN"]);
    const status = this.text(input.status, "решение", 20);
    if (!["APPROVED", "REJECTED", "REVISION"].includes(status)) throw new BadRequestException("Неизвестное решение");
    const comment = status === "APPROVED" ? this.optionalText(input.comment) : this.text(input.comment, "комментарий", 500);
    await this.db.$transaction(async tx => {
      await this.lockSession(tx, actor.sessionId);
      const work = await tx.careerSubmission.findFirst({ where: { id: this.id(id, "работа"), participant: { sessionId: actor.sessionId } }, include: { participant: true } });
      if (!work || work.status !== "PENDING") throw new ConflictException("Работа уже рассмотрена или отсутствует");
      await tx.careerSubmission.update({ where: { id }, data: { status, comment, reviewedAt: new Date(), reviewerId: actor.id } });
      if (status !== "APPROVED") return;
      const progress = work.participant.careerProgress + 1;
      const promote = progress >= 2 && work.participant.careerLevel < 3;
      const player = await tx.participant.update({ where: { id: work.participantId }, data: {
        personalBalance: { increment: work.reward }, careerLevel: work.participant.careerLevel + Number(promote),
        careerProgress: promote ? 0 : progress,
      } });
      if (promote) {
        if (player.careerLevel === 3) {
          const achievement = await tx.achievement.findUniqueOrThrow({ where: { code: "ПРОФЕССИОНАЛЬНАЯ_ВЕРШИНА" } });
          await tx.participantAchievement.createMany({ data: [{ achievementId: achievement.id, participantId: player.id }], skipDuplicates: true });
        }
        const level = player.careerLevel === 2 ? "Middle" : "Senior";
        await tx.notification.create({ data: { sessionId: actor.sessionId, audience: "player:" + player.id,
          title: "Карьерное повышение", body: "Ваш новый уровень — " + level } });
      }
      await tx.personalEntry.create({ data: { participantId: player.id, amount: work.reward, balanceAfter: player.personalBalance, operationKey: "career:" + id, reason: "Оплата профессионального задания" } });
    });
    await this.publish(actor.sessionId);
    return { status };
  }

  async professions(token: string, input: Json) {
    const actor = await this.require(token, ["PLAYER", "SERVICE", "ORGANIZER"], ["CAREER_ADMIN", "CAREER_HEAD", "SUPERADMIN"]);
    const professionCode = typeof input.professionCode === "string" ? input.professionCode : null;
    const level = input.level === undefined ? null : Number(input.level);

    const professions = await this.db.profession.findMany({ orderBy: { name: "asc" } });
    const tasks = await this.db.professionTask.findMany({
      where: {
        ...(professionCode ? { profession: { code: professionCode } } : {}),
        ...(level ? { level } : {}),
      },
      orderBy: [{ level: "asc" }, { number: "asc" }],
      include: { profession: { select: { code: true, name: true } } },
    });

    const awards = actor.role === "PLAYER" && actor.teamId
      ? await this.db.teamAchievement.findMany({ where: { sessionId: actor.sessionId, teamId: actor.teamId }, select: { achievementId: true } })
      : [];

    return {
      profile: actor.role === "PLAYER" ? await this.db.participant.findUnique({ where: { id: actor.id }, select: { professionCode: true, personalBalance: true, careerLevel: true, careerProgress: true } }) : null,
      submissions: await this.db.careerSubmission.findMany({ where: { participant: { sessionId: actor.sessionId }, participantId: actor.role === "PLAYER" ? actor.id : undefined }, include: { participant: { select: { displayName: true } }, task: { select: { task: true } } }, orderBy: { createdAt: "desc" }, take: 200 }),
      professions,
      tasks: tasks.map((t) => ({
        id: t.id,
        professionCode: t.profession.code,
        professionName: t.profession.name,
        level: t.level,
        number: t.number,
        task: t.task,
        answer: actor.role === "PLAYER" ? undefined : t.answer,
        bonus: t.bonus,
      })),
      awardedAchievementIds: [...awards, ...(actor.role === "PLAYER" ? await this.db.participantAchievement.findMany({ where: { participantId: actor.id }, select: { achievementId: true } }) : [])].map(a => a.achievementId),
    };
  }

  async teamNames(token: string) {
    const actor = await this.require(token, ["PLAYER", "ORGANIZER", "SERVICE"], ["SUPERADMIN"]);
    const names = await this.db.teamNameCatalog.findMany({ orderBy: { name: "asc" }, select: { name: true } });
    const used = await this.db.team.findMany({ where: { sessionId: actor.sessionId }, select: { name: true } });
    const usedSet = new Set(used.map((t) => t.name.toUpperCase()));
    return names.map((n) => ({ name: n.name, available: !usedSet.has(n.name.toUpperCase()) }));
  }

  // ---------- сервисные коды ----------


  async serviceCodes(token: string) {
    const actor = await this.require(token, ["ORGANIZER"]);
    const credentials = await this.db.$transaction(async tx => {
      await this.lockSession(tx, actor.sessionId);
      const where = { sessionId: actor.sessionId, purpose: "SERVICE_LOGIN" as const, revokedAt: null };
      const rows = await tx.joinCredential.findMany({ where });
      const missing = Array.from({ length: 10 }, (_, index) => index + 1)
        .filter(slot => !rows.some(row => row.serviceRole === "INVESTOR" && row.slot === slot));
      if (!missing.length) return rows;
      const used = new Set(rows.map(row => row.secretHash));
      for (const slot of missing) {
        let code = this.serviceCode();
        while (used.has(this.codeHash(code))) code = this.serviceCode();
        used.add(this.codeHash(code));
        await tx.joinCredential.create({ data: { sessionId: actor.sessionId, purpose: "SERVICE_LOGIN", serviceRole: "INVESTOR", slot, secretHash: this.codeHash(code), secretCipher: this.encrypt(code), usesLimit: 1 } });
      }
      return tx.joinCredential.findMany({ where });
    });
    const sessions = await this.db.serviceSession.findMany({ where: { gameSessionId: actor.sessionId, revokedAt: null }, select: { serviceRole: true, slot: true } });
    const online = new Set(sessions.map((item) => item.serviceRole + item.slot));
    return credentials.filter((item) => item.serviceRole).map((item) => ({
      serviceRole: item.serviceRole, slot: item.slot,
      code: this.decrypt(item.secretCipher),
      used: item.usedCount > 0,
      online: online.has(item.serviceRole! + item.slot),
    }));
  }

  async rotateServiceCode(token: string, serviceRole: string, slot: number) {
    const actor = await this.require(token, ["ORGANIZER"]);
    if (!Object.values(ServiceRole).includes(serviceRole as ServiceRole)) throw new BadRequestException("Неизвестная служба");
    const code = this.serviceCode();
    const updated = await this.db.joinCredential.updateMany({
      where: { sessionId: actor.sessionId, purpose: "SERVICE_LOGIN", slot, serviceRole: serviceRole as ServiceRole },
      data: { secretHash: this.codeHash(code), secretCipher: this.encrypt(code), usedCount: 0, revokedAt: null },
    });
    if (!updated.count) throw new NotFoundException("Код службы не найден");
    await this.db.serviceSession.updateMany({ where: { gameSessionId: actor.sessionId, slot, serviceRole: serviceRole as ServiceRole }, data: { revokedAt: new Date() } });
    return { serviceRole, code };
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
}
