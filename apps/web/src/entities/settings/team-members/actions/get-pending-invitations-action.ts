import { actionAuth } from "@/middleware/auth";
import { actionTracingMiddleware } from "@/middleware/tracing";
import { db } from "@pine/db";
import { createServerFn } from "@tanstack/react-start";

export const getPendingInvitations = createServerFn({ method: "GET" })
  .middleware([actionTracingMiddleware, actionAuth])
  .handler(async ({ context: { activeOrganizationId } }) => {
    const invitations = await db.invitation.findMany({
      where: {
        organizationId: activeOrganizationId,
        status: "pending",
        expiresAt: { gt: new Date() },
      },
      include: {
        user: {
          select: { name: true, email: true },
        },
      },
      orderBy: { expiresAt: "asc" },
    });

    return invitations;
  });
