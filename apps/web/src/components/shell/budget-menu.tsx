import { getRouteApi, Link, useNavigate, useRouter } from "@tanstack/react-router";
import { Check, ChevronDown, Code, Eye, EyeOff, ListFilter, LogOut, Moon, Settings, Sun, Users, Landmark } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { setDemoMode, useDemoMode } from "@/components/budget/demo-mode";
import { PermissionGate } from "@/components/permission-gate";
import { authClient } from "@/lib/auth-client";
import { setThemeServerFn } from "@/lib/theme";
import { cn } from "@/lib/utils";
import { PineMark } from "./pine-mark";

const authedRoute = getRouteApi("/_authed");
const rootRoute = getRouteApi("__root__");

/** Budget and user menu. */
export function BudgetMenu({ budgetId, compact }: { budgetId?: string; compact?: boolean }) {
  const demo = useDemoMode();
  const { session } = authedRoute.useRouteContext();
  const { budgets } = authedRoute.useLoaderData();
  const navigate = useNavigate();
  const router = useRouter();
  const { theme } = rootRoute.useRouteContext();
  const toggleTheme = async () => {
    await setThemeServerFn({ data: theme === "dark" ? "light" : "dark" });
    router.invalidate();
  };
  const current = budgets.find((b) => b.id === budgetId) ?? budgets.find((b) => b.isMine);

  const signOut = async () => {
    await authClient.signOut();
    navigate({ to: "/login" });
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        title={compact ? (current?.name ?? "Pine") : undefined}
        className={cn(
          "group flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left outline-none transition-colors hover:bg-rail-2 focus-visible:bg-rail-2 data-[state=open]:bg-rail-2",
          compact && "justify-center px-0",
        )}
      >
        <PineMark className={cn("shrink-0", compact ? "size-8" : "size-9")} />
        {!compact && (
          <>
            <div className="min-w-0 flex-1">
              <div className="truncate text-[15px] font-bold leading-tight text-rail-ink">
                {current?.name ?? "Pine"}
              </div>
              <div className="truncate text-[13px] text-rail-ink-2">{demo ? "Demo mode · amounts hidden" : session.user.email}</div>
            </div>
            <ChevronDown className="size-5 shrink-0 text-rail-ink-2 transition-transform group-data-[state=open]:rotate-180" />
          </>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        sideOffset={6}
        className="w-72 rounded-2xl p-2 text-[14px] shadow-xl"
      >
        <DropdownMenuItem asChild className="rounded-xl px-3 py-2.5 text-[14px]">
          <Link to="/settings/team">
            <Settings className="size-[18px]" /> Settings
          </Link>
        </DropdownMenuItem>
        {budgetId && (
          <DropdownMenuItem asChild className="rounded-xl px-3 py-2.5 text-[14px]">
            <Link to="/b/$budgetId/rules" params={{ budgetId }}>
              <ListFilter className="size-[18px]" /> Rules
            </Link>
          </DropdownMenuItem>
        )}
        {budgetId && (
          <DropdownMenuItem asChild className="rounded-xl px-3 py-2.5 text-[14px]">
            <Link to="/b/$budgetId/payees" params={{ budgetId }}>
              <Users className="size-[18px]" /> Payees
            </Link>
          </DropdownMenuItem>
        )}
        {budgetId && (
          <DropdownMenuItem asChild className="rounded-xl px-3 py-2.5 text-[14px]">
            <Link to="/b/$budgetId/bank-sync" params={{ budgetId }}>
              <Landmark className="size-[18px]" /> Bank Sync
            </Link>
          </DropdownMenuItem>
        )}
        <PermissionGate resource="developerTools" action="view">
          <DropdownMenuItem asChild className="rounded-xl px-3 py-2.5 text-[14px]">
            <Link to="/developers/mcp">
              <Code className="size-[18px]" /> Developers
            </Link>
          </DropdownMenuItem>
        </PermissionGate>
        {budgets.length > 1 && (
          <>
            <DropdownMenuSeparator className="my-2" />
            <DropdownMenuLabel className="px-3 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Household budgets
            </DropdownMenuLabel>
            {budgets.map((b) => (
              <DropdownMenuItem key={b.id} asChild className="rounded-xl px-3 py-2.5 text-[14px]">
                <Link to="/b/$budgetId/overview" params={{ budgetId: b.id }}>
                  <span className="flex-1">
                    {b.name}
                    {!b.isMine && <span className="text-muted-foreground"> · {b.owner.name}</span>}
                  </span>
                  {b.id === current?.id && <Check className="size-4 text-brand" />}
                </Link>
              </DropdownMenuItem>
            ))}
          </>
        )}
        <DropdownMenuSeparator className="my-2" />
        <DropdownMenuItem onClick={toggleTheme} className="rounded-xl px-3 py-2.5 text-[14px]">
          {theme === "dark" ? <Sun className="size-[18px]" /> : <Moon className="size-[18px]" />}
          {theme === "dark" ? "Light mode" : "Dark mode"}
        </DropdownMenuItem>
        <DropdownMenuItem
          role="menuitemcheckbox"
          aria-checked={demo}
          onSelect={() => setDemoMode(!demo)}
          className="rounded-xl px-3 py-2.5 text-[14px]"
        >
          {demo ? <EyeOff className="size-[18px]" /> : <Eye className="size-[18px]" />}
          <span className="flex-1">
            Demo mode <span className="text-xs text-muted-foreground">Hide dollar amounts</span>
          </span>
          {demo && <Check className="size-4 text-brand" />}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={signOut} className="rounded-xl px-3 py-2.5 text-[14px]">
          <LogOut className="size-[18px]" /> Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
