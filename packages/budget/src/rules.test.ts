import { describe, expect, test } from "vitest";
import { applyRules, type RuleSpec, type RuleSubject } from "./rules";

const sub = (p: Partial<RuleSubject>): RuleSubject => ({
  accountId: "card",
  amount: -1000,
  description: "7-ELEVEN 12345 100 MAIN ST",
  payeeId: "p-711",
  payeeName: "7-Eleven",
  importedCategory: "Gas",
  ...p,
});
const rule = (id: string, r: Partial<RuleSpec>): RuleSpec => ({ id, enabled: true, match: "all", conditions: [], actions: {}, ...r });

describe("7-Eleven: over $20 is fuel, otherwise snacks", () => {
  const rules = [
    rule("big", {
      conditions: [
        { field: "payee", op: "is", value: "p-711" },
        { field: "amount", op: "gt", value: 2000 },
      ],
      actions: { categoryId: "gas" },
    }),
    rule("small", { conditions: [{ field: "payee", op: "is", value: "p-711" }], actions: { categoryId: "gas-station" } }),
  ];
  test("$45 → Gas", () => expect(applyRules(rules, sub({ amount: -4500 }))).toEqual({ categoryId: "gas", applied: ["big"] }));
  test("$10 → Gas Station", () => expect(applyRules(rules, sub({ amount: -1000 }))).toEqual({ categoryId: "gas-station", applied: ["small"] }));
  test("$20.00 exactly is not > $20", () => expect(applyRules(rules, sub({ amount: -2000 })).categoryId).toBe("gas-station"));
  test("other payees untouched", () => expect(applyRules(rules, sub({ payeeId: "p-x", payeeName: "Shell" }))).toEqual({ applied: [] }));
  test("disabled rules are skipped", () =>
    expect(applyRules([{ ...rules[0]!, enabled: false }, rules[1]!], sub({ amount: -4500 })).categoryId).toBe("gas-station"));
});

test("rename first, then categorize by the new payee", () => {
  const r = applyRules(
    [
      rule("rename", { conditions: [{ field: "description", op: "startsWith", value: "amzn mktp" }], actions: { payeeId: "p-amazon" } }),
      rule("cat", { conditions: [{ field: "payee", op: "is", value: "p-amazon" }], actions: { categoryId: "home" } }),
    ],
    sub({ description: "AMZN MKTP US*2K4", payeeId: null, payeeName: "Amzn Mktp Us" }),
  );
  expect(r).toEqual({ payeeId: "p-amazon", categoryId: "home", applied: ["rename", "cat"] });
});

test("any-of, approx, between, direction, account", () => {
  const r = (c: RuleSpec["conditions"], match: "all" | "any" = "all") =>
    applyRules([rule("r", { match, conditions: c, actions: { flagColor: "RED" } })], sub({})).flagColor ?? null;
  expect(r([{ field: "amount", op: "approx", value: 1070 }])).toBe("RED"); // within 7.5%
  expect(r([{ field: "amount", op: "approx", value: 1100 }])).toBe(null);
  expect(r([{ field: "amount", op: "between", value: 500, value2: 1000 }])).toBe("RED");
  expect(r([{ field: "direction", op: "is", value: "inflow" }])).toBe(null);
  expect(r([{ field: "account", op: "isNot", value: "card" }])).toBe(null);
  expect(r([{ field: "account", op: "isNot", value: "card" }, { field: "payee", op: "contains", value: "eleven" }], "any")).toBe("RED");
  expect(r([{ field: "importedCategory", op: "is", value: "gas" }])).toBe("RED");
  expect(r([])).toBe(null); // a rule with no conditions never matches
});
