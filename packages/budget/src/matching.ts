// Learned matching for incoming transactions, independent of where they come from (file import
// today, bank sync later). Pure functions; the app loads history from the DB and passes it in.
//
//  1. Duplicates: every source row gets a stable `importId`; a row whose id already exists in the
//     account is skipped.
//  2. Existing entries: an incoming row with the same amount as a manually entered transaction
//     within a few days is linked to it instead of creating a second one.
//  3. Payee: the bank description is normalized (store numbers, addresses, order ids and
//     processor prefixes removed) and resolved through learned aliases, then existing payee names.
//  4. Category: scored from past transactions of the same payee (normalized name, so
//     "AMAZON MKTPL*1A2B3C4D5" and "Amazon" share history), weighted by recency and by how close
//     the amount is. Falls back to what the source's own category label was used for before.

const DAY = 86_400_000;

/** A transaction as delivered by any source, before matching. Amount in cents, negative = outflow. */
export type IntakeRow = {
  date: string; // YYYY-MM-DD
  amount: number;
  /** Raw bank description. */
  description: string;
  /** A cleaner merchant name if the source has one (Apple Card "Merchant"). */
  payeeHint?: string | null;
  /** The source's own category label (matching hint only). */
  importedCategory?: string | null;
  memo?: string | null;
  /** Whether the bank has cleared (posted) it. */
  cleared?: boolean;
  /** The source's unique id for the row, when it has one (OFX FITID, SimpleFIN id). */
  sourceId?: string | null;
};

// ─── Normalization ──────────────────────────────────────────────────────────

const PREFIXES = new Set([
  "sq", "tst", "sp", "pp", "py", "dd", "paypal", "pos", "purchase", "debit", "credit", "card", "checkcard",
  "recurring", "ach", "visa", "dbt", "pmt", "payment", "to", "from", "web", "online", "authorized", "on",
]);

/**
 * Reduce a bank description or payee name to a stable key, e.g.
 * "STREAMCO *PREMIUM SUBSCR100 MARKET STREET SPRINGFIELD12345 OH USA" → "streamco premium",
 * "AMAZON MKTPL*1A2B3C4D5" → "amazon", "SP CANDLESHOP.COM 100 COMMERCE AVE" → "candleshop".
 * The first word is kept even if it has digits ("7-eleven"); the name ends at the next word with a
 * digit (store numbers, street addresses, reference codes).
 */
