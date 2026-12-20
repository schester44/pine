// Pine's MCP tools (read-only). Each tool calls the same server code as the web UI, with the
// caller's Ctx, so household access rules apply unchanged. Money goes out as formatted dollars.
import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/server";
import { db, type Prisma } from "@pine/db";
import {
  addMonths,
  currentMonth,
  evaluateTarget,
  incomeExpense,
  monthOf,
  monthRange,
  spendingBreakdown,
  type Month,
  type TargetSpec,
} from "@pine/budget";
import {
  fromDateOnly,
  getBudgetMonth,
  getReadableBudget,
  listAccounts,
  listBudgets,
  toDateOnly,
} from "@pine/budget-server/budget-service";
import { getLoan, isLoanType } from "@pine/budget-server/loans";
import { money, todayISO, ACCOUNT_TYPE_LABELS } from "@/lib/money";
import { getAgeOfMoney, getNetWorth, getSavingsRate, getSpending } from "@/entities/budget/reports";
import { getInvestments, getOverview } from "@/entities/budget/investments";
import type { McpCaller } from "./auth";

const MONTH = /^\d{4}-\d{2}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const usd = (cents: number | null | undefined) => (cents == null ? null : money(cents));
const pct = (x: number | null | undefined) => (x == null ? null : `${Math.round(x * 1000) / 10}%`);

const budgetArg = z
  .string()
  .optional()
  .describe("Budget name or id. Defaults to your own budget. See list_budgets for the household's budgets.");
const monthArg = (what: string) => z.string().regex(MONTH).optional().describe(`${what} as YYYY-MM.`);

class ToolError extends Error {}

/** Every tool result is JSON text; failures come back as tool errors the model can read. */
function tool<A>(fn: (args: A) => Promise<unknown>) {
  return async (args: A) => {
    try {
      const data = await fn(args);
      return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 1) }] };
    } catch (e) {
      const message = e instanceof ToolError || (e instanceof Error && e.name === "NotFoundError") ? e.message : "Something went wrong.";
      if (!(e instanceof ToolError)) console.error("[mcp] tool failed", e);
      return { content: [{ type: "text" as const, text: message }], isError: true };
    }
  };
}

const norm = (s: string) => s.trim().toLowerCase();

/** Picks one row by exact id, exact name, then unique partial name. */
function pick<T extends { id: string; name: string }>(rows: T[], query: string, what: string): T {
  const q = norm(query);
  const hit =
    rows.find((r) => r.id === query) ??
    rows.find((r) => norm(r.name) === q) ??
    (() => {
      const partial = rows.filter((r) => norm(r.name).includes(q));
      if (partial.length > 1) throw new ToolError(`"${query}" matches several ${what}s: ${partial.map((r) => r.name).join(", ")}.`);
      return partial[0];
    })();
  if (!hit) throw new ToolError(`No ${what} named "${query}". Options: ${rows.map((r) => r.name).join(", ")}.`);
  return hit;
}

