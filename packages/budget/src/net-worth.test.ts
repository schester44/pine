import { expect, test } from "vitest";
import { dailyBalances, monthEndBalances, summarizeNetWorth } from "./net-worth";

test("month-end balances, assets and debts by sign of each account's balance", () => {
  const months = monthEndBalances(
    ["chk", "card", "house"],
    [
      { accountId: "chk", date: "2025-12-15", amount: 1000 }, // before range: opening balance
      { accountId: "chk", date: "2026-01-10", amount: -1500 },
      { accountId: "card", date: "2026-01-05", amount: -300 },
      { accountId: "chk", date: "2026-02-01", amount: 2000 },
      { accountId: "card", date: "2026-02-20", amount: 400 },
      { accountId: "house", date: "2026-04-01", amount: 99999 }, // after range
    ],
    "2026-01",
    "2026-02",
  );
  expect(months).toEqual([
    { month: "2026-01", balances: { chk: -500, card: -300, house: 0 } },
    { month: "2026-02", balances: { chk: 1500, card: 100, house: 0 } },
  ]);
  expect(summarizeNetWorth(months, () => true)).toEqual([
    { month: "2026-01", assets: 0, debts: -800, netWorth: -800 },
    { month: "2026-02", assets: 1600, debts: 0, netWorth: 1600 },
  ]);
  expect(summarizeNetWorth(months, (id) => id !== "card")[1]).toEqual({ month: "2026-02", assets: 1500, debts: 0, netWorth: 1500 });
});

test("daily balances: opening balance before the range, future-dated rows land on the last day", () => {
  const r = dailyBalances(
    ["chk", "card"],
    [
      { accountId: "chk", date: "2026-01-01", amount: 500 },
      { accountId: "chk", date: "2026-03-02", amount: -100 },
      { accountId: "card", date: "2026-03-03", amount: -40 },
      { accountId: "chk", date: "2026-04-01", amount: 7 },
    ],
    "2026-03-01",
    "2026-03-03",
  );
  expect(r).toEqual({
    dates: ["2026-03-01", "2026-03-02", "2026-03-03"],
    balances: { chk: [500, 400, 407], card: [0, 0, -40] },
  });
});
