import { describe, expect, it } from "vitest";
import { combineHoldings, dailyValues, holdingActivity, parseHoldings, sameHoldings, type Holding } from "./holdings";

const h = (symbol: string, shares: number, value: number, cost: number | null = null, cash = false): Holding => ({
  symbol,
  name: symbol,
  shares,
  value,
  cost,
  cash,
});

describe("parseHoldings", () => {
  it("uses purchase price × shares when cost basis is 0, and flags money market as cash", () => {
    const out = parseHoldings([
      { symbol: "AAPL", description: "Apple Inc", shares: "10.00", market_value: "2000.00", purchase_price: "150.00", cost_basis: "0.00" },
      { symbol: "SPAXX", description: "Government Money Market Fund", shares: "125.50", market_value: "125.50", purchase_price: "0.00" },
      { symbol: "TDF", description: "TARGET DATE FUND", shares: "500.000", market_value: "50000.00", purchase_price: "0.00" },
    ]);
    expect(out.map((x) => [x.symbol, x.value, x.cost, x.cash])).toEqual([
      ["TDF", 5000000, null, false],
      ["AAPL", 200000, 150000, false],
      ["SPAXX", 12550, null, true],
    ]);
  });
});

describe("sameHoldings", () => {
  it("ignores key order (JSONB) and list order, but not values", () => {
    const stored = [{ cash: false, cost: 100, name: "A", value: 200, shares: 1, symbol: "A" }, h("B", 2, 300)] as Holding[];
    expect(sameHoldings(stored, [h("B", 2, 300), h("A", 1, 200, 100)])).toBe(true);
    expect(sameHoldings(stored, [h("A", 1, 201, 100), h("B", 2, 300)])).toBe(false);
    expect(sameHoldings(stored, [h("A", 1, 200, 100)])).toBe(false);
  });
});

describe("combineHoldings", () => {
  it("sums a ticker across accounts; cost unknown if any account lacks it", () => {
    const rows = combineHoldings([
      { accountId: "a", holdings: [h("AAA", 100, 1000000, 600000), h("BBB", 50, 250000, 300000)] },
      { accountId: "b", holdings: [h("AAA", 1, 10000, 5000), h("BBB", 10, 50000, null)] },
    ]);
    expect(rows[0]).toMatchObject({ symbol: "AAA", shares: 101, value: 1010000, cost: 605000 });
    expect(rows[1]).toMatchObject({ symbol: "BBB", shares: 60, value: 300000, cost: null });
    expect(rows[1]!.accounts).toHaveLength(2);
  });
});

describe("holdingActivity", () => {
  it("infers buys, sells, opened and closed positions; ignores cash", () => {
    const events = holdingActivity("a", [
      { date: "2026-12-01", holdings: [h("AAA", 148, 5000000), h("CCC", 10, 4000), h("SPAXX", 100, 10000, null, true)] },
      { date: "2026-12-02", holdings: [h("AAA", 150, 5100000), h("DDD", 2, 100000), h("SPAXX", 50, 5000, null, true)] },
    ]);
    expect(events.map((e) => [e.symbol, e.kind, e.shares, e.opened, e.closed, e.value])).toEqual([
      ["DDD", "BUY", 2, true, false, 100000],
      ["AAA", "BUY", 2, false, false, 68000],
      ["CCC", "SELL", 10, false, true, 4000],
    ]);
  });

  it("ignores float noise and has no events for one snapshot", () => {
    expect(holdingActivity("a", [{ date: "2026-12-01", holdings: [h("X", 1, 100)] }])).toEqual([]);
    expect(
      holdingActivity("a", [
        { date: "2026-12-01", holdings: [h("X", 0.1 + 0.2, 100)] },
        { date: "2026-12-02", holdings: [h("X", 0.3, 110)] },
      ]),
    ).toEqual([]);
  });
});

describe("dailyValues", () => {
  it("carries each account's latest snapshot forward", () => {
    const days = dailyValues(
      [
        { accountId: "a", points: [{ date: "2026-12-01", value: 100 }, { date: "2026-12-03", value: 130 }] },
        { accountId: "b", points: [{ date: "2026-12-02", value: 50 }] },
      ],
      "2026-12-01",
      "2026-12-04",
    );
    expect(days).toEqual([
      { date: "2026-12-01", values: { a: 100 } },
      { date: "2026-12-02", values: { a: 100, b: 50 } },
      { date: "2026-12-03", values: { a: 130, b: 50 } },
      { date: "2026-12-04", values: { a: 130, b: 50 } },
    ]);
  });
});
