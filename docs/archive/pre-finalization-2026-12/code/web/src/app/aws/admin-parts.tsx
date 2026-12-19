import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Tag as TagIcon, Trash2 } from "lucide-react";
import { api } from "../../api";
import { useAuth } from "../../auth";
import { useLoad } from "../../ui";
import { typeLabel } from "../../pages/AwsDiscovery";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { ErrorBlock, LoadingBlock } from "../page";
import { agoText, StatusBadge } from "../status";
import { Panel } from "./kit";

// AWS › Accounts › Administration, redrawn (owner review 11 Dec: too much text, layout not liked). Same APIs as
// pages/AwsAccountsExtra.tsx: /api/aws/tag-rules (+ /preview), /api/aws/tags, /api/customers, /api/aws/inventory.
// Rules never change anything in AWS; an admin previews what a rule matches before approving it.

interface Rule { id: string; account_id: string | null; account: string | null; tag_key: string; tag_value: string; customer_id: string; customer: string; matches: number; approved_by: string | null; approved_at: string }

const field = "h-9 min-w-0 rounded-md border bg-card px-2.5 text-sm outline-none transition-colors focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30";

/** "Resources tagged key = value belong to customer, in account": the rule reads as what it does. */
export function TagRulesV3({ accounts, className }: { accounts: Array<{ id: string; name: string }>; className?: string }) {
  const admin = useAuth().me?.user.role === "admin";
  const d = useLoad(() => api.get<{ rules: Rule[]; conflicts: Array<{ row: string; name: string; type: string; customers: string[] }> }>("/aws/tag-rules"), []);
  const tags = useLoad(() => api.get<Array<{ key: string; value: string; n: number }>>("/aws/tags"), []);
  const customers = useLoad(() => api.get<Array<{ id: string; name: string }>>("/customers"), []);
  const [form, setForm] = useState({ tagKey: "", tagValue: "", customerId: "", accountId: "" });
  const [preview, setPreview] = useState<{ matches: number; sample: Array<{ row: string; type: string; id: string; name: string | null; region: string }> } | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof form, v: string) => {
    setForm({ ...form, [k]: v });
    setPreview(null);
  };
  const body = { tagKey: form.tagKey, tagValue: form.tagValue, accountId: form.accountId || null };
  const run = async (e: FormEvent) => {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    try {
      if (!preview) setPreview(await api.post("/aws/tag-rules/preview", body));
      else {
        await api.post("/aws/tag-rules", { ...body, customerId: form.customerId });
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
    if (!window.confirm("Remove this rule? Its resources go back to their account's customer. Nothing changes in AWS.")) return;
    try {
      await api.del(`/aws/tag-rules/${id}`);
      d.reload();
    } catch (x) {
      setErr(x);
    }
  };
  const keys = [...new Set((tags.data ?? []).map((t) => t.key))];
  const rules = d.data?.rules ?? [];
  return (
    <Panel className={className} title="Who owns which resource" note="A resource whose AWS tag matches a rule belongs to that customer. Without a match it follows its account's customer, or is shared. Two rules giving one resource two customers is a conflict: it stays shared. Rules never change anything in AWS.">
      <div className="space-y-4">
        {admin && (
          <form onSubmit={(e) => void run(e)} className="space-y-3 rounded-[12px] border bg-card/50 p-4">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-2 text-sm text-muted-foreground">
              <span className="inline-flex items-center gap-1.5"><TagIcon className="size-4" aria-hidden />Resources tagged</span>
              <input list="aws-tag-keys-v3" value={form.tagKey} onChange={(e) => set("tagKey", e.target.value)} placeholder="key" aria-label="Tag key" required className={cn(field, "w-36 font-mono")} />
              <datalist id="aws-tag-keys-v3">{keys.map((k) => <option key={k} value={k} />)}</datalist>
              <span>=</span>
              <input list="aws-tag-values-v3" value={form.tagValue} onChange={(e) => set("tagValue", e.target.value)} placeholder="value" aria-label="Tag value" className={cn(field, "w-36 font-mono")} />
              <datalist id="aws-tag-values-v3">{(tags.data ?? []).filter((t) => t.key === form.tagKey).map((t) => <option key={t.value} value={t.value}>{`${t.n} resource(s)`}</option>)}</datalist>
              <span>belong to</span>
              <select value={form.customerId} onChange={(e) => set("customerId", e.target.value)} aria-label="Customer" required className={cn(field, "w-44")}>
                <option value="">a customer</option>
                {(customers.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
              <span>in</span>
              <select value={form.accountId} onChange={(e) => set("accountId", e.target.value)} aria-label="AWS account" className={cn(field, "w-44")}>
                <option value="">every AWS account</option>
                {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
              <Button size="sm" disabled={busy} variant={preview ? "default" : "outline"} className="ml-auto">{preview ? "Approve rule" : "Preview matches"}</Button>
            </div>
            {preview && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t pt-3 text-sm">
                <span className="font-medium text-foreground">Matches {preview.matches} resource{preview.matches === 1 ? "" : "s"} now</span>
                {preview.sample.slice(0, 6).map((r) => (
                  <Link key={r.row} to={`/aws/resource/${r.row}`} className="text-muted-foreground hover:text-primary">{r.name || r.id} <span className="text-xs">· {typeLabel(r.type)}</span></Link>
                ))}
                {preview.matches > 6 && <span className="text-muted-foreground">+{preview.matches - 6} more</span>}
              </div>
            )}
          </form>
        )}
        <ErrorBlock error={d.error ?? err} what="the tag rules" />
        {!d.data && !d.error ? (
          <LoadingBlock rows={2} />
        ) : rules.length === 0 ? (
          <p className="text-sm text-muted-foreground">No rule yet: every resource follows its account's customer.</p>
        ) : (
          <ul className="divide-y rounded-[12px] border bg-card">
            {rules.map((r) => (
              <li key={r.id} className="group/rule flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 text-sm transition-colors hover:bg-accent/50">
                <span className="rounded-md bg-muted px-2 py-0.5 font-mono text-xs text-foreground">{r.tag_key} = {r.tag_value || "(empty)"}</span>
                <ArrowRight className="size-3.5 text-muted-foreground" aria-hidden />
                <Link to={`/customers/${r.customer_id}`} className="font-medium text-foreground hover:text-primary">{r.customer}</Link>
                <span className="text-muted-foreground">{r.account ?? "every account"} · {r.matches} now · by {r.approved_by ?? "admin"} {agoText(r.approved_at)}</span>
                {admin && (
                  <Button size="icon" variant="ghost" className="ml-auto size-7 text-muted-foreground opacity-60 group-hover/rule:opacity-100 hover:text-status-bad" aria-label={`Remove the rule ${r.tag_key} = ${r.tag_value}`} onClick={() => void remove(r.id)}>
                    <Trash2 />
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
        {d.data && d.data.conflicts.length > 0 && (
          <p className="flex flex-wrap items-center gap-2 text-sm">
            <StatusBadge tone="warn" label={`${d.data.conflicts.length} conflict${d.data.conflicts.length === 1 ? "" : "s"}`} />
            <span className="text-muted-foreground">stay shared:</span>
            {d.data.conflicts.slice(0, 5).map((c) => <Link key={c.row} to={`/aws/resource/${c.row}`} className="hover:text-primary">{c.name}</Link>)}
          </p>
        )}
      </div>
    </Panel>
  );
}

/** Accounts in the AWS organisation, and whether OpsX reads each one. Suggestions only. */
export function OrgAccountsV3({ registered, className }: { registered: Array<string | null>; className?: string }) {
  const d = useLoad(() => api.get<{ rows: Array<{ id: string; resource_id: string; name: string | null; state: string | null }>; gaps: Array<{ state: string; title: string; collector: string }> }>("/aws/inventory?type=org_account"), []);
  const gap = d.data?.gaps.find((g) => g.collector === "organizations.accounts");
  const rows = d.data?.rows ?? [];
  return (
    <Panel className={className} title="Your AWS organisation" note="OpsX never adds an account by itself: add one with a read-only role in that account.">
      <ErrorBlock error={d.error} what="the organisation" />
      {!d.data && !d.error ? (
        <LoadingBlock rows={2} />
      ) : rows.length === 0 ? (
        <div className="rounded-[12px] border border-dashed px-4 py-5 text-sm">
          <p className="font-medium text-foreground">{gap?.state === "not_enabled" ? "Not available" : gap ? "Not read" : "Nothing read yet"}</p>
          <p className="mt-1 text-muted-foreground">
            {gap?.state === "not_enabled" ? "This account isn't the organisation's management account, so it can't list members." : gap ? `Needs organizations:ListAccounts on the management account (${gap.state.replace(/_/g, " ")}).` : "The next read fills this in."}
          </p>
        </div>
      ) : (
        <ul className="divide-y rounded-[12px] border bg-card">
          {rows.map((r) => {
            const on = registered.includes(r.resource_id);
            return (
              <li key={r.id} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-foreground">{r.name ?? r.resource_id}</span>
                  <span className="font-mono text-xs text-muted-foreground">{r.resource_id} · {r.state ?? "—"}</span>
                </span>
                <StatusBadge tone={on ? "ok" : "unk"} label={on ? "Monitored" : "Not monitored"} />
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}
