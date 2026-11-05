import { useState } from "react";
import { FileText } from "lucide-react";
import { api, when } from "../api";
import { useAuth } from "../auth";
import { Empty, ErrorNote, Loading, useLoad } from "../ui";
import { FactStrip, Section, StateBadge } from "../kit";
import {
  expectedText,
  KindInfo,
  Requirement,
  RequirementEditor,
  defaultParams,
} from "./CatalogParts";
import { offerOf, Pkg, Service, StatusChip } from "./Packages";

// Customer · Service agreement (R4 Step A): what this customer expects — a base package, add-ons and custom
// requirements — versioned, approved (operational by a SOC Lead, contractual by the named contract owner) and
// effective on a date. Step A records the promise only; it never says anything is delivered. Owner API:
// GET/POST /api/catalog/customers/:id/agreement, PATCH /api/catalog/agreements/:id and its actions.

interface AgreementReq extends Requirement {
  key: string;
  service_id: string | null;
  service_name: string;
  origin: "package" | "addon" | "custom";
  contractual: boolean;
  scope: Record<string, unknown>;
}
interface Agreement {
  id: string;
  version: number;
  status: string;
  package_id: string | null;
  package_name: string | null;
  package_version: number | null;
  contract_ref: string | null;
  contract_owner_id: string | null;
  contract_owner_name: string | null;
  effective_from: string | null;
  effective_to: string | null;
  reason: string | null;
  needs_ops: boolean;
  needs_contract: boolean;
  ops_at: string | null;
  ops_by_name: string | null;
  contract_at: string | null;
  contract_by_name: string | null;
  decision_note: string | null;
  created_by: string | null;
  created_by_name: string | null;
  created_at: string;
  submitted_at: string | null;
  activated_at: string | null;
  requirements: AgreementReq[];
}
interface Data {
  customer: { id: string; name: string; timezone: string };
  today: string;
  active: Agreement | null;
  pending: Agreement | null;
  review: {
    changes: Array<{ what: string; contractual: boolean }>;
    needsOps: boolean;
    needsContract: boolean;
    canOps: boolean;
    canContract: boolean;
    contractOwnerId: string | null;
  } | null;
  history: Agreement[];
  confirmations: Array<{
    key: string;
    confirmed_at: string;
    reference: string;
    note: string | null;
    next_review: string | null;
    confirmed_by_name: string | null;
  }>;
  owners: Array<{ id: string; name: string; role: string }>;
  kinds: KindInfo[];
}

const ORIGIN: Record<string, string> = {
  package: "package",
  addon: "add-on",
  custom: "custom",
};

// Requirements grouped under their service, in order.
function groups(reqs: AgreementReq[]) {
  const out: Array<{ name: string; origin: string; reqs: AgreementReq[] }> = [];
  for (const r of reqs) {
    const g = out.find(
      (x) => x.name === r.service_name && x.origin === r.origin,
    );
    if (g) g.reqs.push(r);
    else out.push({ name: r.service_name, origin: r.origin, reqs: [r] });
  }
  return out;
}

function ConfirmForm({
  customerId,
  req,
  onDone,
}: {
  customerId: string;
  req: AgreementReq;
  onDone: () => void;
}) {
  const [reference, setReference] = useState("");
  const [nextReview, setNextReview] = useState("");
  const [error, setError] = useState<unknown>(null);
  return (
    <form
      className="row"
      style={{ gap: 6, flexWrap: "wrap", alignItems: "end" }}
      onSubmit={async (e) => {
        e.preventDefault();
        setError(null);
        try {
          await api.post(`/catalog/customers/${customerId}/confirmations`, {
            key: req.key,
            reference,
            nextReview: nextReview || undefined,
          });
          onDone();
        } catch (err) {
          setError(err);
        }
      }}
    >
      <label className="field" style={{ flex: "1 1 200px" }}>
        Supporting reference
        <input
          value={reference}
          onChange={(e) => setReference(e.target.value)}
          placeholder="Minutes of 4 Nov review"
        />
      </label>
      <label className="field">
        Next review
        <input
          type="date"
          value={nextReview}
          onChange={(e) => setNextReview(e.target.value)}
        />
      </label>
      <button className="btn btn-sm" disabled={reference.trim().length < 3}>
        Confirm manually
      </button>
      <ErrorNote error={error} />
    </form>
  );
}

