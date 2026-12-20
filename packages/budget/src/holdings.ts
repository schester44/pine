// Investment holdings from bank sync (SimpleFIN reports them per account). Each sync stores a
// snapshot per bank account; everything here is computed from those snapshots. Money in cents,
// shares as plain numbers (fractional shares are common).

export type SfinHolding = {
  id?: string;
  created?: number;
  currency?: string;
  cost_basis?: string;
  description?: string;
  market_value?: string;
  purchase_price?: string;
  shares?: string;
  symbol?: string;
};

export type Holding = {
  /** Ticker, or the description when the bank gives none. Identity across snapshots. */
  symbol: string;
  name: string;
  shares: number;
  /** Market value, cents. */
  value: number;
  /** Total cost, cents; null when the bank doesn't report one. */
  cost: number | null;
  /** Money market / core position: shown as cash, left out of activity. */
  cash: boolean;
};

export type Snapshot = { date: string; holdings: Holding[] };

const toNumber = (s: string | undefined) => {
  const n = Number(String(s ?? "").replace(/[$,]/g, ""));
  return Number.isFinite(n) ? n : 0;
};
const toCents = (s: string | undefined) => Math.round(toNumber(s) * 100);

const CASH_SYMBOLS = new Set(["SPAXX", "FDRXX", "FZFXX", "SPRXX", "FCASH", "CORE", "CASH"]);

export function isCashHolding(symbol: string, name: string) {
  return CASH_SYMBOLS.has(symbol.toUpperCase()) || /money market|cash reserves|core position/i.test(name);
}

/** SimpleFIN holdings → Holdings. Positions with no shares and no value are dropped. */
export function parseHoldings(list: SfinHolding[] | undefined): Holding[] {
  const out = new Map<string, Holding>();
  for (const h of list ?? []) {
    const name = (h.description ?? "").trim();
    const symbol = (h.symbol ?? "").trim().toUpperCase() || name;
    if (!symbol) continue;
    const shares = toNumber(h.shares);
    const value = toCents(h.market_value);
    if (shares === 0 && value === 0) continue;
    const basis = toCents(h.cost_basis);
    const avg = toNumber(h.purchase_price);
    const cost = basis > 0 ? basis : avg > 0 ? Math.round(avg * shares * 100) : null;
    const prev = out.get(symbol);
    if (prev) {
      // Same ticker twice in one account (lots): merge.
      prev.shares += shares;
      prev.value += value;
      prev.cost = prev.cost !== null && cost !== null ? prev.cost + cost : null;
    } else {
      out.set(symbol, { symbol, name: name || symbol, shares, value, cost, cash: isCashHolding(symbol, name) });
    }
  }
  return [...out.values()].sort((a, b) => b.value - a.value);
}

/** Same positions, whatever the order of the list or of each object's keys (JSONB reorders keys). */
export function sameHoldings(a: Holding[], b: Holding[]) {
  const key = (list: Holding[]) =>
    list
      .map((h) => JSON.stringify([h.symbol, h.name, h.shares, h.value, h.cost ?? null, !!h.cash]))
      .sort()
      .join("\n");
  return a.length === b.length && key(a) === key(b);
}

export const holdingsValue = (holdings: Holding[]) => holdings.reduce((s, h) => s + h.value, 0);

/** Price per share in cents (fractional), or null with no shares. */
export const priceOf = (h: Pick<Holding, "shares" | "value">) => (h.shares ? h.value / h.shares : null);

export type CombinedHolding = Holding & {
  accounts: Array<{ accountId: string; shares: number; value: number }>;
};

/** One row per ticker across accounts. Cost is null if any account lacks it. */
export function combineHoldings(accounts: Array<{ accountId: string; holdings: Holding[] }>): CombinedHolding[] {
  const out = new Map<string, CombinedHolding>();
  for (const a of accounts) {
    for (const h of a.holdings) {
      const row = out.get(h.symbol);
      if (!row) {
        out.set(h.symbol, { ...h, accounts: [{ accountId: a.accountId, shares: h.shares, value: h.value }] });
        continue;
      }
      row.shares += h.shares;
      row.value += h.value;
      row.cost = row.cost !== null && h.cost !== null ? row.cost + h.cost : null;
      row.accounts.push({ accountId: a.accountId, shares: h.shares, value: h.value });
    }
  }
  return [...out.values()].sort((a, b) => b.value - a.value);
}

export type HoldingActivity = {
  date: string;
  accountId: string;
  symbol: string;
  name: string;
  kind: "BUY" | "SELL";
  /** New position or position closed out. */
  opened: boolean;
  closed: boolean;
  shares: number; // absolute change
  /** Approximate value of the change at the newer snapshot's price (older price if sold out). */
  value: number;
};

const SHARE_EPSILON = 1e-6;

/**
 * Buys and sells, inferred from share counts between consecutive snapshots of one account.
 * Cash positions are skipped (they move with every trade). The first snapshot has no baseline.
 * Reinvested dividends show up as small buys.
 */
export function holdingActivity(accountId: string, snapshots: Snapshot[]): HoldingActivity[] {
  const sorted = [...snapshots].sort((a, b) => a.date.localeCompare(b.date));
  const out: HoldingActivity[] = [];
  for (let i = 1; i < sorted.length; i++) {
    const before = new Map(sorted[i - 1]!.holdings.filter((h) => !h.cash).map((h) => [h.symbol, h]));
    const after = new Map(sorted[i]!.holdings.filter((h) => !h.cash).map((h) => [h.symbol, h]));
    const date = sorted[i]!.date;
    for (const symbol of new Set([...before.keys(), ...after.keys()])) {
      const b = before.get(symbol);
      const a = after.get(symbol);
      const delta = (a?.shares ?? 0) - (b?.shares ?? 0);
      if (Math.abs(delta) < SHARE_EPSILON) continue;
      const price = priceOf(a ?? b!) ?? 0;
      out.push({
        date,
        accountId,
        symbol,
        name: (a ?? b)!.name,
        kind: delta > 0 ? "BUY" : "SELL",
        opened: !b,
        closed: !a,
        shares: Math.abs(delta),
        value: Math.round(Math.abs(delta) * price),
      });
    }
  }
  return out.sort((x, y) => y.date.localeCompare(x.date) || y.value - x.value);
}

/**
 * Daily value per account from `from` through `to` (YYYY-MM-DD): each account carries its latest
 * snapshot forward. Accounts before their first snapshot are absent from that day.
 */
export function dailyValues(
  series: Array<{ accountId: string; points: Array<{ date: string; value: number }> }>,
  from: string,
  to: string,
): Array<{ date: string; values: Record<string, number> }> {
  const sorted = series.map((s) => ({ id: s.accountId, points: [...s.points].sort((a, b) => a.date.localeCompare(b.date)) }));
  const idx = sorted.map(() => 0);
  const current: Record<string, number> = {};
  const out: Array<{ date: string; values: Record<string, number> }> = [];
  for (let d = from; d <= to; d = nextDay(d)) {
    sorted.forEach((s, i) => {
      while (idx[i]! < s.points.length && s.points[idx[i]!]!.date <= d) current[s.id] = s.points[idx[i]!++]!.value;
    });
    out.push({ date: d, values: { ...current } });
  }
  return out;
}

export function nextDay(date: string) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}
