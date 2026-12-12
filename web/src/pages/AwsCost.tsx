import { useState, type FormEvent } from "react";
import { api } from "../api";
import { useAuth } from "../auth";
import { ErrorNote } from "../ui";
import { sinceAgo } from "../console/ui";
import { Disclosure } from "../console/ds";
import { Card, Tag, type DeckTone } from "../console/deck";

// Cost & Budgets (B1): what the account costs, whether a budget is close, and where money may be wasted. Every amount
// is AWS's own (Cost Explorer, Budgets, Cost Optimization Hub, Free Tier). OpsX adds only comparisons of those numbers
// and facts from its inventory, labelled as such, and never invents a price.

interface Part {
  at: string;
  state: "ok" | "denied" | "not_enabled" | "failed" | "cap" | "unavailable";
  error: string | null;
  requests: number;
}
export interface Billing {
  id: string;
  name: string;
  auth_mode: string;
  expected_account_id: string | null;
  account_id: string | null;
  daily_request_cap: number;
  refresh_hours: number;
  last_refresh: string | null;
  refresh_requested_at: string | null;
  status: string | null;
  parts: Record<string, Part>;
  used_today: number;
  doctor: {
    doctor: Array<{
      name: string;
      state: string;
      detail: string;
      fix?: string;
    }> | null;
    doctor_at: string | null;
  } | null;
}
export interface Cost {
  billing: {
    id: string;
    name: string;
    account_id: string | null;
    last_refresh: string | null;
    parts: Record<string, Part>;
    cap: number;
    used_today: number;
    refresh_hours: number;
  };
  summary: {
    unit: string;
    mtd: number;
    prevSame: number;
    prevMonth: number;
    daily: Array<{ day: string; amount: number; estimated: boolean }>;
    services: Array<{ service: string; mtd: number; prevSame: number }>;
    increases: Array<{
      service: string;
      last7: number;
      prev7: number;
      change: number | null;
    }>;
    window: { thisMonth: string; lastMonth: string };
  };
  months: Array<{
    period: string;
    dimension: string;
    key: string;
    amount: number;
    unit: string;
    estimated: boolean;
  }>;
  data: Record<string, { data: any; read_at: string }>;
  reconcile: {
    figures: Array<{
      id: string;
      label: string;
      value: number | null;
      unit: string;
      definition: string;
      scope: string;
      period: string;
      source: string;
      readAt: string | null;
      kind: "aws" | "opsx";
    }>;
    differences: Array<{
      between: [string, string];
      amount: number;
      explained: Array<{ part: string; amount: number; why: string }>;
      remainder: number;
      note: string;
    }>;
    components: {
      credits: number;
      refunds: number;
      tax: number;
      discounts: number;
    };
  };
  usage: Array<{
    period: string;
    key: string;
    amount: number;
    unit: string;
    estimated: boolean;
    costs: Record<string, number> | null;
    quantity: number | null;
    quantityUnit: string | null;
  }>;
  explanations: Array<{
    service: string;
    last7: number;
    prev7: number;
    awsAnomalies: Array<{
      start: string | null;
      impact: number | null;
      causes: Array<{ usageType: string | null; region: string | null }>;
    }>;
    topUsage: Array<{
      usageType: string;
      amount: number;
      quantity: number | null;
      unit: string | null;
    }>;
    changesNear: Array<{
      type: string;
      resource_id: string;
      name: string | null;
      kind: string;
      at: string;
      row_id: string | null;
      fields: string[] | null;
    }>;
    verdict: string;
  }>;
  idle: Array<{
    id: string;
    type: string;
    resource_id: string;
    name: string | null;
    region: string;
    account: string;
    why: string;
  }>;
}

const PART_WORD: Record<Part["state"], [string, DeckTone]> = {
  ok: ["Read", "ok"],
  denied: ["No permission", "bad"],
  not_enabled: ["Not enabled", "unk"],
  failed: ["Read failed", "bad"],
  cap: ["Request budget reached", "warn"],
  unavailable: ["Not available yet", "unk"],
};

