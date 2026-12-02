-- CreateEnum
CREATE TYPE "ServiceRole" AS ENUM ('SUPERADMIN', 'BANK_ADMIN', 'SHOP_ADMIN', 'SCIENCE_ADMIN', 'MEDIA_ADMIN', 'SMM', 'CAREER_ADMIN', 'CAREER_HEAD', 'INVESTOR', 'INVESTOR_ADMIN', 'ADMINISTRATION_ADMIN', 'CITYBUILD_ADMIN', 'INSPECTOR', 'SERVICE');

-- AlterEnum
ALTER TYPE "CredentialPurpose" ADD VALUE 'SERVICE_LOGIN';

-- AlterTable
ALTER TABLE "join_credentials" ADD COLUMN     "service_role" "ServiceRole";

-- CreateTable
CREATE TABLE "service_sessions" (
    "id" UUID NOT NULL,
    "game_session_id" UUID NOT NULL,
    "service_role" "ServiceRole" NOT NULL,
    "credential_id" UUID NOT NULL,
    "session_token_hash" TEXT NOT NULL,
    "joined_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_at" TIMESTAMP(3),

    CONSTRAINT "service_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "service_settings" (
    "session_id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "value_json" JSONB NOT NULL,

    CONSTRAINT "service_settings_pkey" PRIMARY KEY ("session_id","key")
);

