import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { useAuth } from "../auth";
import { ErrorNote, Loading, useLoad } from "../ui";
import { sinceAgo } from "../console/ui";
import { DataTable } from "../console/ds";
import { Card, Tag } from "../console/deck";
import { typeLabel } from "./AwsDiscovery";
import "./aws.css";
import { Explain } from "../app/explain";

// Global Accounts & Regions › Accounts & access, additions: customer tag rules (owner API /api/aws/tag-rules) and
// AWS Organizations suggestions (org_account rows from the organizations.accounts read). Both read-only towards AWS.

interface Rule {
  id: string;
  account_id: string | null;
  account: string | null;
  tag_key: string;
  tag_value: string;
  customer_id: string;
  customer: string;
  matches: number;
  approved_by: string | null;
  approved_at: string;
}

// "AWS tag key = value → OpsX customer", approved by an admin after seeing what it matches.
export function TagRulesCard({
  accounts,
}: {
  accounts: Array<{ id: string; name: string }>;
}) {
  const admin = useAuth().me?.user.role === "admin";
  const d = useLoad(
    () =>
      api.get<{
        rules: Rule[];
        conflicts: Array<{
          row: string;
          name: string;
          type: string;
          customers: string[];
        }>;
      }>("/aws/tag-rules"),
    [],
  );
  const tags = useLoad(
    () =>
      api.get<Array<{ key: string; value: string; n: number }>>("/aws/tags"),
    [],
  );
  const customers = useLoad(
    () => api.get<Array<{ id: string; name: string }>>("/customers"),
    [],
  );
  const [form, setForm] = useState({
    tagKey: "",
    tagValue: "",
    customerId: "",
    accountId: "",
  });
  const [preview, setPreview] = useState<{
    matches: number;
    sample: Array<{
      row: string;
      type: string;
      id: string;
      name: string | null;
      region: string;
    }>;
  } | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof form, v: string) => {
    setForm({ ...form, [k]: v });
    setPreview(null);
  };
  const body = {
    tagKey: form.tagKey,
    tagValue: form.tagValue,
    accountId: form.accountId || null,
  };
  const run = async (e: FormEvent) => {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    try {
      if (!preview) setPreview(await api.post("/aws/tag-rules/preview", body));
      else {
        await api.post("/aws/tag-rules", {
          ...body,
          customerId: form.customerId,
        });
        setForm({ tagKey: "", tagValue: "", customerId: "", accountId: "" });
        setPreview(null);
        d.reload();
      }
    } catch (x) {
      setErr(x);
    } finally {
      setBusy(false);
    }
  };
  const remove = async (id: string) => {
    if (
      !window.confirm(
        "Remove this rule? Resources it matched go back to the account's customer (or shared). Nothing changes in AWS.",
      )
    )
      return;
    try {
      await api.del(`/aws/tag-rules/${id}`);
      d.reload();
    } catch (x) {
      setErr(x);
    }
  };
  const keys = [...new Set((tags.data ?? []).map((t) => t.key))];
  return (
    <Card
      title="Customer tag rules"
      tag={
        <span className="dk-note">
          which OpsX customer an AWS resource belongs to
        </span>
      }
      wide
    >
      <p className="dk-note"><Explain>{"A resource whose own AWS tag matches a rule belongs to that customer (issues, Resource 360\u00b0, reports, the customer page). Without a match, the account's customer applies, or the resource is shared. Two rules giving one resource two customers is a conflict: it stays shared. Rules never change anything in AWS."}</Explain></p>
      <ErrorNote error={d.error ?? err} />
      {!d.data ? (
        <Loading />
      ) : (
        <DataTable
          rows={d.data.rules}
          rowKey={(r) => r.id}
          pageSize={20}
          empty={
            <p className="dk-note">
              No rule yet: every resource follows its account's customer.
            </p>
          }
          columns={[
            {
              key: "t",
              head: "AWS tag",
              cell: (r) => (
                <span className="mono">
                  {r.tag_key} = {r.tag_value || "(empty)"}
                </span>
              ),
              sort: (r) => r.tag_key,
            },
            {
              key: "c",
              head: "Customer",
              cell: (r) => (
                <Link to={`/customers/${r.customer_id}`}>{r.customer}</Link>
              ),
              sort: (r) => r.customer,
            },
            { key: "a", head: "Accounts", cell: (r) => r.account ?? "all" },
            {
              key: "m",
              head: "Matches now",
              cell: (r) => r.matches,
              sort: (r) => r.matches,
            },
            {
              key: "b",
              head: "Approved",
              cell: (r) =>
                `${r.approved_by ?? "admin"} · ${sinceAgo(r.approved_at)}`,
            },
            ...(admin
              ? [
                  {
                    key: "x",
                    head: "",
                    cell: (r: Rule) => (
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => void remove(r.id)}
                      >
                        Remove
                      </button>
                    ),
                  },
                ]
              : []),
          ]}
        />
      )}
      {d.data && d.data.conflicts.length > 0 && (
        <p className="aws-topo-fresh">
          <Tag tone="warn">Conflict</Tag>
          <span>
            {d.data.conflicts.length} resource(s) match rules of different
            customers and stay shared:{" "}
            {d.data.conflicts.slice(0, 5).map((c) => (
              <Link
                key={c.row}
                to={`/aws/resource/${c.row}`}
                style={{ marginRight: 8 }}
              >
                {c.name}
              </Link>
            ))}
          </span>
        </p>
      )}
      {admin && (
        <form className="aws-filters" onSubmit={(e) => void run(e)}>
          <input
            list="aws-tag-keys"
            value={form.tagKey}
            onChange={(e) => set("tagKey", e.target.value)}
            placeholder="Tag key"
            aria-label="Tag key"
            required
          />
          <datalist id="aws-tag-keys">
            {keys.map((k) => (
              <option key={k} value={k} />
            ))}
          </datalist>
          <input
            list="aws-tag-values"
            value={form.tagValue}
            onChange={(e) => set("tagValue", e.target.value)}
            placeholder="Tag value"
            aria-label="Tag value"
          />
          <datalist id="aws-tag-values">
            {(tags.data ?? [])
              .filter((t) => t.key === form.tagKey)
              .map((t) => (
                <option
                  key={t.value}
                  value={t.value}
                >{`${t.n} resource(s)`}</option>
              ))}
          </datalist>
          <select
            value={form.customerId}
            onChange={(e) => set("customerId", e.target.value)}
            aria-label="Customer"
            required
          >
            <option value="">Customer…</option>
            {(customers.data ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <select
            value={form.accountId}
            onChange={(e) => set("accountId", e.target.value)}
            aria-label="AWS account"
          >
            <option value="">All AWS accounts</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
          <button className="btn btn-sm" disabled={busy}>
            {preview ? "Approve rule" : "Preview matches"}
          </button>
        </form>
      )}
      {preview && (
        <p className="dk-note">
          This rule matches <b>{preview.matches}</b> resource(s) now
          {preview.sample.length ? ": " : "."}
          {preview.sample.slice(0, 10).map((r) => (
            <span key={r.row} style={{ marginRight: 8 }}>
              <Link to={`/aws/resource/${r.row}`}>{r.name || r.id}</Link>{" "}
              <span className="dk-note">{typeLabel(r.type)}</span>
            </span>
          ))}
          {preview.matches > 10 ? "…" : ""} Approve to apply it.
        </p>
      )}
    </Card>
  );
}

