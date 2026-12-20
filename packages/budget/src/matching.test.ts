import { describe, expect, test } from "vitest";
import { APPLE_CARD_MAPPING, csvToIntakeRows, detectFormat, parseCsv } from "./csv";
import {
  buildCategoryModel,
  buildPayeeIndex,
  importIds,
  matchExisting,
  normalizeDescription,
  payeeNameFrom,
  resolvePayee,
  suggestCategory,
} from "./matching";

const APPLE = `Transaction Date,Clearing Date,Description,Merchant,Category,Type,Amount (USD),Purchased By
12/17/2026,12/18/2026,"STREAMCO *PREMIUM SUBSCR100 MARKET STREET SPRINGFIELD12345 OH USA","Streamco *premium Subscr","Other","Purchase","21.40","Jane Doe"
12/14/2026,,"BLUE DOOR BISTRO 5041 MAIN ST SPRINGFIELD 12345 OH USA","Blue Door Bistro","Restaurants","Purchase","65.97","Jane Doe"
12/10/2026,12/10/2026,"ACH DEPOSIT INTERNET TRANSFER FROM ACCOUNT ENDING IN 1234","Ach Deposit Internet Transfer From Account Ending In 1234","Payment","Payment","-500.00","Jane Doe"
12/04/2026,12/04/2026,"NORTHSIDE DENTAL GROU100 OAK BOULEVARD","Northside Dental Grou","Medical","Purchase","25.00","Jane Doe"
12/04/2026,12/04/2026,"NORTHSIDE DENTAL GROU100 OAK BOULEVARD","Northside Dental Grou","Medical","Purchase","25.00","Jane Doe"`;

describe("Apple Card CSV", () => {
  const table = parseCsv(APPLE);
  test("detected from headers", () => expect(detectFormat(table[0]!)?.name).toBe("apple-card"));
  const { rows, errors } = csvToIntakeRows(table, APPLE_CARD_MAPPING);
  test("purchases are outflows, payments inflows, clearing date → cleared", () => {
    expect(errors).toEqual([]);
    expect(rows.map((r) => [r.date, r.amount, r.cleared])).toEqual([
      ["2026-12-17", -2140, true],
      ["2026-12-14", -6597, false],
      ["2026-12-10", 50000, true],
      ["2026-12-04", -2500, true],
      ["2026-12-04", -2500, true],
    ]);
  });
  test("identical rows on the same day get distinct, stable ids", () => {
    const ids = importIds(rows, "csv");
    expect(new Set(ids).size).toBe(5);
    expect(importIds(rows, "csv")).toEqual(ids);
    // The same rows from an overlapping later export keep their ids.
    expect(importIds(rows.slice(3), "csv")).toEqual(ids.slice(3));
  });
});

describe("normalizeDescription", () => {
  test.each([
    ["STREAMCO *PREMIUM SUBSCR100 MARKET STREET SPRINGFIELD12345 OH USA", "streamco premium"],
    ["Streamco *premium Subscr", "streamco premium subscr"],
    ["AMAZON MKTPL*1A2B3C4D5", "amazon mktpl"],
    ["Amazon.com*9Z8Y7X6W5", "amazon"],
    ["SP CANDLESHOP.COM 100 COMMERCE AVENUE", "candleshop"],
    ["7-ELEVEN 12345 100 MAIN ST", "7-eleven"],
    ["SQ *CORNER CAFE", "corner cafe"],
    ["Joe’s Coffee", "joe's coffee"],
  ])("%s", (input, out) => expect(normalizeDescription(input)).toBe(out));
});

test("payeeNameFrom cleans the merchant hint", () => {
  expect(payeeNameFrom({ description: "x", payeeHint: "Streamco *premium Subscr" })).toBe("Streamco premium Subscr");
  expect(payeeNameFrom({ description: "BLUE DOOR BISTRO 5041 MAIN ST", payeeHint: null })).toBe("Blue Door Bistro");
});

