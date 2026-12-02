-- DropForeignKey
ALTER TABLE "event_permits" DROP CONSTRAINT "event_permits_event_id_fkey";

-- DropForeignKey
ALTER TABLE "event_permits" DROP CONSTRAINT "event_permits_session_id_fkey";

-- DropForeignKey
ALTER TABLE "event_permits" DROP CONSTRAINT "event_permits_team_id_fkey";

-- DropForeignKey
ALTER TABLE "game_event_entries" DROP CONSTRAINT "game_event_entries_event_id_fkey";

-- DropForeignKey
ALTER TABLE "game_event_entries" DROP CONSTRAINT "game_event_entries_team_id_fkey";

-- DropForeignKey
ALTER TABLE "game_events" DROP CONSTRAINT "game_events_session_id_fkey";

-- DropIndex
DROP INDEX "patents_owned_object_id_idx";

-- AlterTable
ALTER TABLE "event_permits" ALTER COLUMN "id" DROP DEFAULT,
ALTER COLUMN "used_at" SET DATA TYPE TIMESTAMP(3);

-- AlterTable
ALTER TABLE "game_event_entries" ALTER COLUMN "id" DROP DEFAULT,
ALTER COLUMN "created_at" SET DATA TYPE TIMESTAMP(3);

-- AlterTable
ALTER TABLE "game_events" ALTER COLUMN "id" DROP DEFAULT,
ALTER COLUMN "started_at" SET DATA TYPE TIMESTAMP(3),
ALTER COLUMN "settled_at" SET DATA TYPE TIMESTAMP(3),
ALTER COLUMN "tie_ends_at" SET DATA TYPE TIMESTAMP(3),
ALTER COLUMN "recovery_ends_at" SET DATA TYPE TIMESTAMP(3);

-- AlterTable
ALTER TABLE "loans" ALTER COLUMN "principal_remaining" DROP DEFAULT;

-- AddForeignKey
ALTER TABLE "game_events" ADD CONSTRAINT "game_events_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "game_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "game_event_entries" ADD CONSTRAINT "game_event_entries_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "game_events"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "game_event_entries" ADD CONSTRAINT "game_event_entries_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "event_permits" ADD CONSTRAINT "event_permits_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "game_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "event_permits" ADD CONSTRAINT "event_permits_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "game_events"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "event_permits" ADD CONSTRAINT "event_permits_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- RenameIndex
ALTER INDEX "event_permits_session_object_idx" RENAME TO "event_permits_session_id_object_type_id_idx";

-- RenameIndex
ALTER INDEX "event_permits_team_used_idx" RENAME TO "event_permits_team_id_used_at_idx";

-- RenameIndex
ALTER INDEX "supply_agreements_session_id_target_asset_id_target_unit_index_" RENAME TO "supply_agreements_session_id_target_asset_id_target_unit_in_idx";
