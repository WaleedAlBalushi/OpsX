import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api } from "../api";
import { ErrorNote, Loading, useLoad } from "../ui";
import { sinceAgo } from "../console/ui";
import { DataTable, Disclosure, Drawer, EmptyState } from "../console/ds";
import { Card, Tag, type DeckTone } from "../console/deck";
import "./aws.css";
import { Explain } from "../app/explain";

// AWS Account Intelligence A1: coverage (what OpsX can see), the generated IAM policy, and the Resource Explorer.
// Owner APIs: /api/aws/collectors, /api/aws/accounts/:id/coverage, /policy, /scope, /api/aws/inventory.
// Every row here was read from AWS; a permission error is shown as such, never as an empty account.

export interface Collector {
  id: string;
  title: string;
  service: string;
  category: string;
  categoryLabel: string;
  types: string[];
  scope: "regional" | "global";
  actions: string[];
  intervalMin: number;
}
export interface CoverageRow {
  region: string;
  collector: string;
  state: CovState;
  count: number | null;
  last_attempt: string | null;
  last_success: string | null;
  error: string | null;
  missing_action: string | null;
  note: string | null;
  denial: Denial | null;
}
// Why AWS refused a read (server: aws/denial.ts). iamFixes is true only for a missing IAM allow.
export interface Denial {
  cause: string;
  label: string;
  fix: string;
  iamFixes: boolean;
}
export type CovState =
  | "complete"
  | "partial"
  | "denied"
  | "not_enabled"
  | "not_supported"
  | "failed"
  | "never";
export interface Coverage {
  regions: string[];
  regionMode: "all" | "list";
  enabledRegions: string[] | null;
  excludedRegions: string[];
  collectorsOff: string[];
  identity: string | null;
  rows: CoverageRow[];
  collector: {
    heartbeat_at: string;
    last_cycle: {
      tasks: number;
      ok: number;
      failed: number;
      at: string;
    } | null;
  } | null;
  global: string;
}
export interface AccountLite {
  id: string;
  name: string;
  status: string | null;
  regions: string[];
  /** Everything AWS listed for the account, modelled or not (the inventory list counts only what OpsX models). */
  resources?: number;
}

export const COV: Record<
  CovState,
  { word: string; tone: DeckTone; means: string }
> = {
  complete: {
    word: "Complete",
    tone: "ok",
    means: "Read in full on the last attempt.",
  },
  partial: {
    word: "Partial",
    tone: "warn",
    means: "Read, but the listing stopped at OpsX's page limit.",
  },
  denied: {
    word: "No permission",
    tone: "bad",
    means: "AWS refused the read. What exists here is unknown, not empty.",
  },
  not_enabled: {
    word: "Not enabled",
    tone: "unk",
    means:
      "The AWS service isn't turned on in this account. OpsX never turns it on.",
  },
  not_supported: {
    word: "Not available",
    tone: "unk",
    means: "The Region isn't enabled, or the service isn't offered there.",
  },
  failed: {
    word: "Read failed",
    tone: "bad",
    means:
      "The last read failed (network, throttling or an AWS error). Older data stays, marked by its age.",
  },
  never: {
    word: "Not read yet",
    tone: "unk",
    means: "The collector hasn't run here yet.",
  },
};

export const TYPE_LABEL: Record<string, string> = {
  ec2_instance: "EC2 instance",
  ebs_volume: "EBS volume",
  ebs_snapshot: "EBS snapshot",
  ami: "AMI",
  network_interface: "Network interface",
  elastic_ip: "Elastic IP",
  security_group: "Security group",
  network_acl: "Network ACL",
  vpc: "VPC",
  subnet: "Subnet",
  route_table: "Route table",
  internet_gateway: "Internet gateway",
  egress_only_igw: "Egress-only internet gateway",
  nat_gateway: "NAT gateway",
  vpc_endpoint: "VPC endpoint",
  vpc_peering: "VPC peering",
  transit_gateway: "Transit gateway",
  tgw_attachment: "Transit gateway attachment",
  vpn_connection: "VPN connection",
  vpn_gateway: "Virtual private gateway",
  customer_gateway: "Customer gateway",
  load_balancer: "Load balancer",
  target_group: "Target group",
  autoscaling_group: "Auto Scaling group",
  rds_instance: "RDS instance",
  rds_cluster: "RDS / Aurora cluster",
  lambda_function: "Lambda function",
  ecs_cluster: "ECS cluster",
  ecs_service: "ECS service",
  eks_cluster: "EKS cluster",
  dynamodb_table: "DynamoDB table",
  efs_file_system: "EFS file system",
  backup_vault: "Backup vault",
  backup_plan: "Backup plan",
  route53_zone: "Route 53 hosted zone",
  cloudfront_distribution: "CloudFront distribution",
  api_gateway: "API Gateway API",
  s3_bucket: "S3 bucket",
  aws_other: "Other (Resource Explorer)",
  iam_user: "IAM user",
  iam_group: "IAM group",
  iam_role: "IAM role",
  iam_policy: "IAM policy",
  iam_credentials: "IAM user sign-in",
  iam_account: "Account settings",
  access_analyzer_finding: "Access Analyzer finding",
  securityhub_finding: "Security Hub finding",
  guardduty_finding: "GuardDuty finding",
  inspector_finding: "Inspector finding",
  cloudtrail_trail: "CloudTrail trail",
  config_recorder: "Config recorder",
  kms_key: "KMS key",
  waf_web_acl: "WAF web ACL",
  s3_bucket_security: "S3 bucket settings",
  cloudwatch_alarm: "CloudWatch alarm",
  org_account: "Organization account",
};
export const typeLabel = (t: string) => TYPE_LABEL[t] ?? t.replace(/_/g, " ");

