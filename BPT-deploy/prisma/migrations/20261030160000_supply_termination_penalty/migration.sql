ALTER TABLE "supply_agreements"
  ADD COLUMN "cancelled_by_team_id" UUID,
  ADD COLUMN "cancellation_penalty" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "supply_agreements"
  ADD CONSTRAINT "supply_agreements_cancelled_by_team_id_fkey"
  FOREIGN KEY ("cancelled_by_team_id") REFERENCES "teams"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
