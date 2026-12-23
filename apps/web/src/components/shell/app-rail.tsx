import { Link, useLocation, useMatch } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ChartCandlestick,
  ChartLine,
  ChevronDown,
  CircleUser,
  Code,
  Gauge,
  Landmark,
  ListFilter,
  PanelLeftClose,
  PanelLeftOpen,
  PiggyBank,
  Plus,
  RefreshCw,
  Users,
  UsersRound,
  Wallet,
} from "lucide-react";
import { PermissionGate } from "@/components/permission-gate";
import { listAccountsAction } from "@/entities/budget/actions";
import { AddAccountDialog } from "@/components/budget/add-account-dialog";
import { useMoney } from "@/components/budget/demo-mode";
import { cn } from "@/lib/utils";
import { BudgetMenu } from "./budget-menu";

type Account = Awaited<ReturnType<typeof listAccountsAction>>[number];

const SECTIONS: Array<{ key: string; label: string; match: (a: Account) => boolean }> = [
  { key: "cash", label: "Cash", match: (a) => a.onBudget && !["CREDIT_CARD", "LINE_OF_CREDIT"].includes(a.type) },
  { key: "credit", label: "Credit", match: (a) => a.onBudget && ["CREDIT_CARD", "LINE_OF_CREDIT"].includes(a.type) },
  {
    key: "loans",
    label: "Loans",
    match: (a) =>
      !a.onBudget &&
      ["MORTGAGE", "AUTO_LOAN", "STUDENT_LOAN", "PERSONAL_LOAN", "OTHER_LOAN", "OTHER_LIABILITY"].includes(a.type),
  },
  { key: "investments", label: "Investments", match: (a) => !a.onBudget && a.type === "INVESTMENT" },
  { key: "property", label: "Property", match: (a) => !a.onBudget && a.type === "OTHER_ASSET" },
];

const COLLAPSED_KEY = "pine.rail.collapsed";