export function createPineMcpServer(caller: McpCaller) {
  const server = new McpServer(
    { name: "pine", title: "Pine budget", version: "1.0.0" },
    {
      instructions:
        "Pine is a YNAB-style envelope budget for one household. Each member owns one budget; you can read all of them. " +
        "Amounts are US dollars; negative = outflow or debt. Months are YYYY-MM. " +
        "Start with list_budgets or get_overview. Budgets, accounts and categories can be named instead of using ids. " +
        "This connection is read-only.",
    },
  );

  async function resolveBudget(query?: string) {
    const budgets = await listBudgets(caller);
    if (budgets.length === 0) throw new ToolError("No budgets in this household yet.");
    if (!query) return budgets.find((b) => b.ownerId === caller.userId) ?? budgets[0]!;
    return pick(budgets, query, "budget");
  }

  async function categoriesOf(budgetId: string) {
    return db.category.findMany({
      where: { budgetId, deletedAt: null },
      select: { id: true, name: true, kind: true, group: { select: { name: true } } },
    });
  }

  const ro = { readOnlyHint: true, openWorldHint: false } as const;

  // ─── Budgets ──────────────────────────────────────────────────────────────

  server.registerTool(
    "list_budgets",
    {
      title: "List budgets",
      description: "The household's budgets, who owns each one, and which one is yours.",
      inputSchema: z.object({}),
      annotations: ro,
    },
    tool(async () => {
      const budgets = await listBudgets(caller);
      return {
        you: caller.userName,
        budgets: budgets.map((b) => ({
          id: b.id,
          name: b.name,
          owner: b.owner.name,
          yours: b.ownerId === caller.userId,
          firstMonth: fromDateOnly(b.firstMonth).slice(0, 7),
        })),
      };
    }),
  );

  server.registerTool(
    "get_budget_month",
    {
      title: "Budget month (plan)",
      description:
        "The plan for one month: Ready to Assign, and per category group and category the assigned, activity and available " +
        "amounts, overspending and target status. Same numbers as Pine's Plan screen.",
      inputSchema: z.object({
        budget: budgetArg,
        month: monthArg("Month, default this month"),
        includeHidden: z.boolean().optional().describe("Include hidden categories. Default false."),
        onlyAttention: z.boolean().optional().describe("Only categories that are overspent or have an unmet target."),
      }),
      annotations: ro,
    },
    tool(async ({ budget, month, includeHidden, onlyAttention }) => {
      const b = await resolveBudget(budget);
      const data = await getBudgetMonth(caller, b.id, (month ?? currentMonth()) as Month);
      const s = data.summary;
      return {
        budget: data.budget.name,
        owner: data.budget.owner.name,
        month: data.month,
        readyToAssign: usd(s.readyToAssign),
        income: usd(s.income),
        assigned: usd(s.assigned),
        activity: usd(s.activity),
        overspentLastMonth: s.overspentLastMonth ? usd(s.overspentLastMonth) : undefined,
        uncategorized: s.uncategorized ? usd(s.uncategorized) : undefined,
        assignedInFutureMonths: s.assignedInFuture.length
          ? s.assignedInFuture.map((f) => ({ month: f.month, amount: usd(f.amount) }))
          : undefined,
        groups: data.groups
          .map((g) => {
            const categories = g.categories
              .filter((c) => includeHidden || !c.hidden)
              .map((c) => {
                const t = c.target ? evaluateTarget(c.target as TargetSpec, data.month, c, money) : null;
                const overspent = c.available < 0 ? (c.creditOverspent > 0 ? "credit" : "cash") : null;
                return {
                  id: c.id,
                  name: c.name,
                  hidden: c.hidden || undefined,
                  assigned: usd(c.assigned),
                  activity: usd(c.activity),
                  available: usd(c.available),
                  overspent: overspent ?? undefined,
                  target: t ? { goal: t.summary, status: t.label, stillNeeded: t.remaining ? usd(t.remaining) : undefined } : undefined,
                  note: c.note || undefined,
                  _attention: overspent !== null || (t?.state === "underfunded"),
                };
              })
              .filter((c) => !onlyAttention || c._attention)
              .map(({ _attention, ...c }) => c);
            return { name: g.name, assigned: usd(g.assigned), activity: usd(g.activity), available: usd(g.available), categories };
          })
          .filter((g) => g.categories.length > 0),
      };
    }),
  );

  server.registerTool(
    "get_category",
    {
      title: "Category detail",
      description:
        "One category over recent months (assigned, activity, available per month), its target, and its transactions in the given month.",
      inputSchema: z.object({
        budget: budgetArg,
        category: z.string().describe("Category name or id."),
        month: monthArg("Month for the transaction list, default this month"),
        months: z.number().int().min(1).max(24).optional().describe("How many months of history, default 6."),
      }),
      annotations: ro,
    },
    tool(async ({ budget, category, month, months }) => {
      const b = await resolveBudget(budget);
      const cats = (await categoriesOf(b.id)).filter((c) => c.kind === "NORMAL" || c.kind === "CREDIT_CARD_PAYMENT");
      const cat = pick(cats, category, "category");
      const end = (month ?? currentMonth()) as Month;
      const history = [];
      for (const m of monthRange(addMonths(end, -((months ?? 6) - 1)), end)) {
        const data = await getBudgetMonth(caller, b.id, m);
        const c = data.groups.flatMap((g) => g.categories).find((x) => x.id === cat.id);
        if (c) history.push({ month: data.month, assigned: usd(c.assigned), activity: usd(c.activity), available: usd(c.available) });
      }
      const now = await getBudgetMonth(caller, b.id, end);
      const c = now.groups.flatMap((g) => g.categories).find((x) => x.id === cat.id);
      const t = c?.target ? evaluateTarget(c.target as TargetSpec, now.month, c, money) : null;
      const txns = await searchTransactions(b.id, { categoryIds: [cat.id], from: `${end}-01`, to: lastDay(end), limit: 200 });
      return {
        category: cat.name,
        group: cat.group.name,
        note: c?.note || undefined,
        target: t ? { goal: t.summary, status: t.label, neededThisMonth: usd(t.needed), stillNeeded: usd(t.remaining) } : null,
        history,
        transactions: { month: end, ...txns },
      };
    }),
  );

  // ─── Accounts and transactions ────────────────────────────────────────────

  server.registerTool(
    "list_accounts",
    {
      title: "List accounts",
      description:
        "Every account with its balance (cleared and uncleared), type, on-budget or tracking, unapproved imports, last " +
        "reconciliation and bank sync status. Credit cards include the money set aside to pay them.",
      inputSchema: z.object({ budget: budgetArg, includeClosed: z.boolean().optional().describe("Default false.") }),
      annotations: ro,
    },
    tool(async ({ budget, includeClosed }) => {
      const b = await resolveBudget(budget);
      const accounts = await listAccounts(caller, b.id, { cardPayments: true });
      return {
        budget: b.name,
        accounts: accounts
          .filter((a) => includeClosed || !a.closed)
          .map((a) => ({
            id: a.id,
            name: a.name,
            type: ACCOUNT_TYPE_LABELS[a.type] ?? a.type,
            onBudget: a.onBudget,
            closed: a.closed || undefined,
            balance: usd(a.balance),
            cleared: usd(a.cleared),
            uncleared: a.uncleared ? usd(a.uncleared) : undefined,
            unapproved: a.unapproved || undefined,
            lastReconciled: a.lastReconciledAt?.slice(0, 10) ?? undefined,
            cardPayment: a.payment
              ? { availableForPayment: usd(a.payment.available), overspentThisMonth: a.payment.overspent ? usd(a.payment.overspent) : undefined }
              : undefined,
            bankSync: a.bankLink
              ? { institution: a.bankLink.institution, bankBalance: usd(a.bankLink.bankBalance), lastSynced: a.bankLink.lastSyncedAt }
              : undefined,
            note: a.note || undefined,
          })),
      };
    }),
  );

  server.registerTool(
    "search_transactions",
    {
      title: "Search transactions",
      description:
        "Find transactions, newest first. Filter by account, category, payee, date range, amount range, text (payee, memo, " +
        "bank description), or approval state. Split transactions list their parts. Returns totals of the matches.",
      inputSchema: z.object({
        budget: budgetArg,
        account: z.string().optional().describe("Account name or id."),
        category: z.string().optional().describe("Category name or id."),
        payee: z.string().optional().describe("Payee name (partial match)."),
        text: z.string().optional().describe("Free text in payee, memo or the bank's description."),
        from: z.string().regex(DATE).optional().describe("Start date YYYY-MM-DD, inclusive."),
        to: z.string().regex(DATE).optional().describe("End date YYYY-MM-DD, inclusive."),
        minAmount: z.number().optional().describe("Dollars, signed (outflows are negative)."),
        maxAmount: z.number().optional().describe("Dollars, signed (outflows are negative)."),
        direction: z.enum(["outflow", "inflow"]).optional(),
        status: z.enum(["unapproved", "uncleared", "cleared", "reconciled"]).optional(),
        limit: z.number().int().min(1).max(500).optional().describe("Default 50."),
      }),
      annotations: ro,
    },
    tool(async (a) => {
      const b = await resolveBudget(a.budget);
      let accountId: string | undefined;
      if (a.account) {
        const accounts = await db.budgetAccount.findMany({ where: { budgetId: b.id, deletedAt: null }, select: { id: true, name: true } });
        accountId = pick(accounts, a.account, "account").id;
      }
      let categoryIds: string[] | undefined;
      if (a.category) categoryIds = [pick(await categoriesOf(b.id), a.category, "category").id];
      return { budget: b.name, ...(await searchTransactions(b.id, { ...a, accountId, categoryIds })) };
    }),
  );

  // ─── Reports ──────────────────────────────────────────────────────────────

  server.registerTool(
    "get_spending",
    {
      title: "Spending report",
      description:
        "Spending per category (or category group) over a month range, largest first, with share, monthly average and a per-month " +
        "series. Spending = approved outflows minus refunds in your own categories (not transfers or card payments).",
      inputSchema: z.object({
        budget: budgetArg,
        from: monthArg("First month, default 5 months before `to`"),
        to: monthArg("Last month, default this month"),
        groupBy: z.enum(["category", "group"]).optional().describe("Default category."),
        account: z.string().optional().describe("Only spending from this account (name or id)."),
      }),
      annotations: ro,
    },
    tool(async ({ budget, from, to, groupBy, account }) => {
      const b = await resolveBudget(budget);
      const data = await getSpending(caller, b.id);
      const end = (to ?? currentMonth()) as Month;
      const start = (from ?? addMonths(end, -5)) as Month;
      if (start > end) throw new ToolError("`from` is after `to`.");
      const accountId = account ? pick(data.accounts, account, "account").id : undefined;
      const names = new Map<string, string>();
      const groupOf = new Map<string, string>();
      for (const g of data.groups) {
        names.set(g.id, g.name);
        for (const c of g.categories) {
          names.set(c.id, c.name);
          groupOf.set(c.id, g.id);
        }
      }
      const keyOf = groupBy === "group" ? (id: string) => groupOf.get(id) ?? id : (id: string) => id;
      const months = monthRange(start, end);
      const rows = data.rows.filter((r) => r.month >= start && r.month <= end && (!accountId || r.accountId === accountId));
      const br = spendingBreakdown(rows, start, end, () => true, keyOf);
      const perMonth = new Map<string, number[]>();
      for (const r of rows) {
        const k = keyOf(r.categoryId);
        const v = perMonth.get(k) ?? new Array(months.length).fill(0);
        v[months.indexOf(r.month)] += r.spent;
        perMonth.set(k, v);
      }
      return {
        budget: b.name,
        from: start,
        to: end,
        total: usd(br.total),
        averagePerMonth: usd(br.averageMonthly),
        averagePerDay: usd(br.averageDaily),
        largestTransaction: br.largest ? { amount: usd(br.largest.amount), payee: br.largest.payee, in: names.get(br.largest.key) } : null,
        totalsByMonth: months.map((m, i) => ({ month: m, total: usd([...perMonth.values()].reduce((s, v) => s + v[i]!, 0)) })),
        items: br.items.map((it) => ({
          name: names.get(it.key) ?? it.key,
          group: groupBy === "group" ? undefined : names.get(groupOf.get(it.key) ?? ""),
          spent: usd(it.spent),
          share: pct(it.share),
          averagePerMonth: usd(Math.round(it.spent / months.length)),
          byMonth: (perMonth.get(it.key) ?? []).map((v) => usd(v)),
        })),
      };
    }),
  );

  server.registerTool(
    "get_income_expense",
    {
      title: "Income vs expense",
      description: "Income by payee, expense by category group and category, and net income, per month over a range.",
      inputSchema: z.object({
        budget: budgetArg,
        from: monthArg("First month, default 5 months before `to`"),
        to: monthArg("Last month, default this month"),
        detail: z.boolean().optional().describe("Include each category inside the groups. Default false (groups only)."),
      }),
      annotations: ro,
    },
    tool(async ({ budget, from, to, detail }) => {
      const b = await resolveBudget(budget);
      const data = await getSpending(caller, b.id);
      const end = (to ?? currentMonth()) as Month;
      const start = (from ?? addMonths(end, -5)) as Month;
      const names = new Map<string, string>();
      for (const g of data.groups) {
        names.set(g.id, g.name);
        for (const c of g.categories) names.set(c.id, c.name);
      }
      const t = incomeExpense({
        from: start,
        to: end,
        income: data.income,
        spending: data.rows,
        includeIncome: () => true,
        includeSpending: () => true,
        incomeOrder: (keys) => [...keys].sort((x, y) => (data.payees[x] ?? "").localeCompare(data.payees[y] ?? "")),
        groupOrder: data.groups.map((g) => ({ id: g.id, categoryIds: g.categories.map((c) => c.id) })),
      });
      const row = (name: string, r: { byMonth: number[]; total: number; average: number }) => ({
        name,
        total: usd(r.total),
        average: usd(r.average),
        byMonth: r.byMonth.map((v) => usd(v)),
      });
      return {
        budget: b.name,
        months: t.months,
        income: { ...row("All income", t.income), sources: t.income.rows.map((r) => row(data.payees[r.key] ?? "(no payee)", r)) },
        expense: {
          ...row("All expenses", t.expenseTotal),
          groups: t.expense.map((g) => ({
            ...row(names.get(g.key) ?? g.key, g),
            categories: detail ? g.rows.map((r) => row(names.get(r.key) ?? r.key, r)) : undefined,
          })),
        },
        netIncome: row("Net income", t.net),
      };
    }),
  );

  server.registerTool(
    "get_net_worth",
    {
      title: "Net worth",
      description: "Net worth, assets and debts at each month end, plus each account's current balance.",
      inputSchema: z.object({
        budget: budgetArg,
        from: monthArg("First month, default 12 months ago"),
        to: monthArg("Last month, default this month"),
      }),
      annotations: ro,
    },
    tool(async ({ budget, from, to }) => {
      const b = await resolveBudget(budget);
      const data = await getNetWorth(caller, b.id);
      const end = (to ?? currentMonth()) as Month;
      const start = (from ?? addMonths(end, -12)) as Month;
      const months = data.months.filter((m) => m.month >= start && m.month <= end);
      const latest = data.months.at(-1);
      return {
        budget: b.name,
        months: months.map((m) => {
          let assets = 0;
          let debts = 0;
          for (const v of Object.values(m.balances)) v >= 0 ? (assets += v) : (debts += v);
          return { month: m.month, netWorth: usd(assets + debts), assets: usd(assets), debts: usd(debts) };
        }),
        accountsNow: latest
          ? data.accounts
              .filter((a) => (latest.balances[a.id] ?? 0) !== 0)
              .map((a) => ({ name: a.name, group: a.group, closed: a.closed || undefined, balance: usd(latest.balances[a.id] ?? 0) }))
          : [],
      };
    }),
  );

  server.registerTool(
    "get_age_of_money",
    {
      title: "Age of money",
      description: "Age of Money in days (how long money sits before it's spent), now and at each month end.",
      inputSchema: z.object({ budget: budgetArg, months: z.number().int().min(1).max(60).optional().describe("Default 12.") }),
      annotations: ro,
    },
    tool(async ({ budget, months }) => {
      const b = await resolveBudget(budget);
      const data = await getAgeOfMoney(caller, b.id, todayISO(), months ?? 12);
      return { budget: b.name, currentDays: data.current, byMonth: data.points };
    }),
  );

  server.registerTool(
    "get_savings_rate",
    {
      title: "Savings rate",
      description: "Income, spending, amount saved and savings rate for this month, the last 12 full months, and each month.",
      inputSchema: z.object({ budget: budgetArg }),
      annotations: ro,
    },
    tool(async ({ budget }) => {
      const b = await resolveBudget(budget);
      const r = await getSavingsRate(caller, b.id, todayISO());
      const fmt = (t: { income: number; spending: number; saved: number; rate: number | null; savingsTransfers: number; investmentTransfers: number }) => ({
        income: usd(t.income),
        spending: usd(t.spending),
        saved: usd(t.saved),
        rate: pct(t.rate),
        toSavings: usd(t.savingsTransfers),
        toInvestments: usd(t.investmentTransfers),
      });
      return {
        budget: b.name,
        thisMonth: { month: r.current.month, ...fmt(r.current) },
        last12Months: fmt(r.summary),
        months: r.months.map((m) => ({ month: m.month, ...fmt(m), rolling12MonthRate: pct(m.rollingRate) })),
      };
    }),
  );

  server.registerTool(
    "get_investments",
    {
      title: "Investments",
      description: "Investment holdings (combined across accounts), total value, gain where cost basis is known, and recent buys/sells.",
      inputSchema: z.object({ budget: budgetArg }),
      annotations: ro,
    },
    tool(async ({ budget }) => {
      const b = await resolveBudget(budget);
      const inv = await getInvestments(caller, b.id);
      return {
        budget: b.name,
        asOf: inv.asOf,
        total: usd(inv.total),
        cash: usd(inv.cash),
        gain: usd(inv.gain),
        accounts: inv.accounts.map((a) => ({ name: a.name, value: usd(a.value), positions: a.positions, asOf: a.asOf })),
        holdings: inv.holdings.map((h) => ({
          symbol: h.symbol,
          name: h.name,
          shares: h.shares,
          value: usd(h.value),
          cost: usd(h.cost),
          gain: h.cost == null ? null : usd(h.value - h.cost),
          cash: h.cash || undefined,
        })),
        recentActivity: inv.activity.slice(0, 30).map((x) => ({
          date: x.date,
          kind: x.kind,
          symbol: x.symbol,
          shares: x.shares,
          value: usd(x.value),
        })),
      };
    }),
  );

  server.registerTool(
    "get_loan",
    {
      title: "Loan",
      description: "A loan or mortgage: amount owed, rate, payment, payoff date, and the payoff projection at the minimum and current payment.",
      inputSchema: z.object({ budget: budgetArg, account: z.string().describe("Loan account name or id.") }),
      annotations: ro,
    },
    tool(async ({ budget, account }) => {
      const b = await resolveBudget(budget);
      const loans = (await db.budgetAccount.findMany({ where: { budgetId: b.id, deletedAt: null }, select: { id: true, name: true, type: true } })).filter(
        (a) => isLoanType(a.type),
      );
      const l = await getLoan(caller, pick(loans, account, "loan account").id);
      return {
        account: l.account.name,
        type: ACCOUNT_TYPE_LABELS[l.account.type] ?? l.account.type,
        owed: usd(l.owed),
        original: usd(l.original),
        interestRate: l.term ? `${l.term.interestRate / 1000}%` : null,
        minimumPayment: usd(l.term?.minimumPayment),
        escrow: usd(l.term?.escrow),
        lastPayment: usd(l.lastPaymentAmount),
        payoffMonth: l.payoffMonth,
        pairedCategory: l.paired ?? undefined,
        comparison: l.comparison ?? undefined,
      };
    }),
  );

  server.registerTool(
    "get_overview",
    {
      title: "Overview",
      description:
        "A dashboard summary: things that need attention (bank sync problems, transactions to approve, overspent categories, " +
        "unassigned money), net worth, account balances by kind, loans and this month's spending pace.",
      inputSchema: z.object({ budget: budgetArg }),
      annotations: ro,
    },
    tool(async ({ budget }) => {
      const b = await resolveBudget(budget);
      const o = await getOverview(caller, b.id);
      const spent = Object.entries(o.spendingByDay);
      const sumMonth = (m: Month, through?: string) =>
        spent.filter(([d]) => monthOf(d) === m && (!through || d.slice(8) <= through)).reduce((s, [, v]) => s + v, 0);
      const day = o.today.slice(8);
      const nw = o.netWorthHistory.at(-1);
      return {
        budget: b.name,
        today: o.today,
        todo: o.todos.map((t) => ({ text: t.text, detail: t.detail, amount: usd(t.amount) ?? undefined })),
        readyToAssign: usd(o.readyToAssign),
        netWorth: nw ? usd((nw as { value: number }).value) : null,
        spendingThisMonth: usd(sumMonth(o.month)),
        spendingLastMonthSameDay: usd(sumMonth(addMonths(o.month, -1), day)),
        spendingLastMonthTotal: usd(sumMonth(addMonths(o.month, -1))),
        accounts: Object.fromEntries(
          Object.entries(o.groups).map(([kind, list]) => [kind, list.map((a) => ({ name: a.name, balance: usd(a.balance) }))]),
        ),
        loans: o.loans.map((l) => ({
          name: o.groups.loans.find((a) => a.id === l.id)?.name ?? l.id,
          owed: usd(l.owed),
          rate: l.rate == null ? null : `${l.rate}%`,
          payment: usd(l.payment),
          payoffMonth: l.payoffMonth,
        })),
        investments: { total: usd(o.investments.total), gain: usd(o.investments.gain) },
        lastBankSync: o.lastSync,
      };
    }),
  );

  server.registerTool(
    "list_payees",
    {
      title: "List payees",
      description: "Payees with how many transactions each has, total spent, and their most-used category. Sorted by total spent.",
      inputSchema: z.object({
        budget: budgetArg,
        search: z.string().optional().describe("Partial name."),
        since: z.string().regex(DATE).optional().describe("Only count transactions on or after this date. Default: one year ago."),
        limit: z.number().int().min(1).max(500).optional().describe("Default 50."),
      }),
      annotations: ro,
    },
    tool(async ({ budget, search, since, limit }) => {
      const b = await resolveBudget(budget);
      await getReadableBudget(caller, b.id);
      const from = since ?? `${addMonths(currentMonth(), -12)}-01`;
      const rows = await db.$queryRaw<Array<{ name: string; count: bigint; total: bigint; category: string | null; last: Date }>>`
        SELECT p.name, COUNT(*)::bigint AS count, SUM(COALESCE(s.amount, t.amount))::bigint AS total,
               MODE() WITHIN GROUP (ORDER BY c.name) AS category, MAX(t.date) AS last
        FROM transactions t
        LEFT JOIN subtransactions s ON s.transaction_id = t.id AND s.deleted_at IS NULL
        JOIN payees p ON p.id = COALESCE(s.payee_id, t.payee_id) AND p.transfer_account_id IS NULL
        LEFT JOIN categories c ON c.id = COALESCE(s.category_id, t.category_id)
        WHERE t.budget_id = ${b.id}::uuid AND t.deleted_at IS NULL AND t.date >= ${from}::date
          AND (${search ?? null}::text IS NULL OR p.name ILIKE '%' || ${search ?? ""} || '%')
        GROUP BY p.name
        ORDER BY SUM(COALESCE(s.amount, t.amount)) ASC
        LIMIT ${limit ?? 50}`;
      return {
        budget: b.name,
        since: from,
        payees: rows.map((r) => ({
          name: r.name,
          transactions: Number(r.count),
          total: usd(Number(r.total)),
          usualCategory: r.category,
          lastSeen: fromDateOnly(r.last),
        })),
      };
    }),
  );

  return server;
}