// The agreement in force (or a version being reviewed): requirements by service with what is expected.
function RequirementsTable({
  a,
  data,
  lead,
  reload,
}: {
  a: Agreement;
  data: Data;
  lead: boolean;
  reload: () => void;
}) {
  const [confirming, setConfirming] = useState<string | null>(null);
  const live = a.status === "active";
  return (
    <div className="flush-table">
      <table>
        <thead>
          <tr>
            <th>Requirement</th>
            <th>Expected</th>
            <th>Kind</th>
            <th>Verification</th>
          </tr>
        </thead>
        <tbody>
          {groups(a.requirements).map((g) => [
            <tr key={`g-${g.name}-${g.origin}`}>
              <td colSpan={4}>
                <strong>{g.name}</strong>{" "}
                <span className="muted small">· {ORIGIN[g.origin]}</span>
              </td>
            </tr>,
            ...g.reqs.map((r) => {
              const info = data.kinds.find((k) => k.kind === r.kind);
              const c = data.confirmations.find((x) => x.key === r.key);
              return (
                <tr key={r.key}>
                  <td>
                    {r.name}
                    <div className="muted small">{info?.label}</div>
                  </td>
                  <td className="small">{expectedText(r)}</td>
                  <td>
                    <span
                      className={`chip tone-${r.contractual ? "info" : "muted"}`}
                    >
                      {r.contractual ? "Contract" : "Operational"}
                    </span>
                  </td>
                  <td className="small">
                    {r.kind === "manual" ? (
                      c ? (
                        <>
                          <StateBadge
                            value="unknown"
                            label="Manually confirmed"
                          />
                          <div className="muted">
                            {c.confirmed_by_name ?? "—"} ·{" "}
                            {when(c.confirmed_at)} · {c.reference}
                            {c.next_review
                              ? ` · next review ${c.next_review}`
                              : ""}
                          </div>
                        </>
                      ) : (
                        <span className="muted">
                          Not verifiable by OpsX · not confirmed
                        </span>
                      )
                    ) : (
                      <span className="muted">
                        Checked against evidence in R4 Step B
                      </span>
                    )}
                    {r.kind === "manual" && live && lead && (
                      <div style={{ marginTop: 6 }}>
                        {confirming === r.key ? (
                          <ConfirmForm
                            customerId={data.customer.id}
                            req={r}
                            onDone={() => {
                              setConfirming(null);
                              reload();
                            }}
                          />
                        ) : (
                          <button
                            className="btn btn-sm"
                            onClick={() => setConfirming(r.key)}
                          >
                            Confirm…
                          </button>
                        )}
                      </div>
                    )}
                  </td>
                </tr>
              );
            }),
          ])}
        </tbody>
      </table>
    </div>
  );
}

