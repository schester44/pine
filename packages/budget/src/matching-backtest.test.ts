// Backtest of category suggestions on a real YNAB export (gitignored; skipped without it).
// For every categorized spending transaction in the last 12 months, suggest a category using only
// earlier transactions, and compare with what was actually chosen.
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, test } from "vitest";
import { parseCsv } from "./csv";
import { addExample, buildCategoryModel, isConfident, suggestCategory, type CategoryExample } from "./matching";

const FILE = resolve(import.meta.dirname, "../../db/seed-data/ynab/Register.csv");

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
  return Buffer.from(out).toString("utf8");
}
const cents = (s: string) => Math.round(Number(s.replace(/[$,]/g, "")) * 100);

describe.skipIf(!existsSync(FILE))("category suggestion backtest (real export)", () => {
  test("accuracy on the last 12 months", () => {
    const [h, ...body] = parseCsv(fixCesu8(readFileSync(FILE)));
    const col = (n: string) => h!.indexOf(n);
    const all: CategoryExample[] = body
      .map((r) => ({
        payeeName: r[col("Payee")]!,
        categoryId: r[col("Category Group/Category")]!,
        amount: cents(r[col("Inflow")]!) - cents(r[col("Outflow")]!),
        date: r[col("Date")]!.includes("/") ? r[col("Date")]!.replace(/(\d+)\/(\d+)\/(\d+)/, "$3-$1-$2") : r[col("Date")]!,
      }))
      .filter((e) => e.payeeName && !e.payeeName.startsWith("Transfer :") && e.categoryId && !/^Inflow|Uncategorized|Split/.test(e.categoryId))
      .sort((a, b) => a.date.localeCompare(b.date));
    const cutoff = (() => {
      const last = all.at(-1)!.date;
      return `${Number(last.slice(0, 4)) - 1}${last.slice(4)}`;
    })();

    const model = buildCategoryModel([]);
    let added = 0;
    let n = 0, auto = 0, autoRight = 0, top1 = 0, top3 = 0, noHistory = 0;
    for (let i = 0; i < all.length; i++) {
      const e = all[i]!;
      if (e.date < cutoff || e.amount >= 0) continue;
      while (all[added]!.date < e.date) addExample(model, all[added++]!);
      const s = suggestCategory(model, { payeeName: e.payeeName, amount: e.amount, date: e.date });
      n++;
      if (s.basis === "none") noHistory++;
      if (s.categoryId === e.categoryId) top1++;
      if (s.ranked.some((r) => r.categoryId === e.categoryId)) top3++;
      if (isConfident(s)) {
        auto++;
        if (s.categoryId === e.categoryId) autoRight++;
      }
    }
    const pct = (x: number, d = n) => `${((100 * x) / d).toFixed(1)}%`;
    console.log(
      `n=${n}  no history ${pct(noHistory)}  top-1 ${pct(top1)}  top-3 ${pct(top3)}  ` +
        `auto-filled ${pct(auto)} (right ${pct(autoRight, auto)})  of payees with history: top-1 ${pct(top1, n - noHistory)}`,
    );
    // Auto-filled categories must be right almost always; a wrong guess costs more than a blank.
    // Measured 2026-12: ~53% auto-filled, ~90% of those right.
    expect(autoRight / auto).toBeGreaterThan(0.88);
    expect(auto / n).toBeGreaterThan(0.45);
  });
});
