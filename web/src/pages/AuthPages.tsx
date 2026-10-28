import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Moon, ShieldCheck, Sun } from "lucide-react";
import { api } from "../api";
import { useAuth, useTheme } from "../auth";
import { ErrorNote } from "../ui";

function AuthLayout({ children }: { children: ReactNode }) {
  const [theme, toggle] = useTheme();
  return (
    <div className="auth">
      <section className="auth-side">
        <div className="row" style={{ alignItems: "center", gap: 10 }}>
          <div className="logo">Ox</div>
          <strong>OpsX</strong>
        </div>
        <div className="stack">
          <h1>
            For every customer and every service — are we delivering what we
            promised, and what proves it?
          </h1>
          <p className="muted">
            SOC Engineering operational assurance. Every action is signed with
            your name and written to the audit log.
          </p>
        </div>
        <div className="rolecards">
          {[
            [
              "Engineer",
              "Investigate, acknowledge, run read-only playbooks, request changes",
              "info",
            ],
            [
              "SOC Lead",
              "Everything an engineer can do + approve or reject changes",
              "warn",
            ],
            ["Admin", "Users, roles, connections and settings", "bad"],
            ["Viewer", "Read only — dashboards and reports", "muted"],
          ].map(([role, what, tone]) => (
            <div key={role} className="rolecard">
              <strong className={`small tone-${tone}`}>{role}</strong>
              <span className="small muted">{what}</span>
            </div>
          ))}
        </div>
      </section>
      <section className="auth-main">
        <button type="button" className="btn btn-sm corner" onClick={toggle}>
          {theme === "light" ? <Moon size={15} /> : <Sun size={15} />}
          {theme === "light" ? "Dark mode" : "Light mode"}
        </button>
        {children}
      </section>
    </div>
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

export function Setup() {
  const { refresh } = useAuth();
  const [f, setF] = useState({
    setupToken: "",
    name: "",
    email: "",
    password: "",
    confirm: "",
  });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) =>
    setF({ ...f, [k]: e.target.value });
  const { error, busy, onSubmit } = useSubmit(async () => {
    if (f.password !== f.confirm) throw new Error("Passwords do not match.");
    await api.post("/auth/setup", {
      setupToken: f.setupToken.trim(),
      name: f.name,
      email: f.email,
      password: f.password,
    });
    await refresh();
  });
  return (
    <AuthLayout>
      <form className="auth-form" onSubmit={onSubmit}>
        <div>
          <h2 style={{ fontSize: 24 }}>Create the first admin</h2>
          <p className="muted small" style={{ marginTop: 4 }}>
            Use the setup token printed by{" "}
            <span className="mono">opsxctl init</span>. It works once.
          </p>
        </div>
        <label className="field">
          Setup token
          <input
            value={f.setupToken}
            onChange={set("setupToken")}
            autoComplete="off"
            required
          />
        </label>
        <label className="field">
          Full name
          <input value={f.name} onChange={set("name")} required />
        </label>
        <label className="field">
          Email
          <input
            type="email"
            value={f.email}
            onChange={set("email")}
            autoComplete="username"
            required
          />
        </label>
        <label className="field">
          Password <span className="hint">at least 12 characters</span>
          <input
            type="password"
            value={f.password}
            onChange={set("password")}
            autoComplete="new-password"
            minLength={12}
            required
          />
        </label>
        <label className="field">
          Confirm password
          <input
            type="password"
            value={f.confirm}
            onChange={set("confirm")}
            autoComplete="new-password"
            required
          />
        </label>
        <ErrorNote error={error} />
        <button className="btn btn-primary" disabled={busy}>
          Create admin
        </button>
      </form>
    </AuthLayout>
  );
}

export function Login() {
  const { refresh } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const { error, busy, onSubmit } = useSubmit(async () => {
    await api.post("/auth/login", { email, password });
    await refresh();
  });
  return (
    <AuthLayout>
      <form className="auth-form" onSubmit={onSubmit}>
        <div>
          <h2 style={{ fontSize: 24 }}>Sign in</h2>
          <p className="muted small" style={{ marginTop: 4 }}>
            Use your OpsX account
          </p>
        </div>
        <label className="field">
          Email
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="username"
            required
          />
        </label>
        <label className="field">
          Password
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            required
          />
        </label>
        <ErrorNote error={error} />
        <button className="btn btn-primary" disabled={busy}>
          Continue
        </button>
        <div className="or">
          <span>or</span>
        </div>
        <button type="button" className="btn btn-dashed-muted" disabled>
          Company single sign-on · later phase
        </button>
        <p className="muted small">
          5 failed attempts lock the account for 15 minutes. Sessions end after
          8 hours. Accounts are created by an Admin — no self sign-up. MFA is
          required for everyone.
        </p>
      </form>
    </AuthLayout>
  );
}

function CodeForm({
  title,
  sub,
  onCode,
}: {
  title: string;
  sub: string;
  onCode: (code: string) => Promise<void>;
}) {
  const [code, setCode] = useState("");
  const { error, busy, onSubmit } = useSubmit(() =>
    onCode(code.replace(/\s/g, "")),
  );
  return (
    <form className="auth-form" onSubmit={onSubmit}>
      <div>
        <h2 style={{ fontSize: 24 }}>{title}</h2>
        <p className="muted small" style={{ marginTop: 4 }}>
          {sub}
        </p>
      </div>
      <label className="field">
        6-digit code
        <input
          value={code}
          onChange={(e) => setCode(e.target.value)}
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={7}
          className="mono"
          style={{ letterSpacing: "0.3em", fontSize: 18 }}
          required
        />
      </label>
      <ErrorNote error={error} />
      <button className="btn btn-primary" disabled={busy}>
        Verify
      </button>
    </form>
  );
}

export function MfaVerify() {
  const { refresh, logout } = useAuth();
  return (
    <AuthLayout>
      <div className="stack" style={{ width: "100%", maxWidth: 380 }}>
        <CodeForm
          title="Confirm it's you"
          sub="Enter the code from your authenticator app."
          onCode={async (code) => {
            await api.post("/auth/mfa/verify", { code });
            await refresh();
          }}
        />
        <button type="button" className="btn btn-sm" onClick={() => logout()}>
          Use another account
        </button>
      </div>
    </AuthLayout>
  );
}

export function Enroll() {
  const { refresh } = useAuth();
  const [setup, setSetup] = useState<{
    secret: string;
    otpauth: string;
  } | null>(null);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => {
    api
      .post<{ secret: string; otpauth: string }>("/auth/mfa/enroll/start")
      .then(setSetup)
      .catch(setError);
  }, []);
  return (
    <AuthLayout>
      <div className="stack" style={{ width: "100%", maxWidth: 400 }}>
        <div className="row" style={{ alignItems: "center", gap: 10 }}>
          <ShieldCheck size={22} />
          <h2 style={{ fontSize: 24 }}>Set up MFA</h2>
        </div>
        <ol className="muted small" style={{ margin: 0, paddingLeft: 18 }}>
          <li>
            Open Google Authenticator, Microsoft Authenticator or similar.
          </li>
          <li>Add an account → enter a setup key, and type the key below.</li>
          <li>Enter the 6-digit code it shows.</li>
        </ol>
        <ErrorNote error={error} />
        {setup && (
          <>
            <div className="secret-once" aria-label="Setup key">
              {setup.secret.match(/.{1,4}/g)?.join(" ")}
            </div>
            <a className="small muted" href={setup.otpauth}>
              Open in an authenticator app on this device
            </a>
            <CodeForm
              title=""
              sub=""
              onCode={async (code) => {
                await api.post("/auth/mfa/enroll/confirm", { code });
                await refresh();
              }}
            />
          </>
        )}
      </div>
    </AuthLayout>
  );
}

