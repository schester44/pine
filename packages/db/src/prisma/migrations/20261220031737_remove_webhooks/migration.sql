/*
  Warnings:

  - You are about to drop the `webhook_attempts` table. If the table is not empty, all the data it contains will be lost.
  - You are about to drop the `webhook_endpoints` table. If the table is not empty, all the data it contains will be lost.
  - You are about to drop the `webhook_events` table. If the table is not empty, all the data it contains will be lost.

*/
-- DropForeignKey
ALTER TABLE "webhook_attempts" DROP CONSTRAINT "webhook_attempts_endpoint_id_fkey";

-- DropForeignKey
ALTER TABLE "webhook_attempts" DROP CONSTRAINT "webhook_attempts_event_id_fkey";

-- DropForeignKey
ALTER TABLE "webhook_endpoints" DROP CONSTRAINT "webhook_endpoints_organization_id_fkey";

-- DropForeignKey
ALTER TABLE "webhook_events" DROP CONSTRAINT "webhook_events_organization_id_fkey";

-- DropTable
DROP TABLE "webhook_attempts";

-- DropTable
DROP TABLE "webhook_endpoints";

-- DropTable
DROP TABLE "webhook_events";

-- DropEnum
DROP TYPE "webhook_attempt_status";
