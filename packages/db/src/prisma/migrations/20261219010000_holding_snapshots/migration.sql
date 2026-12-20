-- CreateTable
CREATE TABLE "holding_snapshots" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "budget_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "link_id" UUID,
    "taken_at" TIMESTAMPTZ(6) NOT NULL,
    "date" DATE NOT NULL,
    "value" INTEGER NOT NULL,
    "holdings" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "holding_snapshots_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "holding_snapshots_budget_id_date_idx" ON "holding_snapshots"("budget_id", "date");

-- CreateIndex
CREATE INDEX "holding_snapshots_account_id_taken_at_idx" ON "holding_snapshots"("account_id", "taken_at");

-- AddForeignKey
ALTER TABLE "holding_snapshots" ADD CONSTRAINT "holding_snapshots_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "budget_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "holding_snapshots" ADD CONSTRAINT "holding_snapshots_link_id_fkey" FOREIGN KEY ("link_id") REFERENCES "bank_account_links"("id") ON DELETE SET NULL ON UPDATE CASCADE;