const covTag = (s: CovState | undefined) => {
  const c = COV[s ?? "never"];
  return <Tag tone={c.tone}>{c.word}</Tag>;
};

// --- Reads that didn't complete ------------------------------------------------------------------------------------------

export interface Gap {
  account?: string;
  region: string;
  collector: string;
  title: string;
  state: CovState;
  missing_action: string | null;
}

// Shown above any list or counter built from discovery: a read without permission (or failed, or not done yet) means
// that part of the account is unknown. It must never read as "nothing there".
export function ReadGaps({ gaps, what }: { gaps: Gap[]; what: string }) {
  const [open, setOpen] = useState(false);
  if (!gaps.length) return null;
  const of = (s: CovState) => [
    ...new Set(gaps.filter((g) => g.state === s).map((g) => g.title)),
  ];
  const parts: Array<[CovState, string]> = [
    ["denied", "no permission"],
    ["failed", "read failed"],
    ["never", "not read yet"],
    ["not_enabled", "service not enabled in AWS"],
    ["not_supported", "not available in the Region"],
  ];
  const blind = of("denied").length + of("failed").length + of("never").length;
  // One line by default (redesign): the verdict and "unknown, not empty"; which reads, and why, behind Details.
  return (
    <div className="aws-topo-fresh aws-gaps" role="status">
      <Tag tone={blind ? "warn" : "unk"}>
        {blind ? "Incomplete picture" : "Some services not enabled"}
      </Tag>
      <span>
        {blind > 0 ? (
          <>
            {blind} read{blind === 1 ? "" : "s"} missing: what exists there is <b>unknown, not empty</b>.{" "}
          </>
        ) : (
          "Not enabled in AWS: nothing to read there. "
        )}
        <button type="button" className="aws-link" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          {open ? "Hide details" : "Details"}
        </button>
      </span>
      {open && (
      <span className="aws-gaps-detail">
        {blind > 0 && <>{what} below is affected. </>}
        {parts.map(([s, word]) => {
          const list = of(s);
          return list.length ? (
            <span key={s} title={list.join("\n")}>
              <b>{word}</b>: {list.slice(0, 6).join(", ")}
              {list.length > 6 ? ` and ${list.length - 6} more` : ""}.{" "}
            </span>
          ) : null;
        })}
        {of("denied").length > 0 && (
          <Link to="/aws/accounts?view=accounts">See the permissions to add</Link>
        )}
      </span>
      )}
    </div>
  );
}

// The exact read-only permissions an AWS administrator has to add, built from what AWS refused. OpsX can't (and
// mustn't) change IAM itself.
type Refused = { title: string; region: string; refused: string | null; needs: string[]; error: string | null; denial: Denial | null };

