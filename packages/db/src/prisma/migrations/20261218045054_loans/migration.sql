-- Loans: terms history (rate / escrow / minimum payment), paired plan category, generated accrual rows.
CREATE TYPE "loan_accrual" AS ENUM ('INTEREST', 'ESCROW');

CREATE TABLE "loan_terms" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "account_id" UUID NOT NULL,
    "effective_month" DATE NOT NULL,
    "interest_rate_bps" INTEGER NOT NULL,
    "escrow" INTEGER NOT NULL DEFAULT 0,
    "minimum_payment" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "loan_terms_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "loan_terms_account_id_effective_month_key" ON "loan_terms"("account_id", "effective_month");
ALTER TABLE "loan_terms" ADD CONSTRAINT "loan_terms_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "budget_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Carry existing interest rates over as terms effective from the account's first transaction month.
INSERT INTO "loan_terms" ("account_id", "effective_month", "interest_rate_bps", "updated_at")
SELECT a.id,
       COALESCE((SELECT date_trunc('month', min(t.date))::date FROM transactions t WHERE t.account_id = a.id), date_trunc('month', now())::date),
       a.interest_rate_bps,
       now()
FROM "budget_accounts" a
WHERE a.interest_rate_bps IS NOT NULL AND a.interest_rate_bps > 0;

ALTER TABLE "budget_accounts" DROP COLUMN "interest_rate_bps",
ADD COLUMN "loan_original_amount" INTEGER;

ALTER TABLE "categories" ADD COLUMN "loan_account_id" UUID;
CREATE UNIQUE INDEX "categories_loan_account_id_key" ON "categories"("loan_account_id");
ALTER TABLE "categories" ADD CONSTRAINT "categories_loan_account_id_fkey" FOREIGN KEY ("loan_account_id") REFERENCES "budget_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "transactions" ADD COLUMN "accrual" "loan_accrual";
