// Replays a real YNAB export through the engine and checks every category, every month, against
// YNAB's own numbers (Plan.csv). The export is personal data in packages/db/seed-data/ynab/
// (gitignored); without it this test is skipped.
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, test } from "vitest";
import { ageOfMoneyAt, outflowAges } from "./age-of-money";
import { computeBudget, type EngineInput } from "./engine";

const DIR = resolve(import.meta.dirname, "../../db/seed-data/ynab");
const hasData = existsSync(resolve(DIR, "Register.csv")) && existsSync(resolve(DIR, "Plan.csv"));

type Row = Record<string, string>;

function fixCesu8(buf: Buffer): string {
  const out: number[] = [];
  for (let i = 0; i < buf.length; i++) {
    const b = buf[i]!;
    if (b === 0xed && i + 5 < buf.length && buf[i + 1]! >= 0xa0 && buf[i + 1]! <= 0xaf && buf[i + 3] === 0xed) {
      const hi = ((b & 0x0f) << 12) | ((buf[i + 1]! & 0x3f) << 6) | (buf[i + 2]! & 0x3f);
      const lo = ((buf[i + 3]! & 0x0f) << 12) | ((buf[i + 4]! & 0x3f) << 6) | (buf[i + 5]! & 0x3f);
      out.push(...Buffer.from(String.fromCodePoint(0x10000 + ((hi - 0xd800) << 10) + (lo - 0xdc00)), "utf8"));
      i += 5;
    } else out.push(b);
  }
  return Buffer.from(out).toString("utf8").replace(/^\uFEFF/, "");
}

function parseCsv(text: string): Row[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let f = "";
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (q) {
      if (ch === '"' && text[i + 1] === '"') (f += '"'), i++;
      else if (ch === '"') q = false;
      else f += ch;
    } else if (ch === '"') q = true;
    else if (ch === ",") row.push(f), (f = "");
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(f), rows.push(row), (row = []), (f = "");
    } else f += ch;
  }
  if (f || row.length) row.push(f), rows.push(row);
  const [h, ...body] = rows.filter((r) => r.length > 1);
  return body.map((r) => Object.fromEntries(h!.map((k, i) => [k, r[i] ?? ""])));
}

const cents = (s: string) => (s.includes("-") ? -1 : 1) * Math.round(Number(s.replace(/[$,\-]/g, "")) * 100);
const MON: Record<string, string> = { Jan: "01", Feb: "02", Mar: "03", Apr: "04", May: "05", Jun: "06", Jul: "07", Aug: "08", Sep: "09", Oct: "10", Nov: "11", Dec: "12" };
const pm = (s: string) => `${s.split(" ")[1]}-${MON[s.split(" ")[0]!]}`;

