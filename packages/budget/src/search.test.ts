import { expect, test } from "vitest";
import { fuzzyMatches, searchTokens, tokenMatches } from "./search";

test("substring, any case", () => {
  expect(tokenMatches("bus", "Small Business")).toBe(true);
  expect(tokenMatches("ness", "Small Business")).toBe(true);
});

test("typos at the start of a word", () => {
  expect(tokenMatches("buis", "Business Expenses")).toBe(true);
  expect(tokenMatches("busness", "Business")).toBe(true);
  expect(tokenMatches("grocries", "Groceries")).toBe(true);
  expect(tokenMatches("amzon", "AMAZON MKTPLACE")).toBe(true);
});

test("accents and apostrophes are ignored", () => {
  expect(tokenMatches("joes", "Trader Joe's")).toBe(true);
  expect(tokenMatches("cafe", "Café Rio")).toBe(true);
});

test("short and numeric tokens need an exact substring", () => {
  expect(tokenMatches("gas", "Gap")).toBe(false);
  expect(tokenMatches("1234", "Order 1243")).toBe(false);
  expect(tokenMatches("1234", "Order 12345")).toBe(true);
});

test("unrelated words don't match", () => {
  expect(tokenMatches("buis", "Bills")).toBe(false);
  expect(tokenMatches("rent", "Groceries")).toBe(false);
});

test("every token must match some field", () => {
  expect(fuzzyMatches("costco grocries", ["Costco", "Groceries", null])).toBe(true);
  expect(fuzzyMatches("costco rent", ["Costco", "Groceries"])).toBe(false);
  expect(searchTokens("  Foo  foo bar ")).toEqual(["foo", "bar"]);
});

test("fuzzy matches keep the first letter and short tokens need no wrong letters", () => {
  expect(tokenMatches("buis", "Bistro")).toBe(false);
  expect(tokenMatches("rent", "Entered")).toBe(false);
  expect(tokenMatches("rent", "Reno")).toBe(false);
  expect(tokenMatches("rent", "Rental car")).toBe(true);
  expect(tokenMatches("amazzon", "Amazon")).toBe(true);
  expect(tokenMatches("netflx", "Netflix")).toBe(true);
});