// Refused reads grouped by their real cause (aws/denial.ts). Only a missing IAM allow gets "add this permission";
// an SCP, explicit deny, boundary or session policy is explained with who can change it; an unstated cause keeps
// AWS's original error. OpsX never changes IAM or SCPs.
function MissingPermissions({ accountId, identity, denied, actions, total }: { accountId: string; identity: string | null; denied: Refused[]; actions: string[]; total: number }) {
  const [copied, setCopied] = useState<string | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const m = identity?.match(/:(assumed-role|role|user)\/([^/]+)/);
  const who = m ? `${m[1] === "user" ? "IAM user" : "role"} ${m[2]}` : "the role OpsX signs in with";
  const iam = denied.filter((d) => !d.denial || d.denial.iamFixes);
  const blocked = denied.filter((d) => d.denial && !d.denial.iamFixes && d.denial.cause !== "unknown");
  const unknown = denied.filter((d) => d.denial?.cause === "unknown");
  const byCause = new Map<string, Refused[]>();
  for (const d of blocked) byCause.set(d.denial!.cause, [...(byCause.get(d.denial!.cause) ?? []), d]);
  const copy = async (what: "policy" | "actions") => {
    setErr(null);
    try {
      const text = what === "actions" ? actions.join("\n") : JSON.stringify((await api.get<{ document: unknown }>(`/aws/accounts/${accountId}/policy`)).document, null, 2);
      await navigator.clipboard.writeText(text);
      setCopied(what);
    } catch (e) {
      setErr(e);
    }
  };
  const parts = [iam.length && `${iam.length} need an IAM permission`, blocked.length && `${blocked.length} blocked by a policy IAM can't override`, unknown.length && `${unknown.length} cause not stated by AWS`].filter(Boolean);
  return (
    <Card title="Access refused by AWS" tag={<Tag tone="bad">{denied.length} of {total} reads</Tag>} wide>
      <p className="dk-note">
        AWS refused these reads for <b>{who}</b>: {parts.join(" · ")}. Until they work, those parts of the account are unknown to OpsX, never empty or clean.
      </p>
      {[...byCause.entries()].map(([cause, rows]) => (
        <div key={cause} className="aws-cause">
          <p>
            <Tag tone="warn">{rows[0]!.denial!.label}</Tag> <b>{[...new Set(rows.map((r) => r.title))].join(", ")}</b>
          </p>
          <p className="dk-note">{rows[0]!.denial!.fix}</p>
          <Disclosure title="AWS's own error">
            {rows.map((r) => (
              <p key={`${r.title}${r.region}`} className="mono small aws-err">
                {r.region}: {r.error ?? "no message"}
              </p>
            ))}
          </Disclosure>
        </div>
      ))}
      {unknown.length > 0 && (
        <div className="aws-cause">
          <p>
            <Tag tone="unk">Refused, cause not stated</Tag> <b>{[...new Set(unknown.map((r) => r.title))].join(", ")}</b>
          </p>
          <p className="dk-note"><Explain>{"AWS didn't say which policy refused it. It may be a missing IAM permission (actions below), an SCP or a boundary: check before changing IAM."}</Explain></p>
          <Disclosure title="AWS's own error">
            {unknown.map((r) => (
              <p key={`${r.title}${r.region}`} className="mono small aws-err">
                {r.region}: {r.error ?? "no message"}
              </p>
            ))}
          </Disclosure>
        </div>
      )}
      {(iam.length > 0 || unknown.length > 0) && actions.length > 0 && (
        <Disclosure title={`Add IAM permissions (${actions.length} actions${unknown.length && !iam.length ? ", only if the check above shows IAM is the cause" : ""})`} open={iam.length > 0}>
          <ol className="aws-steps">
            <li>
              <button type="button" className="btn btn-sm" onClick={() => void copy("policy")}>
                {copied === "policy" ? "Copied" : "Copy the full policy JSON"}
              </button>{" "}
              Every action OpsX uses for the collectors switched on; Describe / List / Get only.
            </li>
            <li>
              An AWS administrator opens <b>IAM › Roles › {m ? m[2] : "the OpsX role"} › Permissions</b>, edits the OpsX policy (JSON tab), replaces its content with the copied policy and
              saves.
            </li>
            <li>
              Back here: <b>Run Connection Doctor</b>, then <b>Read now</b>.
            </li>
          </ol>
          <DataTable
            rows={[...iam, ...unknown]}
            rowKey={(d) => `${d.title}|${d.region}`}
            pageSize={40}
            columns={[
              { key: "t", head: "Read", cell: (d) => d.title, sort: (d) => d.title },
              { key: "r", head: "Region", cell: (d) => d.region },
              { key: "x", head: "AWS refused", cell: (d) => <span className="mono">{d.refused ?? "not named by AWS"}</span> },
              { key: "n", head: "Actions this read needs", cell: (d) => <span className="mono">{d.needs.join(", ")}</span> },
            ]}
          />
          <p className="dk-note">
            <button type="button" className="aws-link" onClick={() => void copy("actions")}>
              {copied === "actions" ? "Copied" : `Copy only the ${actions.length} missing actions`}
            </button>
          </p>
        </Disclosure>
      )}
      <ErrorNote error={err} />
      <p className="dk-note"><Explain>{"A read you don't want can be switched off under Scope instead. OpsX never enables an AWS service and never changes IAM or SCPs."}</Explain></p>
    </Card>
  );
}

// --- Coverage ----------------------------------------------------------------------------------------------------------

