import { describe, expect, test } from "vitest";
import { ageOfMoneyAt, ageOfMoneyByMonth, outflowAges, type AomLine } from "./age-of-money";

const accounts = [
  { id: "chk", onBudget: true, isCredit: false },
  { id: "sav", onBudget: true, isCredit: false },
  { id: "card", onBudget: true, isCredit: true },
  { id: "brk", onBudget: false, isCredit: false },
];
let n = 0;
const line = (accountId: string, date: string, amount: number, transferAccountId: string | null = null): AomLine => ({
  txnId: String(n++),
  accountId,
  date,
  amount,
  transferAccountId,
});

describe("outflowAges", () => {
  test("FIFO, weighted across buckets", () => {
    const ages = outflowAges(accounts, [
      line("chk", "2026-01-01", 1000),
      line("chk", "2026-01-11", 1000),
      line("chk", "2026-01-21", -500), // 20 days
      line("chk", "2026-01-31", -1000), // 500 @ 30d + 500 @ 20d = 25
    ]);
    expect(ages.map((a) => a.age)).toEqual([20, 25]);
  });

  test("cash↔cash transfers and card purchases are ignored; card payments and off-budget transfers count", () => {
    const ages = outflowAges(accounts, [
      line("chk", "2026-01-01", 1000),
      line("chk", "2026-01-02", -300, "sav"),
      line("sav", "2026-01-02", 300, "chk"),
      line("card", "2026-01-03", -400),
      line("chk", "2026-01-11", -400, "card"),
      line("card", "2026-01-11", 400, "chk"),
      line("chk", "2026-01-21", -100, "brk"),
    ]);
    expect(ages).toEqual([
      { date: "2026-01-11", amount: 400, age: 10 },
      { date: "2026-01-21", amount: 100, age: 20 },
    ]);
  });

  test("spending not covered by earlier income has age 0", () => {
    const ages = outflowAges(accounts, [line("chk", "2026-01-05", -100), line("chk", "2026-01-10", 100)]);
    expect(ages[0]!.age).toBe(0);
  });
});

describe("ageOfMoneyAt", () => {
  test("averages the last 10 outflows; null before there are 10", () => {
    const lines = [line("chk", "2026-01-01", 100_000)];
    for (let d = 1; d <= 11; d++) lines.push(line("chk", `2026-02-${String(d).padStart(2, "0")}`, -100));
    const ages = outflowAges(accounts, lines);
    expect(ageOfMoneyAt(ages, "2026-02-09")).toBeNull();
    expect(ageOfMoneyAt(ages, "2026-02-10")).toBe(31 + 4.5); // days 31..40
    expect(ageOfMoneyAt(ages, "2026-02-11")).toBe(31 + 5.5);
    expect(ageOfMoneyByMonth(ages, "2026-01", "2026-02-11")).toEqual([
      { month: "2026-01", days: null },
      { month: "2026-02", days: 37 },
    ]);
  });
});
