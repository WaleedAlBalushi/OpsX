import { useState, type FormEvent } from "react";
import { api } from "../api";
import { KeyValues } from "../kit";
import { ErrorNote, Loading, useLoad } from "../ui";
import { sinceAgo } from "../console/ui";
import {
  Disclosure,
  Drawer,
  EmptyState,
  ViewTabs,
  useView,
} from "../console/ds";
import { Card, Tag, type DeckTone } from "../console/deck";
import { OperationDrawer, RequestDrawer, type OpTarget } from "./AwsControl";
import "./aws.css";

// Templates & Migration (Cloud Operations Phases 4–5, docs/CLOUD_OPERATIONS_PLAN.md). The AWS Backup & Recovery workspace
// was retired (recovery lives in Recovery, ADR-0016). Owner API: /api/aws/templates. Plans never act by themselves:
// each step that changes AWS is an operation with its own preview, policy, approval and read-back.

type Acc = {
  id: string;
  name: string;
  account_id?: string | null;
  regions?: string[];
};

function AccountPick({
  accounts,
  value,
  onChange,
}: {
  accounts: Acc[];
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <select
      aria-label="AWS account"
      value={value}
      onChange={(e) => onChange(e.target.value)}
    >
      {accounts.map((a) => (
        <option key={a.id} value={a.id}>
          {a.name}
        </option>
      ))}
    </select>
  );
}

// ---------------------------------------------------------------- Shared by Templates & Migration

