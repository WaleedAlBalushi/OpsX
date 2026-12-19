import { useState, type FormEvent, type ReactNode } from "react";
import { Moon, Sun } from "lucide-react";
import { api } from "../../api";
import { useAuth, useTheme } from "../../auth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { StatusBadge, type Tone } from "../status";

// Sign-in screens (V3): first admin, sign in, change password. Owner APIs: /api/auth/setup, /api/auth/login,
// /api/auth/password. Nothing here is remembered in the browser; the session is an HTTP-only cookie set by the API.

const ROLES: Array<[string, string, Tone]> = [
  ["Engineer", "Investigate, acknowledge, run read-only playbooks, request changes", "info"],
  ["SOC lead", "Everything an engineer can do, plus approve or reject changes", "warn"],
  ["Admin", "Users, roles, connections and settings", "bad"],
  ["Viewer", "Read only: dashboards and reports", "unk"],
];

function AuthLayout({ children }: { children: ReactNode }) {
  const [theme, toggle] = useTheme();
  return (
    <div className="v3 grid min-h-svh bg-background text-foreground lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      <section className="hidden flex-col justify-between gap-10 border-r bg-muted/30 p-10 lg:flex">
        <div className="flex items-center gap-2.5">
          <span className="flex size-8 items-center justify-center rounded-lg bg-primary font-heading text-sm font-semibold text-primary-foreground">Ox</span>
          <span className="font-heading text-base font-medium">OpsX</span>
        </div>
        <div className="space-y-3">
          <h1 className="font-heading text-2xl leading-snug font-medium text-balance">For every customer and every service: are we delivering what we promised, and what proves it?</h1>
          <p className="text-sm text-muted-foreground">SOC Engineering operational assurance. Every action is signed with your name and written to the audit log.</p>
        </div>
        <ul className="grid grid-cols-2 gap-3">
          {ROLES.map(([role, what, tone]) => (
            <li key={role} className="space-y-1.5 rounded-xl border bg-card p-3">
              <StatusBadge tone={tone} label={role} />
              <p className="text-xs text-muted-foreground">{what}</p>
            </li>
          ))}
        </ul>
      </section>
      <main className="relative flex items-center justify-center px-4 py-16">
        <Button type="button" variant="outline" size="sm" className="absolute top-4 right-4" onClick={toggle}>
          {theme === "light" ? <Moon /> : <Sun />}
          {theme === "light" ? "Dark mode" : "Light mode"}
        </Button>
        <div className="w-full max-w-sm space-y-6">
          <div className="flex items-center gap-2.5 lg:hidden">
            <span className="flex size-8 items-center justify-center rounded-lg bg-primary font-heading text-sm font-semibold text-primary-foreground">Ox</span>
            <span className="font-heading text-base font-medium">OpsX</span>
          </div>
          {children}
        </div>
      </main>
    </div>
  );
}

function Heading({ title, sub, icon }: { title: string; sub?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="space-y-1">
      <h2 className="flex items-center gap-2 font-heading text-2xl font-medium">{icon}{title}</h2>
      {sub && <p className="text-sm text-muted-foreground">{sub}</p>}
    </div>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="grid gap-1.5 text-sm">
      <span className="font-medium">{label} {hint && <span className="font-normal text-muted-foreground">· {hint}</span>}</span>
      {children}
    </label>
  );
}

/** A form's error: the API's own message (wrong password, locked account, bad code), never a stack or a guess. */
function FormError({ error }: { error: unknown }) {
  if (!error) return null;
  const text = error instanceof Error ? error.message : "Unexpected error. Try again.";
  return (
    <p role="alert" className="v3-fade rounded-lg border border-status-bad/30 bg-status-bad/8 px-3 py-2 text-sm">
      {text}
    </p>
  );
}

function useSubmit(action: () => Promise<void>) {
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  return { error, busy, onSubmit };
}

export const USERNAME_HINT = "3–32 letters, digits, dot, dash or underscore";
// Same rule as the API (usernames are stored in lower case).
export const USERNAME_PATTERN = "[A-Za-z0-9][A-Za-z0-9._\\-]{2,31}";

/** The one-time token in the link printed by opsxctl (after the "#", so it never reaches a server log). */
const linkToken = () => new URLSearchParams(window.location.hash.slice(1)).get("token") ?? "";

