import type { Stage } from "@opsx/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { KeyRound, ShieldHalf } from "lucide-react";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { DataState } from "@/components/opsx/data-state";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { InputOTP, InputOTPGroup, InputOTPSeparator, InputOTPSlot } from "@/components/ui/input-otp";
import { Label } from "@/components/ui/label";
import { api, fieldErrors, messageOf } from "@/lib/api";
import { useMe } from "@/lib/session";

// Sign-in flow: setup (first admin) → password → [password change] → MFA enrol or verify → product.

const NEXT: Record<Stage, string> = {
  password_change: "/auth/password",
  mfa_enroll: "/auth/mfa/enroll",
  mfa_verify: "/auth/mfa",
  full: "/",
};

function AuthCard({
  title,
  description,
  children,
  footer,
}: {
  title: string;
  description: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <div className="flex min-h-svh items-center justify-center bg-muted/40 p-4">
      <div className="w-full max-w-sm space-y-6">
        <div className="flex items-center justify-center gap-2 text-lg font-semibold">
          <span className="flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <ShieldHalf className="size-4" aria-hidden />
          </span>
          OpsX Next
        </div>
        <Card>
          <CardHeader>
            <CardTitle className="text-xl">{title}</CardTitle>
            <CardDescription>{description}</CardDescription>
          </CardHeader>
          <CardContent>{children}</CardContent>
          {footer && <CardFooter className="text-xs text-muted-foreground">{footer}</CardFooter>}
        </Card>
      </div>
    </div>
  );
}

function Field({
  id,
  label,
  error,
  ...input
}: { id: string; label: string; error?: string } & React.ComponentProps<"input">) {
  return (
    <div className="grid gap-2">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} name={id} aria-invalid={!!error} aria-describedby={error ? `${id}-error` : undefined} {...input} />
      {error && (
        <p id={`${id}-error`} className="text-sm text-status-bad">
          {error}
        </p>
      )}
    </div>
  );
}

function FormError({ error }: { error: unknown }) {
  if (!error) return null;
  return (
    <Alert variant="destructive">
      <AlertDescription>{messageOf(error)}</AlertDescription>
    </Alert>
  );
}

function useStageNavigation() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  return async (stage: Stage) => {
    await qc.invalidateQueries({ queryKey: ["me"] });
    navigate(NEXT[stage], { replace: true });
  };
}

export function LoginPage() {
  const go = useStageNavigation();
  const state = useQuery({ queryKey: ["auth-state"], queryFn: () => api.get<{ setupNeeded: boolean }>("/auth/state") });
  const login = useMutation({
    mutationFn: (b: { email: string; password: string }) => api.post<{ stage: Stage }>("/auth/login", b),
    onSuccess: (r) => go(r.stage),
  });
  if (state.data?.setupNeeded) return <Navigate to="/setup" replace />;
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    login.mutate({ email: String(f.get("email")), password: String(f.get("password")) });
  };
  return (
    <AuthCard title="Sign in" description="Use your OpsX account. A code from your authenticator app follows.">
      <form onSubmit={submit} className="grid gap-4">
        <FormError error={login.error} />
        <Field id="email" label="Email" type="email" autoComplete="username" required autoFocus />
        <Field id="password" label="Password" type="password" autoComplete="current-password" required />
        <Button type="submit" disabled={login.isPending}>
          {login.isPending ? "Signing in…" : "Sign in"}
        </Button>
      </form>
    </AuthCard>
  );
}

export function SetupPage() {
  const go = useStageNavigation();
  const state = useQuery({ queryKey: ["auth-state"], queryFn: () => api.get<{ setupNeeded: boolean }>("/auth/state") });
  const setup = useMutation({
    mutationFn: (b: Record<string, string>) => api.post<{ stage: Stage }>("/auth/setup", b),
    onSuccess: (r) => go(r.stage),
  });
  if (state.isLoading) return <DataState kind="loading" className="p-8" />;
  // Without the setup state the form can't work: say so instead of showing a form that fails on submit.
  if (state.error)
    return (
      <AuthCard title="Set up OpsX Next" description="OpsX can't tell whether setup is still needed.">
        <DataState
          kind="error"
          title="The OpsX API isn't answering"
          error={state.error}
          onRetry={() => state.refetch()}
        />
      </AuthCard>
    );
  if (state.data && !state.data.setupNeeded) return <Navigate to="/login" replace />;
  const errors = fieldErrors(setup.error);
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setup.mutate(
      Object.fromEntries(
        ["setupToken", "organization", "name", "email", "password"].map((k) => [k, String(f.get(k) ?? "")]),
      ),
    );
  };
  return (
    <AuthCard
      title="Set up OpsX Next"
      description="Create the organization and its first Platform Admin."
      footer={
        <span>
          The setup token is printed by <code className="font-mono">cli/opsxctl init</code> and works only until the
          first admin exists.
        </span>
      }
    >
      <form onSubmit={submit} className="grid gap-4">
        <FormError error={setup.error && !Object.keys(errors).length ? setup.error : null} />
        <Field
          id="setupToken"
          label="Setup token"
          type="password"
          autoComplete="off"
          required
          error={errors.setupToken}
        />
        <Field id="organization" label="Organization" placeholder="Your company" required error={errors.organization} />
        <Field id="name" label="Your name" autoComplete="name" required error={errors.name} />
        <Field id="email" label="Email" type="email" autoComplete="username" required error={errors.email} />
        <Field
          id="password"
          label="Password (12+ characters)"
          type="password"
          autoComplete="new-password"
          minLength={12}
          required
          error={errors.password}
        />
        <Button type="submit" disabled={setup.isPending}>
          {setup.isPending ? "Creating…" : "Create organization"}
        </Button>
      </form>
    </AuthCard>
  );
}