function DeployDrawer({
  stack,
  template,
  purpose,
  onClose,
  onCreated,
}: {
  stack: { accountRef: string; region: string; name: string };
  template: { id: string; version: number };
  purpose: string;
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  const t = useLoad(
    () =>
      api.get<{
        parameters: Record<string, { default: string; description: string }>;
      }>(`/aws/templates/${template.id}/${template.version}`),
    [template.id, template.version],
  );
  const [params, setParams] = useState<Record<string, string> | null>(null);
  if (t.error)
    return (
      <Drawer title="Deploy" onClose={onClose}>
        <ErrorNote error={t.error} />
      </Drawer>
    );
  if (!t.data)
    return (
      <Drawer title="Deploy" onClose={onClose}>
        <Loading />
      </Drawer>
    );
  if (!params) {
    const init = Object.fromEntries(
      Object.entries(t.data.parameters).map(([k, v]) => [k, v.default]),
    );
    return (
      <Drawer
        title={`Deploy to ${stack.region}`}
        sub={`Stack ${stack.name} · ${purpose}`}
        onClose={onClose}
      >
        <ParamForm
          params={t.data.parameters}
          initial={init}
          onDone={setParams}
        />
      </Drawer>
    );
  }
  return (
    <RequestDrawer
      target={{ stack }}
      action={{ id: "cfn.change_set", label: `Prepare ${purpose} deployment` }}
      preset={{
        template_id: template.id,
        version: template.version,
        parameters: params,
        purpose,
      }}
      onClose={onClose}
      onCreated={onCreated}
    />
  );
}

function ParamForm({
  params,
  initial,
  onDone,
}: {
  params: Record<string, { default: string; description: string }>;
  initial: Record<string, string>;
  onDone: (p: Record<string, string>) => void;
}) {
  const [v, setV] = useState(initial);
  return (
    <form className="stack" onSubmit={(e) => (e.preventDefault(), onDone(v))}>
      {Object.entries(params).map(([k, d]) => (
        <label key={k} className="stack">
          <span className="dk-note">
            <span className="mono">{k}</span>: {d.description}
          </span>
          <input
            value={v[k] ?? ""}
            onChange={(e) => setV({ ...v, [k]: e.target.value })}
          />
        </label>
      ))}
      <button className="btn btn-primary btn-sm">Continue to preview</button>
    </form>
  );
}

// ---------------------------------------------------------------- Templates & Migration

interface Tpl {
  id: string;
  version: number;
  name: string;
  region: string;
  vpc_id: string;
  account_ref: string;
  aws_account: string | null;
  created_at: string;
  created_by: string | null;
  manual_items: number;
  resources: number;
  bytes: number;
}

export function TemplatesWorkspace({ accounts }: { accounts: Acc[] }) {
  const [view, setView] = useView([
    "templates",
    "clone",
    "portability",
  ] as const);
  if (!accounts.length)
    return (
      <EmptyState title="No AWS account connected">
        Connect an account in Global Accounts & Regions.
      </EmptyState>
    );
  return (
    <>
      <ViewTabs
        label="Templates view"
        value={view}
        onChange={setView}
        options={[
          { key: "templates", label: "Templates" },
          { key: "clone", label: "Clone plans" },
          { key: "portability", label: "Portability" },
        ]}
      />
      {view === "templates" ? (
        <Templates accounts={accounts} />
      ) : view === "clone" ? (
        <ClonePlans accounts={accounts} />
      ) : (
        <PortabilityView accounts={accounts} />
      )}
    </>
  );
}

function VpcPick({
  account,
  value,
  onChange,
}: {
  account: string;
  value: string;
  onChange: (v: string) => void;
}) {
  const v = useLoad(
    () =>
      api.get<
        Array<{
          id: string;
          name: string | null;
          region: string;
          cidr: string | null;
          resources: number;
        }>
      >(`/aws/templates/vpcs?accountRef=${account}`),
    [account],
  );
  return (
    <select
      aria-label="VPC"
      value={value}
      onChange={(e) => onChange(e.target.value)}
    >
      <option value="">
        {v.data && !v.data.length ? "No VPC discovered" : "Choose a VPC"}
      </option>
      {(v.data ?? []).map((x) => (
        <option key={x.id} value={x.id}>
          {x.name || x.id} · {x.region} · {x.cidr} · {x.resources} resources
        </option>
      ))}
    </select>
  );
}

function Templates({ accounts }: { accounts: Acc[] }) {
  const d = useLoad(() => api.get<Tpl[]>("/aws/templates"), []);
  const [account, setAccount] = useState(accounts[0]!.id);
  const [vpc, setVpc] = useState("");
  const [name, setName] = useState("");
  const [err, setErr] = useState<unknown>(null);
  const [open, setOpen] = useState<Tpl | null>(null);
  const make = async (e: FormEvent) => {
    e.preventDefault();
    setErr(null);
    try {
      await api.post("/aws/templates", {
        accountRef: account,
        vpcId: vpc,
        name,
      });
      setName("");
      d.reload();
    } catch (x) {
      setErr(x);
    }
  };
  return (
    <>
      <Card
        title="Infrastructure templates"
        tag={
          <span className="dk-note">
            templates recreate infrastructure; backups keep data
          </span>
        }
        wide
      >
        <p className="dk-note">
          Generated from what OpsX discovered in one VPC: network, routes,
          security groups and instances, as a CloudFormation template. Anything
          that can't be expressed safely is listed as a manual step. No secret
          is ever included.
        </p>
        <form className="aws-filters" onSubmit={(e) => void make(e)}>
          <AccountPick
            accounts={accounts}
            value={account}
            onChange={(v) => (setAccount(v), setVpc(""))}
          />
          <VpcPick account={account} value={vpc} onChange={setVpc} />
          <input
            aria-label="Template name"
            placeholder="Name"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <button className="btn btn-primary btn-sm" disabled={!vpc}>
            Generate
          </button>
        </form>
        <ErrorNote error={d.error ?? err} />
        {!d.data && !d.error && <Loading />}
        {d.data && !d.data.length && (
          <p className="dk-note">No template yet.</p>
        )}
        <ul className="dk-lines aws-timeline">
          {(d.data ?? []).map((t) => (
            <li key={t.id}>
              <Tag tone="info">v{t.version}</Tag>
              <span>
                <button
                  type="button"
                  className="aws-link"
                  onClick={() => setOpen(t)}
                >
                  <b>{t.name}</b>
                </button>{" "}
                <span className="dk-note">
                  {t.aws_account} {t.region} · {t.vpc_id} · {t.resources}{" "}
                  resources · {t.manual_items} manual step(s) ·{" "}
                  {sinceAgo(t.created_at)}
                </span>
              </span>
            </li>
          ))}
        </ul>
      </Card>
      {open && (
        <TemplateDrawer
          t={open}
          accounts={accounts}
          onClose={() => (setOpen(null), d.reload())}
        />
      )}
    </>
  );
}

function TemplateDrawer({
  t,
  accounts,
  onClose,
}: {
  t: Tpl;
  accounts: Acc[];
  onClose: () => void;
}) {
  const [version, setVersion] = useState(t.version);
  const v = useLoad(
    () =>
      api.get<{
        parameters: Record<string, { default: string; description: string }>;
        manual: Array<{ resource: string; why: string }>;
        resources: Array<{ type: string; id: string; logical: string }>;
        diff: Array<{ logical: string; change: string }> | null;
        body: unknown;
      }>(`/aws/templates/${t.id}/${version}`),
    [t.id, version],
  );
  const versions = useLoad(
    () =>
      api.get<
        Array<{
          version: number;
          created_at: string;
          created_by: string | null;
        }>
      >(`/aws/templates/${t.id}`),
    [t.id],
  );
  const [err, setErr] = useState<unknown>(null);
  const [deploy, setDeploy] = useState<{
    accountRef: string;
    region: string;
    name: string;
  } | null>(null);
  const [target, setTarget] = useState({
    accountRef: t.account_ref,
    region: t.region,
    name: `opsx-${t.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .slice(0, 40)}`,
  });
  const [op, setOp] = useState<string | null>(null);
  const again = async () => {
    setErr(null);
    try {
      const r = await api.post<{ version: number }>("/aws/templates", {
        accountRef: t.account_ref,
        vpcId: t.vpc_id,
        name: t.name,
        templateId: t.id,
      });
      versions.reload();
      setVersion(r.version);
    } catch (x) {
      setErr(x);
    }
  };
  return (
    <Drawer
      title={`${t.name} v${version}`}
      sub={`${t.vpc_id} · ${t.region}`}
      onClose={onClose}
    >
      <ErrorNote error={v.error ?? err} />
      {!v.data && !v.error && <Loading />}
      {v.data && (
        <div className="stack">
          <div className="aws-filters">
            <select
              aria-label="Version"
              value={version}
              onChange={(e) => setVersion(Number(e.target.value))}
            >
              {(versions.data ?? []).map((x) => (
                <option key={x.version} value={x.version}>
                  v{x.version} · {sinceAgo(x.created_at)}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => void again()}
            >
              New version from current discovery
            </button>
            <a
              className="btn btn-sm"
              href={`/api/aws/templates/${t.id}/${version}/download`}
            >
              Download JSON
            </a>
          </div>
          {v.data.diff && (
            <Card title={`Changes since v${version - 1}`}>
              {v.data.diff.length ? (
                <ul className="aws-steps">
                  {v.data.diff.map((x) => (
                    <li key={x.logical}>
                      <span className="mono">{x.logical}</span> {x.change}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="dk-note">
                  No difference: nothing drifted between the two discoveries.
                </p>
              )}
            </Card>
          )}
          <Card title={`Manual steps (${v.data.manual.length})`}>
            {v.data.manual.length ? (
              <ul className="aws-steps">
                {v.data.manual.map((m, i) => (
                  <li key={i}>
                    <b>{m.resource}</b>: {m.why}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="dk-note">None.</p>
            )}
          </Card>
          <Card title={`Resources (${v.data.resources.length})`}>
            <KeyValues
              rows={v.data.resources.map((r) => [
                r.logical,
                <span key={r.logical} className="mono">
                  {r.type} {r.id}
                </span>,
              ])}
            />
          </Card>
          <Card title="Deploy">
            <div className="aws-filters">
              <AccountPick
                accounts={accounts}
                value={target.accountRef}
                onChange={(x) => setTarget({ ...target, accountRef: x })}
              />
              <input
                aria-label="Region"
                value={target.region}
                onChange={(e) =>
                  setTarget({ ...target, region: e.target.value })
                }
              />
              <input
                aria-label="Stack name"
                value={target.name}
                onChange={(e) => setTarget({ ...target, name: e.target.value })}
              />
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => setDeploy(target)}
              >
                Prepare deployment
              </button>
            </div>
            <p className="dk-note">
              First a change set (AWS lists what it would create; nothing
              changes), then Execute, approved separately.
            </p>
          </Card>
          <Disclosure title="Template JSON">
            <pre className="mono small">
              {JSON.stringify(v.data.body, null, 2)}
            </pre>
          </Disclosure>
        </div>
      )}
      {deploy && (
        <DeployDrawer
          stack={deploy}
          template={{ id: t.id, version }}
          purpose="deploy"
          onClose={() => setDeploy(null)}
          onCreated={(x) => (setDeploy(null), setOp(x))}
        />
      )}
      {op && <OperationDrawer id={op} onClose={() => setOp(null)} />}
    </Drawer>
  );
}

interface CloneStep {
  n: number;
  kind: "operation" | "check" | "manual";
  title: string;
  action?: string;
  account?: "source" | "target";
  target?: { type: string; id: string | null; from_step?: number };
  input?: Record<string, unknown>;
  detail?: string;
  operation_id?: string | null;
  operation: {
    id: string;
    number: number;
    status: string;
    result: Record<string, unknown>;
    error: string | null;
  } | null;
}

function ClonePlans({ accounts }: { accounts: Acc[] }) {
  const d = useLoad(
    () =>
      api.get<
        Array<{
          id: string;
          name: string;
          target_account: string;
          target_region: string;
          stack_name: string;
          steps: number;
          done: number;
          created_at: string;
        }>
      >("/aws/templates/clone-plans"),
    [],
  );
  const tpl = useLoad(() => api.get<Tpl[]>("/aws/templates"), []);
  const [f, setF] = useState({
    name: "",
    template: "",
    target: accounts[0]!.id,
    region: "",
    stack: "opsx-clone-",
  });
  const [err, setErr] = useState<unknown>(null);
  const [open, setOpen] = useState<string | null>(null);
  const make = async (e: FormEvent) => {
    e.preventDefault();
    setErr(null);
    const [templateId, version] = f.template.split("@");
    try {
      await api.post("/aws/templates/clone-plans", {
        name: f.name,
        templateId,
        version: Number(version),
        targetAccountRef: f.target,
        targetRegion: f.region,
        stackName: f.stack,
      });
      d.reload();
    } catch (x) {
      setErr(x);
    }
  };
  return (
    <>
      <Card
        title="Clone plans"
        tag={<span className="dk-note">image + template, step by step</span>}
        wide
      >
        <p className="dk-note">
          Recreate an environment in another account or Region: images of the
          servers, copied and shared where needed, then the template deployed
          with those images. Each step is an operation you request; the source
          is never changed or deleted.
        </p>
        <form className="aws-filters" onSubmit={(e) => void make(e)}>
          <input
            aria-label="Plan name"
            placeholder="Name"
            required
            value={f.name}
            onChange={(e) => setF({ ...f, name: e.target.value })}
          />
          <select
            aria-label="Template"
            required
            value={f.template}
            onChange={(e) => setF({ ...f, template: e.target.value })}
          >
            <option value="">Template</option>
            {(tpl.data ?? []).map((t) => (
              <option key={t.id} value={`${t.id}@${t.version}`}>
                {t.name} v{t.version}
              </option>
            ))}
          </select>
          <AccountPick
            accounts={accounts}
            value={f.target}
            onChange={(x) => setF({ ...f, target: x })}
          />
          <input
            aria-label="Target Region"
            placeholder="Target Region"
            required
            value={f.region}
            onChange={(e) => setF({ ...f, region: e.target.value })}
          />
          <input
            aria-label="Stack name"
            value={f.stack}
            onChange={(e) => setF({ ...f, stack: e.target.value })}
          />
          <button className="btn btn-primary btn-sm">Create plan</button>
        </form>
        <ErrorNote error={d.error ?? err} />
        {d.data && !d.data.length && (
          <p className="dk-note">
            No clone plan yet. The destination account must be connected to OpsX
            (read-only) and have a build change connection.
          </p>
        )}
        <ul className="dk-lines aws-timeline">
          {(d.data ?? []).map((c) => (
            <li key={c.id}>
              <Tag tone={c.done ? "info" : "unk"}>{c.done} done</Tag>
              <span>
                <button
                  type="button"
                  className="aws-link"
                  onClick={() => setOpen(c.id)}
                >
                  <b>{c.name}</b>
                </button>{" "}
                <span className="dk-note">
                  → {c.target_account} {c.target_region} · {c.stack_name} ·{" "}
                  {c.steps} steps · {sinceAgo(c.created_at)}
                </span>
              </span>
            </li>
          ))}
        </ul>
      </Card>
      {open && (
        <CloneDrawer id={open} onClose={() => (setOpen(null), d.reload())} />
      )}
    </>
  );
}

function CloneDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const d = useLoad(
    () =>
      api.get<{
        name: string;
        steps: CloneStep[];
        account_ref: string;
        region: string;
        target_account_ref: string;
        target_region: string;
        template_id: string;
        template_version: number;
      }>(`/aws/templates/clone-plans/${id}`),
    [id],
  );
  const [start, setStart] = useState<{
    step: CloneStep;
    target: OpTarget;
  } | null>(null);
  const [deployStep, setDeployStep] = useState<CloneStep | null>(null);
  const [op, setOp] = useState<string | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const c = d.data;
  const link = async (n: number, operationId: string) => {
    await api.post(`/aws/templates/clone-plans/${id}/steps/${n}`, {
      operationId,
    });
    d.reload();
  };
  const begin = async (s: CloneStep) => {
    setErr(null);
    try {
      if (!c || !s.action || !s.target) return;
      if (s.action === "cfn.change_set") return setDeployStep(s);
      if (s.action === "cfn.execute") {
        const prev = c.steps.find(
          (x) => x.action === "cfn.change_set",
        )?.operation;
        if (!prev || prev.status !== "succeeded")
          throw new Error(
            "Prepare the deployment first and wait until its change set is ready.",
          );
        return setStart({
          step: {
            ...s,
            input: { ...s.input, change_set: prev.result.change_set },
          },
          target: {
            stack: {
              accountRef: c.target_account_ref,
              region: c.target_region,
              name: s.target.id!,
            },
          },
        });
      }
      let rid = s.target.id;
      if (!rid && s.target.from_step) {
        const prev = c.steps.find(
          (x) => x.n === s.target!.from_step,
        )?.operation;
        rid = (prev?.result.image_id as string | undefined) ?? null;
        if (!rid || prev?.status !== "succeeded")
          throw new Error(`Step ${s.target.from_step} must finish first.`);
      }
      const r = await api.get<{ row: string | null }>(
        `/aws/templates/resolve?accountRef=${c.account_ref}&type=${s.target.type}&resourceId=${rid}`,
      );
      if (!r.row)
        throw new Error(
          `${rid} isn't discovered yet; OpsX re-reads it after the previous step (a few minutes).`,
        );
      setStart({ step: s, target: { resourceRow: r.row } });
    } catch (x) {
      setErr(x);
    }
  };
  const amiParams = () => {
    if (!c) return {};
    const out: Record<string, string> = {};
    for (const s of c.steps.filter(
      (x) =>
        x.kind === "check" &&
        x.detail?.startsWith("It becomes the template parameter"),
    )) {
      const name = s.detail!.match(/parameter (\S+)\./)?.[1];
      const img = c.steps.find((x) => x.n === s.target?.from_step)?.operation
        ?.result.image_id;
      if (name && typeof img === "string") out[name] = img;
    }
    return out;
  };
  return (
    <Drawer
      title={c?.name ?? "Clone plan"}
      sub={c ? `→ ${c.target_region}` : undefined}
      onClose={onClose}
    >
      <ErrorNote error={d.error ?? err} />
      {!c && !d.error && <Loading />}
      {c && (
        <ol className="aws-steps">
          {c.steps.map((s) => (
            <li key={s.n}>
              {s.operation ? (
                <button
                  type="button"
                  className="aws-link"
                  onClick={() => setOp(s.operation!.id)}
                >
                  <Tag
                    tone={
                      s.operation.status === "succeeded"
                        ? "ok"
                        : s.operation.status === "failed"
                          ? "bad"
                          : "info"
                    }
                  >
                    #{s.operation.number} {s.operation.status}
                  </Tag>
                </button>
              ) : s.kind === "operation" ? (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => void begin(s)}
                >
                  Start
                </button>
              ) : (
                <Tag tone={s.kind === "manual" ? "warn" : "unk"}>
                  {s.kind === "manual" ? "manual" : "check"}
                </Tag>
              )}{" "}
              <b>{s.title}</b>
              {s.detail && <span className="dk-note"> {s.detail}</span>}
            </li>
          ))}
        </ol>
      )}
      {start && (
        <RequestDrawer
          target={start.target}
          action={{ id: start.step.action!, label: start.step.title }}
          preset={start.step.input}
          onClose={() => setStart(null)}
          onCreated={(x) =>
            void link(start.step.n, x).then(() => (setStart(null), setOp(x)))
          }
        />
      )}
      {deployStep && c && (
        <DeployDrawerPreset
          stack={{
            accountRef: c.target_account_ref,
            region: c.target_region,
            name: deployStep.target!.id!,
          }}
          template={{ id: c.template_id, version: c.template_version }}
          overrides={amiParams()}
          onClose={() => setDeployStep(null)}
          onCreated={(x) =>
            void link(deployStep.n, x).then(
              () => (setDeployStep(null), setOp(x)),
            )
          }
        />
      )}
      {op && (
        <OperationDrawer id={op} onClose={() => (setOp(null), d.reload())} />
      )}
    </Drawer>
  );
}

function DeployDrawerPreset(p: {
  stack: { accountRef: string; region: string; name: string };
  template: { id: string; version: number };
  overrides: Record<string, string>;
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  const t = useLoad(
    () =>
      api.get<{
        parameters: Record<string, { default: string; description: string }>;
      }>(`/aws/templates/${p.template.id}/${p.template.version}`),
    [p.template.id],
  );
  const [params, setParams] = useState<Record<string, string> | null>(null);
  if (!t.data)
    return (
      <Drawer title="Deploy" onClose={p.onClose}>
        {t.error ? <ErrorNote error={t.error} /> : <Loading />}
      </Drawer>
    );
  if (!params)
    return (
      <Drawer
        title={`Deploy to ${p.stack.region}`}
        sub="Image parameters are filled from the plan's finished steps"
        onClose={p.onClose}
      >
        <ParamForm
          params={t.data.parameters}
          initial={{
            ...Object.fromEntries(
              Object.entries(t.data.parameters).map(([k, v]) => [k, v.default]),
            ),
            ...p.overrides,
          }}
          onDone={setParams}
        />
      </Drawer>
    );
  return (
    <RequestDrawer
      target={{ stack: p.stack }}
      action={{ id: "cfn.change_set", label: "Prepare clone deployment" }}
      preset={{
        template_id: p.template.id,
        version: p.template.version,
        parameters: params,
        purpose: "clone",
      }}
      onClose={p.onClose}
      onCreated={p.onCreated}
    />
  );
}

const PROVIDER_WORD: Record<string, string> = {
  aws_region: "Another AWS Region",
  azure: "Microsoft Azure",
  gcp: "Google Cloud",
  vmware: "VMware / on-premises",
};
const AUTO_TONE: Record<string, DeckTone> = {
  automated: "ok",
  partial: "warn",
  manual: "bad",
};

function PortabilityView({ accounts }: { accounts: Acc[] }) {
  const [account, setAccount] = useState(accounts[0]!.id);
  const [vpc, setVpc] = useState("");
  const [to, setTo] = useState("azure");
  const d = useLoad(
    () =>
      vpc
        ? api.get<{
            items: Array<{
              resource: string;
              type: string;
              method: string;
              automation: string;
              how: string;
              notes: string[];
            }>;
            summary: Record<string, number>;
            note: string;
          }>(
            `/aws/templates/portability?accountRef=${account}&vpcId=${vpc}&to=${to}`,
          )
        : Promise.resolve(null),
    [account, vpc, to],
  );
  return (
    <Card
      title="Portability assessment"
      tag={<span className="dk-note">read-only: what can move, and how</span>}
      wide
    >
      <div className="aws-filters">
        <AccountPick
          accounts={accounts}
          value={account}
          onChange={(v) => (setAccount(v), setVpc(""))}
        />
        <VpcPick account={account} value={vpc} onChange={setVpc} />
        <select
          aria-label="Destination"
          value={to}
          onChange={(e) => setTo(e.target.value)}
        >
          {Object.entries(PROVIDER_WORD).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </div>
      {!vpc && (
        <p className="dk-note">
          Choose a VPC: every discovered resource in it is assessed.
        </p>
      )}
      <ErrorNote error={d.error} />
      {d.data && (
        <>
          <div className="dk-tiles">
            {(["automated", "partial", "manual"] as const).map((k) => (
              <span className="dk-tile" key={k}>
                {k === "automated"
                  ? "OpsX can do it"
                  : k === "partial"
                    ? "Partly automated"
                    : "Manual rebuild"}
                <b>{d.data!.summary[k] ?? 0}</b>
              </span>
            ))}
          </div>
          <p className="dk-note">{d.data.note}</p>
          <ul className="dk-lines aws-timeline">
            {d.data.items.map((x, i) => (
              <li key={i}>
                <Tag tone={AUTO_TONE[x.automation] ?? "unk"}>
                  {x.automation}
                </Tag>
                <span>
                  <b>{x.resource}</b>{" "}
                  <span className="dk-note">
                    {x.type} · {x.method}
                  </span>
                  <br />
                  <span className="dk-note">
                    {x.how}
                    {x.notes.map((n) => ` ${n}`)}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </Card>
  );
}
