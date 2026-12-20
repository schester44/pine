/**
 * Create a login for Pine and add it to the household.
 *
 *   pnpm --filter @pine/db create-user -- --email you@example.com --name "Your Name" [--password ...]
 *
 * Without --password, the password is read from PINE_PASSWORD or prompted for.
 * Pine is built for one household: the user joins the existing household (organization), or a new
 * one is created if there is none yet. The first user becomes its admin. Sign-up in the UI does not
 * create a household, so use this for the first account on a fresh database.
 */
import { config } from "dotenv";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { createInterface } from "node:readline/promises";
import crypto from "node:crypto";

if (!process.env.DATABASE_URL) {
  config({ path: resolve(import.meta.dirname, "../../../../apps/web/.env") });
}

const { PrismaClient } = await import("../generated/prisma/client");
const { PrismaPg } = await import("@prisma/adapter-pg");

const { values } = parseArgs({
  options: {
    email: { type: "string" },
    name: { type: "string" },
    password: { type: "string" },
    household: { type: "string" },
  },
});

const email = values.email?.trim().toLowerCase();
if (!email || !email.includes("@")) {
  console.error('Usage: create-user --email you@example.com --name "Your Name" [--password ...] [--household "Name"]');
  process.exit(1);
}
const name = values.name?.trim() || email.split("@")[0];

let password = values.password ?? process.env.PINE_PASSWORD;
if (!password) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  password = await rl.question("Password (min 8 characters): ");
  rl.close();
}
if (password.length < 8) {
  console.error("Password must be at least 8 characters.");
  process.exit(1);
}

// Same format as better-auth/crypto hashPassword: scrypt N=16384 r=16 p=1, 64-byte key, "salt:key" hex.
function hashPassword(pw: string) {
  const salt = crypto.randomBytes(16).toString("hex");
  const key = crypto.scryptSync(pw.normalize("NFKC"), salt, 64, {
    N: 16384,
    r: 16,
    p: 1,
    maxmem: 128 * 16384 * 16 * 2,
  });
  return `${salt}:${key.toString("hex")}`;
}

// Better Auth style ids: 32 alphanumeric characters.
function newId() {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  return Array.from(crypto.randomBytes(32), (b) => chars[b % chars.length]).join("");
}

const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });

try {
  if (await db.user.findUnique({ where: { email } })) {
    console.error(`A user with email ${email} already exists.`);
    process.exit(1);
  }

  let organization = await db.organization.findFirst({ orderBy: { createdAt: "asc" } });
  const isFirst = !organization;
  if (!organization) {
    const householdName = values.household?.trim() || "Household";
    organization = await db.organization.create({
      data: {
        id: newId(),
        name: householdName,
        slug: householdName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "household",
      },
    });
  }

  const userId = newId();
  await db.user.create({
    data: {
      id: userId,
      name,
      email,
      emailVerified: true,
      accounts: {
        // Better Auth requires accountId === user.id for credential accounts.
        create: { id: newId(), accountId: userId, providerId: "credential", password: hashPassword(password) },
      },
      members: {
        create: { id: newId(), organizationId: organization.id, role: isFirst ? "admin" : "member" },
      },
    },
  });

  console.log(
    `Created ${email} in household "${organization.name}" (${isFirst ? "admin" : "member"}). ` +
      "Log in and Pine will offer to create your budget.",
  );
} finally {
  await db.$disconnect();
}
