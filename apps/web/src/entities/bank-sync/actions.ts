import { createServerFn } from "@tanstack/react-start";
import z from "zod";
import { ctxOf, mw } from "../budget/action-context";
import * as svc from "./service";

const uuid = z.string().uuid();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const listBankConnectionsAction = createServerFn({ method: "GET" })
  .middleware([...mw])
  .validator(z.object({ budgetId: uuid }))
  .handler(({ data, context }) => svc.listConnections(ctxOf(context), data.budgetId));

export const connectSimplefinAction = createServerFn({ method: "POST" })
  .middleware([...mw])
  .validator(z.object({ budgetId: uuid, token: z.string().min(10).max(2000) }))
  .handler(({ data, context }) => svc.connectSimplefin(ctxOf(context), data.budgetId, data.token));

export const removeBankConnectionAction = createServerFn({ method: "POST" })
  .middleware([...mw])
  .validator(z.object({ id: uuid }))
  .handler(({ data, context }) => svc.removeConnection(ctxOf(context), data.id));

export const updateBankLinkAction = createServerFn({ method: "POST" })
  .middleware([...mw])
  .validator(
    z.object({
      id: uuid,
      accountId: uuid.nullable().optional(),
      mode: z.enum(["transactions", "balance"]).optional(),
      flipAmounts: z.boolean().optional(),
      syncFrom: date.optional(),
    }),
  )
  .handler(({ data, context }) => svc.updateLink(ctxOf(context), data.id, data));

export const syncBankConnectionAction = createServerFn({ method: "POST" })
  .middleware([...mw])
  .validator(z.object({ id: uuid }))
  .handler(({ data, context }) => svc.requestSync(ctxOf(context), data.id));

export const getBankSyncStatusAction = createServerFn({ method: "GET" })
  .middleware([...mw])
  .validator(z.object({ id: uuid, jobId: uuid }))
  .handler(({ data, context }) => svc.getSyncStatus(ctxOf(context), data.id, data.jobId));
