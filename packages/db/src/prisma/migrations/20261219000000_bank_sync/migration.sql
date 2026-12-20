-- CreateTable
CREATE TABLE "bank_connections" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "budget_id" UUID NOT NULL,
    "provider" VARCHAR(20) NOT NULL DEFAULT 'simplefin',
    "secret_ct" BYTEA NOT NULL,
    "secret_nonce" BYTEA NOT NULL,
    "last_synced_at" TIMESTAMPTZ(6),
    "last_attempt_at" TIMESTAMPTZ(6),
    "last_errors" JSONB,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "bank_connections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bank_account_links" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "connection_id" UUID NOT NULL,
    "external_id" VARCHAR(255) NOT NULL,
    "institution" VARCHAR(255),
    "name" VARCHAR(255) NOT NULL,
    "currency" VARCHAR(255) NOT NULL DEFAULT 'USD',
    "balance" INTEGER,
    "balance_date" TIMESTAMPTZ(6),
    "account_id" UUID,
    "mode" VARCHAR(12) NOT NULL DEFAULT 'transactions',
    "flip_amounts" BOOLEAN NOT NULL DEFAULT false,
    "sync_from" DATE NOT NULL,
    "last_synced_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "bank_account_links_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "bank_connections_budget_id_idx" ON "bank_connections"("budget_id");

-- CreateIndex
CREATE UNIQUE INDEX "bank_account_links_account_id_key" ON "bank_account_links"("account_id");

-- CreateIndex
CREATE UNIQUE INDEX "bank_account_links_connection_id_external_id_key" ON "bank_account_links"("connection_id", "external_id");

-- AddForeignKey
ALTER TABLE "bank_connections" ADD CONSTRAINT "bank_connections_budget_id_fkey" FOREIGN KEY ("budget_id") REFERENCES "budgets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_account_links" ADD CONSTRAINT "bank_account_links_connection_id_fkey" FOREIGN KEY ("connection_id") REFERENCES "bank_connections"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_account_links" ADD CONSTRAINT "bank_account_links_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "budget_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;