export function AppRail({
  budgetId: routeBudgetId,
  fallbackBudgetId,
  drawer,
}: {
  budgetId?: string;
  fallbackBudgetId?: string;
  /** Rendered inside the mobile drawer: full width, never collapsed. */
  drawer?: boolean;
}) {
  // Pages outside a budget (Settings, Developers) show the nav for the budget last opened.
  const budgetId = routeBudgetId ?? fallbackBudgetId;
  // Accounts come from the /b/$budgetId layout loader (refreshed by router.invalidate()).
  const budgetMatch = useMatch({ from: "/_authed/b/$budgetId", shouldThrow: false });
  const accounts: Account[] = budgetMatch?.loaderData?.accounts ?? [];
  // Settings-type pages (household, developers, and a budget's rules/payees/bank sync) swap the
  // budget nav and account list for the settings nav.
  const pathname = useLocation({ select: (l) => l.pathname });
  const settingsMode = !budgetMatch || /^\/b\/[^/]+\/(rules|payees|bank-sync)(\/|$)/.test(pathname);
  const [adding, setAdding] = useState(false);
  const [closedOpen, setClosedOpen] = useState(false);
  const [collapsedPref, setCollapsed] = useState(false);
  const collapsed = !drawer && collapsedPref;

  // Read after mount so server and client render the same markup.
  useEffect(() => {
    setCollapsed(localStorage.getItem(COLLAPSED_KEY) === "1");
  }, []);
  const toggleCollapsed = () => {
    const next = !collapsedPref;
    setCollapsed(next);
    localStorage.setItem(COLLAPSED_KEY, next ? "1" : "0");
  };

  const open = accounts.filter((a) => !a.closed);
  const closed = accounts.filter((a) => a.closed);
  // Shadows on the account list's edges when there's more to scroll that way.
  const listRef = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ top: false, bottom: false });
  const measure = useCallback(() => {
    const el = listRef.current;
    if (!el) return;
    const top = el.scrollTop > 0;
    const bottom = el.scrollTop + el.clientHeight < el.scrollHeight - 1;
    setEdges((e) => (e.top === top && e.bottom === bottom ? e : { top, bottom }));
  }, []);
  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    for (const child of el.children) ro.observe(child);
    return () => ro.disconnect();
  }, [measure, accounts.length, collapsed, closedOpen]);
  const netWorth = open.reduce((s, a) => s + a.balance, 0);
  const lastSync = accounts.map((a) => a.bankLink?.lastSyncedAt).filter(Boolean).sort().at(-1) ?? null;

  return (
    <aside
      className={cn(
        "shrink-0 flex-col bg-rail text-rail-ink",
        drawer ? "flex h-full w-full" : cn("hidden md:flex", collapsed ? "w-[76px]" : "w-[288px]"),
      )}
    >
      <div className="p-3">
        <BudgetMenu budgetId={budgetId} compact={collapsed} />
      </div>

      {budgetId && settingsMode && (
        <nav className="flex min-h-0 flex-1 flex-col overflow-y-auto px-3">
          <Link
            to="/b/$budgetId/overview"
            params={{ budgetId }}
            title={collapsed ? "Back to budget" : undefined}
            className={cn(
              "mb-3 flex items-center gap-3 rounded-panel px-3 py-2 text-[14px] font-medium text-rail-ink-2 transition-colors hover:bg-rail-2 hover:text-rail-ink",
              collapsed && "justify-center px-0",
            )}
          >
            <ArrowLeft className="size-5" />
            {!collapsed && "Back to budget"}
          </Link>
          <SettingsNav budgetId={budgetId} compact={collapsed} />
        </nav>
      )}

      {budgetId && !settingsMode && (
        <nav className="space-y-0.5 px-3">
          <NavLink to="/b/$budgetId/overview" budgetId={budgetId} compact={collapsed} icon={<Gauge className="size-5" />}>
            Overview
          </NavLink>
          <NavLink to="/b/$budgetId" budgetId={budgetId} exact compact={collapsed} icon={<Wallet className="size-5" />}>
            Plan
          </NavLink>
          <NavLink
            to="/b/$budgetId/accounts"
            budgetId={budgetId}
            exact
            compact={collapsed}
            icon={<Landmark className="size-5" />}
          >
            All Accounts
          </NavLink>
          <NavLink to="/b/$budgetId/investments" budgetId={budgetId} compact={collapsed} icon={<ChartCandlestick className="size-5" />}>
            Investments
          </NavLink>
          <NavLink to="/b/$budgetId/reports" budgetId={budgetId} compact={collapsed} icon={<ChartLine className="size-5" />}>
            Reports
          </NavLink>
        </nav>
      )}

      {!settingsMode && <div className={cn("mx-5 mt-4 border-t border-rail-line", collapsed && "mx-4")} />}

      <div className={cn("relative flex min-h-0 flex-1 flex-col", (collapsed || settingsMode) && "hidden")}>
        <div
          aria-hidden
          className={cn(
            "pointer-events-none absolute inset-x-4 top-0 z-10 h-3 bg-gradient-to-b from-black/[0.06] to-transparent transition-opacity [mask-image:linear-gradient(to_right,transparent,black_20%,black_80%,transparent)] dark:from-black/40",
            edges.top ? "opacity-100" : "opacity-0",
          )}
        />
        <div
          aria-hidden
          className={cn(
            "pointer-events-none absolute inset-x-4 bottom-0 z-10 h-3 bg-gradient-to-t from-black/[0.06] to-transparent transition-opacity [mask-image:linear-gradient(to_right,transparent,black_20%,black_80%,transparent)] dark:from-black/40",
            edges.bottom ? "opacity-100" : "opacity-0",
          )}
        />
        <div ref={listRef} onScroll={measure} className="min-h-0 flex-1 overflow-y-auto px-3 pb-4 pt-3">
          {budgetId && budgetMatch && (
            <div className="mb-1 flex items-center gap-2 px-2 py-1">
              <span className="text-[12px] font-semibold uppercase tracking-[0.08em] text-rail-ink-2">Accounts</span>
              <Balance value={netWorth} className="ml-auto text-[12px]" />
              <button
                onClick={() => setAdding(true)}
                title="Add account"
                aria-label="Add account"
                className="-mr-1 flex size-6 items-center justify-center rounded-full text-rail-ink-2 transition-colors hover:bg-rail-2 hover:text-rail-ink"
              >
                <Plus className="size-4" />
              </button>
            </div>
          )}
          {budgetId &&
            SECTIONS.map((s) => {
              const items = open.filter(s.match);
              if (items.length === 0) return null;
              return <AccountSection key={s.key} label={s.label} items={items} budgetId={budgetId} />;
            })}

          {budgetId && closed.length > 0 && (
            <div className="mt-1">
              <button
                onClick={() => setClosedOpen(!closedOpen)}
                className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-[13px] font-semibold text-rail-ink-2 hover:bg-rail-2 hover:text-rail-ink"
              >
                <ChevronDown className={cn("size-4 transition-transform", !closedOpen && "-rotate-90")} />
                Closed
                <span className="ml-auto text-[12px] font-normal">{closed.length}</span>
              </button>
              {closedOpen &&
                closed.map((a) => <AccountLink key={a.id} account={a} budgetId={budgetId} />)}
            </div>
          )}
        </div>
      </div>

      {collapsed && !settingsMode && <div className="flex-1" />}
      {!budgetId && <div className="flex-1" />}

      <div className={cn("flex items-center gap-2 border-t border-rail-line px-3 py-2.5", collapsed && "flex-col")}>
        {budgetId && (
          <>
            {settingsMode ? null : collapsed ? (
              <button
                onClick={() => setAdding(true)}
                title="Add account"
                aria-label="Add account"
                className="flex items-center justify-center rounded-full px-2.5 py-2.5 text-rail-ink-2 transition-colors hover:bg-rail-2 hover:text-rail-ink"
              >
                <Plus className="size-5" />
              </button>
            ) : (
              <Link
                to="/b/$budgetId/bank-sync"
                params={{ budgetId }}
                className="flex min-w-0 flex-1 items-center gap-2 rounded-full px-3 py-2 text-[13px] text-rail-ink-2 transition-colors hover:bg-rail-2 hover:text-rail-ink"
              >
                <RefreshCw className="size-4 shrink-0" />
                <span className="truncate">{lastSync ? `Synced ${ago(lastSync)}` : "Set up bank sync"}</span>
              </Link>
            )}
            <AddAccountDialog budgetId={budgetId} open={adding} onOpenChange={setAdding} />
          </>
        )}
        {!drawer && <button
          onClick={toggleCollapsed}
          title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          className={cn(
            "flex items-center justify-center rounded-full px-2.5 py-2.5 text-rail-ink-2 transition-colors hover:bg-rail-2 hover:text-rail-ink",
            !budgetId && !collapsed && "ml-auto",
            budgetId && !collapsed && "ml-auto",
          )}
        >
          {collapsed ? <PanelLeftOpen className="size-5" /> : <PanelLeftClose className="size-5" />}
        </button>}
      </div>
      {!budgetId && !collapsed && (
        <div className="mt-auto p-4 text-sm text-rail-ink-2">
          <PiggyBank className="mb-2 size-5" />
          Pick a budget from the menu above.
        </div>
      )}
    </aside>
  );
}

