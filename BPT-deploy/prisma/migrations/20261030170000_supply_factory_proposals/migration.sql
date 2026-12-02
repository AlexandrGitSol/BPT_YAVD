ALTER TABLE "supply_agreements"
  ADD COLUMN "proposed_by_team_id" UUID;

ALTER TABLE "supply_agreements"
  ADD CONSTRAINT "supply_agreements_proposed_by_team_id_fkey"
  FOREIGN KEY ("proposed_by_team_id") REFERENCES "teams"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
