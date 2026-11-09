import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../api";
import { ErrorNote, Loading, PageHead, useLoad } from "../ui";
import { Tag } from "../console/deck";
import { fmt } from "./ChangeShared";

// Email accounts (Change Management C7). My account: add your own mailbox, used only when you send change emails:
// with an app password (Gmail, Microsoft 365 or another SMTP server; no admin step), or by OAuth when an admin set
// up the sign-in app. Admin › Email sign-in: the OAuth app for each provider. The provider sends the browser back
// to /account/mail/callback, which finishes the sign-in with the signed-in OpsX session.
// API: GET /api/account/mail, POST /api/account/mail/password, /:provider/start, /finish, /:id/remove;
// /api/admin/mail-apps.

type Provider = "gmail" | "m365";
const NAME: Record<Provider | "smtp", string> = {
  gmail: "Gmail",
  m365: "Microsoft 365",
  smtp: "SMTP",
};
interface Mine {
  available: Record<Provider, boolean>;
  accounts: Array<{
    id: string;
    provider: Provider | "smtp";
    method: "oauth" | "password";
    smtp_host: string | null;
    address: string;
    display_name: string | null;
    status: "ok" | "reconnect";
    last_error: string | null;
    last_used_at: string | null;
    created_at: string;
  }>;
}

export function MailAccountsCard({ canSend }: { canSend: boolean }) {
  const d = useLoad(() => api.get<Mine>("/account/mail"));
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const connect = async (p: Provider) => {
    setBusy(true);
    setError(null);
    try {
      const r = await api.post<{ url: string }>(`/account/mail/${p}/start`, {});
      window.location.assign(r.url);
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  };
  const remove = async (id: string, address: string) => {
    if (!confirm(`Disconnect ${address}? OpsX forgets its permission.`)) return;
    setError(null);
    try {
      await api.post(`/account/mail/${id}/remove`, {});
      d.reload();
    } catch (e) {
      setError(e);
    }
  };
  return (
    <section className="card stack grow">
      <h2>Email accounts</h2>
      <p className="muted small">
        Send change requests and notifications from your own mailbox. OpsX only
        sends with it, never reads your mail. Without one, emails come from the
        organization's sender.
      </p>
      <ErrorNote error={d.error ?? error} />
      {!d.data && !d.error && <Loading />}
      {d.data && d.data.accounts.length === 0 && (
        <p className="small">No mailbox connected.</p>
      )}
      {d.data && d.data.accounts.length > 0 && (
        <ul className="cm-list">
          {d.data.accounts.map((a) => (
            <li key={a.id} className="row" style={{ gap: 8, flexWrap: "wrap" }}>
              <Tag tone={a.status === "ok" ? "ok" : "warn"}>
                {a.status === "ok" ? "Connected" : "Reconnect"}
              </Tag>
              <strong>{a.address}</strong>
              <span className="muted small">
                {a.provider === "smtp"
                  ? (a.smtp_host ?? "SMTP")
                  : NAME[a.provider]}{" "}
                · {a.method === "password" ? "app password" : "OAuth"} · since{" "}
                {fmt(a.created_at)}
                {a.last_used_at ? ` · last sent ${fmt(a.last_used_at)}` : ""}
              </span>
              {a.status !== "ok" && (
                <>
                  <span className="small">{a.last_error}</span>
                  {canSend && a.method === "oauth" && a.provider !== "smtp" && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => connect(a.provider as Provider)}
                    >
                      Reconnect
                    </button>
                  )}
                </>
              )}
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => remove(a.id, a.address)}
              >
                Disconnect
              </button>
            </li>
          ))}
        </ul>
      )}
      {d.data && canSend && <AddWithPassword onAdded={d.reload} />}
      {d.data &&
        canSend &&
        (d.data.available.gmail || d.data.available.m365) && (
          <div
            className="row"
            style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}
          >
            <span className="muted small">
              Or sign in instead of a password:
            </span>
            {(["gmail", "m365"] as Provider[])
              .filter((p) => d.data!.available[p])
              .map((p) => (
                <button
                  key={p}
                  type="button"
                  className="btn btn-sm"
                  disabled={busy}
                  onClick={() => connect(p)}
                >
                  Connect {NAME[p]}
                </button>
              ))}
          </div>
        )}
    </section>
  );
}

const HELP: Record<Provider | "smtp", string> = {
  gmail:
    "Turn on 2-Step Verification in your Google account, then create an app password (Google account › Security › App passwords) and paste it here. Your normal Gmail password won't work.",
  m365: "Your Microsoft 365 password or app password. It works only if your organization allows password sign-in for sending (SMTP AUTH); Microsoft turns that off by default at the end of December 2026. If it is refused, use Connect Microsoft 365.",
  smtp: "Any mail provider's SMTP server (public address), with your mailbox's user name and password or app password.",
};