-- CreateTable
CREATE TABLE "corporations" (
    "id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "balance" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "corporations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "corporation_members" (
    "corporation_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'member',

    CONSTRAINT "corporation_members_pkey" PRIMARY KEY ("corporation_id","team_id")
);

-- CreateTable
CREATE TABLE "bank_loan_applications" (
    "id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "principal" INTEGER NOT NULL,
    "quarters" INTEGER NOT NULL,
    "rate_basis_points" INTEGER NOT NULL,
    "purpose" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "decided_at" TIMESTAMP(3),
    "decided_by" UUID,
    "loan_id" UUID,
    "idempotency_key" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bank_loan_applications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "money_transfers" (
    "id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "from_team_id" UUID NOT NULL,
    "to_team_id" UUID NOT NULL,
    "amount" INTEGER NOT NULL,
    "comment" TEXT NOT NULL DEFAULT '',
    "reversed_at" TIMESTAMP(3),
    "reversed_by" UUID,
    "actor_id" UUID NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "money_transfers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shop_products" (
    "id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT NOT NULL DEFAULT 'Товар',
    "price" INTEGER NOT NULL,
    "stock" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shop_products_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shop_purchases" (
    "id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unit_price" INTEGER NOT NULL,
    "total_price" INTEGER NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shop_purchases_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "city_projects" (
    "id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "project_type" TEXT NOT NULL DEFAULT 'Экономический',
    "budget" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "reviewer_note" TEXT,
    "decided_at" TIMESTAMP(3),
    "idempotency_key" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "city_projects_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "grants" (
    "id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "project_id" UUID,
    "amount" INTEGER NOT NULL,
    "reason" TEXT NOT NULL DEFAULT '',
    "idempotency_key" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "grants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "career_jobs" (
    "id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "profession" TEXT NOT NULL,
    "level" TEXT NOT NULL DEFAULT 'junior',
    "salary" INTEGER NOT NULL DEFAULT 0,
    "slots" INTEGER NOT NULL DEFAULT 1,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "career_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "career_applications" (
    "id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "job_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "note" TEXT NOT NULL DEFAULT '',
    "decided_at" TIMESTAMP(3),
    "idempotency_key" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "career_applications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employment_offers" (
    "id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "from_team_id" UUID NOT NULL,
    "to_team_id" UUID NOT NULL,
    "profession" TEXT NOT NULL,
    "level" TEXT NOT NULL DEFAULT 'junior',
    "salary" INTEGER NOT NULL DEFAULT 0,
    "message" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "decided_at" TIMESTAMP(3),
    "idempotency_key" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "employment_offers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "interviews" (
    "id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "profession" TEXT NOT NULL,
    "target_level" TEXT NOT NULL DEFAULT 'middle',
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "score" INTEGER,
    "comment" TEXT NOT NULL DEFAULT '',
    "scheduled_at" TIMESTAMP(3),
    "decided_at" TIMESTAMP(3),
    "idempotency_key" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "interviews_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "media_prices" (
    "session_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "price" INTEGER NOT NULL,

    CONSTRAINT "media_prices_pkey" PRIMARY KEY ("session_id","kind")
);

-- CreateTable
CREATE TABLE "media_requests" (
    "id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL DEFAULT '',
    "price" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "reviewer_note" TEXT,
    "published_at" TIMESTAMP(3),
    "idempotency_key" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "media_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "achievements" (
    "id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "points" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "achievements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "team_achievements" (
    "achievement_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "awarded_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "team_achievements_pkey" PRIMARY KEY ("achievement_id","team_id")
);

-- CreateTable
CREATE TABLE "notifications" (
    "id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "team_id" UUID,
    "audience" TEXT NOT NULL DEFAULT 'ALL',
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL DEFAULT '',
    "read_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inspections" (
    "id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "owned_object_id" UUID,
    "result" TEXT NOT NULL DEFAULT 'OK',
    "comment" TEXT NOT NULL DEFAULT '',
    "fine_amount" INTEGER NOT NULL DEFAULT 0,
    "idempotency_key" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inspections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mayor_appeals" (
    "id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "subject" TEXT NOT NULL,
    "body" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "response" TEXT NOT NULL DEFAULT '',
    "idempotency_key" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decided_at" TIMESTAMP(3),

    CONSTRAINT "mayor_appeals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "map_tiles" (
    "id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "x" INTEGER NOT NULL,
    "y" INTEGER NOT NULL,
    "district" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT 'FREE',
    "team_id" UUID,
    "object_type_code" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "map_tiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "placement_applications" (
    "id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "tile_id" UUID NOT NULL,
    "object_type_code" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "reviewer_note" TEXT,
    "idempotency_key" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decided_at" TIMESTAMP(3),

    CONSTRAINT "placement_applications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "investment_deals" (
    "id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "corporation_id" UUID NOT NULL,
    "investor_team_id" UUID NOT NULL,
    "amount" INTEGER NOT NULL,
    "return_per_cycle" INTEGER NOT NULL,
    "cycles" INTEGER NOT NULL DEFAULT 1,
    "paid_back" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "idempotency_key" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "investment_deals_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "service_sessions_session_token_hash_key" ON "service_sessions"("session_token_hash");

-- CreateIndex
CREATE INDEX "service_sessions_game_session_id_idx" ON "service_sessions"("game_session_id");

-- CreateIndex
CREATE UNIQUE INDEX "service_sessions_game_session_id_service_role_key" ON "service_sessions"("game_session_id", "service_role");

-- CreateIndex
CREATE INDEX "corporations_session_id_idx" ON "corporations"("session_id");

-- CreateIndex
CREATE UNIQUE INDEX "corporations_session_id_name_key" ON "corporations"("session_id", "name");

-- CreateIndex
CREATE INDEX "bank_loan_applications_session_id_status_idx" ON "bank_loan_applications"("session_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "bank_loan_applications_session_id_idempotency_key_key" ON "bank_loan_applications"("session_id", "idempotency_key");

-- CreateIndex
CREATE INDEX "money_transfers_session_id_idx" ON "money_transfers"("session_id");

-- CreateIndex
CREATE UNIQUE INDEX "money_transfers_session_id_idempotency_key_key" ON "money_transfers"("session_id", "idempotency_key");

-- CreateIndex
CREATE INDEX "shop_products_session_id_idx" ON "shop_products"("session_id");

-- CreateIndex
CREATE INDEX "shop_purchases_session_id_team_id_idx" ON "shop_purchases"("session_id", "team_id");

-- CreateIndex
CREATE UNIQUE INDEX "shop_purchases_session_id_idempotency_key_key" ON "shop_purchases"("session_id", "idempotency_key");

-- CreateIndex
CREATE INDEX "city_projects_session_id_status_idx" ON "city_projects"("session_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "city_projects_session_id_idempotency_key_key" ON "city_projects"("session_id", "idempotency_key");

-- CreateIndex
CREATE INDEX "grants_session_id_team_id_idx" ON "grants"("session_id", "team_id");

-- CreateIndex
CREATE UNIQUE INDEX "grants_session_id_idempotency_key_key" ON "grants"("session_id", "idempotency_key");

-- CreateIndex
CREATE INDEX "career_jobs_session_id_status_idx" ON "career_jobs"("session_id", "status");

-- CreateIndex
CREATE INDEX "career_applications_session_id_status_idx" ON "career_applications"("session_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "career_applications_session_id_idempotency_key_key" ON "career_applications"("session_id", "idempotency_key");

-- CreateIndex
CREATE INDEX "employment_offers_session_id_status_idx" ON "employment_offers"("session_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "employment_offers_session_id_idempotency_key_key" ON "employment_offers"("session_id", "idempotency_key");

-- CreateIndex
CREATE INDEX "interviews_session_id_status_idx" ON "interviews"("session_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "interviews_session_id_idempotency_key_key" ON "interviews"("session_id", "idempotency_key");

-- CreateIndex
CREATE INDEX "media_requests_session_id_status_idx" ON "media_requests"("session_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "media_requests_session_id_idempotency_key_key" ON "media_requests"("session_id", "idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "achievements_session_id_code_key" ON "achievements"("session_id", "code");

-- CreateIndex
CREATE INDEX "team_achievements_session_id_team_id_idx" ON "team_achievements"("session_id", "team_id");

-- CreateIndex
CREATE INDEX "notifications_session_id_created_at_idx" ON "notifications"("session_id", "created_at");

-- CreateIndex
CREATE INDEX "inspections_session_id_team_id_idx" ON "inspections"("session_id", "team_id");

-- CreateIndex
CREATE UNIQUE INDEX "inspections_session_id_idempotency_key_key" ON "inspections"("session_id", "idempotency_key");

-- CreateIndex
CREATE INDEX "mayor_appeals_session_id_status_idx" ON "mayor_appeals"("session_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "mayor_appeals_session_id_idempotency_key_key" ON "mayor_appeals"("session_id", "idempotency_key");

-- CreateIndex
CREATE INDEX "map_tiles_session_id_idx" ON "map_tiles"("session_id");

-- CreateIndex
CREATE UNIQUE INDEX "map_tiles_session_id_x_y_key" ON "map_tiles"("session_id", "x", "y");

-- CreateIndex
CREATE INDEX "placement_applications_session_id_status_idx" ON "placement_applications"("session_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "placement_applications_session_id_idempotency_key_key" ON "placement_applications"("session_id", "idempotency_key");

-- CreateIndex
CREATE INDEX "investment_deals_session_id_investor_team_id_idx" ON "investment_deals"("session_id", "investor_team_id");

-- CreateIndex
CREATE UNIQUE INDEX "investment_deals_session_id_idempotency_key_key" ON "investment_deals"("session_id", "idempotency_key");

-- AddForeignKey
ALTER TABLE "service_sessions" ADD CONSTRAINT "service_sessions_game_session_id_fkey" FOREIGN KEY ("game_session_id") REFERENCES "game_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_sessions" ADD CONSTRAINT "service_sessions_credential_id_fkey" FOREIGN KEY ("credential_id") REFERENCES "join_credentials"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_settings" ADD CONSTRAINT "service_settings_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "game_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "corporations" ADD CONSTRAINT "corporations_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "game_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "corporation_members" ADD CONSTRAINT "corporation_members_corporation_id_fkey" FOREIGN KEY ("corporation_id") REFERENCES "corporations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "corporation_members" ADD CONSTRAINT "corporation_members_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_loan_applications" ADD CONSTRAINT "bank_loan_applications_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "game_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_loan_applications" ADD CONSTRAINT "bank_loan_applications_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "money_transfers" ADD CONSTRAINT "money_transfers_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "game_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "money_transfers" ADD CONSTRAINT "money_transfers_from_team_id_fkey" FOREIGN KEY ("from_team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "money_transfers" ADD CONSTRAINT "money_transfers_to_team_id_fkey" FOREIGN KEY ("to_team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shop_products" ADD CONSTRAINT "shop_products_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "game_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shop_purchases" ADD CONSTRAINT "shop_purchases_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "game_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shop_purchases" ADD CONSTRAINT "shop_purchases_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shop_purchases" ADD CONSTRAINT "shop_purchases_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "shop_products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "city_projects" ADD CONSTRAINT "city_projects_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "game_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "city_projects" ADD CONSTRAINT "city_projects_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "grants" ADD CONSTRAINT "grants_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "game_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "grants" ADD CONSTRAINT "grants_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "grants" ADD CONSTRAINT "grants_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "city_projects"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "career_jobs" ADD CONSTRAINT "career_jobs_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "game_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "career_applications" ADD CONSTRAINT "career_applications_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "game_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "career_applications" ADD CONSTRAINT "career_applications_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "career_jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "career_applications" ADD CONSTRAINT "career_applications_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employment_offers" ADD CONSTRAINT "employment_offers_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "game_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employment_offers" ADD CONSTRAINT "employment_offers_from_team_id_fkey" FOREIGN KEY ("from_team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employment_offers" ADD CONSTRAINT "employment_offers_to_team_id_fkey" FOREIGN KEY ("to_team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "interviews" ADD CONSTRAINT "interviews_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "game_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "interviews" ADD CONSTRAINT "interviews_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_prices" ADD CONSTRAINT "media_prices_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "game_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_requests" ADD CONSTRAINT "media_requests_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "game_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_requests" ADD CONSTRAINT "media_requests_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "achievements" ADD CONSTRAINT "achievements_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "game_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "team_achievements" ADD CONSTRAINT "team_achievements_achievement_id_fkey" FOREIGN KEY ("achievement_id") REFERENCES "achievements"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "team_achievements" ADD CONSTRAINT "team_achievements_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "team_achievements" ADD CONSTRAINT "team_achievements_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "game_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "game_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inspections" ADD CONSTRAINT "inspections_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "game_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inspections" ADD CONSTRAINT "inspections_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mayor_appeals" ADD CONSTRAINT "mayor_appeals_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "game_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mayor_appeals" ADD CONSTRAINT "mayor_appeals_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "map_tiles" ADD CONSTRAINT "map_tiles_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "game_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "placement_applications" ADD CONSTRAINT "placement_applications_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "game_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "placement_applications" ADD CONSTRAINT "placement_applications_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "investment_deals" ADD CONSTRAINT "investment_deals_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "game_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "investment_deals" ADD CONSTRAINT "investment_deals_corporation_id_fkey" FOREIGN KEY ("corporation_id") REFERENCES "corporations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "investment_deals" ADD CONSTRAINT "investment_deals_investor_team_id_fkey" FOREIGN KEY ("investor_team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;
