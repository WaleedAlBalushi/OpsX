import { useState, type FormEvent } from "react";
import { api } from "../api";
import { useAuth } from "../auth";
import { usePortfolio } from "../portfolio";
import { ErrorNote, Loading, useLoad } from "../ui";
import { sinceAgo } from "../console/ui";
import { Disclosure, EmptyState } from "../console/ds";
import { CoveragePanel } from "./AwsDiscovery";
import { TimeChart } from "../console/TimeChart";
import { Card, Tag, type DeckTone } from "../console/deck";
import { Explain } from "../app/explain";

// AWS Operations, Stage 4a: what exists in the authorized AWS accounts and what AWS itself reports about it.
// Read-only: OpsX never changes anything in AWS. Every number here was read from AWS by OpsX; nothing is sampled.
// Owner APIs: /api/aws/accounts, /api/aws/resources, /api/aws/metrics. Design: docs/integrations/aws.md.

export const MOVED: Record<string, string> = {
  network: "/aws/explore?category=network",
  compute: "/aws/explore?view=compute",
  storage: "/aws/explore?view=storage",
  monitoring: "/aws/explore?view=alarms",
  changes: "/aws/explore?view=changes",
  resources: "/aws/explore",
  topology: "/topology/aws",
  activity: "/aws/explore?view=changes",
  templates: "/aws/operations?area=templates",
  // The AWS Backup & DR page was retired; recovery lives in one place.
  recovery: "/recovery",
};

interface Step {
  name: string;
  state: "ok" | "warn" | "fail" | "skip";
  detail: string;
  fix?: string;
}
export interface Account {
  id: string;
  name: string;
  auth_mode: "default_chain" | "assume_role";
  regions: string[];
  expected_account_id: string | null;
  account_id: string | null;
  identity: string | null;
  doctor: Step[] | null;
  doctor_at: string | null;
  last_read: Record<string, { at: string; ok: boolean; error: string | null }>;
  status: string | null;
  customers: Array<{ id: string; name: string }>;
  /** dedicated to its one customer, shared by several, or the provider's own. */
  ownership?: "dedicated" | "shared" | "internal";
  instances: number;
  volumes: number;
  resources: number;
  region_mode: "all" | "list";
  enabled_regions: string[] | null;
  coverage: Record<string, number> | null;
  last_success: string | null;
}
interface Status {
  instanceStatus: string | null;
  systemStatus: string | null;
  ebsStatus: string | null;
  failing: string[];
  events: Array<{
    code: string | null;
    description: string | null;
    notBefore: string | null;
  }>;
}
export interface Resource {
  id: string;
  account_id: string;
  account: string;
  aws_account: string | null;
  region: string;
  type: "ec2_instance" | "ebs_volume";
  resource_id: string;
  name: string | null;
  state: string | null;
  tags: Record<string, string>;
  config: Record<string, unknown>;
  status: Status | null;
  status_at: string | null;
  first_seen: string;
  observed_at: string;
  gone_at: string | null;
  fresh: boolean;
  latest: Record<string, { value: number; at: string }> | null;
}

// The instance in OpsX's words: AWS's own state and status checks only. Never a statement about Splunk.
export function instanceView(r: Resource): {
  tone: DeckTone;
  word: string;
  line: string;
} {
  if (r.gone_at)
    return {
      tone: "info",
      word: "Gone",
      line: `No longer listed by AWS since ${sinceAgo(r.gone_at)}.`,
    };
  if (!r.fresh)
    return {
      tone: "unk",
      word: "Evidence old",
      line: `Last read from AWS ${sinceAgo(r.observed_at)}. Its current state is unknown.`,
    };
  const s = r.status;
  if (r.state === "running") {
    if (!s)
      return {
        tone: "unk",
        word: "Running, checks unread",
        line: "Running. The status checks weren't read.",
      };
    if (
      s.instanceStatus === "impaired" ||
      s.systemStatus === "impaired" ||
      s.ebsStatus === "impaired"
    )
      return {
        tone: "bad",
        word: "Status check failing",
        line: `AWS reports a failing status check: ${s.failing.join(", ") || "impaired"}.`,
      };
    if (
      s.instanceStatus === "initializing" ||
      s.systemStatus === "initializing"
    )
      return {
        tone: "info",
        word: "Starting",
        line: "Running, status checks still initializing.",
      };
    if (s.instanceStatus === "ok" && s.systemStatus === "ok")
      return {
        tone: "ok",
        word: "Running, checks passed",
        line: "AWS reports the instance and its host system passing their status checks.",
      };
    return {
      tone: "unk",
      word: "Running, checks unclear",
      line: `Status: instance ${s.instanceStatus ?? "?"}, system ${s.systemStatus ?? "?"}.`,
    };
  }
  if (r.state === "stopped")
    return {
      tone: "info",
      word: "Stopped",
      line: "Stopped in AWS. OpsX doesn't judge whether that is expected yet (Stage 5).",
    };
  return {
    tone: "info",
    word: r.state ?? "Unknown",
    line: `AWS state: ${r.state ?? "unknown"}.`,
  };
}

