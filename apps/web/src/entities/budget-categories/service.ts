import { db } from "@pine/db";
import { getWritableBudget, type Ctx } from "@pine/budget-server/access";
import { record } from "@pine/budget-server/history";
import { NotFoundError, ValidationError } from "@/lib/errors";

export async function createCategoryGroup(ctx: Ctx, budgetId: string, name: string) {
  await getWritableBudget(ctx, budgetId);
  return record(ctx, budgetId, `Add group ${name}`, async (tx, r) => {
    const count = await tx.categoryGroup.count({ where: { budgetId, isSystem: false } });
    return tx.categoryGroup.create({ data: { id: await r.newId("categoryGroup"), budgetId, name, sortOrder: count } });
  });
}

export async function createCategory(ctx: Ctx, groupId: string, name: string) {
  const group = await db.categoryGroup.findFirst({ where: { id: groupId, deletedAt: null } });
  if (!group || group.isSystem) throw new NotFoundError("Group not found");
  await getWritableBudget(ctx, group.budgetId);
  return record(ctx, group.budgetId, `Add category ${name}`, async (tx, r) => {
    const count = await tx.category.count({ where: { groupId } });
    return tx.category.create({
      data: { id: await r.newId("category"), budgetId: group.budgetId, groupId, name, sortOrder: count },
    });
  });
}

/**
 * Persist the full order of user category groups and the categories inside them.
 * `groups` is every non-system group in display order, each with its categories in order.
 * Categories may move between groups.
 */
export async function reorderCategories(
  ctx: Ctx,
  budgetId: string,
  groups: Array<{ id: string; categoryIds: string[] }>,
) {
  await getWritableBudget(ctx, budgetId);
  const groupIds = groups.map((g) => g.id);
  const categoryIds = groups.flatMap((g) => g.categoryIds);
  const [groupCount, categoryCount] = await Promise.all([
    db.categoryGroup.count({ where: { id: { in: groupIds }, budgetId, isSystem: false, deletedAt: null } }),
    db.category.count({ where: { id: { in: categoryIds }, budgetId, kind: "NORMAL", deletedAt: null } }),
  ]);
  if (groupCount !== new Set(groupIds).size || categoryCount !== new Set(categoryIds).size) {
    throw new ValidationError("Unknown group or category");
  }
  await record(ctx, budgetId, "Reorder categories", async (tx, r) => {
    await r.trackMany("categoryGroup", groupIds.map((id) => ({ id })));
    await r.trackMany("category", categoryIds.map((id) => ({ id })));
    for (const [i, g] of groups.entries()) {
      await tx.categoryGroup.update({ where: { id: g.id }, data: { sortOrder: i } });
      for (const [j, id] of g.categoryIds.entries()) {
        await tx.category.update({ where: { id }, data: { groupId: g.id, sortOrder: j } });
      }
    }
  });
}

export async function renameCategory(ctx: Ctx, categoryId: string, name: string) {
  const category = await db.category.findFirst({ where: { id: categoryId, kind: "NORMAL", deletedAt: null } });
  if (!category) throw new NotFoundError("Category not found");
  await getWritableBudget(ctx, category.budgetId);
  return record(ctx, category.budgetId, `Rename ${category.name} to ${name}`, async (tx, r) => {
    await r.track("category", { id: categoryId });
    return tx.category.update({ where: { id: categoryId }, data: { name } });
  });
}
