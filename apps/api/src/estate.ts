import { BadRequestException, ConflictException, ForbiddenException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { transferFunds } from "./account-transfers.js";
import type { PlatformActor } from "./platform.service.js";

export function estateIncome(base: number, level: number, cycles: number, wear: number, bonus = 0) {
  return Math.floor(base * (100 + 10 * (level - 1)) * Math.max(0, 100 - wear * Math.floor(cycles / 5)) * (100 + bonus) / 1000000);
}
export async function activeEstatePatents(tx: Prisma.TransactionClient, sessionId: string, quarter: number) {
  const versions = await tx.estatePatentVersion.findMany({ where: { sessionId, effectiveQuarter: { lte: quarter } }, orderBy: [{ patentId: "asc" }, { version: "desc" }], distinct: ["patentId"] });
  return versions.filter(p => p.active && (p.lastQuarter === null || p.lastQuarter >= quarter));
}
export function patentsForEstate(patents: Awaited<ReturnType<typeof activeEstatePatents>>, asset: { id: string; ownerId: string; template: { category: string } }) {
  return patents.filter(p => p.corporationId === asset.ownerId && (p.estateId ? p.estateId === asset.id : p.category === asset.template.category));
}
export async function wearRate(tx: Prisma.TransactionClient, sessionId: string) {
  const value = (await tx.serviceSetting.findUnique({ where: { sessionId_key: { sessionId, key: "estateWearPercent" } } }))?.value;
  return typeof value === "number" ? value : 5;
}
export async function settleEstates(tx: Prisma.TransactionClient, sessionId: string, quarter: number) {
  const assets = await tx.estate.findMany({ where: { sessionId, retired: false, tileId: { not: null }, firstQuarter: { lte: quarter } }, include: { template: { select: { category: true } } } });
  if (!assets.length) return;
  const wear = await wearRate(tx, sessionId);
  const patents = await activeEstatePatents(tx, sessionId, quarter);
  for (const asset of assets) {
    let tenant = asset.tenantId;
    if (tenant && asset.installment && quarter > (asset.prepaidQuarter ?? 0) && quarter <= (asset.lastRentalQuarter ?? 0)) {
      const payer = await tx.corporation.findUniqueOrThrow({ where: { id: tenant } });
      if (payer.balance < asset.installment) tenant = null;
      else await transferFunds(tx, { sessionId, source: "corp:" + tenant, destination: "corp:" + asset.ownerId, amount: asset.installment, comment: "Аренда за цикл", actor: "system", quarter, operationKey: "estate:rent:" + asset.id + ":" + quarter });
    }
    const recipient = tenant && quarter <= (asset.lastRentalQuarter ?? 0) ? tenant : asset.ownerId;
    const amount = estateIncome(asset.baseIncome, asset.level, asset.operatingCycles, wear, patentsForEstate(patents, asset).reduce((sum, p) => sum + p.bonus, 0));
    if (amount) await transferFunds(tx, { sessionId, source: "service:BANK_ADMIN", destination: "corp:" + recipient, amount, comment: "Доход здания", actor: "system", quarter, operationKey: "estate:income:" + asset.id + ":" + quarter });
    const expires = asset.lastRentalQuarter !== null && (!tenant || asset.lastRentalQuarter <= quarter);
    await tx.estate.update({ where: { id: asset.id }, data: { revision: { increment: 1 }, operatingCycles: { increment: 1 }, ...(expires ? { tenantId: null, lastRentalQuarter: null, installment: 0, prepaidQuarter: null } : {}) } });
  }
}

export async function tradeEstate(tx: Prisma.TransactionClient, actor: PlatformActor, input: Record<string, unknown>) {
  const sessionId = actor.sessionId;
  await tx.$queryRaw`SELECT id FROM game_sessions WHERE id = ${sessionId}::uuid FOR UPDATE`;
  const session = await tx.gameSession.findUniqueOrThrow({ where: { id: sessionId } });
  if (session.status === "FINISHED" || session.status === "PAUSED") throw new ConflictException("Игровые операции закрыты");
  const key = String(input.key);
  if (!/^[a-f0-9-]{36}$/i.test(key)) throw new BadRequestException("Некорректный ключ операции");
  const payload = JSON.stringify(input, Object.keys(input).sort());
  const previous = await tx.estateAction.findUnique({ where: { sessionId_operationKey: { sessionId, operationKey: key } } });
  if (previous) {
    if (previous.actor !== actor.id || previous.payload !== payload) throw new ConflictException("Ключ операции занят");
    return { id: previous.estateId };
  }
  const action = input.action;
  const review = action === "APPROVE_MOVE" || action === "REJECT_MOVE";
  const corp = String(input.corporationId ?? "");
  if (review) {
    if (actor.role !== "ORGANIZER" && !(actor.role === "SERVICE" && ["CITYBUILD_ADMIN", "SUPERADMIN"].includes(actor.serviceRole))) throw new ForbiddenException();
  } else if (actor.role !== "PLAYER" || !actor.teamId || !await tx.corporationMember.count({ where: { corporationId: corp, teamId: actor.teamId, corporation: { sessionId } } })) throw new ForbiddenException("Доступ к имуществу корпорации закрыт");
  const quarter = Math.max(1, session.currentQuarter);
  const pay = (source: string, destination: string, amount: number, comment: string) => transferFunds(tx, { sessionId, source, destination, amount, comment, actor: actor.id, quarter, operationKey: "estate:" + key });
  let estateId: string;
  let before: Prisma.InputJsonObject = { purchased: true };
  if (action === "BUY") {
    const type = await tx.objectType.findFirstOrThrow({ where: { id: String(input.templateId), active: true }, include: { prices: { where: { sessionId } } } });
    const price = type.prices[0]?.currentPrice ?? type.purchaseBasePrice;
    if (input.price !== price) throw new ConflictException("Цена изменилась");
    if (await tx.estate.count({ where: { sessionId, templateId: type.id, retired: false } }) >= type.cityLimit) throw new ConflictException("Исчерпан городской лимит");
    await pay("corp:" + corp, "service:SHOP_ADMIN", price, "Покупка здания");
    estateId = (await tx.estate.create({ data: { sessionId, ownerId: corp, templateId: type.id, purchasePrice: price, baseIncome: type.incomePerCycle } })).id;
  } else {
    const asset = await tx.estate.findFirstOrThrow({ where: { sessionId, id: String(input.estateId), retired: false }, include: { orders: { where: { status: "OPEN" } } } });
    estateId = asset.id;
    const order = asset.orders[0];
    before = { ownerId: asset.ownerId, tileId: asset.tileId, level: asset.level, firstQuarter: asset.firstQuarter,
      tenantId: asset.tenantId, lastRentalQuarter: asset.lastRentalQuarter, orderId: order?.id ?? null };
    const update = (data: Prisma.EstateUncheckedUpdateInput) => tx.estate.update({ where: { id: estateId }, data });
    if (!review && action !== "TAKE" && asset.ownerId !== corp) throw new ForbiddenException();
    if (action === "TAKE") {
      if (order?.recipientId && order.recipientId !== corp) throw new ForbiddenException("Предложение адресовано другой корпорации");
      if (!order || order.id !== input.orderId || !["SELL", "RENT"].includes(order.kind) || asset.ownerId === corp || asset.tenantId) throw new ConflictException("Предложение недоступно");
      await pay("corp:" + corp, "corp:" + asset.ownerId, order.price, order.kind === "RENT" ? "Аренда здания" : "Продажа здания");
      await update(order.kind === "SELL" ? { ownerId: corp } : { tenantId: corp, installment: order.perCycle ? order.price : 0, prepaidQuarter: Math.max(quarter, asset.firstQuarter ?? quarter), lastRentalQuarter: Math.max(quarter, asset.firstQuarter ?? quarter) + order.duration - 1 });
      await tx.estateOrder.update({ where: { id: order.id }, data: { status: "COMPLETED", buyerId: corp } });
    } else if (review || action === "CANCEL") {
      if (!order || order.id !== input.orderId || (review && order.kind !== "MOVE")) throw new ConflictException("Заявка недоступна");
      if (action === "APPROVE_MOVE") {
        const claimed = await tx.mapTile.updateMany({ where: { id: order.tileId!, sessionId, status: "FREE" }, data: { status: "BUILT" } });
        if (!claimed.count) throw new ConflictException("Участок занят");
        await tx.mapTile.update({ where: { id: asset.tileId! }, data: { status: "FREE" } });
        await update({ tileId: order.tileId });
      }
      await tx.estateOrder.update({ where: { id: order.id }, data: { status: action === "APPROVE_MOVE" ? "COMPLETED" : "CANCELLED" } });
    } else {
      if (order || asset.tenantId) throw new ConflictException("Здание участвует в другой сделке");
      if (action === "PLACE" || action === "MOVE") {
        const tile = await tx.mapTile.findFirstOrThrow({ where: { sessionId, id: String(input.tileId), status: "FREE" } });
        if (action === "PLACE" && !asset.tileId) {
          await tx.mapTile.update({ where: { id: tile.id }, data: { status: "BUILT" } });
          await update({ tileId: tile.id, firstQuarter: session.currentQuarter + 1 });
        } else if (action === "MOVE" && asset.tileId) await tx.estateOrder.create({ data: { estateId, ownerId: corp, kind: "MOVE", tileId: tile.id } });
        else throw new ConflictException("Проверьте текущее размещение здания");
      } else if (action === "SELL" || action === "RENT") {
        const price = Number(input.price);
        const duration = action === "RENT" ? Number(input.duration) : 0;
        if (!Number.isSafeInteger(price) || price < 1 || price > 100_000_000 || !Number.isInteger(duration) || (action === "RENT" && (!asset.tileId || duration < 1 || duration > 100))) throw new BadRequestException("Проверьте цену, размещение и срок");
        const recipientId = input.recipientId ? String(input.recipientId) : null;
        if (recipientId && (recipientId === corp || !await tx.corporation.count({ where: { sessionId, id: recipientId } }))) throw new BadRequestException("Проверьте получателя предложения");
        await tx.estateOrder.create({ data: { estateId, ownerId: corp, kind: action, price, duration, recipientId, perCycle: action === "RENT" && input.perCycle === true } });
      } else if (action === "CITY") {
        const price = Math.floor(asset.purchasePrice / 4);
        if (price) await pay("service:BANK_ADMIN", "corp:" + corp, price, "Городской выкуп");
        if (asset.tileId) await tx.mapTile.update({ where: { id: asset.tileId }, data: { status: "FREE" } });
        await update({ retired: true, tileId: null });
      } else if (action === "UPGRADE") {
        if (asset.level >= 5) throw new ConflictException("Достигнут максимальный уровень");
        await pay("corp:" + corp, "service:SHOP_ADMIN", Math.max(1, Math.floor(asset.purchasePrice / 5)), "Модернизация");
        await update({ level: { increment: 1 } });
      } else throw new BadRequestException("Неизвестная операция");
    }
  }
  const updated = await tx.estate.update({ where: { id: estateId }, data: { revision: { increment: 1 } }, select: { revision: true } });
  await tx.estateAction.create({ data: { sessionId, operationKey: key, actor: actor.id, payload, estateId, beforeState: before, afterRevision: updated.revision } });
  return { id: estateId };
}

export async function reverseEstateTransfer(tx: Prisma.TransactionClient, sessionId: string, operationKey: string) {
  if (operationKey.startsWith("estate:income:") || operationKey.startsWith("estate:rent:")) return;
  const receipt = await tx.estateAction.findUnique({
    where: { sessionId_operationKey: { sessionId, operationKey: operationKey.slice(7) } }, include: { estate: true },
  });
  if (!receipt?.beforeState || receipt.afterRevision !== receipt.estate.revision) {
    throw new ConflictException("После сделки состояние здания изменилось или отсутствует исходная запись. Требуется отдельное решение администратора.");
  }
  const estate = receipt.estate;
  const previous = receipt.beforeState as {
    purchased?: boolean; ownerId: string; tileId: string | null; level: number; firstQuarter: number | null;
    tenantId: string | null; lastRentalQuarter: number | null; orderId: string | null;
  };
  if (previous.purchased) {
    await tx.estate.update({ where: { id: estate.id }, data: { retired: true, revision: { increment: 1 } } });
    return;
  }
  if (previous.tileId && previous.tileId !== estate.tileId) {
    const claimed = await tx.mapTile.updateMany({ where: { id: previous.tileId, sessionId, status: "FREE" }, data: { status: "BUILT" } });
    if (!claimed.count) throw new ConflictException("Прежний участок уже занят");
  }
  if (previous.orderId) {
    const reopened = await tx.estateOrder.updateMany({ where: { id: previous.orderId, estateId: estate.id, status: "COMPLETED" }, data: { status: "OPEN", buyerId: null } });
    if (!reopened.count) throw new ConflictException("Договор уже изменён");
  }
  await tx.estate.update({ where: { id: estate.id }, data: {
    ownerId: previous.ownerId, tileId: previous.tileId, level: previous.level, firstQuarter: previous.firstQuarter,
    tenantId: previous.tenantId, lastRentalQuarter: previous.lastRentalQuarter, installment: 0, prepaidQuarter: null, retired: false, revision: { increment: 1 },
  } });
}