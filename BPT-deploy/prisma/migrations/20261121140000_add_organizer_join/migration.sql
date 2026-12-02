ALTER TYPE "CredentialPurpose" ADD VALUE 'ORGANIZER_JOIN';

CREATE TABLE "organizer_sessions" (
    "id" UUID NOT NULL,
    "game_session_id" UUID NOT NULL,
    "credential_id" UUID NOT NULL,
    "session_token_hash" TEXT NOT NULL,
    "joined_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_at" TIMESTAMP(3),

    CONSTRAINT "organizer_sessions_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "organizer_sessions_session_token_hash_key" ON "organizer_sessions"("session_token_hash");
CREATE INDEX "organizer_sessions_game_session_id_idx" ON "organizer_sessions"("game_session_id");

ALTER TABLE "organizer_sessions" ADD CONSTRAINT "organizer_sessions_game_session_id_fkey" FOREIGN KEY ("game_session_id") REFERENCES "game_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "organizer_sessions" ADD CONSTRAINT "organizer_sessions_credential_id_fkey" FOREIGN KEY ("credential_id") REFERENCES "join_credentials"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
