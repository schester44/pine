-- Interest rates need sub-basis-point precision (2.875%). Store percent × 1000.
ALTER TABLE "loan_terms" RENAME COLUMN "interest_rate_bps" TO "interest_rate";
UPDATE "loan_terms" SET "interest_rate" = "interest_rate" * 10;

-- Interest/escrow are computed on read; no generated transaction rows.
ALTER TABLE "transactions" DROP COLUMN "accrual";
DROP TYPE "loan_accrual";
