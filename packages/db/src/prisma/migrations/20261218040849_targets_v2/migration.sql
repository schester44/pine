-- Targets v2: cadence-based targets (weekly/monthly/yearly/custom/debt). Table was empty.
CREATE TYPE "target_cadence" AS ENUM ('WEEKLY', 'MONTHLY', 'YEARLY', 'CUSTOM', 'DEBT');
CREATE TYPE "target_behavior" AS ENUM ('SET_ASIDE', 'REFILL');
CREATE TYPE "target_unit" AS ENUM ('MONTH', 'YEAR');

ALTER TABLE "budget_accounts" ADD COLUMN "interest_rate_bps" INTEGER;

ALTER TABLE "targets" DROP COLUMN "target_date",
DROP COLUMN "type",
DROP COLUMN "cadence",
ADD COLUMN "cadence" "target_cadence" NOT NULL,
ADD COLUMN "behavior" "target_behavior" NOT NULL DEFAULT 'SET_ASIDE',
ADD COLUMN "day_of_month" INTEGER,
ADD COLUMN "day_of_week" INTEGER,
ADD COLUMN "due_date" DATE,
ADD COLUMN "every" INTEGER,
ADD COLUMN "repeats" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN "unit" "target_unit";

DROP TYPE "target_type";
