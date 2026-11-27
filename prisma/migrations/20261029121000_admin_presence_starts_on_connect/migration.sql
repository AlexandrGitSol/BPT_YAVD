ALTER TABLE "game_sessions"
  ALTER COLUMN "last_admin_seen_at" DROP DEFAULT,
  ALTER COLUMN "last_admin_seen_at" DROP NOT NULL;

UPDATE "game_sessions"
  SET "last_admin_seen_at" = NULL
  WHERE "status" IN ('DRAFT', 'WAITING', 'ACTIVE', 'PAUSED');