export function SetupScreen() {
  const { refresh, linkNeeded } = useAuth();
  const [f, setF] = useState({ name: "", username: "", password: "", confirm: "" });
  const [setupToken] = useState(linkToken);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const { error, busy, onSubmit } = useSubmit(async () => {
    if (f.password !== f.confirm) throw new Error("Passwords do not match.");
    await api.post("/auth/setup", { setupToken: setupToken || undefined, name: f.name, username: f.username, password: f.password });
    await refresh();
  });
  if (linkNeeded && !setupToken)
    return (
      <AuthLayout>
        <Heading title="Open the setup link" sub="OpsX is reachable from the network, so the first admin can only be created by someone with access to the server." />
        <ol className="list-decimal space-y-1 pl-5 text-sm">
          <li>On the OpsX server, run <code className="font-mono">cli/opsxctl setup-link</code>.</li>
          <li>Open the path it prints at this address. There is nothing to type in.</li>
        </ol>
        <p className="text-xs text-muted-foreground">Opening OpsX through localhost (on the server, or an SSH or SSM tunnel) needs no link.</p>
      </AuthLayout>
    );
  return (
    <AuthLayout>
      <form className="space-y-4" onSubmit={onSubmit}>
        <Heading title="Create the first admin" sub="This page closes for good once the admin exists." />
        <Field label="Full name"><Input value={f.name} onChange={set("name")} autoComplete="name" maxLength={120} autoFocus required /></Field>
        <Field label="Username"><Input value={f.username} onChange={set("username")} autoComplete="username" autoCapitalize="none" spellCheck={false} pattern={USERNAME_PATTERN} title={USERNAME_HINT} required /></Field>
        <Field label="Password" hint="at least 12 characters"><Input type="password" value={f.password} onChange={set("password")} autoComplete="new-password" minLength={12} required /></Field>
        <Field label="Confirm password"><Input type="password" value={f.confirm} onChange={set("confirm")} autoComplete="new-password" required /></Field>
        <FormError error={error} />
        <Button type="submit" className="w-full" disabled={busy}>{busy ? "Creating…" : "Create admin"}</Button>
      </form>
    </AuthLayout>
  );
}

export function LoginScreen() {
  const { refresh } = useAuth();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const { error, busy, onSubmit } = useSubmit(async () => {
    await api.post("/auth/login", { username, password });
    await refresh();
  });
  return (
    <AuthLayout>
      <form className="space-y-4" onSubmit={onSubmit}>
        <Heading title="Sign in" sub="Use your OpsX account" />
        <Field label="Username"><Input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" autoCapitalize="none" spellCheck={false} autoFocus required /></Field>
        <Field label="Password"><Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required /></Field>
        <FormError error={error} />
        <Button type="submit" className="w-full" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</Button>
        <p className="text-xs text-muted-foreground">5 failed attempts lock the account for 15 minutes. Accounts are created by an admin.</p>
      </form>
    </AuthLayout>
  );
}

export function ChangePasswordFields({ onDone, className }: { onDone: () => Promise<void>; className?: string }) {
  const [f, setF] = useState({ current: "", next: "", confirm: "" });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const { error, busy, onSubmit } = useSubmit(async () => {
    if (f.next !== f.confirm) throw new Error("New passwords do not match.");
    await api.post("/auth/password", { current: f.current, next: f.next });
    setF({ current: "", next: "", confirm: "" });
    await onDone();
  });
  return (
    <form className={cn("max-w-sm space-y-4", className)} onSubmit={onSubmit}>
      <Field label="Current password"><Input type="password" value={f.current} onChange={set("current")} autoComplete="current-password" required /></Field>
      <Field label="New password" hint="at least 12 characters"><Input type="password" value={f.next} onChange={set("next")} autoComplete="new-password" minLength={12} required /></Field>
      <Field label="Confirm new password"><Input type="password" value={f.confirm} onChange={set("confirm")} autoComplete="new-password" required /></Field>
      <FormError error={error} />
      <Button type="submit" disabled={busy}>{busy ? "Changing…" : "Change password"}</Button>
    </form>
  );
}

export function ChangePasswordScreen({ forced }: { forced?: boolean }) {
  const { refresh } = useAuth();
  return (
    <AuthLayout>
      <Heading title="Choose a new password" sub={forced ? "Your account has a temporary password. Choose your own to continue." : undefined} />
      <ChangePasswordFields onDone={refresh} className="max-w-none" />
    </AuthLayout>
  );
}
