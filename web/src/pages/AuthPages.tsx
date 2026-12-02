import { useState, type FormEvent } from "react";
import { api } from "../api";
import { ErrorNote } from "../ui";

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
