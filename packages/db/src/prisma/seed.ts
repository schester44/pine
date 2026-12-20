import { PrismaClient, type AccountType } from "../generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { seedYnab } from "./seed-ynab";

const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL! });
const prisma = new PrismaClient({ adapter, log: ["info"] });

const ORG_ID = "c0a80154-7b1d-4f6d-9c8f-5f1d7b9c8f1d";
const USER_ID = "DtOe3hm7pChWcB9jNDWxETWMPfZTvYXq";

// ─── Organization (household) + demo user ──────────────────────────────────

const organization = await prisma.organization.upsert({
  where: { id: ORG_ID },
  create: { id: ORG_ID, name: "Demo Household", slug: "demo-household" },
  update: {},
});

await prisma.user.upsert({
  where: { id: USER_ID },
  update: {},
  create: {
    id: USER_ID,
    name: "Demo User",
    email: "demo@demo.com",
    emailVerified: true,
    role: "user",
    accounts: {
      create: {
        id: "Ab0t1jlz1t0EgkgL0ZUvQUxt5r6PYFxx",
        // Better Auth requires accountId === user.id for credential accounts.
        accountId: USER_ID,
        providerId: "credential",
        // password: "password123" (hashed via better-auth/crypto hashPassword)
        password:
          "6601679f427b702d4d5ca2a16d307892:093286a8e02fe1481097e78b1d2698b3119e95694b34733dc655429b779eb656d6c421a531f131072b3300afa740083999a4f78666a3790fb21e993830ac65b6",
      },
    },
    members: {
      create: {
        id: "pMNFz1XHPvAV4GbHeUcelL9ufT9jPXug",
        organizationId: organization.id,
        role: "admin",
      },
    },
  },
});

console.log("Seeded user: demo@demo.com / password123");

// ─── Budget ────────────────────────────────────────────────────────────────

// Real data from a YNAB export, if present (gitignored).
await seedYnab(prisma, { organizationId: ORG_ID, ownerId: USER_ID });

const existing = await prisma.budget.findFirst({ where: { ownerId: USER_ID, name: "Demo Budget" } });
if (existing) {
  console.log("Demo Budget already exists, skipping budget seed.");
  await prisma.$disconnect();
  process.exit(0);
}

const now = new Date();
const monthStart = (offset: number) =>
  new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 1));
const day = (monthOffset: number, d: number) =>
  new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + monthOffset, d));
const thisMonth = monthStart(0);
const lastMonth = monthStart(-1);

const budget = await prisma.budget.create({
  data: {
    organizationId: organization.id,
    ownerId: USER_ID,
    name: "Demo Budget",
    firstMonth: lastMonth,
  },
});
const budgetId = budget.id;

// System groups/categories
const internal = await prisma.categoryGroup.create({
  data: { budgetId, name: "Internal", isSystem: true, sortOrder: -2 },
});
const rta = await prisma.category.create({
  data: { budgetId, groupId: internal.id, name: "Ready to Assign", kind: "READY_TO_ASSIGN" },
});
const ccGroup = await prisma.categoryGroup.create({
  data: { budgetId, name: "Credit Card Payments", isSystem: true, sortOrder: -1 },
});

// User categories
const groups: Record<string, string[]> = {
  Bills: ["Mortgage", "Electric", "Water", "Internet", "Phone"],
  Needs: ["Groceries", "Gas", "Medical", "Home Maintenance"],
  Wants: ["Dining Out", "Entertainment", "Clothing", "Fun Money"],
  Savings: ["Emergency Fund", "Vacation", "Car Replacement", "Christmas"],
};
const cat: Record<string, string> = {};
let gi = 0;
for (const [groupName, names] of Object.entries(groups)) {
  const group = await prisma.categoryGroup.create({
    data: { budgetId, name: groupName, sortOrder: gi++ },
  });
  for (const [i, name] of names.entries()) {
    const c = await prisma.category.create({
      data: { budgetId, groupId: group.id, name, sortOrder: i },
    });
    cat[name] = c.id;
  }
}

