import { Check, ShieldCheck, User } from "lucide-react";
import type { Role } from "@/lib/auth/roles";
import { cn } from "@/lib/utils";

const ROLES: Array<{ value: Role; label: string; icon: React.ReactNode; description: string }> = [
  {
    value: "member",
    label: "Member",
    icon: <User />,
    description: "Manages their own budget and can view everyone else's. No access to Developers tools.",
  },
  {
    value: "admin",
    label: "Admin",
    icon: <ShieldCheck />,
    description: "Everything a member can do, plus Developers (MCP and background jobs) and deleting the household.",
  },
];

/** Role choice with what each role can do. Used when inviting and when changing a member's role. */
export function RolePicker({ value, onChange }: { value: Role; onChange: (role: Role) => void }) {
  return (
    <div className="space-y-2">
      <div role="radiogroup" aria-label="Role" className="grid gap-2">
        {ROLES.map((r) => {
          const selected = value === r.value;
          return (
            <button
              key={r.value}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => onChange(r.value)}
              className={cn(
                "flex items-start gap-3 rounded-panel border px-3 py-2.5 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-brand/40",
                selected ? "border-brand bg-brand-soft/60" : "border-line hover:bg-surface-2",
              )}
            >
              <span
                className={cn(
                  "mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full [&>svg]:size-4",
                  selected ? "bg-brand text-brand-ink" : "bg-surface-2 text-ink-3",
                )}
              >
                {r.icon}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[14px] font-semibold">{r.label}</span>
                <span className="block text-[13px] text-ink-3">{r.description}</span>
              </span>
              {selected && <Check className="mt-1 size-4 shrink-0 text-brand-strong" />}
            </button>
          );
        })}
      </div>
      <p className="text-[12px] text-ink-3">
        Everyone can view every budget in the household. Only a budget's owner can change it.
      </p>
    </div>
  );
}
