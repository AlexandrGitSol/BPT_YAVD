-- AlterTable: achievements become a global catalog (no session scope)
DROP INDEX IF EXISTS "achievements_session_id_code_key";
ALTER TABLE "achievements" DROP CONSTRAINT IF EXISTS "achievements_session_id_fkey";
ALTER TABLE "achievements" DROP COLUMN IF EXISTS "session_id";
CREATE UNIQUE INDEX "achievements_code_key" ON "achievements"("code");
