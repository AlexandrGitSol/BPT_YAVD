import { PrismaClient } from "@prisma/client";

export async function delegatedActor(db: PrismaClient, hash: string) {
  const grant = await db.delegatedSession.findUnique({ where: { tokenHash: hash }, include: { session: { select: { status: true, organizerTokenHash: true } } } });
  if (!grant || grant.revokedAt || grant.expiresAt <= new Date() || grant.session.status === "FINISHED") return null;
  if (grant.session.organizerTokenHash !== grant.parentHash) {
    const [service, organizer] = await Promise.all([
      db.serviceSession.count({ where: { gameSessionId: grant.sessionId, sessionTokenHash: grant.parentHash, serviceRole: "SUPERADMIN", revokedAt: null } }),
      db.organizerSession.count({ where: { gameSessionId: grant.sessionId, sessionTokenHash: grant.parentHash, revokedAt: null } }),
    ]);
    if (!service && !organizer) return null;
  }
  return { role: "SERVICE" as const, id: grant.id, sessionId: grant.sessionId, serviceRole: grant.role, slot: grant.slot };
}
