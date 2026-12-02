-- CreateTable
CREATE TABLE "city_tender_catalog" (
    "id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "category" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "budget" INTEGER NOT NULL,
    "difficulty" TEXT NOT NULL DEFAULT 'Базовый',
    "task" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "city_tender_catalog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tender_bids" (
    "id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "catalog_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "solution" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "payout" INTEGER NOT NULL DEFAULT 0,
    "reviewer_note" TEXT,
    "decided_at" TIMESTAMP(3),
    "decided_by" UUID,
    "idempotency_key" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tender_bids_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "city_tender_catalog_number_key" ON "city_tender_catalog"("number");

-- CreateIndex
CREATE INDEX "city_tender_catalog_category_idx" ON "city_tender_catalog"("category");

-- CreateIndex
CREATE INDEX "tender_bids_session_id_status_idx" ON "tender_bids"("session_id", "status");

-- CreateIndex
CREATE INDEX "tender_bids_catalog_id_idx" ON "tender_bids"("catalog_id");

-- CreateIndex
CREATE UNIQUE INDEX "tender_bids_session_id_idempotency_key_key" ON "tender_bids"("session_id", "idempotency_key");

-- CreateIndex

-- AddForeignKey
ALTER TABLE "tender_bids" ADD CONSTRAINT "tender_bids_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "game_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tender_bids" ADD CONSTRAINT "tender_bids_catalog_id_fkey" FOREIGN KEY ("catalog_id") REFERENCES "city_tender_catalog"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tender_bids" ADD CONSTRAINT "tender_bids_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;
