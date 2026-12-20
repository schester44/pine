import { monthOf, monthRange, type Month } from "./months";

// ─── Inputs ─────────────────────────────────────────────────────────────────

export type EngineAccount = {
  id: string;
  onBudget: boolean;
  /** Credit card or line of credit: spending moves money to its payment category. */
  isCredit: boolean;
};

export type EngineCategory = {
  id: string;
  kind: "NORMAL" | "READY_TO_ASSIGN" | "CREDIT_CARD_PAYMENT";
  /** For CREDIT_CARD_PAYMENT: the card account. */
  linkedAccountId?: string | null;
};

/**
 * One budget-relevant line: a non-split transaction, or one split line of a split
 * transaction (with the parent's account and date). Amounts in cents, negative = outflow.
 */
export type EngineLine = {
  accountId: string;
  date: string; // YYYY-MM-DD
  amount: number;
  categoryId: string | null;
  /** Other side of a transfer, if this line is a transfer. */
  transferAccountId: string | null;
  /** Counts toward account balances only (e.g. a credit card's opening debt). */
  neutral?: boolean;
};

export type EngineAssigned = {
  categoryId: string;
  month: Month;
  amount: number;
};

export type EngineInput = {
  accounts: EngineAccount[];
  categories: EngineCategory[];
  lines: EngineLine[];
  assigned: EngineAssigned[];
  /** First month of the budget. Earlier data is folded into this month. */
  firstMonth: Month;
};

// ─── Outputs ────────────────────────────────────────────────────────────────

export type CategoryMonthResult = {
  /** Positive balance carried in from the previous month. */
  carryover: number;
  assigned: number;
  /** Spending/inflows; for payment categories also funded card spending and payments. */
  activity: number;
  available: number;
  /** Portion of a negative `available` caused by cash accounts (reduces next month's RTA). */
  cashOverspent: number;
  /** Portion of a negative `available` caused by credit (becomes unbudgeted card debt). */
  creditOverspent: number;
};

export type MonthResult = {
  month: Month;
  /** Inflows categorized to Ready to Assign during this month. */
  income: number;
  /** Total assigned across all categories this month. */
  assigned: number;
  /** Total activity across non-RTA categories this month. */
  activity: number;
  /** Cash overspending from the previous month, deducted this month. */
  overspentLastMonth: number;
  /** RTA balance carried from the previous month (can be negative). */
  rtaCarryover: number;
  /** RTA at the end of this month, before future-month assignments. */
  rtaBalance: number;
  /** What the UI shows: rtaBalance minus everything assigned in later months. */
  readyToAssign: number;
  /** On-budget lines with no category that are not on-budget transfers. */
  uncategorized: number;
  categories: Map<string, CategoryMonthResult>;
  /** This month's credit overspending by card: purchases left unfunded (adds to card debt). */
  creditOverspentByCard: Map<string, number>;
};

export type BudgetResult = {
  months: Map<Month, MonthResult>;
};

// ─── Engine ─────────────────────────────────────────────────────────────────

type CardLine = { cardId: string; amount: number; /** credit used (spend) or debt repaid (refund) */ settled: number };

/**
 * Compute every month from `firstMonth` through `throughMonth`.
 *
 * Rules (verified line-for-line against 41 months of a real YNAB budget; see ynab-regression.test.ts):
 *  - Lines are processed in date order; within a day, most negative amount first.
 *  - available = carryover + assigned + activity; negative balances reset to 0 next month.
 *  - Within a category and month, cash spending is covered first. Overspending beyond what cash
 *    explains is credit overspending and is assigned to the category's latest card purchases.
 *  - A card purchase moves its funded part to the card's payment category, except any part paid
 *    from a credit (positive) card balance at that moment.
 *  - A card refund takes money back out of the payment category, but only up to the card debt
 *    outstanding at that moment.
 *  - Card payments (on-budget transfers into a card) are activity in its payment category.
 *  - Ready to Assign = cash balances + positive card balances − all category balances
 *    − this month's credit overspending − assignments in later months.
 */