export function ChangePasswordForm({
  onDone,
}: {
  onDone: () => Promise<void>;
}) {
  const [f, setF] = useState({ current: "", next: "", confirm: "" });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) =>
    setF({ ...f, [k]: e.target.value });
  const { error, busy, onSubmit } = useSubmit(async () => {
    if (f.next !== f.confirm) throw new Error("New passwords do not match.");
    await api.post("/auth/password", { current: f.current, next: f.next });
    setF({ current: "", next: "", confirm: "" });
    await onDone();
  });
  return (
    <form className="stack" onSubmit={onSubmit} style={{ maxWidth: 380 }}>
      <label className="field">
        Current password
        <input
          type="password"
          value={f.current}
          onChange={set("current")}
          autoComplete="current-password"
          required
        />
      </label>
      <label className="field">
        New password <span className="hint">at least 12 characters</span>
        <input
          type="password"
          value={f.next}
          onChange={set("next")}
          autoComplete="new-password"
          minLength={12}
          required
        />
      </label>
      <label className="field">
        Confirm new password
        <input
          type="password"
          value={f.confirm}
          onChange={set("confirm")}
          autoComplete="new-password"
          required
        />
      </label>
      <ErrorNote error={error} />
      <button className="btn btn-primary" disabled={busy}>
        Change password
      </button>
    </form>
  );
}

export function ChangePassword({ forced }: { forced?: boolean }) {
  const { refresh } = useAuth();
  return (
    <AuthLayout>
      <div className="stack" style={{ width: "100%", maxWidth: 380 }}>
        <h2 style={{ fontSize: 24 }}>Choose a new password</h2>
        {forced && (
          <p className="muted small">
            Your account has a temporary password. Choose your own to continue.
          </p>
        )}
        <ChangePasswordForm onDone={refresh} />
      </div>
    </AuthLayout>
  );
}
