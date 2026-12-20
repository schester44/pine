// Seeds a second budget from a YNAB export (Register.csv + Plan.csv) for the demo user.
// The CSVs are personal data: they live in packages/db/seed-data/ynab/ (gitignored).
// If they're missing this is a no-op. Set YNAB_RESEED=1 to replace an existing import.
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { AccountType, PrismaClient } from "../generated/prisma/client";

const DEFAULT_DIR = resolve(import.meta.dirname, "../../seed-data/ynab");
const DEFAULT_NAME = "My Budget";

type Row = Record<string, string>;

// ─── CSV ────────────────────────────────────────────────────────────────────

/** YNAB writes some emoji as CESU-8 (each UTF-16 surrogate encoded separately). Re-encode as UTF-8. */
function fixCesu8(buf: Buffer): string {
  const out: number[] = [];
  for (let i = 0; i < buf.length; i++) {
    const b = buf[i]!;
    if (
      b === 0xed &&
      i + 5 < buf.length &&
      buf[i + 1]! >= 0xa0 && buf[i + 1]! <= 0xaf &&
      buf[i + 3] === 0xed &&
      buf[i + 4]! >= 0xb0 && buf[i + 4]! <= 0xbf
    ) {
      const hi = ((b & 0x0f) << 12) | ((buf[i + 1]! & 0x3f) << 6) | (buf[i + 2]! & 0x3f);
      const lo = ((buf[i + 3]! & 0x0f) << 12) | ((buf[i + 4]! & 0x3f) << 6) | (buf[i + 5]! & 0x3f);
      const cp = 0x10000 + ((hi - 0xd800) << 10) + (lo - 0xdc00);
      out.push(...Buffer.from(String.fromCodePoint(cp), "utf8"));
      i += 5;
    } else out.push(b);
  }
  return Buffer.from(out).toString("utf8").replace(/^\uFEFF/, "");
}

function parseCsv(text: string): Row[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  const [header, ...body] = rows.filter((r) => r.length > 1);
  return body.map((r) => Object.fromEntries(header!.map((h, i) => [h, r[i] ?? ""])));
}

const cents = (s: string) => {
  const neg = s.includes("-");
  const v = Math.round(Number(s.replace(/[$,\-\s]/g, "")) * 100);
  return neg ? -v : v;
};
const MONTHS: Record<string, string> = { Jan: "01", Feb: "02", Mar: "03", Apr: "04", May: "05", Jun: "06", Jul: "07", Aug: "08", Sep: "09", Oct: "10", Nov: "11", Dec: "12" };
const planMonth = (s: string) => {
  const [m, y] = s.split(" ");
  return `${y}-${MONTHS[m!]}`;
};
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

// ─── Account classification ────────────────────────────────────────────────

function classify(name: string, onBudget: boolean, isCard: boolean, startBalance: number): AccountType {
  if (isCard) return "CREDIT_CARD";
  const n = name.toLowerCase();
  if (onBudget) {
    if (n.includes("growth") || n.includes("saving")) return "SAVINGS";
    if (n.includes("cash")) return "CASH";
    return "CHECKING";
  }
  if (n.includes("mortgage")) return "MORTGAGE";
  if (/brokerage|ira|401|roth|crypto/.test(n)) return "INVESTMENT";
  if (startBalance < 0) return "OTHER_LOAN";
  return "OTHER_ASSET";
}

// ─── Seed ───────────────────────────────────────────────────────────────────

async function deleteBudget(prisma: PrismaClient, budgetId: string) {
  await prisma.changeSet.deleteMany({ where: { budgetId } });
  await prisma.category.updateMany({ where: { budgetId }, data: { loanAccountId: null } });
  await prisma.loanTerms.deleteMany({ where: { account: { budgetId } } });
  await prisma.subtransaction.deleteMany({ where: { transaction: { budgetId } } });
  await prisma.transaction.updateMany({ where: { budgetId }, data: { transferTransactionId: null } });
  await prisma.transaction.deleteMany({ where: { budgetId } });
  await prisma.scheduledTransaction.deleteMany({ where: { budgetId } });
  await prisma.target.deleteMany({ where: { category: { budgetId } } });
  await prisma.categoryMonth.deleteMany({ where: { category: { budgetId } } });
  await prisma.payee.deleteMany({ where: { budgetId } });
  await prisma.category.deleteMany({ where: { budgetId } });
  await prisma.categoryGroup.deleteMany({ where: { budgetId } });
  await prisma.budgetAccount.deleteMany({ where: { budgetId } });
  await prisma.budget.delete({ where: { id: budgetId } });
}

