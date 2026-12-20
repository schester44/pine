import { actionAuth } from "@/middleware/auth";
import { actionTracingMiddleware } from "@/middleware/tracing";

export const mw = [actionTracingMiddleware, actionAuth] as const;
export const ctxOf = (context: { user: { id: string }; activeOrganizationId: string }) => ({
  userId: context.user.id,
  organizationId: context.activeOrganizationId,
});
