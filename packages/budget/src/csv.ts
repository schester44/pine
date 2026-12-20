// CSV file import: parse text, recognize known bank formats, and turn rows into IntakeRows.
// Pure (no DB, no Node APIs) so the browser can parse a file and preview it before upload.
import type { IntakeRow } from "./matching";

/** Parse CSV text into rows of fields (RFC 4180 quoting, CRLF or LF). Blank lines are dropped. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const endField = () => {
    row.push(field);
    field = "";
  };
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") endField();
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      endField();
      rows.push(row);
      row = [];
    } else field += ch;
  }
  if (field || row.length) {
    endField();
    rows.push(row);
  }
  return rows.filter((r) => r.some((f) => f.trim() !== ""));
}

export type DateFormat = "MDY" | "YMD" | "DMY";

/**
 * How to read one bank's CSV. Column values are header names.
 * Amount is either one signed column (`amount`, with `amountSign`) or separate outflow/inflow columns.
 */
export type CsvMapping = {
  format?: string; // "apple-card" for the built-in Apple Card mapping; absent for custom mappings
  date: string;
  dateFormat: DateFormat;
  description: string;
  /** Cleaner merchant name, used as the payee name hint (Apple Card's "Merchant"). */
  payee?: string | null;
  /** The bank's own category label; a matching hint only. */
  category?: string | null;
  memo?: string | null;
  amount?: string | null;
  /** "outflow-negative": spending is negative (most banks). "outflow-positive": spending is positive (Apple Card). */
  amountSign?: "outflow-negative" | "outflow-positive";
  outflow?: string | null;
  inflow?: string | null;
  /** A column that, when non-empty, means the bank has cleared the transaction (Apple's "Clearing Date"). */
  clearedWhenPresent?: string | null;
};

export const APPLE_CARD_MAPPING: CsvMapping = {
  format: "apple-card",
  date: "Transaction Date",
  dateFormat: "MDY",
  description: "Description",
  payee: "Merchant",
  category: "Category",
  amount: "Amount (USD)",
  amountSign: "outflow-positive",
  clearedWhenPresent: "Clearing Date",
};

const KNOWN: Array<{ name: string; label: string; mapping: CsvMapping; headers: string[] }> = [
  {
    name: "apple-card",
    label: "Apple Card",
    mapping: APPLE_CARD_MAPPING,
    headers: ["Transaction Date", "Clearing Date", "Description", "Merchant", "Category", "Type", "Amount (USD)"],
  },
];

/** Recognize a known export format from its header row. */
export function detectFormat(headers: string[]): { name: string; label: string; mapping: CsvMapping } | null {
  const set = new Set(headers.map((h) => h.trim()));
  const hit = KNOWN.find((k) => k.headers.every((h) => set.has(h)));
  return hit ? { name: hit.name, label: hit.label, mapping: hit.mapping } : null;
}

/** Best-effort mapping guess for an unknown CSV, for the mapping form to start from. */
export function guessMapping(headers: string[]): CsvMapping {
  const find = (...res: RegExp[]) => headers.find((h) => res.some((re) => re.test(h))) ?? null;
  const outflow = find(/^(debit|withdrawal|outflow)/i);
  const inflow = find(/^(credit|deposit|inflow)/i);
  return {
    date: find(/^(transaction |posted |posting )?date$/i, /date/i) ?? headers[0] ?? "",
    dateFormat: "MDY",
    description: find(/description/i, /^(payee|merchant|name)$/i, /memo/i) ?? headers[1] ?? "",
    payee: find(/^merchant$/i),
    category: find(/^category$/i),
    memo: null,
    amount: outflow && inflow ? null : find(/amount/i),
    amountSign: "outflow-negative",
    outflow: outflow && inflow ? outflow : null,
    inflow: outflow && inflow ? inflow : null,
    clearedWhenPresent: null,
  };
}

/** "$1,234.56", "-12.00", "(12.00)" → cents. Empty → 0. Unparseable → null. */
export function parseAmount(s: string): number | null {
  let t = s.trim().replace(/[$,\s]/g, "");
  if (t === "") return 0;
  let neg = false;
  if (/^\(.*\)$/.test(t)) {
    neg = true;
    t = t.slice(1, -1);
  }
  if (t.startsWith("-")) {
    neg = !neg;
    t = t.slice(1);
  } else if (t.startsWith("+")) t = t.slice(1);
  if (!/^\d*\.?\d+$/.test(t)) return null;
  const cents = Math.round(Number(t) * 100);
  return neg ? -cents : cents;
}

/** Parse a date in the given order to YYYY-MM-DD. Accepts / - . separators and 2-digit years. */
export function parseDate(s: string, format: DateFormat): string | null {
  const parts = s.trim().split(/[/\-.\s]+/).filter(Boolean);
  if (parts.length < 3) return null;
  const [a, b, c] = parts.map((p) => Number(p)) as [number, number, number];
  if (![a, b, c].every(Number.isInteger)) return null;
  let [y, m, d] = format === "YMD" ? [a, b, c] : format === "MDY" ? [c, a, b] : [c, b, a];
  if (y < 100) y += 2000;
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCMonth() !== m - 1) return null;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

export type CsvParseResult = { rows: IntakeRow[]; errors: Array<{ line: number; message: string }> };

/** Turn parsed CSV (header row first) into intake rows using a mapping. */
export function csvToIntakeRows(table: string[][], mapping: CsvMapping): CsvParseResult {
  const [header, ...body] = table;
  if (!header) return { rows: [], errors: [{ line: 1, message: "The file is empty" }] };
  const idx = new Map(header.map((h, i) => [h.trim(), i]));
  const col = (name: string | null | undefined) => (name ? idx.get(name.trim()) : undefined);
  const missing = [mapping.date, mapping.description, mapping.amount ?? mapping.outflow].filter((c) => c && col(c) === undefined);
  if (missing.length) return { rows: [], errors: [{ line: 1, message: `Missing column: ${missing.join(", ")}` }] };

  const rows: IntakeRow[] = [];
  const errors: CsvParseResult["errors"] = [];
  body.forEach((r, i) => {
    const line = i + 2;
    const get = (name: string | null | undefined) => {
      const c = col(name);
      return c === undefined ? "" : (r[c] ?? "").trim();
    };
    const date = parseDate(get(mapping.date), mapping.dateFormat);
    if (!date) return errors.push({ line, message: `Unreadable date "${get(mapping.date)}"` });
    let amount: number | null;
    if (mapping.amount) {
      amount = parseAmount(get(mapping.amount));
      if (amount !== null && mapping.amountSign === "outflow-positive") amount = -amount;
    } else {
      const out = parseAmount(get(mapping.outflow));
      const inn = parseAmount(get(mapping.inflow));
      amount = out === null || inn === null ? null : inn - Math.abs(out);
    }
    if (amount === null) return errors.push({ line, message: "Unreadable amount" });
    const description = get(mapping.description).replace(/\s+/g, " ");
    if (!description && amount === 0) return;
    rows.push({
      date,
      amount,
      description,
      payeeHint: get(mapping.payee) || null,
      importedCategory: get(mapping.category) || null,
      memo: get(mapping.memo) || null,
      cleared: mapping.clearedWhenPresent ? get(mapping.clearedWhenPresent) !== "" : true,
      sourceId: null,
    });
  });
  return { rows, errors };
}
