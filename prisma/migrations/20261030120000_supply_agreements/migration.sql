CREATE TABLE "supply_agreements" (
  "id" UUID NOT NULL,
  "session_id" UUID NOT NULL,
  "supplier_team_id" UUID NOT NULL,
  "recipient_team_id" UUID NOT NULL,
  "source_asset_id" UUID NOT NULL,
  "target_asset_id" UUID NOT NULL,
  "target_unit_index" INTEGER NOT NULL,
  "price_per_cycle" INTEGER NOT NULL DEFAULT 0,
  "duration" INTEGER NOT NULL,
  "proposed_quarter" INTEGER NOT NULL,
  "starts_quarter" INTEGER,
  "ends_quarter" INTEGER,
  "cancelled_at" TIMESTAMP(3),
  "idempotency_key" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "supply_agreements_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "supply_agreements_positive_values" CHECK ("target_unit_index" > 0 AND "price_per_cycle" >= 0 AND "duration" > 0)
);

CREATE UNIQUE INDEX "supply_agreements_session_id_idempotency_key_key" ON "supply_agreements"("session_id", "idempotency_key");
CREATE INDEX "supply_agreements_session_id_starts_quarter_idx" ON "supply_agreements"("session_id", "starts_quarter");
CREATE INDEX "supply_agreements_session_id_target_asset_id_target_unit_index_idx" ON "supply_agreements"("session_id", "target_asset_id", "target_unit_index");

ALTER TABLE "supply_agreements" ADD CONSTRAINT "supply_agreements_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "game_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "supply_agreements" ADD CONSTRAINT "supply_agreements_supplier_team_id_fkey" FOREIGN KEY ("supplier_team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "supply_agreements" ADD CONSTRAINT "supply_agreements_recipient_team_id_fkey" FOREIGN KEY ("recipient_team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "supply_agreements" ADD CONSTRAINT "supply_agreements_source_asset_id_fkey" FOREIGN KEY ("source_asset_id") REFERENCES "owned_objects"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "supply_agreements" ADD CONSTRAINT "supply_agreements_target_asset_id_fkey" FOREIGN KEY ("target_asset_id") REFERENCES "owned_objects"("id") ON DELETE CASCADE ON UPDATE CASCADE;