export function InstanceCharts({
  r,
}: {
  r: Pick<Resource, "id" | "account_id" | "region" | "resource_id">;
}) {
  const [hours, setHours] = useState(24);
  const { data, error } = useLoad(
    () =>
      api.get<{
        rows: Array<{ metric: string; at: string; value: number }>;
        source: string;
      }>(
        `/aws/metrics/${r.account_id}/${r.region}/${r.resource_id}?hours=${hours}`,
      ),
    [r.id, hours],
  );
  const series = (m: string) =>
    (data?.rows ?? [])
      .filter((x) => x.metric === m)
      .map((x) => ({ t: new Date(x.at).getTime(), v: x.value }));
  return (
    <>
      <span
        className="ox-segs"
        role="group"
        aria-label="Window"
        style={{ alignSelf: "flex-end" }}
      >
        {[6, 24, 168].map((h) => (
          <button
            key={h}
            type="button"
            aria-pressed={hours === h}
            className="ox-seg"
            onClick={() => setHours(h)}
          >
            {h === 168 ? "7 d" : `${h} h`}
          </button>
        ))}
      </span>
      <ErrorNote error={error} />
      {data && series("cpu").length === 0 ? (
        <p className="dk-note"><Explain>{"No CloudWatch points stored for this window yet. OpsX reads them every 5 minutes; an empty chart is never drawn as zero."}</Explain></p>
      ) : data ? (
        <>
          <TimeChart
            label="CPU utilization"
            unit="%"
            height={170}
            series={[
              {
                name: "CPU, average per 5 min",
                tone: "info",
                points: series("cpu"),
              },
            ]}
            limits={[{ value: 90, label: "90%", tone: "warn" }]}
          />
          <TimeChart
            label="Network"
            unit="bytes"
            height={150}
            series={[
              { name: "In, per 5 min", tone: "info", points: series("net_in") },
              {
                name: "Out, per 5 min",
                tone: "primary",
                dashed: true,
                points: series("net_out"),
              },
            ]}
          />
          <span className="dk-note">
            {data.source}. Gaps are periods without a point.
          </span>
        </>
      ) : (
        <Loading />
      )}
    </>
  );
}

