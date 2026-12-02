ALTER TABLE "game_sessions"
  ADD COLUMN "last_admin_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

CREATE TABLE "admin_presences" (
  "socket_id" TEXT NOT NULL,
  "session_id" UUID NOT NULL,
  "actor_id" UUID NOT NULL,
  "role" TEXT NOT NULL,
  "last_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "admin_presences_pkey" PRIMARY KEY ("socket_id")
);

CREATE INDEX "admin_presences_session_id_last_seen_at_idx"
  ON "admin_presences"("session_id", "last_seen_at");

ALTER TABLE "admin_presences"
  ADD CONSTRAINT "admin_presences_session_id_fkey"
  FOREIGN KEY ("session_id") REFERENCES "game_sessions"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
