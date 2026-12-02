CREATE TABLE "construction_sales" (
  "id" UUID NOT NULL,
  "session_id" UUID NOT NULL,
  "team_id" UUID NOT NULL,
  "object_type_id" UUID NOT NULL,
  "quantity" INTEGER NOT NULL,
  "unit_price" INTEGER NOT NULL,
  "total_price" INTEGER NOT NULL,
  "idempotency_key" TEXT NOT NULL,
  "actor_id" UUID NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "construction_sales_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "construction_sales_quantity_check" CHECK ("quantity" > 0),
  CONSTRAINT "construction_sales_unit_price_check" CHECK ("unit_price" > 0),
  CONSTRAINT "construction_sales_total_price_check" CHECK ("total_price" > 0),
  CONSTRAINT "construction_sales_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "game_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "construction_sales_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "construction_sales_object_type_id_fkey" FOREIGN KEY ("object_type_id") REFERENCES "object_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "construction_sales_session_id_idempotency_key_key" ON "construction_sales"("session_id", "idempotency_key");
CREATE INDEX "construction_sales_session_id_team_id_idx" ON "construction_sales"("session_id", "team_id");