// Add your own mailbox with an app password. OpsX signs in once to check it (no email is sent); the password is kept
// sealed and used only when you send.
function AddWithPassword({ onAdded }: { onAdded: () => void }) {
  const blank = {
    provider: "gmail" as Provider | "smtp",
    address: "",
    password: "",
    host: "",
    port: "587",
    username: "",
  };
  const [f, setF] = useState(blank);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [done, setDone] = useState<string | null>(null);
  const set = (k: keyof typeof blank) => (e: { target: { value: string } }) =>
    setF({ ...f, [k]: e.target.value });
  if (!open)
    return (
      <div
        className="row"
        style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}
      >
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => {
            setOpen(true);
            setDone(null);
          }}
        >
          Add my email
        </button>
        {done && (
          <span className="small">
            <Tag tone="ok">Added</Tag> {done}
          </span>
        )}
      </div>
    );
  return (
    <form
      className="stack"
      style={{ gap: 8 }}
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          const r = await api.post<{ address: string }>(
            "/account/mail/password",
            {
              provider: f.provider,
              address: f.address,
              password: f.password,
              ...(f.provider === "smtp"
                ? {
                    host: f.host,
                    port: Number(f.port),
                    username: f.username || undefined,
                  }
                : {}),
            },
          );
          setF(blank);
          setOpen(false);
          setDone(`${r.address} can send your change emails.`);
          onAdded();
        } catch (err) {
          setError(err);
        } finally {
          setBusy(false);
        }
      }}
    >
      <div className="form">
        <label className="field">
          Mail service
          <select value={f.provider} onChange={set("provider")}>
            <option value="gmail">Gmail</option>
            <option value="m365">Microsoft 365 (work or school)</option>
            <option value="smtp">Other (SMTP server)</option>
          </select>
        </label>
        <label className="field">
          Email address
          <input
            type="email"
            autoComplete="email"
            required
            value={f.address}
            onChange={set("address")}
            placeholder="you@example.com"
          />
        </label>
        <label className="field">
          {f.provider === "gmail" ? "App password" : "Password or app password"}
          <input
            type="password"
            autoComplete="new-password"
            required
            value={f.password}
            onChange={set("password")}
          />
        </label>
        {f.provider === "smtp" && (
          <>
            <label className="field">
              SMTP server
              <input
                required
                value={f.host}
                onChange={set("host")}
                placeholder="smtp.example.com"
              />
            </label>
            <label className="field">
              Port
              <select value={f.port} onChange={set("port")}>
                <option value="587">587 (STARTTLS)</option>
                <option value="465">465 (TLS)</option>
                <option value="2525">2525 (STARTTLS)</option>
                <option value="25">25 (STARTTLS)</option>
              </select>
            </label>
            <label className="field">
              User name <span className="hint">if not the address</span>
              <input value={f.username} onChange={set("username")} />
            </label>
          </>
        )}
      </div>
      <p className="muted small">{HELP[f.provider]}</p>
      <ErrorNote error={error} />
      <div className="row" style={{ gap: 8 }}>
        <button className="btn btn-primary" disabled={busy}>
          {busy ? "Checking the sign-in…" : "Check and add"}
        </button>
        <button type="button" className="btn" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </form>
  );
}

// Where Google / Microsoft send the browser back. Finishes once (React StrictMode runs effects twice in dev).
export function MailCallback() {
  const [params] = useSearchParams();
  const [state, setState] = useState<
    { ok: true; address: string } | { ok: false; error: unknown } | null
  >(null);
  const once = useRef(false);
  useEffect(() => {
    if (once.current) return;
    once.current = true;
    const err = params.get("error_description") ?? params.get("error");
    const code = params.get("code");
    const st = params.get("state");
    if (err || !code || !st) {
      setState({
        ok: false,
        error: new Error(
          err
            ? `The provider said: ${err}`
            : "The sign-in didn't return a code.",
        ),
      });
      return;
    }
    // The code must not stay in the address bar or history.
    window.history.replaceState(null, "", "/account/mail/callback");
    api
      .post<{ address: string }>("/account/mail/finish", { code, state: st })
      .then((r) => setState({ ok: true, address: r.address }))
      .catch((e) => setState({ ok: false, error: e }));
  }, [params]);
  return (
    <>
      <PageHead title="Connect a mailbox" />
      <section className="card stack" style={{ maxWidth: 640 }}>
        {!state && <Loading />}
        {state?.ok && (
          <p>
            <Tag tone="ok">Connected</Tag> <strong>{state.address}</strong> can
            now send your change emails.
          </p>
        )}
        {state && !state.ok && <ErrorNote error={state.error} />}
        <div>
          <Link className="btn" to="/account">
            Back to My account
          </Link>
        </div>
      </section>
    </>
  );
}