const SUB_LINK =
  "flex items-center gap-3 rounded-panel px-3 py-2 text-[14px] font-medium text-rail-ink-2 transition-colors hover:bg-rail-2 hover:text-rail-ink [&>svg]:size-5";
const SUB_ACTIVE = { className: "!bg-surface !text-rail-ink shadow-card" };

function SectionLabel({ compact, children }: { compact?: boolean; children: React.ReactNode }) {
  if (compact) return <div className="mx-2 my-2 border-t border-rail-line" />;
  return <div className="px-3 pb-1 text-[12px] font-semibold uppercase tracking-[0.08em] text-rail-ink-2">{children}</div>;
}

/** Replaces the budget nav and account list on Settings, Developers, Rules, Payees and Bank Sync. */
function SettingsNav({ budgetId, compact }: { budgetId: string; compact?: boolean }) {
  const cls = cn(SUB_LINK, compact && "justify-center px-0");
  const tip = (label: string) => (compact ? label : undefined);
  const text = (label: string) => !compact && label;
  return (
    <div className="space-y-4">
      <div className="space-y-0.5">
        <SectionLabel compact={compact}>Budget</SectionLabel>
        <Link to="/b/$budgetId/rules" params={{ budgetId }} title={tip("Rules")} className={cls} activeProps={SUB_ACTIVE}>
          <ListFilter /> {text("Rules")}
        </Link>
        <Link to="/b/$budgetId/payees" params={{ budgetId }} title={tip("Payees")} className={cls} activeProps={SUB_ACTIVE}>
          <Users /> {text("Payees")}
        </Link>
        <Link to="/b/$budgetId/bank-sync" params={{ budgetId }} title={tip("Bank Sync")} className={cls} activeProps={SUB_ACTIVE}>
          <RefreshCw /> {text("Bank Sync")}
        </Link>
      </div>
      <div className="space-y-0.5">
        <SectionLabel compact={compact}>Household</SectionLabel>
        <Link to="/settings/team" title={tip("Members")} className={cls} activeProps={SUB_ACTIVE}>
          <UsersRound /> {text("Members")}
        </Link>
        <Link to="/settings/budgets" title={tip("Budgets")} className={cls} activeProps={SUB_ACTIVE}>
          <Wallet /> {text("Budgets")}
        </Link>
        <Link to="/settings/account" title={tip("Account")} className={cls} activeProps={SUB_ACTIVE}>
          <CircleUser /> {text("Account")}
        </Link>
        <PermissionGate resource="developerTools" action="view">
          <Link to="/developers" title={tip("Developers")} className={cls} activeProps={SUB_ACTIVE}>
            <Code /> {text("Developers")}
          </Link>
        </PermissionGate>
      </div>
    </div>
  );
}

