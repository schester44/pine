// Months are "YYYY-MM" strings; dates are "YYYY-MM-DD" strings. Both sort lexically.

export type Month = string;

export function monthOf(date: string): Month {
  return date.slice(0, 7);
}

export function addMonths(month: Month, n: number): Month {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const idx = y * 12 + (m - 1) + n;
  const year = Math.floor(idx / 12);
  const mon = (idx % 12) + 1;
  return `${String(year).padStart(4, "0")}-${String(mon).padStart(2, "0")}`;
}

/** Inclusive range of months from `from` to `to`. Empty if from > to. */
export function monthRange(from: Month, to: Month): Month[] {
  const out: Month[] = [];
  for (let m = from; m <= to; m = addMonths(m, 1)) out.push(m);
  return out;
}

export function monthToDate(month: Month): Date {
  return new Date(`${month}-01T00:00:00.000Z`);
}

export function dateToMonth(date: Date): Month {
  return date.toISOString().slice(0, 7);
}

export function currentMonth(now = new Date()): Month {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}
