import { expect, test } from "vitest";
import { decimalToCents, epochToDate, looksFlipped, sfinRows } from "./simplefin";

test("decimal strings to cents", () => {
  expect(decimalToCents("-33293.43")).toBe(-3329343);
  expect(decimalToCents("100")).toBe(10000);
  expect(decimalToCents("0.5")).toBe(50);
  expect(decimalToCents("-0.07")).toBe(-7);
  expect(decimalToCents("12.345")).toBe(1235);
  expect(decimalToCents("+19.99")).toBe(1999);
  expect(() => decimalToCents("abc")).toThrow();
});

test("epoch to local date", () => {
  // 2026-12-19 03:00 UTC is still Dec 18 in New York.
  expect(epochToDate(Date.UTC(2026, 11, 19, 3) / 1000)).toBe("2026-12-18");
  expect(epochToDate(Date.UTC(2026, 11, 19, 3) / 1000, "UTC")).toBe("2026-12-19");
});

const tx = (id: string, amount: string, day: number, extra: object = {}) => ({
  id,
  amount,
  posted: Date.UTC(2026, 11, day, 17) / 1000,
  description: `T${id}`,
  ...extra,
});

test("rows skip pending, old and zero transactions", () => {
  const rows = sfinRows(
    {
      transactions: [
        tx("1", "-10.00", 10),
        tx("2", "-5.00", 12, { pending: true }),
        tx("3", "-7.00", 1),
        tx("4", "0.00", 11),
        tx("5", "250.00", 11),
      ],
    },
    { syncFrom: "2026-12-05" },
  );
  expect(rows.map((r) => [r.sourceId, r.amount, r.date])).toEqual([
    ["1", -1000, "2026-12-10"],
    ["5", 25000, "2026-12-11"],
  ]);
  expect(rows[0]!.cleared).toBe(true);
});

test("flip for banks that report purchases as positive", () => {
  const acct = { transactions: [tx("1", "19.99", 10), tx("2", "5.00", 11), tx("3", "40.00", 12), tx("4", "-100.00", 13)] };
  expect(looksFlipped(acct)).toBe(true);
  expect(sfinRows(acct, { syncFrom: "2026-01-01", flip: true }).map((r) => r.amount)).toEqual([-1999, -500, -4000, 10000]);
  expect(looksFlipped({ transactions: [tx("1", "-19.99", 10), tx("2", "-5.00", 11), tx("3", "100.00", 12)] })).toBe(false);
});