export function CoveragePanel({
  account,
  admin,
  onChanged,
}: {
  account: AccountLite;
  admin: boolean;
  onChanged: () => void;
}) {
  const cols = useLoad(() => api.get<Collector[]>("/aws/collectors"), []);
  const cov = useLoad(
    () => api.get<Coverage>(`/aws/accounts/${account.id}/coverage`),
    [account.id],
  );
  const [showPolicy, setShowPolicy] = useState(false);
  if (cols.error || cov.error)
    return <ErrorNote error={cols.error ?? cov.error} />;
  if (!cols.data || !cov.data) return <Loading />;
  const c = cov.data;
  const byKey = new Map(c.rows.map((r) => [`${r.region}|${r.collector}`, r]));
  const on = cols.data.filter((x) => !c.collectorsOff.includes(x.id));
  const cells = on.flatMap((x) =>
    (x.scope === "global" ? [c.global] : c.regions).map(
      (r) => byKey.get(`${r}|${x.id}`)?.state ?? "never",
    ),
  );
  const counts = cells.reduce<Record<string, number>>(
    (m, s) => ({ ...m, [s]: (m[s] ?? 0) + 1 }),
    {},
  );
  const verdict: { tone: DeckTone; word: string } =
    !cells.length || counts.never === cells.length
      ? { tone: "unk", word: "Unknown: nothing read yet" }
      : (counts.complete ?? 0) === cells.length
        ? { tone: "ok", word: "Complete" }
        : { tone: "warn", word: "Partial" };
  const alive =
    c.collector &&
    Date.now() - new Date(c.collector.heartbeat_at).getTime() < 3 * 60_000;
  const lastOk =
    c.rows
      .map((r) => r.last_success)
      .filter(Boolean)
      .sort()
      .at(-1) ?? null;
  const categories = [...new Set(on.map((x) => x.categoryLabel))];
  const cellsOf = (x: Collector) =>
    (x.scope === "global" ? [c.global] : c.regions).map((r) => ({
      region: r,
      row: byKey.get(`${r}|${x.id}`),
    }));
  const denied = on.flatMap((x) =>
    cellsOf(x)
      .filter((k) => k.row?.state === "denied")
      .map((k) => ({
        title: x.title,
        region: k.region,
        refused: k.row?.missing_action ?? null,
        needs: x.actions,
        error: k.row?.error ?? null,
        denial: k.row?.denial ?? null,
      })),
  );
  // Actions already proven to work (a read that completed uses them) aren't asked for again.
  const proven = new Set(
    on
      .filter((x) =>
        cellsOf(x).every(
          (k) => k.row?.state === "complete" || k.row?.state === "partial",
        ),
      )
      .flatMap((x) => x.actions),
  );
  const missingActions = [
    ...new Set(
      on
        .filter((x) => cellsOf(x).some((k) => k.row?.state === "denied" && (!k.row.denial || k.row.denial.iamFixes || k.row.denial.cause === "unknown")))
        .flatMap((x) => x.actions)
        .filter((a) => !proven.has(a)),
    ),
  ].sort();
  return (
    <div className="aws-cov">
      <div className="dk-tiles">
        <span className="dk-tile">
          Picture of this account
          <b>
            <Tag tone={verdict.tone}>{verdict.word}</Tag>
          </b>
          <span>
            {counts.complete ?? 0} of {cells.length} reads complete
            {counts.denied ? ` · ${counts.denied} without permission` : ""}
            {counts.not_enabled ? ` · ${counts.not_enabled} not enabled` : ""}
            {counts.failed ? ` · ${counts.failed} failed` : ""}
          </span>
        </span>
        <span className="dk-tile">
          Regions checked
          <b>{c.regions.join(", ")}</b>
          <span>
            {c.regionMode === "all"
              ? c.enabledRegions
                ? `All ${c.enabledRegions.length} enabled Regions${c.excludedRegions.length ? `, minus ${c.excludedRegions.length} excluded` : ""}`
                : "All enabled Regions (not read yet: using the home Region)"
              : "Only the listed Regions"}
          </span>
        </span>
        <span className="dk-tile">
          Last successful discovery<b>{lastOk ? sinceAgo(lastOk) : "never"}</b>
          <span>
            Collector{" "}
            {alive
              ? `running · last cycle ${c.collector?.last_cycle ? sinceAgo(c.collector.last_cycle.at) : "starting"}`
              : c.collector
                ? `not seen since ${sinceAgo(c.collector.heartbeat_at)}`
                : "never started"}
          </span>
        </span>
      </div>
      {!alive && (
        <p className="dk-note">
          The aws-collector container isn't running, so nothing new is read.
          Start it with <span className="mono">cli/opsxctl start</span>. Splunk
          monitoring is not affected.
        </p>
      )}
      {denied.length > 0 && (
        <MissingPermissions
          accountId={account.id}
          identity={c.identity}
          denied={denied}
          actions={missingActions}
          total={cells.length}
        />
      )}
      <Disclosure
        title="Coverage by service and Region"
        note={`${on.length} collectors · ${categories.length} categories`}
        open={!!counts.denied || !!counts.failed}
      >
        <div className="ds-scroll">
          <table className="ds-table aws-matrix">
            <thead>
              <tr>
                <th>Service</th>
                {c.regions.map((r) => (
                  <th key={r}>{r}</th>
                ))}
                <th>Global</th>
              </tr>
            </thead>
            <tbody>
              {categories.map((cat) => (
                <CategoryRows
                  key={cat}
                  cat={cat}
                  cols={on.filter((x) => x.categoryLabel === cat)}
                  regions={c.regions}
                  global={c.global}
                  byKey={byKey}
                />
              ))}
            </tbody>
          </table>
        </div>
        <p className="dk-note">
          {Object.entries(COV).map(([k, v]) => (
            <span key={k} style={{ marginRight: 12 }}>
              <b>{v.word}</b>: {v.means}
            </span>
          ))}
        </p>
      </Disclosure>
      <Disclosure
        title="Read-only IAM policy for this scope"
        note="exactly the actions of the collectors switched on"
      >
        {showPolicy ? (
          <PolicyView accountId={account.id} />
        ) : (
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setShowPolicy(true)}
          >
            Show policy
          </button>
        )}
      </Disclosure>
      {admin && (
        <Disclosure
          title="Scope: Regions and collectors"
          note="admin only · never enables anything in AWS"
        >
          <ScopeEditor
            account={account}
            cov={c}
            collectors={cols.data}
            onSaved={() => {
              cov.reload();
              onChanged();
            }}
          />
        </Disclosure>
      )}
    </div>
  );
}

