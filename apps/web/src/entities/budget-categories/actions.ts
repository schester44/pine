import { createServerFn } from "@tanstack/react-start";
import z from "zod";
import { ctxOf, mw } from "../budget/action-context";
import * as svc from "./service";

const uuid = z.string().uuid();

export const createCategoryGroupAction = createServerFn({ method: "POST" })
  .middleware([...mw])
  .validator(z.object({ budgetId: uuid, name: z.string().min(1) }))
  .handler(async ({ data, context }) => {
    const g = await svc.createCategoryGroup(ctxOf(context), data.budgetId, data.name);
    return { id: g.id };
  });

export const createCategoryAction = createServerFn({ method: "POST" })
  .middleware([...mw])
  .validator(z.object({ groupId: uuid, name: z.string().min(1) }))
  .handler(async ({ data, context }) => {
    const c = await svc.createCategory(ctxOf(context), data.groupId, data.name);
    return { id: c.id };
  });

export const reorderCategoriesAction = createServerFn({ method: "POST" })
  .middleware([...mw])
  .validator(
    z.object({
      budgetId: uuid,
      groups: z.array(z.object({ id: uuid, categoryIds: z.array(uuid) })),
    }),
  )
  .handler(async ({ data, context }) => {
    await svc.reorderCategories(ctxOf(context), data.budgetId, data.groups);
  });

export const renameCategoryAction = createServerFn({ method: "POST" })
  .middleware([...mw])
  .validator(z.object({ categoryId: uuid, name: z.string().min(1) }))
  .handler(async ({ data, context }) => {
    await svc.renameCategory(ctxOf(context), data.categoryId, data.name);
  });
