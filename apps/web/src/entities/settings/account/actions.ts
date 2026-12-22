import { auth } from "@/lib/auth";
import { actionAuth } from "@/middleware/auth";
import { actionTracingMiddleware } from "@/middleware/tracing";
import { db } from "@pine/db";
import { createServerFn } from "@tanstack/react-start";
import z from "zod";

/**
 * Change the signed-in user's email. Pine doesn't send email, so instead of Better Auth's
 * verification-link flow this asks for the current password. The credential account is keyed by
 * user id (accounts.account_id === user.id), so only users.email changes.
 */
export const changeEmailAction = createServerFn({ method: "POST" })
  .middleware([actionTracingMiddleware, actionAuth])
  .validator(z.object({ newEmail: z.string().trim().toLowerCase().email(), currentPassword: z.string().min(1) }))
  .handler(async ({ data, context }) => {
    const userId = context.user.id;
    const credential = await db.account.findFirst({ where: { userId, providerId: "credential" } });
    if (!credential?.password) throw new Error("This account has no password. Sign in with email and password to change it.");
    const { password } = await auth.$context;
    if (!(await password.verify({ hash: credential.password, password: data.currentPassword }))) {
      throw new Error("Current password is incorrect");
    }
    const taken = await db.user.findFirst({ where: { email: data.newEmail, id: { not: userId } }, select: { id: true } });
    if (taken) throw new Error("That email is already used by another login");
    await db.user.update({ where: { id: userId }, data: { email: data.newEmail } });
    return { email: data.newEmail };
  });