function CategoryRows({
  cat,
  cols,
  regions,
  global,
  byKey,
}: {
  cat: string;
  cols: Collector[];
  regions: string[];
  global: string;
  byKey: Map<string, CoverageRow>;
}) {
  return (
    <>
      <tr className="aws-matrix-cat">
        <th colSpan={regions.length + 2}>{cat}</th>
      </tr>
      {cols.map((x) => (
        <tr key={x.id}>
          <td>
            {x.title}
            <span className="dk-note mono" style={{ display: "block" }}>
              every {x.intervalMin} min
            </span>
          </td>
          {(x.scope === "global" ? regions.map(() => null) : regions).map(
            (r, i) =>
              r ? (
                <Cell key={r} row={byKey.get(`${r}|${x.id}`)} />
              ) : (
                <td key={`g${i}`} className="dk-note">
                  —
                </td>
              ),
          )}
          {x.scope === "global" ? (
            <Cell row={byKey.get(`${global}|${x.id}`)} />
          ) : (
            <td className="dk-note">—</td>
          )}
        </tr>
      ))}
    </>
  );
}

function Cell({ row }: { row: CoverageRow | undefined }) {
  const title = row
    ? [
        COV[row.state].means,
        row.missing_action ? `Missing: ${row.missing_action}` : "",
        row.note ?? "",
        row.error ?? "",
        row.last_attempt ? `Tried ${sinceAgo(row.last_attempt)}` : "",
      ]
        .filter(Boolean)
        .join("\n")
    : COV.never.means;
  return (
    <td title={title}>
      {covTag(row?.state)}
      {row?.count !== null &&
      row?.count !== undefined &&
      (row.state === "complete" || row.state === "partial") ? (
        <span className="dk-note"> {row.count}</span>
      ) : null}
      {row?.missing_action && (
        <span className="dk-note mono aws-miss">{row.missing_action}</span>
      )}
    </td>
  );
}

function PolicyView({ accountId }: { accountId: string }) {
  const p = useLoad(
    () =>
      api.get<{
        document: unknown;
        lines: Array<{ action: string; scope: string; usedBy: string[] }>;
        regions: string[] | null;
      }>(`/aws/accounts/${accountId}/policy`),
    [accountId],
  );
  const [copied, setCopied] = useState(false);
  if (p.error) return <ErrorNote error={p.error} />;
  if (!p.data) return <Loading />;
  const text = JSON.stringify(p.data.document, null, 2);
  return (
    <>
      <p className="dk-note"><Explain>{`Attach this to the OpsX role (instance role or assumed role). Describe / List / Get-metadata actions only: no data, object, secret or log reads. ${p.data.regions ? `Regional reads are limited to ${p.data.regions.join(", ")}.` : "Regional reads aren't limited to Regions until the enabled Regions are known."}`}</Explain></p>
      <button
        type="button"
        className="btn btn-sm"
        onClick={() => {
          void navigator.clipboard?.writeText(text).then(() => setCopied(true));
        }}
      >
        {copied ? "Copied" : "Copy policy JSON"}
      </button>
      <pre className="aws-pre">{text}</pre>
      <DataTable
        rows={p.data.lines}
        rowKey={(l) => l.action}
        pageSize={60}
        columns={[
          {
            key: "a",
            head: "Action",
            cell: (l) => <span className="mono">{l.action}</span>,
            sort: (l) => l.action,
          },
          {
            key: "s",
            head: "Scope",
            cell: (l) => (l.scope === "global" ? "Global" : "Regions in scope"),
          },
          { key: "u", head: "Needed for", cell: (l) => l.usedBy.join(", ") },
        ]}
      />
    </>
  );
}