export function AccountsView({
  list,
  reload,
}: {
  list: Account[];
  reload: () => void;
}) {
  const role = useAuth().me?.user.role;
  const admin = role === "admin";
  const canTest = admin || role === "soc_lead" || role === "engineer";
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const [read, setRead] = useState<Record<string, unknown> | null>(null);
  const act = async (id: string, what: "doctor" | "refresh" | "remove") => {
    if (
      what === "remove" &&
      !window.confirm(
        "Remove this AWS account from OpsX? Its stored inventory and metrics go too. Nothing changes in AWS.",
      )
    )
      return;
    setBusy(id + what);
    setErr(null);
    try {
      if (what === "remove") await api.del(`/aws/accounts/${id}`);
      else if (what === "refresh")
        setRead(await api.post(`/aws/accounts/${id}/refresh`));
      else await api.post(`/aws/accounts/${id}/doctor`);
      reload();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(null);
    }
  };
  return (
    <>
      <ErrorNote error={err} />
      <div className="dk-page">
        {list.map((a) => (
          <Card
            key={a.id}
            title={a.name}
            tag={
              <Tag
                tone={
                  a.status === "ok"
                    ? "ok"
                    : a.status === "partial"
                      ? "warn"
                      : a.status === "failed"
                        ? "bad"
                        : "unk"
                }
              >
                {a.status === "ok"
                  ? "Doctor passed"
                  : a.status === "partial"
                    ? "Some permissions missing"
                    : a.status === "failed"
                      ? "Doctor failed"
                      : "Doctor not run"}
              </Tag>
            }
          >
            <div className="dk-tiles">
              <span className="dk-tile">
                Account<b className="mono">{a.account_id ?? "not confirmed"}</b>
                <span>
                  {a.expected_account_id
                    ? `registered ${a.expected_account_id}`
                    : "no account ID registered"}
                </span>
              </span>
              <span className="dk-tile">
                Signs in with
                <b>
                  {a.auth_mode === "assume_role"
                    ? "Assumed role"
                    : "Instance role / default chain"}
                </b>
                <span>{a.identity ?? "identity not checked"}</span>
              </span>
              <span className="dk-tile">
                Regions
                <b>
                  {a.region_mode === "all"
                    ? a.enabled_regions
                      ? `All enabled (${a.enabled_regions.length})`
                      : "All enabled"
                    : a.regions.join(", ")}
                </b>
                <span>home {a.regions[0]}</span>
              </span>
              <span className="dk-tile">
                Customers
                <b>
                  {a.customers.length
                    ? a.customers.map((c) => c.name).join(", ")
                    : "none linked"}
                </b>
              </span>
              <span className="dk-tile">
                Discovered
                <b>{a.resources} resources</b>
                <span>
                  {a.instances} instances · {a.volumes} volumes
                </span>
              </span>
            </div>
            {a.doctor && (
              <ul className="dk-lines dk-story">
                {a.doctor
                  .filter((s) => !s.name.startsWith("Coverage · "))
                  .map((s) => (
                    <li key={s.name}>
                      <Tag
                        tone={
                          s.state === "ok"
                            ? "ok"
                            : s.state === "warn"
                              ? "warn"
                              : s.state === "fail"
                                ? "bad"
                                : "unk"
                        }
                      >
                        {s.state === "ok"
                          ? "OK"
                          : s.state === "warn"
                            ? "Missing"
                            : s.state === "fail"
                              ? "Failed"
                              : "Skipped"}
                      </Tag>
                      <span>
                        <strong>{s.name}</strong> {s.detail}
                        {s.fix ? (
                          <span
                            className="dk-note"
                            style={{ display: "block" }}
                          >
                            Fix: {s.fix}
                          </span>
                        ) : null}
                      </span>
                    </li>
                  ))}
              </ul>
            )}
            {a.doctor?.some((s) => s.name.startsWith("Coverage · ")) && (
              <Disclosure
                title="Doctor: permission per service"
                note={`${a.doctor.filter((s) => s.name.startsWith("Coverage · ") && s.state === "ok").length} of ${a.doctor.filter((s) => s.name.startsWith("Coverage · ")).length} allowed`}
              >
                <ul className="dk-lines">
                  {a.doctor
                    .filter((s) => s.name.startsWith("Coverage · "))
                    .map((s) => (
                      <li key={s.name}>
                        <Tag tone={s.state === "ok" ? "ok" : "warn"}>
                          {s.state === "ok" ? "OK" : "Missing"}
                        </Tag>
                        <span>
                          <strong>{s.name.slice("Coverage · ".length)}</strong>{" "}
                          {s.detail}
                          {s.fix ? (
                            <span
                              className="dk-note"
                              style={{ display: "block" }}
                            >
                              Fix: {s.fix}
                            </span>
                          ) : null}
                        </span>
                      </li>
                    ))}
                </ul>
              </Disclosure>
            )}
            <CoveragePanel account={a} admin={admin} onChanged={reload} />
            <span className="dk-cust-foot">
              <span className="dk-note">
                {a.doctor_at
                  ? `Doctor ran ${sinceAgo(a.doctor_at)}`
                  : "Run the doctor before OpsX reads anything"}
              </span>
              <span style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                {canTest && (
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    disabled={!!busy}
                    onClick={() => act(a.id, "doctor")}
                  >
                    {busy === a.id + "doctor"
                      ? "Checking…"
                      : "Run Connection Doctor"}
                  </button>
                )}
                {canTest && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={
                      !!busy || !["ok", "partial"].includes(a.status ?? "")
                    }
                    onClick={() => act(a.id, "refresh")}
                  >
                    {busy === a.id + "refresh" ? "Reading…" : "Read now"}
                  </button>
                )}
                {admin && (
                  <button
                    type="button"
                    className="btn btn-sm btn-danger"
                    disabled={!!busy}
                    onClick={() => act(a.id, "remove")}
                  >
                    Remove
                  </button>
                )}
              </span>
            </span>
            {read && busy === null && (
              <p className="dk-note" style={{ margin: 0 }}>
                Queued: the aws-collector reads every service on its next cycle
                (within a minute), then the pages update.
              </p>
            )}
          </Card>
        ))}
        {admin ? (
          <NewAccount onDone={reload} />
        ) : (
          list.length === 0 && (
            <EmptyState title="No AWS account connected">
              An admin connects an account here.
            </EmptyState>
          )
        )}
      </div>
    </>
  );
}