// Accounts (each gets a transfer payee; credit cards get a payment category)
async function createAccount(name: string, type: AccountType, onBudget: boolean, sortOrder: number) {
  const account = await prisma.budgetAccount.create({
    data: { budgetId, name, type, onBudget, sortOrder },
  });
  await prisma.payee.create({
    data: { budgetId, name: `Transfer : ${name}`, transferAccountId: account.id },
  });
  if (type === "CREDIT_CARD" || type === "LINE_OF_CREDIT") {
    await prisma.category.create({
      data: {
        budgetId,
        groupId: ccGroup.id,
        name,
        kind: "CREDIT_CARD_PAYMENT",
        linkedAccountId: account.id,
        sortOrder,
      },
    });
  }
  return account;
}

const checking = await createAccount("Chase Checking", "CHECKING", true, 0);
await createAccount("PNC Savings", "SAVINGS", true, 1);
const card = await createAccount("Chase Sapphire", "CREDIT_CARD", true, 2);
await createAccount("Fidelity 401k", "INVESTMENT", false, 3);
await createAccount("Mortgage", "MORTGAGE", false, 4);

// Payees
const payeeIds: Record<string, string> = {};
for (const name of ["Starting Balance", "Employer", "Kroger", "Shell", "Chipotle", "Duke Energy", "Netflix"]) {
  payeeIds[name] = (await prisma.payee.create({ data: { budgetId, name } })).id;
}

// Transactions (cents; negative = outflow)
type Tx = {
  accountId: string;
  date: Date;
  amount: number;
  payee: string;
  categoryId: string;
  cleared?: "CLEARED" | "UNCLEARED";
};
const txs: Tx[] = [
  { accountId: checking.id, date: day(-1, 1), amount: 250_000, payee: "Starting Balance", categoryId: rta.id, cleared: "CLEARED" },
  { accountId: checking.id, date: day(-1, 15), amount: 320_000, payee: "Employer", categoryId: rta.id, cleared: "CLEARED" },
  { accountId: checking.id, date: day(-1, 3), amount: -14_500, payee: "Duke Energy", categoryId: cat["Electric"]!, cleared: "CLEARED" },
  { accountId: card.id, date: day(-1, 6), amount: -18_734, payee: "Kroger", categoryId: cat["Groceries"]!, cleared: "CLEARED" },
  { accountId: card.id, date: day(-1, 12), amount: -4_210, payee: "Shell", categoryId: cat["Gas"]!, cleared: "CLEARED" },
  { accountId: card.id, date: day(-1, 20), amount: -2_689, payee: "Chipotle", categoryId: cat["Dining Out"]!, cleared: "CLEARED" },
  { accountId: checking.id, date: day(0, 1), amount: 320_000, payee: "Employer", categoryId: rta.id, cleared: "CLEARED" },
  { accountId: card.id, date: day(0, 2), amount: -9_215, payee: "Kroger", categoryId: cat["Groceries"]! },
  { accountId: card.id, date: day(0, 3), amount: -1_549, payee: "Netflix", categoryId: cat["Entertainment"]! },
];
for (const t of txs) {
  await prisma.transaction.create({
    data: {
      budgetId,
      accountId: t.accountId,
      date: t.date,
      amount: t.amount,
      payeeId: payeeIds[t.payee],
      categoryId: t.categoryId,
      cleared: t.cleared ?? "UNCLEARED",
      createdById: USER_ID,
    },
  });
}

// Assigned amounts
const assigned: Array<[Date, string, number]> = [
  [lastMonth, "Mortgage", 180_000],
  [lastMonth, "Electric", 15_000],
  [lastMonth, "Groceries", 60_000],
  [lastMonth, "Gas", 20_000],
  [lastMonth, "Dining Out", 15_000],
  [lastMonth, "Emergency Fund", 50_000],
  [thisMonth, "Mortgage", 180_000],
  [thisMonth, "Groceries", 60_000],
  [thisMonth, "Entertainment", 3_000],
];
for (const [month, name, amount] of assigned) {
  await prisma.categoryMonth.create({
    data: { categoryId: cat[name]!, month, assigned: amount },
  });
}

console.log("Seeded budget:", budget.name);
await prisma.$disconnect();
console.log("Seed complete!");