function ScopeEditor({
  account,
  cov,
  collectors,
  onSaved,
}: {
  account: AccountLite;
  cov: Coverage;
  collectors: Collector[];
  onSaved: () => void;
}) {
  const [mode, setMode] = useState(cov.regionMode);
  const [regions, setRegions] = useState(account.regions.join(", "));
  const [excluded, setExcluded] = useState<string[]>(cov.excludedRegions);
  const [off, setOff] = useState<string[]>(cov.collectorsOff);
  const [find, setFind] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      await api.patch(`/aws/accounts/${account.id}/scope`, {
        regionMode: mode,
        regions: regions.split(/[\s,]+/).filter(Boolean),
        excludedRegions: excluded,
        collectorsOff: off,
      });
      onSaved();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };
  const toggle = (list: string[], v: string) =>
    list.includes(v) ? list.filter((x) => x !== v) : [...list, v];
  return (
    <div className="dk-form aws-scope">
      <label>
        Regions to read
        <select
          value={mode}
          onChange={(e) => setMode(e.target.value as "all" | "list")}
        >
          <option value="all">All Regions enabled in the account</option>
          <option value="list">Only the Regions listed</option>
        </select>
      </label>
      <label>
        {mode === "all" ? "Home Region (first)" : "Regions (first = home)"}
        <input value={regions} onChange={(e) => setRegions(e.target.value)} />
      </label>
      {mode === "all" && cov.enabledRegions && (
        <fieldset className="aws-checks">
          <legend>Enabled Regions: untick to exclude</legend>
          {cov.enabledRegions.map((r) => (
            <label key={r}>
              <input
                type="checkbox"
                checked={!excluded.includes(r)}
                onChange={() => setExcluded(toggle(excluded, r))}
              />{" "}
              {r}
            </label>
          ))}
        </fieldset>
      )}
      {/* Part 2: collectors by service category, searchable, each category switchable at once (was one wall of
          checkboxes). An unticked collector stops reading and leaves the IAM policy. */}
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">Collectors: untick to stop reading (and drop from the policy)</legend>
        <input type="search" aria-label="Search collectors" placeholder="Search collectors" value={find} onChange={(e) => setFind(e.target.value)} style={{ maxWidth: 280 }} />
        {[...new Set(collectors.map((x) => x.categoryLabel))].map((cat) => {
          const all = collectors.filter((x) => x.categoryLabel === cat);
          const list = all.filter((x) => !find.trim() || `${x.title} ${x.id} ${x.service}`.toLowerCase().includes(find.trim().toLowerCase()));
          if (!list.length) return null;
          const on = all.filter((x) => !off.includes(x.id)).length;
          return (
            <details key={cat} open={!!find.trim() || on < all.length} className="rounded-lg border px-3 py-2">
              <summary className="flex cursor-pointer items-center gap-2 text-sm">
                <span className="font-medium">{cat}</span>
                <span className="text-xs text-muted-foreground">{on} of {all.length} on</span>
                <span className="ml-auto flex gap-2 text-xs">
                  <button type="button" className="text-primary hover:underline" onClick={(e) => { e.preventDefault(); setOff(off.filter((id) => !all.some((x) => x.id === id))); }}>All on</button>
                  <button type="button" className="text-primary hover:underline" onClick={(e) => { e.preventDefault(); setOff([...new Set([...off, ...all.map((x) => x.id)])]); }}>All off</button>
                </span>
              </summary>
              <div className="mt-2 grid gap-x-4 gap-y-1 sm:grid-cols-2 xl:grid-cols-3">
                {list.map((x) => (
                  <label key={x.id} title={`${x.id} · ${x.scope} · every ${x.intervalMin} min · ${x.actions.join(", ")}`} className="min-w-0">
                    <input type="checkbox" checked={!off.includes(x.id)} onChange={() => setOff(toggle(off, x.id))} />
                    <span className="truncate">{x.title}</span>
                  </label>
                ))}
              </div>
            </details>
          );
        })}
      </fieldset>
      <button
        type="button"
        className="btn btn-primary btn-sm"
        disabled={busy}
        onClick={save}
      >
        {busy ? "Saving…" : "Save scope"}
      </button>
      <ErrorNote error={err} />
      <span className="dk-note">
        OpsX never enables a Region or an AWS service. Disabled Regions stay
        disabled.
      </span>
    </div>
  );
}

// --- Resource Explorer -------------------------------------------------------------------------------------------------

export interface InvRow {
  id: string;
  account_id: string;
  account: string;
  region: string;
  type: string;
  resource_id: string;
  name: string | null;
  state: string | null;
  tags: Record<string, string>;
  category: string;
  service: string;
  source: "api" | "config" | "resource_explorer";
  collector: string;
  arn: string | null;
  observed_at: string;
  first_seen: string;
  gone_at: string | null;
  resource_type: string | null;
}

const CATS = [
  { value: "network", label: "Networking" },
  { value: "compute", label: "Compute" },
  { value: "storage", label: "Storage" },
  { value: "database", label: "Databases" },
  { value: "identity", label: "Identity" },
  { value: "security", label: "Security" },
  { value: "monitoring", label: "Monitoring" },
  { value: "other", label: "Other services" },
];

