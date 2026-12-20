import { createIsomorphicFn } from "@tanstack/react-start";
import { getCookie } from "@tanstack/react-start/server";

// The budget last opened, so pages outside a budget (Settings, Developers) keep showing it.
const COOKIE = "pine-last-budget";

function readClient() {
  const prefix = `${COOKIE}=`;
  return document.cookie.split(/;\s*/).find((part) => part.startsWith(prefix))?.slice(prefix.length);
}

export const getLastBudgetCookie = createIsomorphicFn()
  .server(() => getCookie(COOKIE))
  .client(readClient);

export function writeLastBudgetCookie(budgetId: string) {
  if (readClient() === budgetId) return;
  const secure = location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${COOKIE}=${budgetId}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
}