interface App {
  provider: Provider;
  client_id: string;
  tenant: string | null;
  updated_at: string;
  updated_by_name: string | null;
}

// Admin › Email sign-in: one OAuth app per provider. The secret is sealed; it is never shown again.
export function MailApps() {
  const d = useLoad(() => api.get<App[]>("/admin/mail-apps"));
  const origin = window.location.origin;
  return (
    <>
      <PageHead
        title="Email sign-in"
        sub="Lets users connect their own Gmail or Microsoft 365 mailbox to send change emails. The organization sender (Setup › Connections) stays the default."
      />
      <ErrorNote error={d.error} />
      {!d.data && !d.error && <Loading />}
      {d.data && (
        <div className="row" style={{ alignItems: "stretch" }}>
          {(["gmail", "m365"] as Provider[]).map((p) => (
            <AppCard
              key={p}
              p={p}
              app={d.data!.find((a) => a.provider === p) ?? null}
              onSaved={d.reload}
              redirect={`${origin}/account/mail/callback`}
            />
          ))}
        </div>
      )}
    </>
  );
}

function AppCard({
  p,
  app,
  onSaved,
  redirect,
}: {
  p: Provider;
  app: App | null;
  onSaved: () => void;
  redirect: string;
}) {
  const [f, setF] = useState({
    clientId: app?.client_id ?? "",
    clientSecret: "",
    tenant: app?.tenant ?? "organizations",
  });
  const [error, setError] = useState<unknown>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setError(null);
    setMsg(null);
    try {
      await fn();
      setMsg(ok);
      setF({ ...f, clientSecret: "" });
      onSaved();
    } catch (e) {
      setError(e);
    }
  };
  return (
    <section className="card stack grow">
      <h2>
        {NAME[p]}{" "}
        <Tag tone={app ? "ok" : "unk"}>{app ? "Set up" : "Not set up"}</Tag>
      </h2>
      <p className="muted small">
        {p === "gmail"
          ? "Google Cloud console › APIs & Services: enable the Gmail API, create an OAuth client of type Web application, and add the scope gmail.send. An External app in production needs Google's verification for this scope; an Internal (Workspace) app doesn't. A Testing app works only for its listed test users, and Google expires their permission after 7 days (they reconnect)."
          : "Microsoft Entra admin center › App registrations: a Web app with delegated permissions Mail.Send and User.Read (admin consent if your tenant requires it), and a client secret."}{" "}
        Redirect URI to register: <code className="mono">{redirect}</code>{" "}
        {redirect.startsWith("http://") &&
          "— plain http is accepted only for local addresses (localhost), and not by every provider; with managers or a server, use OpsX's https address."}
      </p>
      <div className="form">
        <label className="field">
          Client ID
          <input
            value={f.clientId}
            onChange={(e) => setF({ ...f, clientId: e.target.value })}
          />
        </label>
        <label className="field">
          Client secret{" "}
          <span className="hint">
            {app ? "leave empty to keep the saved one" : "required"}
          </span>
          <input
            type="password"
            autoComplete="new-password"
            value={f.clientSecret}
            onChange={(e) => setF({ ...f, clientSecret: e.target.value })}
          />
        </label>
        {p === "m365" && (
          <label className="field">
            Tenant{" "}
            <span className="hint">
              your tenant id or domain, or “organizations”
            </span>
            <input
              value={f.tenant}
              onChange={(e) => setF({ ...f, tenant: e.target.value })}
            />
          </label>
        )}
      </div>
      {app && (
        <p className="muted small">
          Saved {fmt(app.updated_at)} by {app.updated_by_name ?? "—"}.
        </p>
      )}
      <ErrorNote error={error} />
      {msg && <p className="small">{msg}</p>}
      <div className="row" style={{ gap: 8 }}>
        <button
          type="button"
          className="btn btn-primary"
          disabled={!f.clientId || (!app && !f.clientSecret)}
          onClick={() =>
            run(
              () =>
                api.put(`/admin/mail-apps/${p}`, {
                  clientId: f.clientId,
                  clientSecret: f.clientSecret || undefined,
                  tenant: p === "m365" ? f.tenant : undefined,
                }),
              "Saved.",
            )
          }
        >
          Save
        </button>
        {app && (
          <button
            type="button"
            className="btn"
            onClick={() =>
              confirm(
                `Remove the ${NAME[p]} app? Connected ${NAME[p]} mailboxes stop sending until it is set up again.`,
              ) &&
              run(
                () => api.post(`/admin/mail-apps/${p}/remove`, {}),
                "Removed.",
              )
            }
          >
            Remove
          </button>
        )}
      </div>
    </section>
  );
}