export function ResourceExplorerView({
  accounts,
  initialCategory,
}: {
  accounts: AccountLite[];
  initialCategory?: string;
}) {
  const nav = useNavigate();
  const [account, setAccount] = useState("");
  const [category, setCategory] = useState(initialCategory ?? "");
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const [gone, setGone] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const inv = useLoad(
    () =>
      api.get<{
        rows: InvRow[];
        facets: Array<{
          category: string;
          type: string;
          region: string;
          n: number;
        }>;
        limit: number;
        gaps: Gap[];
      }>(
        `/aws/inventory?${new URLSearchParams({ ...(account ? { accountId: account } : {}), ...(category ? { category } : {}), ...(query ? { q: query } : {}), ...(gone ? { gone: "1" } : {}) })}`,
      ),
    [account, category, query, gone],
  );
  const rows = inv.data?.rows ?? [];
  const typeOptions = useMemo(
    () =>
      [...new Set(rows.map((r) => r.type))]
        .sort()
        .map((t) => ({ value: t, label: typeLabel(t) })),
    [rows],
  );
  if (!accounts.length)
    return (
      <EmptyState title="No AWS account connected">
        Connect an account in Accounts & Regions. OpsX lists only what it read.
      </EmptyState>
    );
  return (
    <>
      <form
        className="aws-filters"
        onSubmit={(e) => {
          e.preventDefault();
          setQuery(q.trim());
        }}
      >
        <select
          value={account}
          onChange={(e) => setAccount(e.target.value)}
          aria-label="Account"
        >
          <option value="">All accounts</option>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
        <select
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          aria-label="Category"
        >
          <option value="">All categories</option>
          {CATS.map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </select>
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Name, ID, tag or type"
          aria-label="Search AWS resources"
        />
        <button className="btn btn-sm">Search</button>
        <label className="dk-note">
          <input
            type="checkbox"
            checked={gone}
            onChange={(e) => setGone(e.target.checked)}
          />{" "}
          include deleted
        </label>
      </form>
      <ErrorNote error={inv.error} />
      {inv.data && (
        <ReadGaps
          gaps={inv.data.gaps}
          what={
            category
              ? `The ${CATS.find((x) => x.value === category)?.label.toLowerCase() ?? category} list`
              : "The list"
          }
        />
      )}
      {!inv.data && !inv.error ? (
        <Loading />
      ) : (
        <DataTable
          rows={rows}
          rowKey={(r) => r.id}
          onRow={(r) => nav(`/aws/resource/${r.id}`)}
          selected={open}
          pageSize={50}
          rowLabel={(r) => `${typeLabel(r.type)} ${r.name ?? r.resource_id}`}
          filters={[
            {
              key: "type",
              label: "Type",
              get: (r) => r.type,
              options: typeOptions,
            },
            { key: "region", label: "Region", get: (r) => r.region },
          ]}
          groupBy={{ label: "Type", get: (r) => typeLabel(r.type) }}
          empty={
            <EmptyState title="Nothing found">
              No resource matches. If the account is new, discovery may still be
              running: check coverage in Accounts & Regions. A Region or service
              without permission shows there, never as an empty list here.
            </EmptyState>
          }
          columns={[
            {
              key: "name",
              head: "Resource",
              cell: (r) => (
                <span>
                  <b>{r.name ?? r.resource_id}</b>
                  {r.name && r.name !== r.resource_id && (
                    <span className="dk-note mono" style={{ display: "block" }}>
                      {r.resource_id.length > 60
                        ? `…${r.resource_id.slice(-58)}`
                        : r.resource_id}
                    </span>
                  )}
                </span>
              ),
              sort: (r) => (r.name ?? r.resource_id).toLowerCase(),
            },
            {
              key: "type",
              head: "Type",
              cell: (r) =>
                r.source === "resource_explorer"
                  ? (r.resource_type ?? "Other")
                  : typeLabel(r.type),
              sort: (r) => r.type,
            },
            {
              key: "region",
              head: "Region",
              cell: (r) => r.region,
              sort: (r) => r.region,
            },
            {
              key: "state",
              head: "State",
              cell: (r) =>
                r.gone_at ? (
                  <Tag tone="unk">Deleted {sinceAgo(r.gone_at)}</Tag>
                ) : (
                  (r.state ?? "—")
                ),
            },
            { key: "acct", head: "Account", cell: (r) => r.account },
            {
              key: "seen",
              head: "Read",
              cell: (r) => (
                <span title={r.observed_at}>{sinceAgo(r.observed_at)}</span>
              ),
              sort: (r) => r.observed_at,
            },
          ]}
        />
      )}
      {inv.data && rows.length >= inv.data.limit && (
        <p className="dk-note">
          Showing the first {inv.data.limit}. Narrow with a category or search.
        </p>
      )}
      {open && (
        <ResourceDrawer
          id={open}
          onClose={() => setOpen(null)}
          onOpen={setOpen}
        />
      )}
    </>
  );
}

interface Detail {
  resource: InvRow & {
    config: Record<string, unknown>;
    status: Record<string, unknown> | null;
    status_at: string | null;
    aws_account: string | null;
  };
  links: Array<{
    from_type: string;
    from_id: string;
    relation: string;
    to_type: string;
    to_id: string;
    layer: "configured" | "measured" | "inferred";
    evidence: { call: string; field: string; detail?: string };
    observed_at: string;
    direction: "in" | "out";
    other_row: string | null;
    other_name: string | null;
  }>;
  changes: Array<{
    id: string;
    kind: string;
    at: string;
    source: string;
    fields: string[];
    before: unknown;
    after: unknown;
  }>;
}

const REL: Record<string, [string, string]> = {
  in_vpc: ["in VPC", "contains"],
  in_subnet: ["in subnet", "contains"],
  attached_to: ["attached to", "has attached"],
  uses: ["uses", "used by"],
  associated_with: ["associated with", "associated with"],
  routes_to: ["routes to", "is a route target of"],
  allows_from: ["allows traffic from", "is allowed into"],
  forwards_to: ["forwards to", "receives from"],
  targets: ["targets", "is a target of"],
  member_of: ["member of", "has member"],
  connects: ["connects", "connected by"],
  created_from: ["created from", "source of"],
};

export function ResourceDrawer({
  id,
  onClose,
  onOpen,
}: {
  id: string;
  onClose: () => void;
  onOpen?: (id: string) => void;
}) {
  const d = useLoad(() => api.get<Detail>(`/aws/inventory/${id}`), [id]);
  const r = d.data?.resource;
  return (
    <Drawer
      title={r ? (r.name ?? r.resource_id) : "Resource"}
      sub={r ? `${typeLabel(r.type)} · ${r.region} · ${r.account}` : undefined}
      onClose={onClose}
    >
      <ErrorNote error={d.error} />
      {!d.data && !d.error && <Loading />}
      {r && d.data && (
        <>
          <p>
            <Link className="btn btn-sm" to={`/aws/resource/${id}`}>
              Open Resource 360° <span aria-hidden="true">→</span>
            </Link>
          </p>
          <ul className="dk-lines">
            <li>
              <span>ID</span> <span className="mono">{r.resource_id}</span>
            </li>
            {r.arn && (
              <li>
                <span>ARN</span>{" "}
                <span className="mono" style={{ wordBreak: "break-all" }}>
                  {r.arn}
                </span>
              </li>
            )}
            <li>
              <span>State</span>{" "}
              {r.gone_at ? (
                <Tag tone="unk">Deleted {sinceAgo(r.gone_at)}</Tag>
              ) : (
                (r.state ?? "—")
              )}
            </li>
            <li>
              <span>Evidence</span>
              <span>
                {r.source === "resource_explorer"
                  ? "AWS Resource Explorer (seen, not modelled by OpsX yet)"
                  : `AWS API, collector ${r.collector}`}{" "}
                · read {sinceAgo(r.observed_at)} · first seen{" "}
                {sinceAgo(r.first_seen)}
              </span>
            </li>
          </ul>
          <Card
            title="Relationships"
            tag={
              <span className="dk-note">
                {d.data.links.length} read from AWS
              </span>
            }
          >
            {d.data.links.length === 0 ? (
              <p className="dk-note">No relationship read for this resource.</p>
            ) : (
              <ul className="dk-lines">
                {d.data.links.map((l, i) => {
                  const otherType =
                    l.direction === "out" ? l.to_type : l.from_type;
                  const otherId = l.direction === "out" ? l.to_id : l.from_id;
                  const rel =
                    REL[l.relation]?.[l.direction === "out" ? 0 : 1] ??
                    l.relation;
                  return (
                    <li key={i}>
                      <Tag tone={l.layer === "configured" ? "info" : "unk"}>
                        {l.layer === "configured"
                          ? "Configured"
                          : l.layer === "inferred"
                            ? "Suggestion"
                            : "Measured"}
                      </Tag>
                      <span>
                        {rel}{" "}
                        {l.other_row && onOpen ? (
                          <button
                            type="button"
                            className="aws-link"
                            onClick={() => onOpen(l.other_row!)}
                          >
                            {typeLabel(otherType)} {l.other_name ?? otherId}
                          </button>
                        ) : (
                          <span>
                            {typeLabel(otherType)}{" "}
                            <span className="mono">{otherId}</span>
                            {!l.other_row && (
                              <span className="dk-note">
                                {" "}
                                (not in OpsX's inventory)
                              </span>
                            )}
                          </span>
                        )}
                        <span className="dk-note" style={{ display: "block" }}>
                          from <span className="mono">{l.evidence.call}</span> ·{" "}
                          {l.evidence.field}
                          {l.evidence.detail ? ` · ${l.evidence.detail}` : ""}
                        </span>
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
          {r.status && (
            <Disclosure
              title="Live status from AWS"
              note={r.status_at ? `read ${sinceAgo(r.status_at)}` : undefined}
            >
              <pre className="aws-pre">{JSON.stringify(r.status, null, 2)}</pre>
            </Disclosure>
          )}
          <Disclosure
            title="Configuration as read"
            note="secrets and data values are never read"
          >
            <pre className="aws-pre">{JSON.stringify(r.config, null, 2)}</pre>
            {Object.keys(r.tags ?? {}).length > 0 && (
              <pre className="aws-pre">{JSON.stringify(r.tags, null, 2)}</pre>
            )}
          </Disclosure>
          <Disclosure
            title="Changes OpsX observed"
            note={`${d.data.changes.length}`}
            open={d.data.changes.length > 0}
          >
            {d.data.changes.length === 0 ? (
              <p className="dk-note">
                No change seen since OpsX started reading this resource.
              </p>
            ) : (
              <ul className="dk-lines">
                {d.data.changes.map((c) => (
                  <li key={c.id}>
                    <Tag
                      tone={
                        c.kind === "deleted"
                          ? "bad"
                          : c.kind === "created"
                            ? "ok"
                            : "warn"
                      }
                    >
                      {c.kind}
                    </Tag>
                    <span>
                      {sinceAgo(c.at)} · {c.fields.join(", ") || "—"}
                      {c.kind === "changed" && (
                        <span className="aws-diff">
                          <pre className="aws-pre">
                            {JSON.stringify(c.before, null, 1)}
                          </pre>
                          <pre className="aws-pre">
                            {JSON.stringify(c.after, null, 1)}
                          </pre>
                        </span>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Disclosure>
        </>
      )}
    </Drawer>
  );
}
