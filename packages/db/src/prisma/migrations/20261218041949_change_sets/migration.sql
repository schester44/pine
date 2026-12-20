-- CreateTable
CREATE TABLE "change_sets" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "seq" SERIAL NOT NULL,
    "budget_id" UUID NOT NULL,
    "user_id" TEXT NOT NULL,
    "label" VARCHAR(255) NOT NULL,
    "entries" JSONB NOT NULL,
    "undone" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "change_sets_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "change_sets_budget_id_undone_seq_idx" ON "change_sets"("budget_id", "undone", "seq");

-- AddForeignKey
ALTER TABLE "change_sets" ADD CONSTRAINT "change_sets_budget_id_fkey" FOREIGN KEY ("budget_id") REFERENCES "budgets"("id") ON DELETE CASCADE ON UPDATE CASCADE;
