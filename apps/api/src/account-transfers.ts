import { BadRequestException, ConflictException, NotFoundException } from "@nestjs/common";
import { Prisma, ServiceRole } from "@prisma/client";
import type { PlatformActor } from "./platform.service.js";

export function ownAccount(actor: PlatformActor) {
  if (actor.role === "PLAYER") return "player:" + actor.id;
  if (actor.role === "ORGANIZER") return "service:SUPERADMIN";
  if (actor.serviceRole === "INVESTOR") return "investor:" + actor.slot;
  return "service:" + actor.serviceRole;
}

export async function accountDirectory(tx: Prisma.TransactionClient, sessionId: string, accounts?: Set<string>) {
  const ids = (prefix: string) => accounts && [...accounts].filter(id => id.startsWith(prefix)).map(id => id.slice(prefix.length));
  const [players, corporations, services, investors] = await Promise.all([
    tx.participant.findMany({ where: { sessionId, disqualifiedAt: null, id: { in: ids("player:") } }, select: { id: true, displayName: true, personalBalance: true } }),
    tx.corporation.findMany({ where: { sessionId, id: { in: ids("corp:") } }, select: { id: true, name: true, balance: true } }),
    tx.serviceAccount.findMany({ where: { sessionId } }),
    tx.investorAccount.findMany({ where: { sessionId } }),
  ]);
  return [
    ...players.map(p => ({ id: "player:" + p.id, name: p.displayName || p.id, balance: p.personalBalance })),
    ...corporations.map(c => ({ id: "corp:" + c.id, name: c.name, balance: c.balance })),
    ...Object.values(ServiceRole).filter(role => role !== "INVESTOR" && (!accounts || accounts.has("service:" + role))).map(role => ({ id: "service:" + role, name: role,
      balance: role === "BANK_ADMIN" || role === "SUPERADMIN" ? null : services.find(s => s.role === role)?.balance ?? 0 })),
    ...investors.filter(a => !accounts || accounts.has("investor:" + a.number)).map(a => ({ id: "investor:" + a.number, name: "Инвестор №" + a.number, balance: a.balance })),
  ];
}

async function changeBalance(tx: Prisma.TransactionClient, sessionId: string, key: string, delta: number) {
  const [kind, id] = key.split(":");
  const required = delta < 0 ? { gte: -delta } : { lte: 2147483647 - delta };
  const change = { increment: delta };
  let result;
  if (kind === "service") {
    if (!Object.hasOwn(ServiceRole, id) || id === "INVESTOR") throw new NotFoundException("Неизвестная служба");
    if (id === "SUPERADMIN" || id === "BANK_ADMIN") return;
    const role = id as ServiceRole;
    await tx.serviceAccount.upsert({ where: { sessionId_role: { sessionId, role } }, create: { sessionId, role }, update: {} });
    result = await tx.serviceAccount.updateMany({ where: { sessionId, role, balance: required }, data: { balance: change } });
  } else if (kind === "investor" && /^(10|[1-9])$/.test(id)) {
    result = await tx.investorAccount.updateMany({ where: { sessionId, number: Number(id), balance: required }, data: { balance: change } });
  } else if (kind === "player") {
    result = await tx.participant.updateMany({ where: { sessionId, id, personalBalance: required, disqualifiedAt: null }, data: { personalBalance: change } });
  } else if (kind === "corp") {
    result = await tx.corporation.updateMany({ where: { sessionId, id, balance: required }, data: { balance: change } });
  } else throw new BadRequestException("Неизвестный тип счёта");
  if (!result.count) throw new ConflictException("Проверьте счёт и доступный остаток");
}

type Transfer = { sessionId: string; source: string; destination: string; amount: number; comment: string; actor: string; quarter: number; operationKey: string; reversalOf?: string };
export async function transferFunds(tx: Prisma.TransactionClient, data: Transfer) {
  if (!Number.isSafeInteger(data.amount) || data.amount < 1 || data.amount > 2147483647 || data.source === data.destination) throw new BadRequestException("Проверьте сумму и получателя");
  const accountId = /^(?:(?:corp|player):[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}|investor:(?:10|[1-9])|service:[A-Z_]+)$/;
  if (![data.source, data.destination].every(key => accountId.test(key))) throw new BadRequestException("Некорректный счёт");
  const previous = await tx.accountTransfer.findUnique({ where: { sessionId_operationKey: { sessionId: data.sessionId, operationKey: data.operationKey } } });
  if (previous) {
    if (previous.actor !== data.actor || previous.source !== data.source || previous.destination !== data.destination || previous.amount !== data.amount || previous.comment !== data.comment) throw new ConflictException("Ключ операции занят");
    return previous;
  }
  await changeBalance(tx, data.sessionId, data.source, -data.amount);
  await changeBalance(tx, data.sessionId, data.destination, data.amount);
  return tx.accountTransfer.create({ data });
}
