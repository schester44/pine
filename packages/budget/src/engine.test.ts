import { describe, expect, test } from "vitest";
import { computeBudget, type EngineInput, type EngineLine } from "./engine";

const base = (): EngineInput => ({
  firstMonth: "2026-01",
  accounts: [
    { id: "chk", onBudget: true, isCredit: false },
    { id: "card", onBudget: true, isCredit: true },
    { id: "mortgage", onBudget: false, isCredit: false },
  ],
  categories: [
    { id: "rta", kind: "READY_TO_ASSIGN" },
    { id: "groceries", kind: "NORMAL" },
    { id: "fun", kind: "NORMAL" },
    { id: "pay", kind: "CREDIT_CARD_PAYMENT", linkedAccountId: "card" },
  ],
  lines: [{ accountId: "chk", date: "2026-01-01", amount: 1000_00, categoryId: "rta", transferAccountId: null }],
  assigned: [],
});

const line = (accountId: string, date: string, amount: number, categoryId: string | null, transferAccountId: string | null = null): EngineLine => ({
  accountId,
  date,
  amount,
  categoryId,
  transferAccountId,
});

const cat = (r: ReturnType<typeof computeBudget>, month: string, id: string) =>
  r.months.get(month)!.categories.get(id)!;

describe("computeBudget", () => {
  test("RTA = income - assigned, future assignments reduce displayed RTA", () => {
    const input = base();
    input.assigned = [
      { categoryId: "groceries", month: "2026-01", amount: 300_00 },
      { categoryId: "groceries", month: "2026-02", amount: 200_00 },
    ];
    const r = computeBudget(input, "2026-02");
    expect(r.months.get("2026-01")!.readyToAssign).toBe(500_00);
    expect(r.months.get("2026-02")!.readyToAssign).toBe(500_00);
    expect(cat(r, "2026-02", "groceries").available).toBe(500_00);
  });

  test("cash overspending resets to 0 and reduces next month's RTA", () => {
    const input = base();
    input.assigned = [{ categoryId: "groceries", month: "2026-01", amount: 100_00 }];
    input.lines.push(line("chk", "2026-01-10", -150_00, "groceries"));
    const r = computeBudget(input, "2026-02");
    const jan = cat(r, "2026-01", "groceries");
    expect(jan.available).toBe(-50_00);
    expect(jan.cashOverspent).toBe(50_00);
    expect(cat(r, "2026-02", "groceries").available).toBe(0);
    expect(r.months.get("2026-01")!.readyToAssign).toBe(900_00);
    expect(r.months.get("2026-02")!.readyToAssign).toBe(850_00);
  });

  test("credit spending moves funded amount to payment category; overspend becomes debt, not RTA", () => {
    const input = base();
    input.assigned = [{ categoryId: "groceries", month: "2026-01", amount: 30_00 }];
    input.lines.push(line("card", "2026-01-10", -50_00, "groceries"));
    const r = computeBudget(input, "2026-02");
    const jan = cat(r, "2026-01", "groceries");
    expect(jan.available).toBe(-20_00);
    expect(jan.creditOverspent).toBe(20_00);
    expect(jan.cashOverspent).toBe(0);
    expect(cat(r, "2026-01", "pay").available).toBe(30_00);
    expect(r.months.get("2026-02")!.readyToAssign).toBe(970_00);
    expect(cat(r, "2026-02", "groceries").available).toBe(0);
    expect(cat(r, "2026-02", "pay").available).toBe(30_00);
  });

  test("mixed overspending counts cash first", () => {
    const input = base();
    input.assigned = [{ categoryId: "fun", month: "2026-01", amount: 40_00 }];
    input.lines.push(line("card", "2026-01-05", -30_00, "fun"));
    input.lines.push(line("chk", "2026-01-06", -50_00, "fun"));
    const r = computeBudget(input, "2026-01");
    const jan = cat(r, "2026-01", "fun");
    expect(jan.available).toBe(-40_00);
    expect(jan.cashOverspent).toBe(10_00);
    expect(jan.creditOverspent).toBe(30_00);
    expect(cat(r, "2026-01", "pay").available).toBe(0);
  });

  test("card payment is activity in payment category; on-budget transfer doesn't touch RTA", () => {
    const input = base();
    input.assigned = [{ categoryId: "groceries", month: "2026-01", amount: 100_00 }];
    input.lines.push(line("card", "2026-01-10", -60_00, "groceries"));
    input.lines.push(line("chk", "2026-01-20", -60_00, null, "card"));
    input.lines.push(line("card", "2026-01-20", 60_00, null, "chk"));
    const r = computeBudget(input, "2026-01");
    expect(cat(r, "2026-01", "pay").available).toBe(0);
    expect(cat(r, "2026-01", "groceries").available).toBe(40_00);
    expect(r.months.get("2026-01")!.readyToAssign).toBe(900_00);
  });

  test("card refund pulls money back from payment category", () => {
    const input = base();
    input.assigned = [{ categoryId: "groceries", month: "2026-01", amount: 100_00 }];
    input.lines.push(line("card", "2026-01-10", -80_00, "groceries"));
    input.lines.push(line("card", "2026-01-12", 20_00, "groceries"));
    const r = computeBudget(input, "2026-01");
    expect(cat(r, "2026-01", "groceries").available).toBe(40_00);
    expect(cat(r, "2026-01", "pay").available).toBe(60_00);
  });

  test("purchase paid from a card's credit balance doesn't move money to the payment category", () => {
    const input = base();
    input.assigned = [{ categoryId: "groceries", month: "2026-01", amount: 100_00 }];
    // Overpaid the card by $30, then spent $50: $30 comes from the credit, $20 is new debt.
    input.lines.push(line("chk", "2026-01-02", -30_00, null, "card"));
    input.lines.push(line("card", "2026-01-02", 30_00, null, "chk"));
    input.lines.push(line("card", "2026-01-05", -50_00, "groceries"));
    const r = computeBudget(input, "2026-01");
    expect(cat(r, "2026-01", "groceries").available).toBe(50_00);
    expect(cat(r, "2026-01", "pay").activity).toBe(-30_00 + 20_00);
    // RTA = cash (970) − categories (50 + −10). The −10 payment category resets next month.
    expect(r.months.get("2026-01")!.readyToAssign).toBe(930_00);
  });

  test("refund only pulls back the card debt it repays", () => {
    const input = base();
    input.assigned = [{ categoryId: "groceries", month: "2026-01", amount: 100_00 }];
    input.lines.push(line("card", "2026-01-05", -20_00, "groceries"));
    input.lines.push(line("card", "2026-01-06", 50_00, "groceries")); // refund bigger than the debt
    const r = computeBudget(input, "2026-01");
    expect(cat(r, "2026-01", "groceries").available).toBe(130_00);
    expect(cat(r, "2026-01", "pay").available).toBe(0); // +20 funded, −20 repaid; the extra $30 is a card credit
    expect(r.months.get("2026-01")!.readyToAssign).toBe(900_00); // 1000 cash + 30 credit − 130
  });

  test("credit overspending is the latest card purchases; earlier ones stay funded", () => {
    const input = base();
    input.assigned = [{ categoryId: "fun", month: "2026-01", amount: 50_00 }];
    input.lines.push(line("card", "2026-01-03", -40_00, "fun"));
    input.lines.push(line("card", "2026-01-09", -30_00, "fun"));
    const r = computeBudget(input, "2026-01");
    expect(cat(r, "2026-01", "fun").creditOverspent).toBe(20_00);
    expect(cat(r, "2026-01", "pay").available).toBe(50_00);
  });

  test("transfer to tracking account is categorized spending; tracking lines are ignored", () => {
    const input = base();
    input.categories.push({ id: "mort", kind: "NORMAL" });
    input.assigned = [{ categoryId: "mort", month: "2026-01", amount: 500_00 }];
    input.lines.push(line("chk", "2026-01-01", -500_00, "mort", "mortgage"));
    input.lines.push(line("mortgage", "2026-01-01", 500_00, null, "chk"));
    const r = computeBudget(input, "2026-01");
    expect(cat(r, "2026-01", "mort").available).toBe(0);
    expect(r.months.get("2026-01")!.uncategorized).toBe(0);
  });
});