describe.skipIf(!hasData)("YNAB regression (real export)", () => {
  test("every category, every month matches YNAB", () => {
    const reg = parseCsv(fixCesu8(readFileSync(resolve(DIR, "Register.csv"))));
    const plan = parseCsv(fixCesu8(readFileSync(resolve(DIR, "Plan.csv"))));
    const months = [...new Set(plan.map((p) => pm(p["Month"]!)))].sort();
    const last = months.at(-1)!;
    const cards = new Set(plan.filter((p) => p["Category Group"] === "Credit Card Payments").map((p) => p["Category"]!));
    const onBudget = new Set([...cards, ...reg.filter((r) => r["Category Group"]).map((r) => r["Account"]!)]);
    const key = (g: string, c: string) => `${g}|${c}`;

    const categories: EngineInput["categories"] = [{ id: "RTA", kind: "READY_TO_ASSIGN" }];
    for (const card of cards) categories.push({ id: key("Credit Card Payments", card), kind: "CREDIT_CARD_PAYMENT", linkedAccountId: card });
    for (const p of plan) {
      const id = key(p["Category Group"]!, p["Category"]!);
      if (p["Category Group"] !== "Credit Card Payments" && !categories.some((c) => c.id === id)) categories.push({ id, kind: "NORMAL" });
    }

    // Lines YNAB's Plan leaves out: unapproved (recent uncleared lines explaining the last month's gap).
    const lastAct = new Map<string, number>();
    for (const p of plan) if (pm(p["Month"]!) === last) lastAct.set(key(p["Category Group"]!, p["Category"]!), cents(p["Activity"]!));
    const regAct = new Map<string, number>();
    const amount = (r: Row) => cents(r["Inflow"]!) - cents(r["Outflow"]!);
    for (const r of reg) if (r["Date"]!.startsWith(last) && r["Category"] && r["Category Group"] !== "Inflow") {
      const k = key(r["Category Group"]!, r["Category"]!);
      regAct.set(k, (regAct.get(k) ?? 0) + amount(r));
    }
    const unapproved = new Set<Row>();
    for (const [k, v] of regAct) {
      let diff = v - (lastAct.get(k) ?? v);
      if (diff >= 0) continue;
      const picked: Row[] = [];
      for (const r of reg.filter((r) => key(r["Category Group"]!, r["Category"]!) === k && r["Cleared"] === "Uncleared" && r["Date"]!.startsWith(last))) {
        if (diff !== 0 && amount(r) >= diff) picked.push(r), (diff -= amount(r));
      }
      if (diff === 0) picked.forEach((r) => unapproved.add(r));
    }

    const lines: EngineInput["lines"] = [];
    for (const r of reg) {
      if (!onBudget.has(r["Account"]!) || unapproved.has(r)) continue;
      const payee = r["Payee"]!;
      const xfer = payee.startsWith("Transfer : ") ? payee.slice(11) : null;
      const isCardStart = payee === "Starting Balance" && cards.has(r["Account"]!);
      lines.push({
        accountId: r["Account"]!,
        date: r["Date"]!,
        amount: amount(r),
        categoryId: !r["Category"] ? null : r["Category Group"] === "Inflow" ? "RTA" : key(r["Category Group"]!, r["Category"]!),
        transferAccountId: xfer,
        neutral: isCardStart,
      });
    }

    const accounts = [...new Set(reg.map((r) => r["Account"]!))].map((id) => ({ id, onBudget: onBudget.has(id), isCredit: cards.has(id) }));
    const assigned = plan
      .filter((p) => cents(p["Assigned"]!) !== 0)
      .map((p) => ({ categoryId: key(p["Category Group"]!, p["Category"]!), month: pm(p["Month"]!), amount: cents(p["Assigned"]!) }));

    const result = computeBudget({ firstMonth: months[0]!, accounts, categories, lines, assigned }, last);

    const mismatches: string[] = [];
    for (const p of plan) {
      const m = pm(p["Month"]!);
      const c = result.months.get(m)!.categories.get(key(p["Category Group"]!, p["Category"]!));
      if (!c) continue;
      if (c.activity !== cents(p["Activity"]!) || c.available !== cents(p["Available"]!)) {
        mismatches.push(`${m} ${p["Category"]}: activity ${c.activity} vs ${cents(p["Activity"]!)}, available ${c.available} vs ${cents(p["Available"]!)}`);
      }
    }
    expect(mismatches.slice(0, 10)).toEqual([]);
    expect(mismatches.length).toBe(0);

    // Ready to Assign for the latest month: the screenshot value at export time, if provided.
    const expectedPath = resolve(DIR, "expected.json");
    if (existsSync(expectedPath)) {
      const expected = JSON.parse(readFileSync(expectedPath, "utf8")) as { readyToAssign?: number };
      if (expected.readyToAssign !== undefined) {
        expect(result.months.get(last)!.readyToAssign).toBe(Math.round(expected.readyToAssign * 100));
      }
    }
  });

  // Age of Money: the number YNAB showed on the export day, if recorded in expected.json.
  const expectedPath = resolve(DIR, "expected.json");
  const expected = existsSync(expectedPath)
    ? (JSON.parse(readFileSync(expectedPath, "utf8")) as { ageOfMoney?: number; ageOfMoneyAsOf?: string })
    : {};
  test.skipIf(expected.ageOfMoney === undefined)("age of money matches YNAB", () => {
    const reg = parseCsv(fixCesu8(readFileSync(resolve(DIR, "Register.csv"))));
    const plan = parseCsv(fixCesu8(readFileSync(resolve(DIR, "Plan.csv"))));
    const cards = new Set(plan.filter((p) => p["Category Group"] === "Credit Card Payments").map((p) => p["Category"]!));
    const onBudget = new Set([...cards, ...reg.filter((r) => r["Category Group"]).map((r) => r["Account"]!)]);
    const accounts = [...new Set(reg.map((r) => r["Account"]!))].map((id) => ({ id, onBudget: onBudget.has(id), isCredit: cards.has(id) }));
    const lines = reg.map((r, i) => ({
      txnId: String(i),
      accountId: r["Account"]!,
      date: r["Date"]!,
      amount: cents(r["Inflow"]!) - cents(r["Outflow"]!),
      transferAccountId: r["Payee"]!.startsWith("Transfer : ") ? r["Payee"]!.slice(11) : null,
    }));
    const asOf = expected.ageOfMoneyAsOf ?? reg.map((r) => r["Date"]!).sort().at(-1)!;
    expect(Math.round(ageOfMoneyAt(outflowAges(accounts, lines), asOf)!)).toBe(expected.ageOfMoney);
  });
});