// Accounts in the AWS organization that OpsX doesn't read yet: suggestions only, an admin registers them.
export function OrgSuggestions({
  registered,
}: {
  registered: Array<string | null>;
}) {
  const d = useLoad(
    () =>
      api.get<{
        rows: Array<{
          id: string;
          resource_id: string;
          name: string | null;
          state: string | null;
        }>;
        gaps: Array<{ state: string; title: string; collector: string }>;
      }>("/aws/inventory?type=org_account"),
    [],
  );
  if (d.error) return <ErrorNote error={d.error} />;
  if (!d.data) return null;
  const gap = d.data.gaps.find((g) => g.collector === "organizations.accounts");
  const rows = d.data.rows;
  return (
    <Card
      title="Accounts in your AWS organization"
      tag={<span className="dk-note">suggestions · AWS Organizations</span>}
      wide
    >
      {rows.length === 0 ? (
        <p className="dk-note">
          {gap
            ? gap.state === "not_enabled"
              ? "Not available: this account isn't in an organization, or isn't its management account (only that account can list members). Hover the coverage cell for the reason."
              : `Not read (${gap.state.replace(/_/g, " ")}). It needs organizations:ListAccounts on the management account.`
            : "No organization account read yet."}
        </p>
      ) : (
        <DataTable
          rows={rows}
          rowKey={(r) => r.id}
          pageSize={20}
          columns={[
            {
              key: "n",
              head: "Account",
              cell: (r) => (
                <>
                  {r.name ?? r.resource_id}{" "}
                  <span className="mono dk-note">{r.resource_id}</span>
                </>
              ),
              sort: (r) => r.name ?? "",
            },
            { key: "s", head: "State (AWS)", cell: (r) => r.state ?? "—" },
            {
              key: "o",
              head: "In OpsX",
              cell: (r) =>
                registered.includes(r.resource_id) ? (
                  <Tag tone="ok">Monitored</Tag>
                ) : (
                  <Tag tone="unk">Not monitored</Tag>
                ),
              sort: (r) => (registered.includes(r.resource_id) ? 1 : 0),
            },
          ]}
        />
      )}
      <p className="dk-note"><Explain>{"OpsX never registers an account by itself. To monitor one, add it above with a read-only role in that account."}</Explain></p>
    </Card>
  );
}
