import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Moon, ShieldCheck, Sun } from "lucide-react";
import { api } from "../../api";
import { useAuth, useTheme } from "../../auth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { StatusBadge, type Tone } from "../status";

// Sign-in screens (V3): first admin, sign in, MFA code, MFA set-up, change password. Owner APIs: /api/auth/setup,
// /api/auth/login, /api/auth/mfa/verify, /api/auth/mfa/enroll/start|confirm, /api/auth/password. Nothing here is
// remembered in the browser; the session is an HTTP-only cookie set by the API.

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

export function SetupScreen() {
  const { refresh } = useAuth();
  const [f, setF] = useState({ setupToken: "", name: "", email: "", password: "", confirm: "" });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const { error, busy, onSubmit } = useSubmit(async () => {
    if (f.password !== f.confirm) throw new Error("Passwords do not match.");
    await api.post("/auth/setup", { setupToken: f.setupToken.trim(), name: f.name, email: f.email, password: f.password });
    await refresh();
  });
  return (
    <AuthLayout>
      <form className="space-y-4" onSubmit={onSubmit}>
        <Heading title="Create the first admin" sub={<>Use the setup token printed by <code className="font-mono">opsxctl init</code>. It works once.</>} />
        <Field label="Setup token"><Input value={f.setupToken} onChange={set("setupToken")} autoComplete="off" spellCheck={false} required /></Field>
        <Field label="Full name"><Input value={f.name} onChange={set("name")} autoComplete="name" required /></Field>
        <Field label="Email"><Input type="email" value={f.email} onChange={set("email")} autoComplete="username" required /></Field>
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
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const { error, busy, onSubmit } = useSubmit(async () => {
    await api.post("/auth/login", { email, password });
    await refresh();
  });
  return (
    <AuthLayout>
      <form className="space-y-4" onSubmit={onSubmit}>
        <Heading title="Sign in" sub="Use your OpsX account" />
        <Field label="Email"><Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" autoFocus required /></Field>
        <Field label="Password"><Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required /></Field>
        <FormError error={error} />
        <Button type="submit" className="w-full" disabled={busy}>{busy ? "Signing in…" : "Continue"}</Button>
        <div className="flex items-center gap-3 text-xs text-muted-foreground" aria-hidden><span className="h-px flex-1 bg-border" />or<span className="h-px flex-1 bg-border" /></div>
        <Button type="button" variant="outline" className="w-full border-dashed" disabled>Company single sign-on · later phase</Button>
        <p className="text-xs text-muted-foreground">5 failed attempts lock the account for 15 minutes. Sessions end after 8 hours. Accounts are created by an admin; there is no self sign-up. MFA is required for everyone.</p>
      </form>
    </AuthLayout>
  );
}

function CodeForm({ onCode, label = "Verify" }: { onCode: (code: string) => Promise<void>; label?: string }) {
  const [code, setCode] = useState("");
  const { error, busy, onSubmit } = useSubmit(() => onCode(code.replace(/\s/g, "")));
  return (
    <form className="space-y-4" onSubmit={onSubmit}>
      <Field label="6-digit code">
        <Input
          value={code}
          onChange={(e) => setCode(e.target.value)}
          inputMode="numeric"
          autoComplete="one-time-code"
          autoFocus
          maxLength={7}
          className="h-11 text-center font-mono text-lg tracking-[0.3em]"
          required
        />
      </Field>
      <FormError error={error} />
      <Button type="submit" className="w-full" disabled={busy}>{busy ? "Checking…" : label}</Button>
    </form>
  );
}

export function MfaScreen() {
  const { refresh, logout } = useAuth();
  return (
    <AuthLayout>
      <Heading title="Confirm it's you" sub="Enter the code from your authenticator app." />
      <CodeForm
        onCode={async (code) => {
          await api.post("/auth/mfa/verify", { code });
          await refresh();
        }}
      />
      <Button type="button" variant="ghost" size="sm" onClick={() => logout()}>Use another account</Button>
    </AuthLayout>
  );
}

export function EnrollScreen() {
  const { refresh } = useAuth();
  const [setup, setSetup] = useState<{ secret: string; otpauth: string } | null>(null);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => {
    api.post<{ secret: string; otpauth: string }>("/auth/mfa/enroll/start").then(setSetup).catch(setError);
  }, []);
  return (
    <AuthLayout>
      <Heading title="Set up MFA" icon={<ShieldCheck className="size-6 text-primary" />} />
      <ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
        <li>Open Google Authenticator, Microsoft Authenticator or similar.</li>
        <li>Add an account, choose "enter a setup key", and type the key below.</li>
        <li>Enter the 6-digit code it shows.</li>
      </ol>
      <FormError error={error} />
      {!setup && !error && <p className="text-sm text-muted-foreground">Preparing your key…</p>}
      {setup && (
        <>
          <div aria-label="Setup key" className="rounded-lg border bg-muted/40 px-3 py-3 text-center font-mono text-base tracking-wider break-all select-all">
            {setup.secret.match(/.{1,4}/g)?.join(" ")}
          </div>
          <a className="block text-sm text-primary hover:underline" href={setup.otpauth}>Open in an authenticator app on this device</a>
          <CodeForm
            label="Turn on MFA"
            onCode={async (code) => {
              await api.post("/auth/mfa/enroll/confirm", { code });
              await refresh();
            }}
          />
        </>
      )}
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