// ─── Transaction search ─────────────────────────────────────────────────────

const lastDay = (m: Month) => fromDateOnly(new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0)));

async function searchTransactions(
  budgetId: string,
  f: {
    accountId?: string;
    categoryIds?: string[];
    payee?: string;
    text?: string;
    from?: string;
    to?: string;
    minAmount?: number;
    maxAmount?: number;
    direction?: "outflow" | "inflow";
    status?: "unapproved" | "uncleared" | "cleared" | "reconciled";
    limit?: number;
  },
) {
  const cents = (d: number) => Math.round(d * 100);
  const amount: Prisma.IntFilter = {};
  if (f.minAmount !== undefined) amount.gte = cents(f.minAmount);
  if (f.maxAmount !== undefined) amount.lte = cents(f.maxAmount);
  if (f.direction === "outflow") amount.lt = Math.min(amount.lt ?? 0, 0);
  if (f.direction === "inflow") amount.gt = Math.max(amount.gt ?? 0, 0);
  const and: Prisma.TransactionWhereInput[] = [];
  if (f.categoryIds)
    and.push({ OR: [{ categoryId: { in: f.categoryIds } }, { subtransactions: { some: { deletedAt: null, categoryId: { in: f.categoryIds } } } }] });
  if (f.payee) and.push({ payee: { name: { contains: f.payee, mode: "insensitive" } } });
  if (f.text) {
    const t = { contains: f.text, mode: "insensitive" as const };
    and.push({ OR: [{ payee: { name: t } }, { memo: t }, { importedPayee: t }, { subtransactions: { some: { deletedAt: null, memo: t } } }] });
  }
  const where: Prisma.TransactionWhereInput = {
    budgetId,
    deletedAt: null,
    ...(f.accountId ? { accountId: f.accountId } : {}),
    ...(f.from || f.to ? { date: { ...(f.from ? { gte: toDateOnly(f.from) } : {}), ...(f.to ? { lte: toDateOnly(f.to) } : {}) } } : {}),
    ...(Object.keys(amount).length ? { amount } : {}),
    ...(f.status === "unapproved" ? { approved: false } : {}),
    ...(f.status === "uncleared" ? { cleared: "UNCLEARED" as const } : {}),
    ...(f.status === "cleared" ? { cleared: "CLEARED" as const } : {}),
    ...(f.status === "reconciled" ? { cleared: "RECONCILED" as const } : {}),
    ...(and.length ? { AND: and } : {}),
  };
  const [rows, agg] = await Promise.all([
    db.transaction.findMany({
      where,
      orderBy: [{ date: "desc" }, { createdAt: "desc" }],
      take: f.limit ?? 50,
      include: {
        account: { select: { name: true } },
        payee: { select: { name: true } },
        category: { select: { name: true } },
        subtransactions: { where: { deletedAt: null }, orderBy: { sortOrder: "asc" }, include: { category: { select: { name: true } } } },
      },
    }),
    db.transaction.aggregate({ where, _count: { _all: true }, _sum: { amount: true } }),
  ]);
  const transferIds = [...new Set(rows.map((t) => t.transferAccountId).filter((x): x is string => !!x))];
  const transferNames = new Map(
    (await db.budgetAccount.findMany({ where: { id: { in: transferIds } }, select: { id: true, name: true } })).map((a) => [a.id, a.name]),
  );
  return {
    matches: agg._count._all,
    sumOfMatches: usd(agg._sum.amount ?? 0),
    shown: rows.length,
    transactions: rows.map((t) => ({
      id: t.id,
      date: fromDateOnly(t.date),
      account: t.account.name,
      payee: t.transferAccountId ? `Transfer : ${transferNames.get(t.transferAccountId) ?? "?"}` : (t.payee?.name ?? null),
      category: t.subtransactions.length ? "Split" : (t.category?.name ?? null),
      amount: usd(t.amount),
      memo: t.memo || undefined,
      bankDescription: t.importedPayee || undefined,
      cleared: t.cleared.toLowerCase(),
      approved: t.approved ? undefined : false,
      flag: t.flagColor?.toLowerCase() ?? undefined,
      splits: t.subtransactions.length
        ? t.subtransactions.map((s) => ({ category: s.category?.name ?? null, amount: usd(s.amount), memo: s.memo || undefined }))
        : undefined,
    })),
  };
}
