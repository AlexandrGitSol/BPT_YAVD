-- AlterTable
ALTER TABLE "achievements" ADD COLUMN     "award_mode" TEXT NOT NULL DEFAULT 'Однократно',
ADD COLUMN     "check_method" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "confirmed_by" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "player_formula" TEXT NOT NULL DEFAULT '';

-- AlterTable
ALTER TABLE "object_types" ADD COLUMN     "city_limit" INTEGER NOT NULL DEFAULT 21,
ADD COLUMN     "supplier_code" TEXT,
ADD COLUMN     "utility_cost" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "shop_products" ADD COLUMN     "description" TEXT NOT NULL DEFAULT '';

-- CreateTable
CREATE TABLE "professions" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "bonus" TEXT NOT NULL DEFAULT '',

    CONSTRAINT "professions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "profession_tasks" (
    "id" UUID NOT NULL,
    "profession_id" UUID NOT NULL,
    "level" INTEGER NOT NULL,
    "number" INTEGER NOT NULL,
    "task" TEXT NOT NULL,
    "answer" TEXT NOT NULL DEFAULT '',
    "bonus" TEXT NOT NULL DEFAULT '',

    CONSTRAINT "profession_tasks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "team_name_catalog" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,

    CONSTRAINT "team_name_catalog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "professions_code_key" ON "professions"("code");

-- CreateIndex
CREATE INDEX "profession_tasks_profession_id_level_idx" ON "profession_tasks"("profession_id", "level");

-- CreateIndex
CREATE UNIQUE INDEX "profession_tasks_profession_id_level_number_key" ON "profession_tasks"("profession_id", "level", "number");

-- CreateIndex
CREATE UNIQUE INDEX "team_name_catalog_name_key" ON "team_name_catalog"("name");

-- AddForeignKey
ALTER TABLE "profession_tasks" ADD CONSTRAINT "profession_tasks_profession_id_fkey" FOREIGN KEY ("profession_id") REFERENCES "professions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
