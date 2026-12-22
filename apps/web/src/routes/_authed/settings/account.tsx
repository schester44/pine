import { createFileRoute, getRouteApi, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";
import { KeyRound, Mail } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DataPanel, DataPanelBody, DataPanelHeader } from "@/components/ui/card";
import { authClient } from "@/lib/auth-client";
import { changeEmailAction } from "@/entities/settings/account/actions";
import { title } from "@/lib/meta";

const authedRoute = getRouteApi("/_authed");

export const Route = createFileRoute("/_authed/settings/account")({
  component: AccountPage,
  head: () => ({ meta: [{ title: title("Account") }] }),
});

const MIN_PASSWORD = 8;

function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function AccountPage() {
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <EmailPanel />
      <PasswordPanel />
    </div>
  );
}

function EmailPanel() {
  const { session } = authedRoute.useRouteContext();
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await changeEmailAction({ data: { newEmail: email, currentPassword: password } });
      toast.success(`Email changed to ${res.email}`);
      setEmail("");
      setPassword("");
      await router.invalidate();
    } catch (error) {
      toast.error(errorText(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <DataPanel>
      <DataPanelHeader title="Email" icon={<Mail />} />
      <DataPanelBody>
        <form onSubmit={submit} className="grid gap-3">
          <p className="text-[13px] text-ink-3">
            You sign in as <span className="font-semibold text-ink-2">{session.user.email}</span>.
          </p>
          <div className="grid gap-1.5">
            <Label htmlFor="new-email">New email</Label>
            <Input id="new-email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="email-password">Current password</Label>
            <Input
              id="email-password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </div>
          <div>
            <Button type="submit" className="rounded-full" disabled={busy || !email || !password}>
              {busy ? "Saving…" : "Change email"}
            </Button>
          </div>
        </form>
      </DataPanelBody>
    </DataPanel>
  );
}

function PasswordPanel() {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [repeat, setRepeat] = useState("");
  const [signOutOthers, setSignOutOthers] = useState(true);
  const [busy, setBusy] = useState(false);

  const tooShort = next.length > 0 && next.length < MIN_PASSWORD;
  const mismatch = repeat.length > 0 && next !== repeat;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (tooShort || next !== repeat) return;
    setBusy(true);
    try {
      const { error } = await authClient.changePassword({
        currentPassword: current,
        newPassword: next,
        revokeOtherSessions: signOutOthers,
      });
      if (error) throw new Error(error.message ?? "Couldn't change the password");
      toast.success(signOutOthers ? "Password changed. Other devices are signed out." : "Password changed");
      setCurrent("");
      setNext("");
      setRepeat("");
    } catch (error) {
      toast.error(errorText(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <DataPanel>
      <DataPanelHeader title="Password" icon={<KeyRound />} />
      <DataPanelBody>
        <form onSubmit={submit} className="grid gap-3">
          <div className="grid gap-1.5">
            <Label htmlFor="current-password">Current password</Label>
            <Input
              id="current-password"
              type="password"
              autoComplete="current-password"
              value={current}
              onChange={(e) => setCurrent(e.target.value)}
              required
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="new-password">New password</Label>
            <Input
              id="new-password"
              type="password"
              autoComplete="new-password"
              value={next}
              onChange={(e) => setNext(e.target.value)}
              aria-invalid={tooShort || undefined}
              required
            />
            {tooShort && <p className="text-[12px] text-neg">At least {MIN_PASSWORD} characters.</p>}
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="repeat-password">Repeat new password</Label>
            <Input
              id="repeat-password"
              type="password"
              autoComplete="new-password"
              value={repeat}
              onChange={(e) => setRepeat(e.target.value)}
              aria-invalid={mismatch || undefined}
              required
            />
            {mismatch && <p className="text-[12px] text-neg">Passwords don't match.</p>}
          </div>
          <label className="flex items-center gap-2 text-[13px] text-ink-2">
            <input type="checkbox" checked={signOutOthers} onChange={(e) => setSignOutOthers(e.target.checked)} />
            Sign out other devices
          </label>
          <div>
            <Button
              type="submit"
              className="rounded-full"
              disabled={busy || !current || !next || tooShort || next !== repeat}
            >
              {busy ? "Saving…" : "Change password"}
            </Button>
          </div>
        </form>
      </DataPanelBody>
    </DataPanel>
  );
}
