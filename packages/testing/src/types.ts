import { type PrismaClient } from "@pine/db";

export type GlobalTestContext = {
  db: PrismaClient;
};