export function normalizeDescription(s: string): string {
  let t = s.toLowerCase().replace(/[\u2018\u2019`]/g, "'");
  t = t.replace(/\*\s*[^\s*]*\d[^\s*]*/g, " "); // "*1A2B3C4D5" order/reference ids
  t = t.replace(/\.(com|net|org|co|io|us)\b/g, " ");
  t = t.replace(/[^a-z0-9&'\-\s]/g, " ");
  let words = t.split(/\s+/).map((w) => w.replace(/^[-'&]+|[-'&]+$/g, "")).filter(Boolean);
  while (words.length > 1 && PREFIXES.has(words[0]!)) words = words.slice(1);
  if (words.length === 0) return "";
  const out = [words[0]!];
  for (const w of words.slice(1)) {
    if (/\d/.test(w)) break;
    out.push(w);
    if (out.length === 4) break;
  }
  return out.join(" ");
}

/** A display name for a payee created from a description: title case, ids removed. */
export function payeeNameFrom(row: Pick<IntakeRow, "description" | "payeeHint">): string {
  const hint = row.payeeHint?.trim();
  const base = hint ? hint.replace(/\*\s*\S*\d\S*/g, "").replace(/\s*\*\s*/g, " ") : normalizeDescription(row.description);
  const clean = base.replace(/\s+/g, " ").trim() || row.description.trim();
  const upperOrLower = clean === clean.toUpperCase() || clean === clean.toLowerCase();
  return upperOrLower ? clean.toLowerCase().replace(/(^|[\s\-.&/])([a-z])/g, (_, p, c) => p + c.toUpperCase()) : clean;
}

// ─── Duplicates ─────────────────────────────────────────────────────────────

/**
 * Stable ids for a batch of rows. Source ids win; otherwise the id is built from date, amount and
 * normalized description, numbered for identical rows in the same batch (two identical coffees on
 * the same day stay two transactions, and re-importing the same file finds both).
 */
export function importIds(rows: IntakeRow[], source: string): string[] {
  const seen = new Map<string, number>();
  return rows.map((r) => {
    if (r.sourceId) return `${source}:${r.sourceId}`.slice(0, 255);
    // Raw description (not normalizeDescription, which may be tuned later and would change ids).
    const desc = r.description.toLowerCase().replace(/\s+/g, " ").trim();
    const base = `${source}:${r.date}:${r.amount}:${desc}`.slice(0, 240);
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return `${base}:${n}`;
  });
}

// ─── Linking to existing entries ────────────────────────────────────────────

export type ExistingCandidate = { id: string; date: string; amount: number; payeeName: string | null };

/**
 * Pair incoming rows with manually entered transactions (same amount, dates within `days`).
 * Each existing transaction is used at most once; the closest date wins, then the closer payee.
 * Returns, per row, the matched transaction id or null.
 */
export function matchExisting(rows: IntakeRow[], candidates: ExistingCandidate[], days = 5): Array<string | null> {
  const used = new Set<string>();
  const options = rows.map((r, i) => {
    const key = normalizeDescription(r.payeeHint || r.description);
    return candidates
      .filter((c) => c.amount === r.amount && Math.abs(daysBetween(c.date, r.date)) <= days)
      .map((c) => {
        const ck = c.payeeName ? normalizeDescription(c.payeeName) : "";
        const samePayee = !!ck && !!key && (ck === key || key.startsWith(ck) || ck.startsWith(key));
        return { row: i, id: c.id, cost: Math.abs(daysBetween(c.date, r.date)) - (samePayee ? 0.5 : 0) };
      });
  });
  // Globally closest pairs first, so a better pairing isn't stolen by an earlier row.
  const pairs = options.flat().sort((a, b) => a.cost - b.cost);
  const out: Array<string | null> = rows.map(() => null);
  for (const p of pairs) {
    if (out[p.row] !== null || used.has(p.id)) continue;
    out[p.row] = p.id;
    used.add(p.id);
  }
  return out;
}

// ─── Payee resolution ───────────────────────────────────────────────────────

export type PayeeRef = { id: string; name: string };

export type PayeeIndex = {
  aliases: Map<string, string>; // normalized pattern → payee id
  byKey: Map<string, PayeeRef>; // normalized payee name → payee
  keys: string[]; // normalized payee names, longest first
};

export function buildPayeeIndex(payees: PayeeRef[], aliases: Array<{ pattern: string; payeeId: string }>): PayeeIndex {
  const byKey = new Map<string, PayeeRef>();
  for (const p of payees) {
    const k = normalizeDescription(p.name);
    if (k && !byKey.has(k)) byKey.set(k, p);
  }
  return {
    aliases: new Map(aliases.map((a) => [a.pattern, a.payeeId])),
    byKey,
    keys: [...byKey.keys()].sort((a, b) => b.length - a.length),
  };
}

export type PayeeMatch =
  | { kind: "existing"; payeeId: string; via: "alias" | "name" }
  | { kind: "new"; name: string };

export function resolvePayee(row: Pick<IntakeRow, "description" | "payeeHint">, index: PayeeIndex): PayeeMatch {
  const desc = normalizeDescription(row.description);
  const hint = row.payeeHint ? normalizeDescription(row.payeeHint) : "";
  for (const k of [desc, hint]) {
    const id = k && index.aliases.get(k);
    if (id) return { kind: "existing", payeeId: id, via: "alias" };
  }
  for (const k of [hint, desc]) {
    const p = k && index.byKey.get(k);
    if (p) return { kind: "existing", payeeId: p.id, via: "name" };
  }
  // A known payee name that starts the description ("spotify" in "spotify usa").
  for (const k of [hint, desc]) {
    if (!k) continue;
    const hit = index.keys.find((name) => name.length >= 4 && k.startsWith(`${name} `));
    if (hit) return { kind: "existing", payeeId: index.byKey.get(hit)!.id, via: "name" };
  }
  return { kind: "new", name: payeeNameFrom(row) };
}

// ─── Category suggestion ────────────────────────────────────────────────────

/** One past categorized transaction. `payeeName` is normalized internally. */
export type CategoryExample = {
  payeeName: string | null;
  importedCategory?: string | null;
  categoryId: string;
  amount: number;
  date: string;
};

export type CategoryModel = {
  byPayee: Map<string, CategoryExample[]>;
  byImported: Map<string, CategoryExample[]>;
};

export function buildCategoryModel(examples: CategoryExample[]): CategoryModel {
  const model: CategoryModel = { byPayee: new Map(), byImported: new Map() };
  for (const e of examples) addExample(model, e);
  return model;
}

export function addExample(model: CategoryModel, e: CategoryExample) {
  const push = (m: Map<string, CategoryExample[]>, k: string) => {
    const list = m.get(k);
    if (list) list.push(e);
    else m.set(k, [e]);
  };
  const k = e.payeeName ? normalizeDescription(e.payeeName) : "";
  if (k) push(model.byPayee, k);
  if (e.importedCategory) push(model.byImported, e.importedCategory.toLowerCase());
}

export type CategorySuggestion = {
  categoryId: string | null;
  /** 0..1: the top category's share of the evidence. */
  confidence: number;
  /** Ranked alternatives (up to 3). */
  ranked: Array<{ categoryId: string; score: number }>;
  /** How many past transactions the suggestion is based on. */
  examples: number;
  basis: "payee" | "imported-category" | "none";
};

/** Fill in the category automatically at or above this confidence (tuned by the backtest). */
export const AUTO_CATEGORY_CONFIDENCE = 0.7;
export type MatchTuning = { halfLifeDays: number; sameAmountBoost: number };
export const DEFAULT_TUNING: MatchTuning = { halfLifeDays: 120, sameAmountBoost: 3 };

/** Whether a suggestion is strong enough to fill in the category without asking. */
export const isConfident = (s: CategorySuggestion) =>
  s.categoryId !== null && s.confidence >= AUTO_CATEGORY_CONFIDENCE && (s.basis === "payee" ? s.examples >= 1 : s.examples >= 3);

function scoreExamples(
  examples: CategoryExample[],
  q: { amount?: number | null; date: string },
  allowed: ((categoryId: string) => boolean) | undefined,
  t: MatchTuning,
) {
  let n = 0;
  const scores = new Map<string, number>();
  for (const e of examples) {
    if (allowed && !allowed(e.categoryId)) continue;
    const age = Math.max(0, daysBetween(e.date, q.date));
    if (e.date > q.date) continue;
    n++;
    let w = 0.5 ** (age / t.halfLifeDays);
    if (q.amount != null && q.amount !== 0) {
      if (Math.sign(e.amount) !== Math.sign(q.amount)) w *= 0.3;
      else if (e.amount === q.amount) w *= t.sameAmountBoost;
      else w *= 0.5 + Math.min(Math.abs(e.amount), Math.abs(q.amount)) / Math.max(Math.abs(e.amount), Math.abs(q.amount));
    }
    scores.set(e.categoryId, (scores.get(e.categoryId) ?? 0) + w);
  }
  const ranked = [...scores].map(([categoryId, score]) => ({ categoryId, score })).sort((a, b) => b.score - a.score);
  const total = ranked.reduce((s, r) => s + r.score, 0);
  return { ranked: ranked.slice(0, 3), confidence: total > 0 ? ranked[0]!.score / total : 0, examples: n };
}

/**
 * Suggest a category for a payee/amount/date. `allowed` filters out hidden, deleted or otherwise
 * unusable categories so old habits for retired categories don't win.
 */
export function suggestCategory(
  model: CategoryModel,
  q: { payeeName?: string | null; importedCategory?: string | null; amount?: number | null; date: string },
  allowed?: (categoryId: string) => boolean,
  tuning: MatchTuning = DEFAULT_TUNING,
): CategorySuggestion {
  const key = q.payeeName ? normalizeDescription(q.payeeName) : "";
  const fromPayee = key ? model.byPayee.get(key) : undefined;
  if (fromPayee?.length) {
    const s = scoreExamples(fromPayee, q, allowed, tuning);
    if (s.ranked.length) return { categoryId: s.ranked[0]!.categoryId, ...s, basis: "payee" };
  }
  const fromImported = q.importedCategory ? model.byImported.get(q.importedCategory.toLowerCase()) : undefined;
  if (fromImported?.length) {
    const s = scoreExamples(fromImported, q, allowed, tuning);
    // A bank category is a weaker signal than the payee: discount it.
    if (s.ranked.length) return { ...s, categoryId: s.ranked[0]!.categoryId, confidence: s.confidence * 0.8, basis: "imported-category" };
  }
  return { categoryId: null, confidence: 0, ranked: [], examples: 0, basis: "none" };
}

// ─── Helpers ────────────────────────────────────────────────────────────────

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);
}