// Editing a draft version: header, every requirement, add a service as an add-on, add a custom requirement.
function DraftEditor({
  a,
  data,
  onSaved,
}: {
  a: Agreement;
  data: Data;
  onSaved: () => void;
}) {
  const services = useLoad(() =>
    api.get<{ kinds: KindInfo[]; services: Service[] }>("/catalog/services"),
  );
  const [ref, setRef] = useState(a.contract_ref ?? "");
  const [owner, setOwner] = useState(a.contract_owner_id ?? "");
  const [from, setFrom] = useState(a.effective_from ?? "");
  const [to, setTo] = useState(a.effective_to ?? "");
  const [reqs, setReqs] = useState<AgreementReq[]>(a.requirements);
  const [addon, setAddon] = useState("");
  const [error, setError] = useState<unknown>(null);
  const [saved, setSaved] = useState(false);
  const save = async () => {
    setError(null);
    setSaved(false);
    try {
      await api.patch(`/catalog/agreements/${a.id}`, {
        contractRef: ref,
        contractOwnerId: owner || undefined,
        effectiveFrom: from || undefined,
        effectiveTo: to || undefined,
        requirements: reqs.map((r) => ({
          key: r.key,
          kind: r.kind,
          name: r.name,
          params: r.params,
          serviceId: r.service_id,
          serviceName: r.service_name,
          origin: r.origin,
          scope: r.scope,
        })),
      });
      setSaved(true);
      onSaved();
    } catch (e) {
      setError(e);
    }
  };
  const addService = () => {
    const s = services.data?.services.find((x) => x.id === addon);
    if (!s) return;
    setReqs([
      ...reqs,
      ...s.requirements.map((r) => ({
        ...r,
        key: `${r.key}-${s.family_id.slice(0, 6)}`,
        service_id: s.id,
        service_name: s.name,
        origin: "addon" as const,
        contractual: !!r.contractual,
        scope: {},
      })),
    ]);
    setAddon("");
  };
  const offer = services.data
    ? offerOf(services.data.services).filter((s) => s.status === "active")
    : [];
  return (
    <div className="stack">
      <div className="form">
        <label className="field">
          Contract reference
          <input
            value={ref}
            onChange={(e) => setRef(e.target.value)}
            placeholder="C-2026-014"
          />
        </label>
        <label className="field">
          Contract owner{" "}
          <span className="hint">approves contractual changes</span>
          <select value={owner} onChange={(e) => setOwner(e.target.value)}>
            <option value="">Choose a person…</option>
            {data.owners.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name} ({o.role === "admin" ? "Admin" : "SOC Lead"})
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          Effective from <span className="hint">empty = on approval</span>
          <input
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
        </label>
        <label className="field">
          Effective to <span className="hint">optional</span>
          <input
            type="date"
            value={to}
            onChange={(e) => setTo(e.target.value)}
          />
        </label>
      </div>
      {groups(reqs).map((g) => (
        <div key={`${g.name}-${g.origin}`} className="stack" style={{ gap: 6 }}>
          <h3 className="small">
            {g.name} <span className="muted">· {ORIGIN[g.origin]}</span>
          </h3>
          {g.reqs.map((r) => (
            <RequirementEditor
              key={r.key}
              r={r}
              kinds={data.kinds}
              fixedKind={r.origin !== "custom"}
              onChange={(n) =>
                setReqs(
                  reqs.map((x) =>
                    x.key === r.key ? { ...x, ...n, key: x.key } : x,
                  ),
                )
              }
              onRemove={() => setReqs(reqs.filter((x) => x.key !== r.key))}
            />
          ))}
        </div>
      ))}
      <div
        className="row"
        style={{ gap: 8, flexWrap: "wrap", alignItems: "end" }}
      >
        <label className="field">
          Add a service (add-on)
          <select value={addon} onChange={(e) => setAddon(e.target.value)}>
            <option value="">Choose…</option>
            {offer.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} v{s.version}
              </option>
            ))}
          </select>
        </label>
        <button className="btn btn-sm" disabled={!addon} onClick={addService}>
          Add
        </button>
        <button
          className="btn btn-sm"
          onClick={() =>
            setReqs([
              ...reqs,
              {
                key: `c-${Math.random().toString(36).slice(2, 10)}`,
                kind: "manual",
                name: "",
                params: defaultParams("manual"),
                service_id: null,
                service_name: "Custom requirements",
                origin: "custom",
                contractual: true,
                scope: {},
              },
            ])
          }
        >
          + Custom requirement
        </button>
      </div>
      <ErrorNote error={error} />
      <div className="row" style={{ gap: 8, alignItems: "center" }}>
        <button className="btn btn-primary" onClick={save}>
          Save draft
        </button>
        {saved && <span className="muted small">Saved.</span>}
      </div>
    </div>
  );
}

