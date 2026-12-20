// Payee renaming set by the user ("bank description contains ACME12345 → Acme Insurance"). Pure; the app
// stores these as PayeeRenameRule rows and checks them on every intake row before learned aliases
// and before Rules.

export type PayeeRenameOp = "contains" | "startsWith" | "endsWith" | "is";

export type PayeeRenameSpec = { payeeId: string; op: PayeeRenameOp; value: string };

/** Lowercase with runs of whitespace collapsed, so "VENMO  *Alex" matches "venmo *alex". */
const clean = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/\s+/g, " ").trim();

export function renameMatches(r: Pick<PayeeRenameSpec, "op" | "value">, text: string | null | undefined): boolean {
  const v = clean(r.value);
  const t = clean(text);
  if (!v || !t) return false;
  switch (r.op) {
    case "is":
      return t === v;
    case "startsWith":
      return t.startsWith(v);
    case "endsWith":
      return t.endsWith(v);
    case "contains":
      return t.includes(v);
  }
}

const OP_RANK: Record<PayeeRenameOp, number> = { is: 3, startsWith: 2, endsWith: 1, contains: 0 };

/**
 * The payee a row should become, or null. Each text (raw bank description, source's merchant
 * name) is checked against every rule. When several rules match, the most specific wins: an
 * exact match, then the longest pattern, so "venmo *alex" beats "venmo".
 */
export function matchPayeeRename(rules: PayeeRenameSpec[], texts: Array<string | null | undefined>): PayeeRenameSpec | null {
  // Exact first, then pattern length, then op.
  const score = (r: PayeeRenameSpec) => (r.op === "is" ? 1e6 : 0) + clean(r.value).length * 10 + OP_RANK[r.op];
  let best: PayeeRenameSpec | null = null;
  for (const r of rules) {
    if (!texts.some((t) => renameMatches(r, t))) continue;
    if (!best || score(r) > score(best)) best = r;
  }
  return best;
}