export function ConnectionCard({ b, reload }: { b: Billing; reload: () => void }) {
  const role = useAuth().me?.user.role;
  const admin = role === "admin";
  const canTest = admin || role === "soc_lead" || role === "engineer";
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const [cap, setCap] = useState(String(b.daily_request_cap));
  const [hours, setHours] = useState(String(b.refresh_hours));
  const act = async (what: "doctor" | "refresh" | "remove" | "save") => {
    if (
      what === "remove" &&
      !window.confirm(
        "Remove this billing connection? Its stored cost data goes too. Nothing changes in AWS.",
      )
    )
      return;
    setBusy(what);
    setErr(null);
    try {
      if (what === "remove") await api.del(`/aws/billing/${b.id}`);
      else if (what === "save")
        await api.patch(`/aws/billing/${b.id}`, {
          dailyRequestCap: Number(cap),
          refreshHours: Number(hours),
        });
      else await api.post(`/aws/billing/${b.id}/${what}`);
      reload();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(null);
    }
  };
  return (
    <Card
      title={b.name}
      tag={
        <Tag
          tone={
            b.status === "ok"
              ? "ok"
              : b.status === "partial"
                ? "warn"
                : b.status === "failed"
                  ? "bad"
                  : "unk"
          }
        >
          {b.status === "ok"
            ? "Doctor passed"
            : b.status === "partial"
              ? "Some parts missing"
              : b.status === "failed"
                ? "Doctor failed"
                : "Doctor not run"}
        </Tag>
      }
    >
      <div className="dk-tiles">
        <span className="dk-tile">
          Billing account
          <b className="mono">{b.account_id ?? "not confirmed"}</b>
          <span>
            {b.auth_mode === "assume_role"
              ? "assumed role"
              : "instance role / default chain"}
          </span>
        </span>
        <span className="dk-tile">
          Cost Explorer requests today
          <b>
            {b.used_today} of {b.daily_request_cap}
          </b>
          <span>$0.01 each at AWS's price; pages count</span>
        </span>
        <span className="dk-tile">
          Refresh<b>every {b.refresh_hours} h</b>
          <span>
            {b.last_refresh ? `last ${sinceAgo(b.last_refresh)}` : "not yet"}
          </span>
        </span>
      </div>
      {Object.keys(b.parts ?? {}).length > 0 && (
        <ul className="dk-lines aws-timeline">
          {Object.entries(b.parts).map(([k, p]) => (
            <li key={k}>
              <Tag tone={PART_WORD[p.state][1]}>{PART_WORD[p.state][0]}</Tag>
              <span>
                {k.replace(/_/g, " ")} · {sinceAgo(p.at)}
                {p.requests
                  ? ` · ${p.requests} request${p.requests === 1 ? "" : "s"}`
                  : ""}
                {p.error ? (
                  <span className="dk-note" style={{ display: "block" }}>
                    {p.error}
                  </span>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      )}
      {b.doctor?.doctor && (
        <Disclosure
          title="Doctor"
          note={b.doctor.doctor_at ? sinceAgo(b.doctor.doctor_at) : undefined}
        >
          <ul className="dk-lines aws-timeline">
            {b.doctor.doctor.map((s) => (
              <li key={s.name}>
                <Tag
                  tone={
                    s.state === "ok"
                      ? "ok"
                      : s.state === "warn"
                        ? "warn"
                        : "bad"
                  }
                >
                  {s.state === "ok"
                    ? "OK"
                    : s.state === "warn"
                      ? "Missing"
                      : "Failed"}
                </Tag>
                <span>
                  <strong>{s.name}</strong> {s.detail}
                  {s.fix ? (
                    <span className="dk-note" style={{ display: "block" }}>
                      Fix: {s.fix}
                    </span>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        </Disclosure>
      )}
      <ErrorNote error={err} />
      <span className="dk-cust-foot">
        <span className="dk-note">
          Read-only. OpsX never changes billing settings or enables a billing
          feature.
        </span>
        <span style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {canTest && (
            <button
              type="button"
              className="btn btn-sm btn-primary"
              disabled={!!busy}
              onClick={() => act("doctor")}
            >
              {busy === "doctor" ? "Checking…" : "Run billing doctor"}
            </button>
          )}
          {canTest && (
            <button
              type="button"
              className="btn btn-sm"
              disabled={!!busy || !["ok", "partial"].includes(b.status ?? "")}
              onClick={() => act("refresh")}
            >
              Read now
            </button>
          )}
          {admin && (
            <button
              type="button"
              className="btn btn-sm btn-danger"
              disabled={!!busy}
              onClick={() => act("remove")}
            >
              Remove
            </button>
          )}
        </span>
      </span>
      {admin && (
        <form
          className="dk-form"
          onSubmit={(e) => {
            e.preventDefault();
            void act("save");
          }}
        >
          <label>
            Cost Explorer requests a day (0–500)
            <input
              type="number"
              min={0}
              max={500}
              value={cap}
              onChange={(e) => setCap(e.target.value)}
            />
          </label>
          <label>
            Refresh every (hours, 6–168)
            <input
              type="number"
              min={6}
              max={168}
              value={hours}
              onChange={(e) => setHours(e.target.value)}
            />
          </label>
          <button className="btn btn-sm" disabled={!!busy}>
            Save limits
          </button>
        </form>
      )}
    </Card>
  );
}

export function NewBilling({ onDone }: { onDone: () => void }) {
  const [f, setF] = useState({
    name: "",
    mode: "default_chain" as "default_chain" | "assume_role",
    expected: "",
    roleArn: "",
    externalId: "",
    cap: "20",
    hours: "12",
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      await api.post("/aws/billing", {
        name: f.name,
        authMode: f.mode,
        expectedAccountId: f.expected || undefined,
        dailyRequestCap: Number(f.cap),
        refreshHours: Number(f.hours),
        ...(f.mode === "assume_role"
          ? { roleArn: f.roleArn, externalId: f.externalId || undefined }
          : {}),
      });
      setF({ ...f, name: "", expected: "", roleArn: "", externalId: "" });
      onDone();
    } catch (x) {
      setErr(x);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card
      title="Connect billing"
      tag={
        <span className="dk-note">
          read-only · separate from infrastructure
        </span>
      }
    >
      <form className="dk-form" onSubmit={submit}>
        <label>
          Name
          <input
            required
            value={f.name}
            onChange={(e) => setF({ ...f, name: e.target.value })}
            placeholder="Lab billing"
          />
        </label>
        <label>
          Billing account ID
          <input
            value={f.expected}
            onChange={(e) => setF({ ...f, expected: e.target.value.trim() })}
            placeholder="12 digits"
            inputMode="numeric"
          />
        </label>
        <label>
          Signs in with
          <select
            value={f.mode}
            onChange={(e) =>
              setF({ ...f, mode: e.target.value as typeof f.mode })
            }
          >
            <option value="default_chain">
              Instance role (default credential chain)
            </option>
            <option value="assume_role">
              Assume a billing role in another account
            </option>
          </select>
        </label>
        {f.mode === "assume_role" && (
          <>
            <label>
              Role ARN
              <input
                required
                value={f.roleArn}
                onChange={(e) => setF({ ...f, roleArn: e.target.value.trim() })}
                placeholder="arn:aws:iam::123456789012:role/OpsXBillingReadOnly"
              />
            </label>
            <label>
              External ID
              <input
                value={f.externalId}
                onChange={(e) => setF({ ...f, externalId: e.target.value })}
                type="password"
                autoComplete="off"
              />
            </label>
          </>
        )}
        <label>
          Cost Explorer requests a day
          <input
            type="number"
            min={0}
            max={500}
            value={f.cap}
            onChange={(e) => setF({ ...f, cap: e.target.value })}
          />
        </label>
        <label>
          Refresh every (hours)
          <input
            type="number"
            min={6}
            max={168}
            value={f.hours}
            onChange={(e) => setF({ ...f, hours: e.target.value })}
          />
        </label>
        <button className="btn btn-primary btn-sm" disabled={busy}>
          {busy ? "Saving…" : "Connect"}
        </button>
      </form>
      <ErrorNote error={err} />
    </Card>
  );
}