function NavLink({
  to,
  budgetId,
  exact,
  compact,
  icon,
  children,
}: {
  to: "/b/$budgetId" | "/b/$budgetId/accounts" | "/b/$budgetId/reports" | "/b/$budgetId/overview" | "/b/$budgetId/investments";
  budgetId: string;
  exact?: boolean;
  compact?: boolean;
  icon: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <Link
      to={to}
      params={{ budgetId }}
      activeOptions={{ exact, includeSearch: false }}
      title={compact && typeof children === "string" ? children : undefined}
      className={cn(
        "flex items-center gap-3 rounded-panel px-3 py-2 text-[14px] font-medium text-rail-ink-2 transition-colors hover:bg-rail-2 hover:text-rail-ink",
        compact && "justify-center px-0",
      )}
      activeProps={{ className: "!bg-surface !text-rail-ink shadow-card" }}
    >
      {icon}
      {!compact && children}
    </Link>
  );
}

function AccountSection({ label, items, budgetId }: { label: string; items: Account[]; budgetId: string }) {
  const [open, setOpen] = useState(true);
  const total = items.reduce((s, a) => s + a.balance, 0);
  return (
    <div className="mb-1">
      <button
        onClick={() => setOpen(!open)}
        className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-rail-2"
      >
        <ChevronDown className={cn("size-4 text-rail-ink-2 transition-transform", !open && "-rotate-90")} />
        <span className="text-[13px] font-semibold text-rail-ink">{label}</span>
        <Balance value={total} className="ml-auto text-[13px]" />
      </button>
      {open && items.map((a) => <AccountLink key={a.id} account={a} budgetId={budgetId} />)}
    </div>
  );
}

function AccountLink({ account, budgetId }: { account: Account; budgetId: string }) {
  return (
    <Link
      to="/b/$budgetId/accounts/$accountId"
      params={{ budgetId, accountId: account.id }}
      className="relative flex items-center gap-2 rounded-lg py-1.5 pl-8 pr-2 text-[14px] text-rail-ink/85 transition-colors hover:bg-rail-2"
      activeProps={{ className: "!bg-surface !text-rail-ink shadow-card" }}
    >
      <span className="min-w-0 flex-1 truncate">{account.name}</span>
      {account.unapproved > 0 && (
        <span
          title={`${account.unapproved} to approve`}
          className="absolute left-3.5 top-1/2 size-1.5 -translate-y-1/2 rounded-full bg-brand"
        >
          <span className="sr-only">{account.unapproved} to approve</span>
        </span>
      )}
      <Balance value={account.balance} className="text-[13px]" />
    </Link>
  );
}

function Balance({ value, className }: { value: number; className?: string }) {
  const money = useMoney();
  return (
    <span
      className={cn(
        "shrink-0 tabular-nums",
        // Negative balances get a red chip. The negative right margin cancels the padding so
        // the digits stay aligned with positive balances above and below.
        value < 0 ? "-mr-1.5 rounded-full bg-rail-neg px-1.5 font-semibold text-rail-neg-ink" : "text-rail-ink-2",
        className,
      )}
    >
      {money(value)}
    </span>
  );
}

function ago(iso: string) {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h} h ago` : `${Math.round(h / 24)} days ago`;
}
