/**
 * Auto-assign "Underfunded": give each category what its target still needs this month,
 * in budget order, until Ready to Assign runs out. The last category funded may be partial;
 * the ones after it get nothing.
 */
export type Underfunded = { id: string; needed: number };
export type AutoAssignment = { id: string; amount: number; needed: number; full: boolean };

export function planUnderfunded(categories: Underfunded[], readyToAssign: number) {
  let left = Math.max(0, readyToAssign);
  const funded: AutoAssignment[] = [];
  const unfunded: Underfunded[] = [];
  for (const c of categories) {
    if (c.needed <= 0) continue;
    const amount = Math.min(c.needed, left);
    if (amount <= 0) {
      unfunded.push(c);
      continue;
    }
    left -= amount;
    funded.push({ id: c.id, amount, needed: c.needed, full: amount === c.needed });
  }
  const total = funded.reduce((s, f) => s + f.amount, 0);
  const needed = categories.reduce((s, c) => s + Math.max(0, c.needed), 0);
  return { funded, unfunded, total, needed };
}