export function CustomerAgreement({ customerId }: { customerId: string }) {
  const role = useAuth().me?.user.role;
  const lead = role === "admin" || role === "soc_lead";
  const canDraft = lead || role === "engineer";
  const d = useLoad(
    () => api.get<Data>(`/catalog/customers/${customerId}/agreement`),
    [customerId],
  );
  const pkgs = useLoad(() => api.get<Pkg[]>("/catalog/packages"));
  const [pkg, setPkg] = useState("");
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const act = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
      d.reload();
    } catch (e) {
      setError(e);
    }
  };
  if (d.error) return <ErrorNote error={d.error} />;
  if (!d.data) return <Loading />;
  const { active, pending, review } = d.data;
  const activePkgs = (pkgs.data ?? []).filter((p) => p.status === "active");
  const manual = active?.requirements.filter((r) => r.kind === "manual") ?? [];
  return (
    <div className="stack">
      <ErrorNote error={error} />
      {active ? (
        <section className="card stack verdict">
          <div className="meta">
            <StateBadge
              value="healthy"
              label={`In force · v${active.version}`}
            />
            <span>
              since {active.effective_from ?? when(active.activated_at)}
            </span>
            {active.contract_ref && <span>contract {active.contract_ref}</span>}
          </div>
          <h1>
            {active.package_name
              ? `${active.package_name} v${active.package_version}`
              : "Custom agreement"}
            {active.requirements.some((r) => r.origin === "addon")
              ? " + add-ons"
              : ""}
          </h1>
          <FactStrip
            facts={[
              {
                label: "Requirements",
                value: String(active.requirements.length),
                note: "expected by this customer",
              },
              {
                label: "Contract owner",
                value: active.contract_owner_name ?? "not named",
                note: "approves contractual changes",
              },
              {
                label: "Not verifiable by OpsX",
                value: String(manual.length),
                note: `${manual.filter((r) => d.data!.confirmations.some((c) => c.key === r.key)).length} manually confirmed`,
              },
            ]}
          />
          <p className="muted small">
            This records what the customer expects. Whether it is configured and
            delivered is checked in R4 Step B — nothing here is shown as
            delivered.
          </p>
        </section>
      ) : (
        !pending && (
          <Empty icon={<FileText size={22} />} title="No service agreement yet">
            Start one from a package, or as a custom agreement. It takes effect
            after approval.
          </Empty>
        )
      )}

      {pending && (
        <Section
          title={`Version ${pending.version} · ${pending.status === "draft" ? "draft" : pending.status === "submitted" ? "waiting for approval" : `approved, effective ${pending.effective_from}`}`}
          sub={`Started by ${pending.created_by_name ?? "—"} · the version in force stays until this one takes effect.`}
          actions={
            <StatusChip
              s={
                pending.status === "submitted"
                  ? "draft"
                  : pending.status === "approved"
                    ? "active"
                    : "draft"
              }
            />
          }
        >
          {review && review.changes.length > 0 && (
            <div className="stack" style={{ gap: 4 }}>
              <strong className="small">What changes</strong>
              {review.changes.map((c) => (
                <span key={c.what} className="small">
                  <span
                    className={`chip tone-${c.contractual ? "info" : "muted"}`}
                  >
                    {c.contractual ? "Contract" : "Operational"}
                  </span>{" "}
                  {c.what}
                </span>
              ))}
            </div>
          )}
          {pending.status === "submitted" && (
            <div className="stack" style={{ gap: 6 }}>
              <span className="small">
                <strong>Why:</strong> {pending.reason}
              </span>
              {pending.needs_ops && (
                <span className="small">
                  Operational approval:{" "}
                  {pending.ops_at
                    ? `approved by ${pending.ops_by_name} · ${when(pending.ops_at)}`
                    : "waiting for a SOC Lead"}
                </span>
              )}
              {pending.needs_contract && (
                <span className="small">
                  Contractual approval:{" "}
                  {pending.contract_at
                    ? `approved by ${pending.contract_by_name} · ${when(pending.contract_at)}`
                    : `waiting for ${d.data.owners.find((o) => o.id === review?.contractOwnerId)?.name ?? "the contract owner"}`}
                </span>
              )}
              <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
                {pending.needs_ops && !pending.ops_at && review?.canOps && (
                  <button
                    className="btn btn-sm btn-primary"
                    onClick={() =>
                      act(() =>
                        api.post(`/catalog/agreements/${pending.id}/approve`, {
                          as: "ops",
                        }),
                      )
                    }
                  >
                    Approve operational
                  </button>
                )}
                {pending.needs_contract &&
                  !pending.contract_at &&
                  review?.canContract && (
                    <button
                      className="btn btn-sm btn-primary"
                      onClick={() =>
                        act(() =>
                          api.post(
                            `/catalog/agreements/${pending.id}/approve`,
                            { as: "contract" },
                          ),
                        )
                      }
                    >
                      Approve contractual
                    </button>
                  )}
                {lead && (review?.canOps || review?.canContract) && (
                  <span className="row" style={{ gap: 6 }}>
                    <input
                      aria-label="Reason to reject"
                      placeholder="Reason to reject"
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                    />
                    <button
                      className="btn btn-sm"
                      disabled={note.trim().length < 3}
                      onClick={() =>
                        act(() =>
                          api.post(`/catalog/agreements/${pending.id}/reject`, {
                            note,
                          }),
                        )
                      }
                    >
                      Reject
                    </button>
                  </span>
                )}
                {canDraft && (
                  <button
                    className="btn btn-sm"
                    onClick={() =>
                      act(() =>
                        api.post(`/catalog/agreements/${pending.id}/withdraw`),
                      )
                    }
                  >
                    Withdraw
                  </button>
                )}
              </div>
            </div>
          )}
          {pending.status === "draft" && canDraft && (
            <>
              {editing ? (
                <DraftEditor a={pending} data={d.data} onSaved={d.reload} />
              ) : (
                <RequirementsTable
                  a={pending}
                  data={d.data}
                  lead={lead}
                  reload={d.reload}
                />
              )}
              <div
                className="row"
                style={{ gap: 8, flexWrap: "wrap", alignItems: "end" }}
              >
                <button
                  className="btn btn-sm"
                  onClick={() => setEditing(!editing)}
                >
                  {editing ? "Done editing" : "Edit draft"}
                </button>
                <label className="field" style={{ flex: "1 1 260px" }}>
                  Reason <span className="hint">required to submit</span>
                  <input
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder="New contract C-2026-014 signed 1 Nov"
                  />
                </label>
                <button
                  className="btn btn-primary"
                  disabled={reason.trim().length < 5}
                  onClick={() =>
                    act(async () => {
                      await api.post(
                        `/catalog/agreements/${pending.id}/submit`,
                        { reason },
                      );
                      setReason("");
                      setEditing(false);
                    })
                  }
                >
                  Submit for approval
                </button>
                <button
                  className="btn btn-sm"
                  onClick={() =>
                    act(() =>
                      api.post(`/catalog/agreements/${pending.id}/withdraw`),
                    )
                  }
                >
                  Withdraw
                </button>
              </div>
            </>
          )}
          {pending.status !== "draft" && (
            <RequirementsTable
              a={pending}
              data={d.data}
              lead={false}
              reload={d.reload}
            />
          )}
        </Section>
      )}

      {active && (
        <Section
          title="What the customer expects"
          sub="By service: package, add-ons and custom requirements."
        >
          <RequirementsTable
            a={active}
            data={d.data}
            lead={lead}
            reload={d.reload}
          />
        </Section>
      )}

      {canDraft && !pending && (
        <Section
          title={active ? "Change the agreement" : "Start the agreement"}
          sub="A new version is a draft; it changes nothing until it is approved and its date comes."
        >
          <div
            className="row"
            style={{ gap: 8, flexWrap: "wrap", alignItems: "end" }}
          >
            {active && (
              <button
                className="btn btn-primary"
                onClick={() =>
                  act(() =>
                    api.post(`/catalog/customers/${customerId}/agreement`, {}),
                  )
                }
              >
                New version from the one in force
              </button>
            )}
            <label className="field">
              {active ? "Or move to a package" : "From a package"}
              <select value={pkg} onChange={(e) => setPkg(e.target.value)}>
                <option value="">
                  {active ? "Choose…" : "Custom agreement (no package)"}
                </option>
                {activePkgs.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} v{p.version}
                  </option>
                ))}
              </select>
            </label>
            <button
              className={`btn ${active ? "btn-sm" : "btn-primary"}`}
              disabled={!!active && !pkg}
              onClick={() =>
                act(() =>
                  api.post(
                    `/catalog/customers/${customerId}/agreement`,
                    pkg ? { packageId: pkg } : {},
                  ),
                )
              }
            >
              Start draft
            </button>
          </div>
        </Section>
      )}

      {d.data.history.length > 0 && (
        <details className="card">
          <summary>
            <strong>Earlier versions ({d.data.history.length})</strong>
          </summary>
          <div className="stack" style={{ gap: 4, marginTop: 8 }}>
            {d.data.history.map((h) => (
              <span key={h.id} className="small">
                v{h.version} · {h.status} · {h.package_name ?? "custom"} ·{" "}
                {h.reason ?? ""}
                {h.decision_note ? ` · ${h.decision_note}` : ""}{" "}
                <span className="muted">· {when(h.created_at)}</span>
              </span>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}