export async function seedYnab(
  prisma: PrismaClient,
  opts: { organizationId: string; ownerId: string; dir?: string; budgetName?: string },
) {
  const DIR = opts.dir ?? DEFAULT_DIR;
  const BUDGET_NAME = opts.budgetName ?? DEFAULT_NAME;
  const registerPath = resolve(DIR, "Register.csv");
  const planPath = resolve(DIR, "Plan.csv");
  if (!existsSync(registerPath) || !existsSync(planPath)) {
    console.log("YNAB export not found in seed-data/ynab, skipping YNAB budget.");
    return;
  }

  const existing = await prisma.budget.findFirst({ where: { ownerId: opts.ownerId, name: BUDGET_NAME } });
  if (existing) {
    if (process.env.YNAB_RESEED !== "1") {
      console.log(`${BUDGET_NAME} already exists, skipping (YNAB_RESEED=1 to replace).`);
      return;
    }
    await deleteBudget(prisma, existing.id);
  }

  const register = parseCsv(fixCesu8(readFileSync(registerPath)));
  const plan = parseCsv(fixCesu8(readFileSync(planPath)));
  const months = [...new Set(plan.map((p) => planMonth(p["Month"]!)))].sort();

  const budget = await prisma.budget.create({
    data: { organizationId: opts.organizationId, ownerId: opts.ownerId, name: BUDGET_NAME, firstMonth: day(`${months[0]}-01`) },
  });
  const budgetId = budget.id;

  // ── Accounts
  const cardNames = new Set(plan.filter((p) => p["Category Group"] === "Credit Card Payments").map((p) => p["Category"]!));
  const accountNames = [...new Set(register.map((r) => r["Account"]!))];
  const stats = new Map<string, { onBudget: boolean; balance: number; start: number; last: string }>();
  for (const name of accountNames) stats.set(name, { onBudget: false, balance: 0, start: 0, last: "" });
  for (const r of register) {
    const s = stats.get(r["Account"]!)!;
    const amt = cents(r["Inflow"]!) - cents(r["Outflow"]!);
    s.balance += amt;
    if (r["Date"]! > s.last) s.last = r["Date"]!;
    if (r["Category Group"]) s.onBudget = true;
    if (r["Payee"] === "Starting Balance") s.start = amt;
  }
  for (const n of cardNames) if (stats.has(n)) stats.get(n)!.onBudget = true;

  const rank: Record<AccountType, number> = {
    CHECKING: 0, SAVINGS: 1, CASH: 2, CREDIT_CARD: 3, LINE_OF_CREDIT: 4, MORTGAGE: 5, AUTO_LOAN: 6, STUDENT_LOAN: 7,
    PERSONAL_LOAN: 8, OTHER_LOAN: 9, OTHER_LIABILITY: 10, INVESTMENT: 11, OTHER_ASSET: 12,
  };
  const recent = new Date();
  recent.setMonth(recent.getMonth() - 6);
  const accounts = accountNames
    .map((name) => {
      const s = stats.get(name)!;
      const type = classify(name, s.onBudget, cardNames.has(name), s.start);
      return { id: randomUUID(), name, type, onBudget: s.onBudget, closed: s.balance === 0 && s.last < recent.toISOString().slice(0, 10) };
    })
    .sort((a, b) => rank[a.type] - rank[b.type] || a.name.localeCompare(b.name));
  await prisma.budgetAccount.createMany({
    data: accounts.map((a, i) => ({ id: a.id, budgetId, name: a.name, type: a.type, onBudget: a.onBudget, closed: a.closed, sortOrder: i })),
  });
  const accountId = new Map(accounts.map((a) => [a.name, a.id]));

  // ── Payees (transfer payees per account + every named payee)
  const transferPayee = new Map<string, string>();
  const payeeRows: Array<{ id: string; budgetId: string; name: string; transferAccountId?: string }> = [];
  for (const a of accounts) {
    const id = randomUUID();
    transferPayee.set(a.name, id);
    payeeRows.push({ id, budgetId, name: `Transfer : ${a.name}`, transferAccountId: a.id });
  }
  const payeeId = new Map<string, string>();
  for (const r of register) {
    const p = r["Payee"]!;
    if (!p || p.startsWith("Transfer : ") || payeeId.has(p)) continue;
    const id = randomUUID();
    payeeId.set(p, id);
    payeeRows.push({ id, budgetId, name: p });
  }
  await prisma.payee.createMany({ data: payeeRows });

  // ── Category groups + categories (in YNAB's order)
  const internal = await prisma.categoryGroup.create({ data: { budgetId, name: "Internal", isSystem: true, sortOrder: -2 } });
  const rta = await prisma.category.create({ data: { budgetId, groupId: internal.id, name: "Ready to Assign", kind: "READY_TO_ASSIGN" } });
  const ccGroup = await prisma.categoryGroup.create({ data: { budgetId, name: "Credit Card Payments", isSystem: true, sortOrder: -1 } });

  const categoryId = new Map<string, string>(); // "Group\u0000Category" -> id
  const key = (g: string, c: string) => `${g}\u0000${c}`;
  const cats: Array<Record<string, unknown>> = [];
  for (const [i, a] of accounts.filter((a) => a.type === "CREDIT_CARD").entries()) {
    const id = randomUUID();
    categoryId.set(key("Credit Card Payments", a.name), id);
    cats.push({ id, budgetId, groupId: ccGroup.id, name: a.name, kind: "CREDIT_CARD_PAYMENT", linkedAccountId: a.id, sortOrder: i });
  }
  const lastMonth = months.at(-1)!;
  const ordered = plan.filter((p) => planMonth(p["Month"]!) === lastMonth && p["Category Group"] !== "Credit Card Payments");
  const groupIds = new Map<string, string>();
  const groups: Array<Record<string, unknown>> = [];
  const perGroup = new Map<string, number>();
  for (const p of ordered) {
    const g = p["Category Group"]!;
    const hidden = g === "Hidden Categories";
    if (!groupIds.has(g)) {
      const id = randomUUID();
      groupIds.set(g, id);
      groups.push({ id, budgetId, name: g, sortOrder: groups.length, hidden });
    }
    const n = perGroup.get(g) ?? 0;
    perGroup.set(g, n + 1);
    const id = randomUUID();
    categoryId.set(key(g, p["Category"]!), id);
    cats.push({ id, budgetId, groupId: groupIds.get(g), name: p["Category"]!.trim(), kind: "NORMAL", sortOrder: n, hidden });
  }
  await prisma.categoryGroup.createMany({ data: groups as never });
  await prisma.category.createMany({ data: cats as never });

  // ── Assigned amounts
  const assigned = plan
    .filter((p) => cents(p["Assigned"]!) !== 0)
    .map((p) => ({ categoryId: categoryId.get(key(p["Category Group"]!, p["Category"]!))!, month: day(`${planMonth(p["Month"]!)}-01`), assigned: cents(p["Assigned"]!) }))
    .filter((a) => a.categoryId);
  await prisma.categoryMonth.createMany({ data: assigned });

  // ── Transactions
  const catOf = (r: Row) => {
    if (!r["Category"]) return null;
    if (r["Category Group"] === "Inflow") return rta.id;
    return categoryId.get(key(r["Category Group"]!, r["Category"]!)) ?? null;
  };
  const cleared = (s: string) => (s === "Reconciled" ? "RECONCILED" : s === "Cleared" ? "CLEARED" : "UNCLEARED") as "RECONCILED" | "CLEARED" | "UNCLEARED";
  const flag = (s: string) => (["Red", "Orange", "Yellow", "Green", "Blue", "Purple"].includes(s) ? (s.toUpperCase() as "PURPLE") : null);
  const memoOf = (r: Row) => r["Memo"]!.replace(/^Split \(\d+\/\d+\)\s*/, "").trim() || null;
  const amountOf = (r: Row) => cents(r["Inflow"]!) - cents(r["Outflow"]!);

  type T = {
    id: string; budgetId: string; accountId: string; date: Date; amount: number; payeeId: string | null; categoryId: string | null;
    memo: string | null; cleared: "RECONCILED" | "CLEARED" | "UNCLEARED"; flagColor: "PURPLE" | null; transferAccountId: string | null; createdById: string;
    approved: boolean;
  };
  const txns: T[] = [];
  const subs: Array<{ id: string; transactionId: string; amount: number; categoryId: string | null; memo: string | null; sortOrder: number }> = [];
  const transferRows: Array<{ txn: T; row: Row; from: string; to: string }> = [];

  const base = (r: Row): T => ({
    id: randomUUID(),
    budgetId,
    accountId: accountId.get(r["Account"]!)!,
    date: day(r["Date"]!),
    amount: amountOf(r),
    payeeId: null,
    categoryId: null,
    memo: memoOf(r),
    cleared: cleared(r["Cleared"]!),
    flagColor: flag(r["Flag"]!),
    transferAccountId: null,
    createdById: opts.ownerId,
    approved: true,
  });

  const single = (r: Row) => {
    const t = base(r);
    const p = r["Payee"]!;
    if (p.startsWith("Transfer : ")) {
      const to = p.slice("Transfer : ".length);
      t.transferAccountId = accountId.get(to) ?? null;
      t.payeeId = transferPayee.get(to) ?? null;
      t.categoryId = catOf(r);
      transferRows.push({ txn: t, row: r, from: r["Account"]!, to });
    } else {
      t.payeeId = p ? payeeId.get(p)! : null;
      t.categoryId = catOf(r);
      // Pine treats credit card starting debt as budget-neutral (uncategorized), not negative income.
      if (p === "Starting Balance" && cardNames.has(r["Account"]!)) t.categoryId = null;
    }
    txns.push(t);
  };

  for (let i = 0; i < register.length; i++) {
    const r = register[i]!;
    const m = /^Split \((\d+)\/(\d+)\)/.exec(r["Memo"]!);
    if (!m || m[1] !== "1") {
      single(r);
      continue;
    }
    const n = Number(m[2]);
    const lines = register.slice(i, i + n);
    i += n - 1;
    // Split transfers aren't modeled: import those lines individually.
    if (lines.some((l) => l["Payee"]!.startsWith("Transfer : "))) {
      lines.forEach(single);
      continue;
    }
    const t = base(r);
    t.amount = lines.reduce((s, l) => s + amountOf(l), 0);
    t.payeeId = r["Payee"] ? payeeId.get(r["Payee"]!)! : null;
    t.memo = null;
    txns.push(t);
    lines.forEach((l, j) =>
      subs.push({ id: randomUUID(), transactionId: t.id, amount: amountOf(l), categoryId: catOf(l), memo: memoOf(l), sortOrder: j }),
    );
  }

  // The export doesn't say which transactions are unapproved, but YNAB's Plan leaves them out. For
  // the latest month, a category's register activity minus its Plan activity is the sum of its
  // unapproved lines; mark the recent uncleared lines that explain that difference exactly.
  const lastMonthKey = months.at(-1)!;
  const planActivity = new Map<string, number>();
  for (const p of plan) if (planMonth(p["Month"]!) === lastMonthKey) planActivity.set(key(p["Category Group"]!, p["Category"]!), cents(p["Activity"]!));
  const regActivity = new Map<string, number>();
  for (const t of txns) {
    if (!t.categoryId || t.date.toISOString().slice(0, 7) !== lastMonthKey) continue;
    regActivity.set(t.categoryId, (regActivity.get(t.categoryId) ?? 0) + t.amount);
  }
  const idToKey = new Map([...categoryId.entries()].map(([k, v]) => [v, k]));
  let unapproved = 0;
  for (const [catId, reg] of regActivity) {
    const k = idToKey.get(catId);
    if (!k || !planActivity.has(k)) continue;
    let diff = reg - planActivity.get(k)!;
    if (diff >= 0) continue;
    const candidates = txns
      .filter((t) => t.categoryId === catId && t.cleared === "UNCLEARED" && t.date.toISOString().slice(0, 7) === lastMonthKey)
      .sort((a, b) => b.date.getTime() - a.date.getTime());
    const picked: T[] = [];
    for (const t of candidates) {
      if (diff === 0) break;
      if (t.amount >= diff) {
        picked.push(t);
        diff -= t.amount;
      }
    }
    if (diff === 0) for (const t of picked) (t.approved = false), unapproved++;
  }

  // Pair transfers: same date, opposite accounts, opposite amounts.
  const pending = new Map<string, Array<{ txn: T }>>();
  const links: Array<[string, string]> = [];
  for (const tr of transferRows) {
    const mine = `${tr.txn.date.toISOString()}|${tr.from}|${tr.to}|${tr.txn.amount}`;
    const theirs = `${tr.txn.date.toISOString()}|${tr.to}|${tr.from}|${-tr.txn.amount}`;
    const waiting = pending.get(theirs);
    if (waiting?.length) {
      const other = waiting.shift()!;
      links.push([tr.txn.id, other.txn.id]);
    } else {
      const list = pending.get(mine) ?? [];
      list.push(tr);
      pending.set(mine, list);
    }
  }
  const unpaired = [...pending.values()].reduce((s, l) => s + l.length, 0);

  // Optional loan setup (balances.json): terms so interest/escrow are computed like YNAB, a paired
  // category, and a fallback one-off balance adjustment for loans without terms.
  const overridesPath = resolve(DIR, "balances.json");
  type LoanCfg = { pair?: string; original?: number; terms?: Array<{ from: string; rate: number; escrow?: number; minimum?: number }> };
  const cfg = existsSync(overridesPath)
    ? (JSON.parse(readFileSync(overridesPath, "utf8")) as { loans?: Record<string, LoanCfg>; balances?: Record<string, number> })
    : {};
  const adjustments: string[] = [];
  const lastDate = register.reduce((d, r) => (r["Date"]! > d ? r["Date"]! : d), "");
  let adjPayee: string | undefined;
  for (const [name, target] of Object.entries(cfg.balances ?? {})) {
    if (typeof target !== "number" || !accountId.has(name)) continue;
    const current = txns.filter((t) => t.accountId === accountId.get(name)).reduce((s, t) => s + t.amount, 0);
    const diff = Math.round(target * 100) - current;
    if (diff === 0) continue;
    if (!adjPayee) {
      adjPayee = randomUUID();
      await prisma.payee.create({ data: { id: adjPayee, budgetId, name: "Balance Adjustment" } });
    }
    txns.push({
      ...base({ Account: name, Date: lastDate, Inflow: "0", Outflow: "0", Memo: "", Cleared: "Cleared", Flag: "" }),
      amount: diff,
      payeeId: adjPayee,
      memo: "Matches YNAB balance",
    });
    adjustments.push(`${name} ${diff >= 0 ? "+" : ""}${(diff / 100).toFixed(2)}`);
  }

  for (let i = 0; i < txns.length; i += 1000) await prisma.transaction.createMany({ data: txns.slice(i, i + 1000) });
  if (subs.length) await prisma.subtransaction.createMany({ data: subs });
  for (let i = 0; i < links.length; i += 500) {
    const chunk = links.slice(i, i + 500);
    const a = chunk.flatMap(([x, y]) => [x, y]);
    const b = chunk.flatMap(([x, y]) => [y, x]);
    await prisma.$executeRaw`
      UPDATE transactions t SET transfer_transaction_id = v.other
      FROM (SELECT unnest(${a}::uuid[]) AS id, unnest(${b}::uuid[]) AS other) v
      WHERE t.id = v.id`;
  }

  const loanNotes: string[] = [];
  for (const [name, l] of Object.entries(cfg.loans ?? {})) {
    const id = accountId.get(name);
    if (!id) continue;
    if (l.original) await prisma.budgetAccount.update({ where: { id }, data: { loanOriginalAmount: Math.round(l.original * 100) } });
    for (const t of l.terms ?? []) {
      await prisma.loanTerms.create({
        data: {
          accountId: id,
          effectiveMonth: day(`${t.from}-01`),
          interestRate: Math.round(t.rate * 1000),
          escrow: Math.round((t.escrow ?? 0) * 100),
          minimumPayment: Math.round((t.minimum ?? 0) * 100),
        },
      });
    }
    if (l.pair) {
      const cat = cats.find((c) => c.name === l.pair && c.kind === "NORMAL");
      if (cat) await prisma.category.update({ where: { id: cat.id as string }, data: { loanAccountId: id } });
    }
    loanNotes.push(name);
  }

  console.log(
    `Seeded ${BUDGET_NAME}: ${accounts.length} accounts, ${cats.length} categories, ${txns.length} transactions ` +
      `(${subs.length} split lines, ${links.length} transfer pairs${unpaired ? `, ${unpaired} unpaired` : ""}), ${assigned.length} assignments over ${months.length} months.` +
      (adjustments.length ? ` Balance adjustments: ${adjustments.join(", ")}.` : "") +
      (loanNotes.length ? ` Loan terms: ${loanNotes.join(", ")}.` : "") +
      (unapproved ? ` ${unapproved} unapproved.` : ""),
  );
}
