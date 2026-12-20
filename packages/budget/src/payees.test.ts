import { expect, test } from "vitest";
import { matchPayeeRename, type PayeeRenameSpec } from "./payees";

const rules: PayeeRenameSpec[] = [
  { payeeId: "venmo", op: "contains", value: "VENMO" },
  { payeeId: "alex", op: "contains", value: "venmo *alex" },
  { payeeId: "insurer", op: "startsWith", value: "ACME12345" },
];

test("the longest matching pattern wins", () => {
  expect(matchPayeeRename(rules, ["VENMO *Alex Smith VIS 0610 Visa Direct NY"])?.payeeId).toBe("alex");
  expect(matchPayeeRename(rules, ["VENMO *Sam Jones VIS 0415"])?.payeeId).toBe("venmo");
});

test("case and spacing are ignored", () => expect(matchPayeeRename(rules, ["acme12345  ins"])?.payeeId).toBe("insurer"));

test("any of the texts can match", () => expect(matchPayeeRename(rules, ["SOMETHING", "Venmo"])?.payeeId).toBe("venmo"));

test("no match", () => expect(matchPayeeRename(rules, ["Spotify", null])).toBeNull());

test("exact beats a longer contains", () =>
  expect(
    matchPayeeRename(
      [
        { payeeId: "a", op: "contains", value: "venmo cashout" },
        { payeeId: "b", op: "is", value: "venmo cashout" },
      ],
      ["Venmo Cashout"],
    )?.payeeId,
  ).toBe("b"));
