const fmt = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

/** Cents → "$1,234.56" (negative as "-$1,234.56"). */
export function money(cents: number): string {
  return fmt.format(cents / 100);
}

/** Cents → "1234.56" for editable inputs. */
export function centsToInput(cents: number): string {
  return (cents / 100).toFixed(2);
}

/**
 * Parse user input into cents. Accepts "$1,234.56", "12", "-4.5", and simple math like
 * "100+25.50" or "300/3". Returns null if unparseable.
 */
export function parseMoney(input: string): number | null {
  const cleaned = input.replace(/[$,\s]/g, "");
  if (cleaned === "") return 0;
  if (!/^[-+*/().\d]+$/.test(cleaned)) return null;
  try {
    const value = evalArithmetic(cleaned);
    if (!Number.isFinite(value)) return null;
    return Math.round(value * 100);
  } catch {
    return null;
  }
}

// Tiny recursive-descent parser for + - * / and parentheses (no eval).
function evalArithmetic(src: string): number {
  let i = 0;
  const peek = () => src[i];
  const number = (): number => {
    if (peek() === "(") {
      i++;
      const v = expr();
      if (src[i++] !== ")") throw new Error("paren");
      return v;
    }
    if (peek() === "-") {
      i++;
      return -number();
    }
    if (peek() === "+") {
      i++;
      return number();
    }
    const start = i;
    while (i < src.length && /[\d.]/.test(src[i]!)) i++;
    if (start === i) throw new Error("number");
    return Number(src.slice(start, i));
  };
  const term = (): number => {
    let v = number();
    while (peek() === "*" || peek() === "/") {
      const op = src[i++];
      const r = number();
      v = op === "*" ? v * r : v / r;
    }
    return v;
  };
  const expr = (): number => {
    let v = term();
    while (peek() === "+" || peek() === "-") {
      const op = src[i++];
      const r = term();
      v = op === "+" ? v + r : v - r;
    }
    return v;
  };
  const v = expr();
  if (i !== src.length) throw new Error("trailing");
  return v;
}

export function monthLabel(month: string): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

export function todayISO(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export const ACCOUNT_TYPE_LABELS: Record<string, string> = {
  CHECKING: "Checking",
  SAVINGS: "Savings",
  CASH: "Cash",
  CREDIT_CARD: "Credit Card",
  LINE_OF_CREDIT: "Line of Credit",
  MORTGAGE: "Mortgage",
  AUTO_LOAN: "Auto Loan",
  STUDENT_LOAN: "Student Loan",
  PERSONAL_LOAN: "Personal Loan",
  OTHER_LOAN: "Other Loan",
  INVESTMENT: "Investment",
  OTHER_ASSET: "Other Asset",
  OTHER_LIABILITY: "Other Liability",
};

export const BUDGET_ACCOUNT_TYPES = ["CHECKING", "SAVINGS", "CASH", "CREDIT_CARD", "LINE_OF_CREDIT"];