export function NewAccount({ onDone }: { onDone: () => void }) {
  const { rows } = usePortfolio();
  const [f, setF] = useState({
    name: "",
    mode: "default_chain" as "default_chain" | "assume_role",
    regions: "eu-north-1",
    regionMode: "all" as "all" | "list",
    expected: "",
    roleArn: "",
    externalId: "",
    customers: [] as string[],
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      await api.post("/aws/accounts", {
        name: f.name,
        authMode: f.mode,
        regions: f.regions.split(/[\s,]+/).filter(Boolean),
        regionMode: f.regionMode,
        expectedAccountId: f.expected || undefined,
        ...(f.mode === "assume_role"
          ? { roleArn: f.roleArn, externalId: f.externalId || undefined }
          : {}),
        customerIds: f.customers,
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
      title="Connect an AWS account"
      tag={
        <span className="dk-note">read-only · temporary credentials only</span>
      }
    >
      <form className="dk-form" onSubmit={submit}>
        <label>
          Name
          <input
            required
            value={f.name}
            onChange={(e) => setF({ ...f, name: e.target.value })}
            placeholder="AWS lab (Stockholm)"
          />
        </label>
        <label>
          Account ID
          <input
            value={f.expected}
            onChange={(e) => setF({ ...f, expected: e.target.value.trim() })}
            placeholder="12 digits"
            inputMode="numeric"
          />
        </label>
        <label>
          Regions to read
          <select
            value={f.regionMode}
            onChange={(e) =>
              setF({ ...f, regionMode: e.target.value as "all" | "list" })
            }
          >
            <option value="all">All Regions enabled in the account</option>
            <option value="list">Only the Regions listed</option>
          </select>
        </label>
        <label>
          {f.regionMode === "all" ? "Home Region" : "Regions (first = home)"}
          <input
            required
            value={f.regions}
            onChange={(e) => setF({ ...f, regions: e.target.value })}
            placeholder="eu-north-1"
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
              Assume a role in another account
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
                placeholder="arn:aws:iam::123456789012:role/OpsXReadOnly"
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
        {rows && rows.length > 0 && (
          <label>
            Customers
            <select
              multiple
              value={f.customers}
              onChange={(e) =>
                setF({
                  ...f,
                  customers: [...e.target.selectedOptions].map((o) => o.value),
                })
              }
              style={{ minHeight: 64 }}
            >
              {rows.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <button className="btn btn-primary btn-sm" disabled={busy}>
          {busy ? "Saving…" : "Connect"}
        </button>
      </form>
      <ErrorNote error={err} />
      <span className="dk-note">
        The role needs only Describe / Get / List permissions: after connecting,
        copy the exact policy from the account's coverage section. The role ARN
        and external ID are encrypted and never shown again. Nothing is read
        until the Connection Doctor passes. OpsX never enables a Region or an
        AWS service.
      </span>
    </Card>
  );
}

