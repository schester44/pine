// User-defined rules ("if payee is 7-Eleven and amount > $20, category is Gas"). Pure; the app
// stores rules as JSON and runs them on every intake row (import, bank sync) and on manual entry,
// before learned matching. Rules always beat learned suggestions.
//
// Order: rules are checked top to bottom. For each field (category, payee, memo, flag), the FIRST
// matching rule that sets it wins, so put specific rules above general ones:
//   1. payee is 7-Eleven and amount > $20  → Gas
//   2. payee is 7-Eleven                   → Gas Station
// Conditions see the payee as already renamed by earlier rules.

export type RuleCondition =
  /** Payee (by id) is / is not. */
  | { field: "payee"; op: "is" | "isNot"; value: string }
  /** Payee name or bank description contains the text (case-insensitive). */
  | { field: "payee"; op: "contains"; value: string }
  /** Raw bank description. */
  | { field: "description"; op: "contains" | "startsWith" | "is"; value: string }
  /** Amount in cents, compared as a positive number (direction is a separate condition). */
  | { field: "amount"; op: "eq" | "approx" | "gt" | "gte" | "lt" | "lte"; value: number }
  | { field: "amount"; op: "between"; value: number; value2: number }
  | { field: "direction"; op: "is"; value: "outflow" | "inflow" }
  | { field: "account"; op: "is" | "isNot"; value: string }
  /** The bank's own category label (Apple Card "Restaurants"). */
  | { field: "importedCategory"; op: "is"; value: string };

export type FlagColorName = "RED" | "ORANGE" | "YELLOW" | "GREEN" | "BLUE" | "PURPLE";

export type RuleActions = {
  categoryId?: string | null;
  /** Rename to an existing payee... */
  payeeId?: string | null;
  /** ...or to a payee by name (created if needed). */
  payeeName?: string | null;
  memo?: string | null;
  flagColor?: FlagColorName | null;
};

export type RuleSpec = {
  id: string;
  enabled: boolean;
  /** "all": every condition must match; "any": at least one. */
  match: "all" | "any";
  conditions: RuleCondition[];
  actions: RuleActions;
};

/** A transaction as rules see it. Amount in cents, negative = outflow. */
export type RuleSubject = {
  accountId: string;
  amount: number;
  description: string | null;
  payeeId: string | null;
  payeeName: string | null;
  importedCategory: string | null;
};

export type RuleResult = {
  categoryId?: string;
  payeeId?: string;
  payeeName?: string;
  memo?: string;
  flagColor?: FlagColorName;
  /** Ids of rules that set at least one field. */
  applied: string[];
};

/** "Approximately" means within 7.5%, like Actual Budget. */
const APPROX = 0.075;

const lc = (s: string | null | undefined) => (s ?? "").toLowerCase();

export function conditionMatches(c: RuleCondition, t: RuleSubject): boolean {
  const abs = Math.abs(t.amount);
  switch (c.field) {
    case "payee":
      if (c.op === "is") return t.payeeId === c.value;
      if (c.op === "isNot") return t.payeeId !== c.value;
      return !!c.value && (lc(t.payeeName).includes(lc(c.value)) || lc(t.description).includes(lc(c.value)));
    case "description": {
      const d = lc(t.description).replace(/\s+/g, " ").trim();
      const v = lc(c.value).replace(/\s+/g, " ").trim();
      if (!v) return false;
      return c.op === "is" ? d === v : c.op === "startsWith" ? d.startsWith(v) : d.includes(v);
    }
    case "amount":
      switch (c.op) {
        case "eq":
          return abs === c.value;
        case "approx":
          return Math.abs(abs - c.value) <= Math.abs(c.value) * APPROX;
        case "gt":
          return abs > c.value;
        case "gte":
          return abs >= c.value;
        case "lt":
          return abs < c.value;
        case "lte":
          return abs <= c.value;
        case "between":
          return abs >= Math.min(c.value, c.value2) && abs <= Math.max(c.value, c.value2);
      }
    case "direction":
      return c.value === "outflow" ? t.amount < 0 : t.amount > 0;
    case "account":
      return c.op === "is" ? t.accountId === c.value : t.accountId !== c.value;
    case "importedCategory":
      return !!t.importedCategory && lc(t.importedCategory) === lc(c.value);
  }
}

export function ruleMatches(rule: Pick<RuleSpec, "match" | "conditions">, t: RuleSubject): boolean {
  if (rule.conditions.length === 0) return false;
  return rule.match === "any" ? rule.conditions.some((c) => conditionMatches(c, t)) : rule.conditions.every((c) => conditionMatches(c, t));
}

/** Run rules in order; for each field the first matching rule that sets it wins. */
export function applyRules(rules: RuleSpec[], subject: RuleSubject): RuleResult {
  const out: RuleResult = { applied: [] };
  const t = { ...subject };
  for (const r of rules) {
    if (!r.enabled || !ruleMatches(r, t)) continue;
    const a = r.actions;
    let used = false;
    if (a.categoryId && out.categoryId === undefined) {
      out.categoryId = a.categoryId;
      used = true;
    }
    if ((a.payeeId || a.payeeName) && out.payeeId === undefined && out.payeeName === undefined) {
      if (a.payeeId) out.payeeId = a.payeeId;
      else out.payeeName = a.payeeName!;
      // Later rules see the renamed payee.
      t.payeeId = a.payeeId ?? null;
      t.payeeName = a.payeeName ?? null;
      used = true;
    }
    if (a.memo && out.memo === undefined) {
      out.memo = a.memo;
      used = true;
    }
    if (a.flagColor && out.flagColor === undefined) {
      out.flagColor = a.flagColor;
      used = true;
    }
    if (used) out.applied.push(r.id);
  }
  return out;
}
