import { db } from "@pine/db";
import { NotFoundError } from "./errors";

export type Ctx = { userId: string; organizationId: string };

/** Household members can read every budget in the org. */
export async function getReadableBudget(ctx: Ctx, budgetId: string) {
  const budget = await db.budget.findFirst({
    where: { id: budgetId, organizationId: ctx.organizationId, deletedAt: null },
    include: { owner: { select: { id: true, name: true } } },
  });
  if (!budget) throw new NotFoundError("Budget not found");
  return budget;
}

/** Only the owner can write (for now). */
export async function getWritableBudget(ctx: Ctx, budgetId: string) {
  const budget = await getReadableBudget(ctx, budgetId);
  if (budget.ownerId !== ctx.userId) throw new NotFoundError("Budget not found");
  return budget;
}

