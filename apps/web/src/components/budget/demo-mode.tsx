import { createContext, use, useSyncExternalStore, type ComponentProps, type ReactNode } from "react";
import { DEMO_MODE_STORAGE_KEY, readDemoModeCookie, writeDemoModeCookie } from "@/lib/demo-mode";
import { money } from "@/lib/money";
import { cn } from "@/lib/utils";

const ServerDemoMode = createContext(false);
const CHANGE_EVENT = "pine:demo-mode-changed";
const MASK = "$•••.••";
let fallback = false;

function subscribe(notify: () => void) {
  window.addEventListener(CHANGE_EVENT, notify);
  window.addEventListener("storage", notify);
  return () => {
    window.removeEventListener(CHANGE_EVENT, notify);
    window.removeEventListener("storage", notify);
  };
}

function getSnapshot() {
  try {
    return readDemoModeCookie() ?? (localStorage.getItem(DEMO_MODE_STORAGE_KEY) === "1");
  } catch {
    return fallback;
  }
}

export function DemoModeProvider({ enabled, children }: { enabled: boolean; children: ReactNode }) {
  return <ServerDemoMode.Provider value={enabled}>{children}</ServerDemoMode.Provider>;
}

export function useDemoMode() {
  const serverPreference = use(ServerDemoMode);
  return useSyncExternalStore(subscribe, getSnapshot, () => serverPreference);
}

export function setDemoMode(enabled: boolean) {
  fallback = enabled;
  try {
    writeDemoModeCookie(enabled);
  } catch {
    // Fall back to browser storage if cookies are unavailable.
  }
  try {
    // Keep other open tabs in sync via the storage event.
    localStorage.setItem(DEMO_MODE_STORAGE_KEY, enabled ? "1" : "0");
  } catch {
    // The cookie still persists the preference.
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

const maskedMoney: typeof money = () => MASK;

export function useMoney() {
  return useDemoMode() ? maskedMoney : money;
}

/** A display amount for hero numbers; styling comes from the caller's className. */
export function Amount({ cents, className }: { cents: number; className?: string }) {
  return <span className={className}>{useMoney()(cents)}</span>;
}

/** For text that already contains formatted USD (e.g. saved history labels or toasts). */
export function MoneyText({ children }: { children: string }) {
  return useDemoMode() ? children.replace(/[-−]?\$[\d,]+(?:\.\d+)?/g, () => MASK) : children;
}

/** Keep the real draft intact, but don't send it to the DOM or let it be edited blind. */
export function MoneyInput({ as: Input = "input", ...props }: ComponentProps<"input"> & {
  as?: React.ElementType<ComponentProps<"input">>;
}) {
  const demo = useDemoMode();
  return demo
    ? <Input {...props} value="•••.••" defaultValue={undefined} disabled autoFocus={false} title="Turn off Demo mode to edit amounts" />
    : <Input {...props} />;
}

export function PrefixedMoneyInput({ className, onValueChange, ...props }: Omit<ComponentProps<"input">, "onChange" | "onPaste" | "type"> & {
  onValueChange: (value: string) => void;
}) {
  return (
    <div className="relative">
      <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-2.5 flex items-center text-[14px] text-ink-3">$</span>
      <MoneyInput
        {...props}
        className={cn(className, "pl-6")}
        onChange={(e) => onValueChange(e.currentTarget.value)}
        onPaste={(e) => {
          const text = e.clipboardData.getData("text/plain").trim();
          // Only strip the prefix from a standalone USD amount, not from a formula.
          if (!/^(?:[+-]?\$|\$[+-])(?:(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?|\.\d{1,2})$/.test(text)) return;
          e.preventDefault();
          const input = e.currentTarget;
          input.setRangeText(text.replace("$", ""), input.selectionStart ?? 0, input.selectionEnd ?? input.value.length, "end");
          onValueChange(input.value);
        }}
      />
    </div>
  );
}

export function MoneyChart({ children }: { children: React.ReactNode }) {
  return useDemoMode()
    ? <div className="mt-6 rounded-xl border border-dashed border-line px-4 py-10 text-center text-sm text-ink-3">Chart hidden in Demo mode.</div>
    : children;
}