export function computeBudget(input: EngineInput, throughMonth: Month): BudgetResult {
  const accounts = new Map(input.accounts.map((a) => [a.id, a]));
  const categories = new Map(input.categories.map((c) => [c.id, c]));
  const rtaCategoryIds = new Set(input.categories.filter((c) => c.kind === "READY_TO_ASSIGN").map((c) => c.id));
  const paymentCategoryByCard = new Map<string, string>();
  for (const c of input.categories) {
    if (c.kind === "CREDIT_CARD_PAYMENT" && c.linkedAccountId) paymentCategoryByCard.set(c.linkedAccountId, c.id);
  }
  const clampMonth = (m: Month) => (m < input.firstMonth ? input.firstMonth : m);

  // Assigned per month per category, and totals per month (including months after throughMonth).
  const assignedByMonth = new Map<Month, Map<string, number>>();
  const assignedTotalByMonth = new Map<Month, number>();
  for (const a of input.assigned) {
    if (rtaCategoryIds.has(a.categoryId) || a.amount === 0) continue;
    const m = clampMonth(a.month);
    let row = assignedByMonth.get(m);
    if (!row) assignedByMonth.set(m, (row = new Map()));
    row.set(a.categoryId, (row.get(a.categoryId) ?? 0) + a.amount);
    assignedTotalByMonth.set(m, (assignedTotalByMonth.get(m) ?? 0) + a.amount);
  }
  const assignedAfter = (m: Month) => {
    let total = 0;
    for (const [month, amount] of assignedTotalByMonth) if (month > m) total += amount;
    return total;
  };

  // On-budget lines in processing order, bucketed by (clamped) month.
  const ordered = input.lines
    .filter((l) => accounts.get(l.accountId)?.onBudget)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.amount - b.amount));
  const linesByMonth = new Map<Month, EngineLine[]>();
  for (const l of ordered) {
    const m = clampMonth(monthOf(l.date));
    let list = linesByMonth.get(m);
    if (!list) linesByMonth.set(m, (list = []));
    list.push(l);
  }

  const normal = input.categories.filter((c) => c.kind === "NORMAL");
  const payment = input.categories.filter((c) => c.kind === "CREDIT_CARD_PAYMENT");
  const balance = new Map<string, number>(); // running balance per on-budget account
  let uncategorizedCash = 0; // uncategorized cash lines don't move Ready to Assign until categorized
  const result: BudgetResult = { months: new Map() };
  let prev: MonthResult | null = null;

  for (const m of monthRange(input.firstMonth, throughMonth)) {
    const assignedRow = assignedByMonth.get(m) ?? new Map<string, number>();
    const cash = new Map<string, number>();
    const cardLines = new Map<string, CardLine[]>();
    const paymentDirect = new Map<string, number>(); // by payment category id
    let income = 0;
    let uncategorized = 0;
    const add = (map: Map<string, number>, k: string, v: number) => map.set(k, (map.get(k) ?? 0) + v);

    for (const line of linesByMonth.get(m) ?? []) {
      const account = accounts.get(line.accountId)!;
      const before = balance.get(account.id) ?? 0;
      balance.set(account.id, before + line.amount);

      const transferTo = line.transferAccountId ? accounts.get(line.transferAccountId) : undefined;
      if (transferTo?.onBudget) {
        // Money stays in the budget; card payments/advances move the payment category.
        if (account.isCredit) {
          const pc = paymentCategoryByCard.get(account.id);
          if (pc) add(paymentDirect, pc, -line.amount);
        }
        continue;
      }
      if (line.neutral) continue;
      if (!line.categoryId) {
        uncategorized += line.amount;
        if (!account.isCredit) uncategorizedCash += line.amount;
        continue;
      }
      if (rtaCategoryIds.has(line.categoryId)) {
        income += line.amount;
        continue;
      }
      const category = categories.get(line.categoryId);
      if (!category) continue;
      if (category.kind === "CREDIT_CARD_PAYMENT") {
        add(paymentDirect, category.id, line.amount);
      } else if (account.isCredit) {
        const settled = line.amount < 0 ? Math.min(-line.amount, Math.max(0, before)) : Math.min(line.amount, Math.max(0, -before));
        let list = cardLines.get(category.id);
        if (!list) cardLines.set(category.id, (list = []));
        list.push({ cardId: account.id, amount: line.amount, settled });
      } else {
        add(cash, category.id, line.amount);
      }
    }

    const cats = new Map<string, CategoryMonthResult>();
    const fundedByCard = new Map<string, number>();
    const unfundedByCard = new Map<string, number>();
    let activityTotal = 0;
    let creditOverspentTotal = 0;

    for (const category of normal) {
      const prevCat = prev?.categories.get(category.id);
      const carryover = prevCat && prevCat.available > 0 ? prevCat.available : 0;
      const assigned = assignedRow.get(category.id) ?? 0;
      const cashNet = cash.get(category.id) ?? 0;
      const lines = cardLines.get(category.id) ?? [];
      const cardNet = lines.reduce((s, l) => s + l.amount, 0);
      const activity = cashNet + cardNet;
      const available = carryover + assigned + activity;

      let cashOverspent = 0;
      let creditOverspent = 0;
      if (available < 0) {
        const over = -available;
        cashOverspent = Math.min(over, Math.max(0, -(carryover + assigned + cashNet)));
        creditOverspent = over - cashOverspent;
      }

      // Refunds pull back what they repay; purchases are funded except the unfunded credit
      // overspending (latest purchases first) and anything paid from a card credit balance.
      for (const l of lines) if (l.amount > 0) add(fundedByCard, l.cardId, -l.settled);
      let unfunded = creditOverspent;
      for (let i = lines.length - 1; i >= 0; i--) {
        const l = lines[i]!;
        if (l.amount >= 0) continue;
        const spend = -l.amount;
        const u = Math.min(spend, unfunded);
        unfunded -= u;
        if (u > 0) add(unfundedByCard, l.cardId, u);
        add(fundedByCard, l.cardId, Math.max(0, spend - u - l.settled));
      }

      activityTotal += activity;
      creditOverspentTotal += creditOverspent;
      cats.set(category.id, { carryover, assigned, activity, available, cashOverspent, creditOverspent });
    }

    for (const category of payment) {
      const prevCat = prev?.categories.get(category.id);
      const carryover = prevCat && prevCat.available > 0 ? prevCat.available : 0;
      const assigned = assignedRow.get(category.id) ?? 0;
      const funding = category.linkedAccountId ? (fundedByCard.get(category.linkedAccountId) ?? 0) : 0;
      const activity = funding + (paymentDirect.get(category.id) ?? 0);
      const available = carryover + assigned + activity;
      activityTotal += activity;
      cats.set(category.id, {
        carryover,
        assigned,
        activity,
        available,
        cashOverspent: available < 0 ? -available : 0,
        creditOverspent: 0,
      });
    }

    // Ready to Assign from balances: money on hand that isn't in a category.
    let money = 0;
    for (const [id, bal] of balance) money += accounts.get(id)!.isCredit ? Math.max(0, bal) : bal;
    let inCategories = 0;
    for (const c of cats.values()) inCategories += c.available;
    const rtaBalance = money - inCategories - creditOverspentTotal - uncategorizedCash;

    const monthResult: MonthResult = {
      month: m,
      income,
      assigned: assignedTotalByMonth.get(m) ?? 0,
      activity: activityTotal,
      overspentLastMonth: prev ? [...prev.categories.values()].reduce((s, c) => s + c.cashOverspent, 0) : 0,
      rtaCarryover: prev?.rtaBalance ?? 0,
      rtaBalance,
      readyToAssign: rtaBalance - assignedAfter(m),
      uncategorized,
      categories: cats,
      creditOverspentByCard: unfundedByCard,
    };
    result.months.set(m, monthResult);
    prev = monthResult;
  }

  return result;
}