export function PasswordChangePage() {
  const go = useStageNavigation();
  const change = useMutation({
    mutationFn: (b: { current: string; next: string }) => api.post<{ stage: Stage }>("/auth/password", b),
    onSuccess: (r) => go(r.stage),
  });
  const errors = fieldErrors(change.error);
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    change.mutate({ current: String(f.get("current")), next: String(f.get("next")) });
  };
  return (
    <SignedIn stage="password_change">
      <AuthCard title="Choose your password" description="Replace the one-time password you were given.">
        <form onSubmit={submit} className="grid gap-4">
          <FormError error={change.error && !Object.keys(errors).length ? change.error : null} />
          <Field
            id="current"
            label="One-time password"
            type="password"
            autoComplete="current-password"
            required
            error={errors.current}
          />
          <Field
            id="next"
            label="New password (12+ characters)"
            type="password"
            autoComplete="new-password"
            minLength={12}
            required
            error={errors.next}
          />
          <Button type="submit" disabled={change.isPending}>
            Save password
          </Button>
        </form>
      </AuthCard>
    </SignedIn>
  );
}

function CodeForm({
  onSubmit,
  pending,
  error,
  label,
}: {
  onSubmit: (code: string) => void;
  pending: boolean;
  error: unknown;
  label: string;
}) {
  const [code, setCode] = useState("");
  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(code);
      }}
    >
      <FormError error={error} />
      <div className="grid justify-center gap-2">
        <Label htmlFor="code" className="justify-center">
          {label}
        </Label>
        <InputOTP
          id="code"
          maxLength={6}
          value={code}
          onChange={setCode}
          inputMode="numeric"
          autoFocus
          autoComplete="one-time-code"
        >
          <InputOTPGroup>
            <InputOTPSlot index={0} />
            <InputOTPSlot index={1} />
            <InputOTPSlot index={2} />
          </InputOTPGroup>
          <InputOTPSeparator />
          <InputOTPGroup>
            <InputOTPSlot index={3} />
            <InputOTPSlot index={4} />
            <InputOTPSlot index={5} />
          </InputOTPGroup>
        </InputOTP>
      </div>
      <Button type="submit" disabled={pending || code.length !== 6}>
        {pending ? "Checking…" : "Continue"}
      </Button>
    </form>
  );
}

export function MfaEnrollPage() {
  const go = useStageNavigation();
  const start = useMutation({ mutationFn: () => api.post<{ secret: string; uri: string }>("/auth/mfa/enroll") });
  const confirm = useMutation({
    mutationFn: (code: string) => api.post<{ stage: Stage }>("/auth/mfa/confirm", { code }),
    onSuccess: (r) => go(r.stage),
  });
  const { mutate, isIdle } = start;
  useEffect(() => {
    if (isIdle) mutate();
  }, [isIdle, mutate]);
  const grouped = start.data?.secret.match(/.{1,4}/g)?.join(" ");
  return (
    <SignedIn stage="mfa_enroll">
      <AuthCard
        title="Set up your authenticator"
        description="Multi-factor sign-in is required. Add this key to an authenticator app (manual entry, time-based), then enter the 6-digit code it shows."
        footer="The key is shown only during enrolment and is stored encrypted."
      >
        {start.isPending && <DataState kind="loading" rows={2} />}
        {start.error && <FormError error={start.error} />}
        {start.data && (
          <div className="grid gap-5">
            <div className="rounded-lg border bg-muted/50 p-3">
              <div className="mb-1 flex items-center gap-1.5 text-xs text-muted-foreground">
                <KeyRound className="size-3.5" aria-hidden /> Setup key
              </div>
              <code className="block font-mono text-sm break-all select-all">{grouped}</code>
              <a
                href={start.data.uri}
                className="mt-2 block text-xs text-muted-foreground underline underline-offset-4"
              >
                Open in an authenticator on this device
              </a>
            </div>
            <CodeForm
              label="Code from your app"
              onSubmit={(c) => confirm.mutate(c)}
              pending={confirm.isPending}
              error={confirm.error}
            />
          </div>
        )}
      </AuthCard>
    </SignedIn>
  );
}

export function MfaVerifyPage() {
  const go = useStageNavigation();
  const verify = useMutation({
    mutationFn: (code: string) => api.post<{ stage: Stage }>("/auth/mfa/verify", { code }),
    onSuccess: (r) => go(r.stage),
  });
  return (
    <SignedIn stage="mfa_verify">
      <AuthCard title="Enter your code" description="Open your authenticator app and enter the current 6-digit code.">
        <CodeForm
          label="Authenticator code"
          onSubmit={(c) => verify.mutate(c)}
          pending={verify.isPending}
          error={verify.error}
        />
      </AuthCard>
    </SignedIn>
  );
}

/** Shows a sign-in step only to a session that is at that step. */
function SignedIn({ stage, children }: { stage: Stage; children: ReactNode }) {
  const { data: me, isLoading } = useMe();
  if (isLoading) return <DataState kind="loading" className="p-8" />;
  if (!me) return <Navigate to="/login" replace />;
  if (me.stage !== stage) return <Navigate to={NEXT[me.stage]} replace />;
  return <>{children}</>;
}
