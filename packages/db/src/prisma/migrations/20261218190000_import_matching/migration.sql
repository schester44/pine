-- AlterTable
ALTER TABLE "budget_accounts" ADD COLUMN     "import_mapping" JSONB;

-- AlterTable
ALTER TABLE "transactions" ADD COLUMN     "import_id" VARCHAR(255),
ADD COLUMN     "imported_category" VARCHAR(255),
ADD COLUMN     "imported_payee" VARCHAR(500);

-- CreateTable
CREATE TABLE "payee_aliases" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "budget_id" UUID NOT NULL,
    "pattern" VARCHAR(255) NOT NULL,
    "payee_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "payee_aliases_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "payee_aliases_budget_id_pattern_key" ON "payee_aliases"("budget_id", "pattern");

-- CreateIndex
CREATE UNIQUE INDEX "transactions_account_id_import_id_key" ON "transactions"("account_id", "import_id");

-- AddForeignKey
ALTER TABLE "payee_aliases" ADD CONSTRAINT "payee_aliases_budget_id_fkey" FOREIGN KEY ("budget_id") REFERENCES "budgets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payee_aliases" ADD CONSTRAINT "payee_aliases_payee_id_fkey" FOREIGN KEY ("payee_id") REFERENCES "payees"("id") ON DELETE CASCADE ON UPDATE CASCADE;


