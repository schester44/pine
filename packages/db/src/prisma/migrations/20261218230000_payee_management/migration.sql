-- CreateEnum
CREATE TYPE "PayeeCategoryMode" AS ENUM ('HISTORY', 'FIXED', 'NONE');

-- AlterTable
ALTER TABLE "payees" ADD COLUMN     "category_mode" "PayeeCategoryMode" NOT NULL DEFAULT 'HISTORY';

-- CreateTable
CREATE TABLE "payee_rename_rules" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "budget_id" UUID NOT NULL,
    "payee_id" UUID NOT NULL,
    "op" VARCHAR(12) NOT NULL DEFAULT 'contains',
    "value" VARCHAR(255) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "payee_rename_rules_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "payee_rename_rules_budget_id_idx" ON "payee_rename_rules"("budget_id");

-- CreateIndex
CREATE INDEX "payee_rename_rules_payee_id_idx" ON "payee_rename_rules"("payee_id");

-- AddForeignKey
ALTER TABLE "payee_rename_rules" ADD CONSTRAINT "payee_rename_rules_budget_id_fkey" FOREIGN KEY ("budget_id") REFERENCES "budgets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payee_rename_rules" ADD CONSTRAINT "payee_rename_rules_payee_id_fkey" FOREIGN KEY ("payee_id") REFERENCES "payees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