describe("resolvePayee", () => {
  const index = buildPayeeIndex(
    [
      { id: "p-dental", name: "Northside Dental Grou" },
      { id: "p-spotify", name: "Spotify" },
      { id: "p-amazon", name: "Amazon" },
    ],
    [{ pattern: "amazon mktpl", payeeId: "p-amazon" }],
  );
  test("learned alias", () =>
    expect(resolvePayee({ description: "AMAZON MKTPL*Q1W2E3R4T" }, index)).toEqual({ kind: "existing", payeeId: "p-amazon", via: "alias" }));
  test("same name", () =>
    expect(resolvePayee({ description: "NORTHSIDE DENTAL GROU100 OAK", payeeHint: "Northside Dental Grou" }, index)).toMatchObject({ payeeId: "p-dental" }));
  test("known name starts the description", () =>
    expect(resolvePayee({ description: "SPOTIFY USA P1234ABCD" }, index)).toMatchObject({ payeeId: "p-spotify" }));
  test("unknown → new payee name", () =>
    expect(resolvePayee({ description: "BLUE DOOR BISTRO 5041 MAIN ST", payeeHint: "Blue Door Bistro" }, index)).toEqual({ kind: "new", name: "Blue Door Bistro" }));
});

describe("suggestCategory", () => {
  const model = buildCategoryModel([
    { payeeName: "7-Eleven", categoryId: "car-gas", amount: -4000, date: "2024-01-10" },
    { payeeName: "7-Eleven", categoryId: "car-gas", amount: -4200, date: "2024-03-10" },
    { payeeName: "7-Eleven", categoryId: "food-gas-station", amount: -1000, date: "2026-11-01" },
    { payeeName: "7-Eleven", categoryId: "food-gas-station", amount: -1000, date: "2026-12-01" },
    { payeeName: "Amazon", categoryId: "prime", amount: -1499, date: "2026-10-01" },
    { payeeName: "Amazon", categoryId: "home", amount: -5400, date: "2026-10-20" },
    { payeeName: "Amazon", categoryId: "prime", amount: -1499, date: "2026-11-01" },
    { payeeName: "Amazon", categoryId: "home", amount: -3100, date: "2026-11-15" },
    { payeeName: "Old", importedCategory: "Restaurants", categoryId: "eating-out", amount: -3000, date: "2026-11-15" },
  ]);
  test("recent habits outweigh old ones", () =>
    expect(suggestCategory(model, { payeeName: "7-ELEVEN 12345", amount: -1000, date: "2026-12-13" }).categoryId).toBe("food-gas-station"));
  test("amount separates categories for one payee", () => {
    expect(suggestCategory(model, { payeeName: "Amazon", amount: -1499, date: "2026-12-01" }).categoryId).toBe("prime");
    expect(suggestCategory(model, { payeeName: "Amazon", amount: -4500, date: "2026-12-01" }).categoryId).toBe("home");
  });
  test("hidden categories are skipped", () =>
    expect(suggestCategory(model, { payeeName: "7-Eleven", amount: -1000, date: "2026-12-13" }, (c) => c !== "food-gas-station").categoryId).toBe("car-gas"));
  test("falls back to the bank's category label", () => {
    const s = suggestCategory(model, { payeeName: "Blue Door Bistro", importedCategory: "Restaurants", amount: -6597, date: "2026-12-14" });
    expect([s.categoryId, s.basis]).toEqual(["eating-out", "imported-category"]);
  });
});

test("matchExisting pairs each manual entry once, closest date first", () => {
  const rows = [
    { date: "2026-12-04", amount: -2500, description: "NORTHSIDE DENTAL" },
    { date: "2026-12-11", amount: -2500, description: "NORTHSIDE DENTAL" },
    { date: "2026-12-10", amount: 50000, description: "PAYMENT" },
  ];
  const existing = [
    { id: "a", date: "2026-12-10", amount: -2500, payeeName: "Northside" },
    { id: "b", date: "2026-12-09", amount: 50000, payeeName: "Transfer : Checking" },
    { id: "c", date: "2026-11-01", amount: -2500, payeeName: "Northside" },
  ];
  expect(matchExisting(rows, existing)).toEqual([null, "a", "b"]);
});
