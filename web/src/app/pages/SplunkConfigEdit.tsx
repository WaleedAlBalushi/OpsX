import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { History, Pencil, RotateCcw, Save, ShieldCheck, Trash2, X } from "lucide-react";
import { api } from "../../api";
import { useLoad } from "../../ui";
import { OperationDrawer } from "../../pages/AwsControl";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { EmptyNote, ErrorBlock, LoadingBlock, Section } from "../page";
import { agoText, StatusBadge, type Tone } from "../status";
import { diffCounts, diffLines, placeOf, sideBySide } from "../conf-text";
import { SendToManagerButton } from "../send-to-manager";

// Splunk configuration editing (Phase 4, P4.4, ADR-0014 addendum). The workflow on screen:
// Edit a draft (saved in OpsX only) → see the changes side by side → Validate → Request approval → the operation
// (approve or Admin Override where permitted → applied by the operator → read back) → Roll back if needed.
// Nothing here writes to the Splunk server directly.

interface Draft {
  id: string; path: string; base_sha: string; base_text: string; content: string; note: string; status: "draft" | "requested" | "discarded";
  operation_id: string | null; author: string; mine: boolean; canEdit: boolean; updated_at: string; op_status: string | null; op_number: number | null;
}
interface Validation {
  path: string; newFile: boolean; stale: boolean; lint: { errors: string[]; warnings: Array<{ line: number; message: string }> };
  check: { lines: string[] } | { error: string } | null; diff: { added: number | null; removed: number | null; tooLarge: boolean };
  risk: string; environment: string; needsChange: boolean; policy: { decision: string; reason: string; approvals: number }; problems: string[]; restartNote: string;
}

const STATUS_TONE: Record<string, Tone> = {
  pending_approval: "warn", queued: "info", prechecking: "info", executing: "info", verifying: "info",
  succeeded: "ok", failed: "bad", unknown: "unk", rejected: "unk", cancelled: "unk", expired: "unk",
};
const STATUS_WORD: Record<string, string> = {
  pending_approval: "Waiting for approval", queued: "Queued", prechecking: "Checking", executing: "Applying", verifying: "Verifying",
  succeeded: "Applied and verified", failed: "Failed", unknown: "Unknown result", rejected: "Rejected", cancelled: "Cancelled", expired: "Expired",
};
const newKey = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now().toString(16).padStart(8, "0")}-0000-4000-8000-${Math.random().toString(16).slice(2, 14).padEnd(12, "0")}`);

// ---- Editor (centre pane) ------------------------------------------------------------------------------------------

export function ConfigEditor({ splunkId, path, onClose, onChanged }: { splunkId: string; path: string; onClose: () => void; onChanged: () => void }) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const [content, setContent] = useState("");
  const [savedContent, setSavedContent] = useState("");
  const [note, setNote] = useState("");
  const [mode, setMode] = useState<"edit" | "diff">("edit");
  const [busy, setBusy] = useState<string | null>(null);
  const [val, setVal] = useState<Validation | null>(null);
  const [asking, setAsking] = useState(false);
  const [requested, setRequested] = useState<{ id: string; number: number } | null>(null);
  const [openOp, setOpenOp] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    api
      .post<Draft>(`/splunk/config/${splunkId}/drafts`, { path })
      .then((d) => {
        if (!alive) return;
        setDraft(d);
        setContent(d.content);
        setSavedContent(d.content);
        setNote(d.note);
      })
      .catch((e) => alive && setErr(e));
    return () => {
      alive = false;
    };
  }, [splunkId, path]);
  const dirty = content !== savedContent;
  const act = async (what: string, f: () => Promise<void>) => {
    setBusy(what);
    setErr(null);
    try {
      await f();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(null);
    }
  };
  const save = () =>
    act("save", async () => {
      if (!draft) return;
      await api.put(`/splunk/config/${splunkId}/drafts/${draft.id}`, { content, note });
      setSavedContent(content);
      setVal(null);
    });
  const validate = () =>
    act("validate", async () => {
      if (!draft) return;
      if (dirty) {
        await api.put(`/splunk/config/${splunkId}/drafts/${draft.id}`, { content, note });
        setSavedContent(content);
      }
      setVal(await api.post<Validation>(`/splunk/config/${splunkId}/drafts/${draft.id}/validate`));
    });
  const discard = () =>
    act("discard", async () => {
      if (!draft || !window.confirm("Discard this draft? Nothing on the server changes either way.")) return;
      await api.del(`/splunk/config/${splunkId}/drafts/${draft.id}`);
      onChanged();
      onClose();
    });
  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      if (dirty && !busy) void save();
    }
  };
  if (err && !draft) return <div className="p-4"><ErrorBlock error={err} what="the draft" /><Button size="sm" variant="outline" onClick={onClose}>Back to the file</Button></div>;
  if (!draft) return <p className="p-4 text-sm text-muted-foreground">Reading the current file from the server and starting a draft…</p>;
  const locked = draft.status !== "draft" || !draft.mine;
  return (
    <div className="flex min-h-0 flex-1 flex-col" onKeyDown={keys}>
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b bg-status-warn/5 px-3 py-1.5 text-xs">
        <Pencil className="size-3.5 text-status-warn" aria-hidden />
        <span className="font-medium">Draft</span>
        <span className="text-muted-foreground">
          {draft.base_sha === "absent" ? "new file" : `from ${draft.base_sha.slice(0, 12)}`} · saved in OpsX only, nothing changes on the server until an approved operation runs
        </span>
        <div className="ml-auto flex items-center gap-1" role="tablist" aria-label="Editor view">
          {(["edit", "diff"] as const).map((m) => (
            <button key={m} type="button" role="tab" aria-selected={mode === m} onClick={() => setMode(m)} className={cn("rounded px-2 py-0.5", mode === m ? "bg-accent text-foreground" : "text-muted-foreground hover:text-foreground")}>
              {m === "edit" ? "Edit" : "Changes"}
            </button>
          ))}
        </div>
        <button type="button" aria-label="Close the editor" onClick={onClose} className="rounded p-0.5 text-muted-foreground hover:bg-accent"><X className="size-3.5" aria-hidden /></button>
      </div>
      {mode === "edit" ? (
        <LinedTextarea value={content} onChange={setContent} readOnly={locked} label={`Edit ${path}`} />
      ) : (
        <SideDiff before={draft.base_text} after={content} />
      )}
      <div className="shrink-0 border-t bg-sidebar">
        <div className="flex flex-wrap items-center gap-2 px-3 py-2">
          {!locked && (
            <>
              <Button size="sm" variant="outline" disabled={!dirty || !!busy} onClick={() => void save()}><Save /> {busy === "save" ? "Saving…" : dirty ? "Save draft" : "Saved"}</Button>
              <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void validate()}><ShieldCheck /> {busy === "validate" ? "Validating…" : "Validate"}</Button>
              <Button size="sm" disabled={!!busy || !val || val.problems.length > 0 || dirty} onClick={() => setAsking(true)} title={!val ? "Validate first" : val.problems[0] ?? undefined}>Request approval…</Button>
              <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => void discard()}><Trash2 /> Discard</Button>
            </>
          )}
          {locked && <span className="text-xs text-muted-foreground">{draft.mine ? "This draft was requested; follow it in Changes." : `${draft.author}'s draft (read-only for you).`}</span>}
          <span className="ml-auto text-xs text-muted-foreground">Ctrl+S saves the draft</span>
        </div>
        {!locked && (
          <label className="flex items-center gap-2 px-3 pb-2 text-xs">
            <span className="text-muted-foreground">Why</span>
            <input value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} placeholder="What this change is for (shown to approvers)" className="h-7 flex-1 rounded-md border bg-transparent px-2" />
          </label>
        )}
        <ErrorBlock error={err} what="the draft" />
        {val && <ValidationPanel v={val} dirty={dirty} />}
        {asking && val && draft && (
          <RequestForm
            splunkId={splunkId}
            draftId={draft.id}
            v={val}
            note={note}
            onCancel={() => setAsking(false)}
            onDone={(r) => {
              setAsking(false);
              setRequested(r);
              setDraft({ ...draft, status: "requested", operation_id: r.id });
              onChanged();
            }}
          />
        )}
        {requested && (
          <div className="flex flex-wrap items-center gap-2 border-t px-3 py-2 text-sm">
            <StatusBadge tone="warn" label={`Operation ${requested.number} requested`} />
            <span className="text-muted-foreground">An approver decides it (or, as admin in a permitted lab environment, use Admin Override in the operation).</span>
            <Button size="sm" variant="outline" onClick={() => setOpenOp(requested.id)}>Open the operation</Button>
          </div>
        )}
      </div>
      {openOp && <OperationDrawer id={openOp} onClose={() => { setOpenOp(null); onChanged(); }} />}
    </div>
  );
}

/** A plain textarea with a line-number gutter that scrolls with it (keeps the browser's own editing, undo, IME). */
function LinedTextarea({ value, onChange, readOnly, label }: { value: string; onChange: (v: string) => void; readOnly: boolean; label: string }) {
  const gutter = useRef<HTMLDivElement>(null);
  const n = useMemo(() => value.split("\n").length, [value]);
  return (
    <div className="flex min-h-0 flex-1 overflow-hidden bg-card font-mono text-[12.5px] leading-[1.6]">
      <div ref={gutter} aria-hidden className="w-12 shrink-0 overflow-hidden py-2 pr-2 text-right text-muted-foreground/60 select-none">
        {Array.from({ length: n }, (_, i) => <div key={i}>{i + 1}</div>)}
      </div>
      <textarea
        aria-label={label}
        value={value}
        readOnly={readOnly}
        spellCheck={false}
        wrap="off"
        onChange={(e) => onChange(e.target.value)}
        onScroll={(e) => {
          if (gutter.current) gutter.current.scrollTop = e.currentTarget.scrollTop;
        }}
        className="min-h-0 flex-1 resize-none bg-transparent py-2 pr-4 whitespace-pre outline-none focus-visible:ring-0"
      />
    </div>
  );
}

function SideDiff({ before, after }: { before: string; after: string }) {
  const split = (s: string) => (s === "" ? [] : s.replace(/\n$/, "").split("\n"));
  const ops = useMemo(() => diffLines(split(before), split(after)), [before, after]);
  if (!ops) return <p className="flex-1 p-4 text-sm text-muted-foreground">Too many differences to lay out line by line.</p>;
  const c = diffCounts(ops);
  const rows = sideBySide(ops);
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-card">
      <div className="flex shrink-0 gap-4 border-b px-3 py-1 text-xs text-muted-foreground">
        <span>Left: on the server when the draft started · Right: your draft</span>
        <span className="text-status-ok">+{c.added}</span>
        <span className="text-status-bad">−{c.removed}</span>
      </div>
      {c.added + c.removed === 0 ? (
        <p className="p-4 text-sm text-muted-foreground">No changes yet.</p>
      ) : (
        <div className="min-h-0 flex-1 overflow-auto font-mono text-[12.5px] leading-[1.6]">
          <table className="w-full table-fixed border-collapse">
            <tbody>
              {rows.map((r, i) => (
                <tr key={i} className="align-top">
                  <td className="w-10 pr-2 text-right text-muted-foreground/60 select-none">{r.left?.n ?? ""}</td>
                  <td className={cn("w-1/2 truncate pr-3 whitespace-pre", r.left?.t === "del" && "bg-status-bad/12")} title={r.left?.s}>{r.left?.s ?? ""}</td>
                  <td className="w-10 border-l pr-2 text-right text-muted-foreground/60 select-none">{r.right?.n ?? ""}</td>
                  <td className={cn("w-1/2 truncate pr-3 whitespace-pre", r.right?.t === "add" && "bg-status-ok/12")} title={r.right?.s}>{r.right?.s ?? ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function ValidationPanel({ v, dirty }: { v: Validation; dirty: boolean }) {
  const check = v.check && "lines" in v.check ? v.check.lines : null;
  return (
    <div className="max-h-56 overflow-auto border-t px-3 py-2 text-xs" aria-live="polite">
      <div className="mb-1 flex flex-wrap items-center gap-2">
        <span className="font-semibold">Validation</span>
        {v.problems.length ? <StatusBadge tone="bad" label="Can't be requested yet" /> : <StatusBadge tone="ok" label="Ready to request" />}
        <span className="text-muted-foreground">+{v.diff.added ?? "?"} −{v.diff.removed ?? "?"} lines · risk {v.risk} · {v.environment} · {v.policy.decision === "deny" ? "policy denies" : `${v.policy.approvals || 1} approval${(v.policy.approvals || 1) === 1 ? "" : "s"}`}</span>
        {dirty && <span className="text-status-warn">Edited since: validate again.</span>}
      </div>
      <ul className="flex flex-col gap-0.5">
        {v.problems.map((p, i) => <li key={`p${i}`} className="text-status-bad">✕ {p}</li>)}
        {v.lint.warnings.map((w, i) => <li key={`w${i}`} className="text-status-warn">! {w.line ? `Line ${w.line}: ` : ""}{w.message}</li>)}
        {check && check.length > 0 && <li className="text-muted-foreground">btool check today reports for this file: {check.slice(0, 5).join(" · ")}{check.length > 5 ? ` (+${check.length - 5})` : ""}</li>}
        {check && check.length === 0 && <li className="text-muted-foreground">btool check today reports nothing for this file. It runs again after the change, and new lines are shown in the result.</li>}
        {v.check && "error" in v.check && <li className="text-muted-foreground">btool check couldn't run: {v.check.error}</li>}
        <li className="text-muted-foreground">{v.restartNote}</li>
      </ul>
    </div>
  );
}

function RequestForm({ splunkId, draftId, v, note, onCancel, onDone }: { splunkId: string; draftId: string; v: Validation; note: string; onCancel: () => void; onDone: (r: { id: string; number: number }) => void }) {
  const changes = useLoad(() => (v.needsChange ? api.get<{ requests: Array<{ id: string; number: number; title: string; status: string }> }>("/changes") : Promise.resolve({ requests: [] })), [v.needsChange]);
  const usable = (changes.data?.requests ?? []).filter((c) => c.status === "approved" || c.status === "scheduled");
  const [changeRef, setChangeRef] = useState("");
  const [ok, setOk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const key = useRef(newKey());
  const submit = async () => {
    setBusy(true);
    setErr(null);
    try {
      onDone(await api.post<{ id: string; number: number }>(`/splunk/config/${splunkId}/drafts/${draftId}/request`, { idempotencyKey: key.current, note: note.trim() || undefined, changeRef: changeRef || undefined }));
    } catch (e) {
      setErr(e);
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-2 border-t px-3 py-2 text-sm">
      <p className="font-medium">Request approval for {v.path}</p>
      <p className="text-xs text-muted-foreground">
        Risk {v.risk} in {v.environment}. {v.policy.reason} The operator re-checks the file is unchanged, writes it with a backup, and reads it back. Splunk isn't restarted.
      </p>
      {v.needsChange && (
        <label className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-muted-foreground">Change request (production)</span>
          <select className="h-8 rounded-md border bg-transparent px-2 text-sm" value={changeRef} onChange={(e) => setChangeRef(e.target.value)}>
            <option value="">Pick an approved or scheduled change…</option>
            {usable.map((c) => <option key={c.id} value={c.id}>CR-{c.number} {c.title}</option>)}
          </select>
        </label>
      )}
      <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={ok} onChange={(e) => setOk(e.target.checked)} /> I reviewed the changes side by side.</label>
      <div className="flex gap-2">
        <Button size="sm" disabled={busy || !ok || (v.needsChange && !changeRef)} onClick={() => void submit()}>{busy ? "Requesting…" : "Request approval"}</Button>
        <SendToManagerButton
          target={() => ({
            kind: "proposed",
            title: `Change ${v.path}`,
            context: {
              action: "splunk.config.change",
              resource: { type: "splunk_config_file", id: `${splunkId}:${v.path}`, name: v.path },
              affects: v.environment,
              details: { risk: v.risk, policy: v.policy.reason, note: note.trim() || null },
            },
          })}
        />
        <Button size="sm" variant="ghost" onClick={onCancel}>Cancel</Button>
      </div>
      <ErrorBlock error={err} what="the request" />
    </div>
  );
}

// ---- Changes view --------------------------------------------------------------------------------------------------

interface ChangeRow {
  id: string; number: number; action: string; status: string; risk: string; requested_at: string; finished_at: string | null; error: string | null;
  requester: string; path: string; approvals: number; approvals_needed: number; overridden: boolean; rolled_back_by: number | null;
  note: string | null; btoolNew: string[]; canRollback: boolean;
}
interface DraftRow { id: string; path: string; author: string; mine: boolean; status: string; updated_at: string; added: number | null; removed: number | null; op_status: string | null; op_number: number | null; operation_id: string | null }

export function ChangesView({ splunkId, onOpenFile }: { splunkId: string; onOpenFile: (path: string, edit?: boolean) => void }) {
  const c = useLoad(() => api.get<{ canEdit: boolean; changes: ChangeRow[] }>(`/splunk/config/${splunkId}/changes`), [splunkId]);
  const d = useLoad(() => api.get<{ canEdit: boolean; drafts: DraftRow[] }>(`/splunk/config/${splunkId}/drafts`), [splunkId]);
  const [openOp, setOpenOp] = useState<string | null>(null);
  const [rolling, setRolling] = useState<ChangeRow | null>(null);
  const open = (d.data?.drafts ?? []).filter((x) => x.status === "draft");
  const reload = () => {
    c.reload();
    d.reload();
  };
  return (
    <div className="flex flex-col gap-4">
      <Section title="Open drafts" description="Saved in OpsX only. Nothing on the server changes until a requested change is approved and applied.">
        <ErrorBlock error={d.error} what="the drafts" />
        {!d.data && !d.error && <LoadingBlock rows={2} />}
        {d.data && open.length === 0 && <p className="text-sm text-muted-foreground">No open drafts. Open a local .conf file in Explorer and choose Edit.</p>}
        <div className="grid gap-2 md:grid-cols-2">
          {open.map((x) => (
            <div key={x.id} className="flex items-center gap-3 rounded-xl border bg-card px-3 py-2 text-sm">
              <Pencil className="size-4 text-status-warn" aria-hidden />
              <div className="min-w-0 flex-1">
                <div className="truncate font-mono text-xs" title={x.path}>{x.path}</div>
                <div className="text-xs text-muted-foreground">{x.author} · {agoText(x.updated_at)} · <span className="text-status-ok">+{x.added ?? "?"}</span> <span className="text-status-bad">−{x.removed ?? "?"}</span></div>
              </div>
              <Button size="sm" variant="outline" onClick={() => onOpenFile(x.path, x.mine)}>{x.mine ? "Continue" : "View file"}</Button>
            </div>
          ))}
        </div>
      </Section>
      <Section title="Changes" description="Every requested configuration change and rollback on this Splunk, with its approval and verified result. Also in Changes › Operations and the audit log.">
        <ErrorBlock error={c.error} what="the changes" />
        {!c.data && !c.error && <LoadingBlock rows={3} />}
        {c.data && c.data.changes.length === 0 && <EmptyNote title="No configuration changes yet">Requested changes appear here with their approval, result and rollback.</EmptyNote>}
        <div className="flex flex-col gap-2">
          {c.data?.changes.map((x) => (
            <div key={x.id} className="flex flex-col gap-1.5 rounded-xl border bg-card px-3 py-2 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                {x.action === "splunk.config.rollback" ? <RotateCcw className="size-4 text-muted-foreground" aria-hidden /> : <History className="size-4 text-muted-foreground" aria-hidden />}
                <span className="font-medium">#{x.number}</span>
                <span className="text-muted-foreground">{x.action === "splunk.config.rollback" ? "Rollback of" : "Change to"}</span>
                <button type="button" className="min-w-0 truncate font-mono text-xs text-primary hover:underline" title={x.path} onClick={() => onOpenFile(x.path)}>{x.path}</button>
                <StatusBadge tone={STATUS_TONE[x.status] ?? "unk"} label={STATUS_WORD[x.status] ?? x.status} />
                {x.rolled_back_by && <StatusBadge tone="unk" label={`rolled back by #${x.rolled_back_by}`} />}
                <span className="ml-auto text-xs text-muted-foreground">{x.requester} · {agoText(x.requested_at)}</span>
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                <span>{placeOf(x.path).layer}{placeOf(x.path).app ? ` · ${placeOf(x.path).app}` : ""} · risk {x.risk}</span>
                <span>{x.overridden ? "Authorized by Admin Override (not an independent approval)" : x.approvals_needed ? `${x.approvals} of ${x.approvals_needed} approvals` : ""}</span>
                {x.error && <span className="text-status-bad">{x.error}</span>}
                {x.note && <span>{x.note}</span>}
                {x.btoolNew.length > 0 && <span className="text-status-warn">btool check: {x.btoolNew.slice(0, 2).join(" · ")}</span>}
              </div>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" onClick={() => setOpenOp(x.id)}>Open the operation</Button>
                {x.canRollback && <Button size="sm" variant="outline" onClick={() => setRolling(x)}><RotateCcw /> Roll back…</Button>}
              </div>
              {rolling?.id === x.id && <RollbackForm splunkId={splunkId} row={x} onCancel={() => setRolling(null)} onDone={(id) => { setRolling(null); reload(); setOpenOp(id); }} />}
            </div>
          ))}
        </div>
      </Section>
      {openOp && <OperationDrawer id={openOp} onClose={() => { setOpenOp(null); reload(); }} />}
    </div>
  );
}

function RollbackForm({ splunkId, row, onCancel, onDone }: { splunkId: string; row: ChangeRow; onCancel: () => void; onDone: (id: string) => void }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const key = useRef(newKey());
  const submit = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = await api.post<{ id: string }>(`/splunk/config/${splunkId}/changes/${row.id}/rollback`, { idempotencyKey: key.current, note: note.trim() || undefined });
      onDone(r.id);
    } catch (e) {
      setErr(e);
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-2 border-t pt-2">
      <p className="text-xs text-muted-foreground">Puts back the backup OpsX kept on the server when #{row.number} was applied (or removes the file if it was new). Only if the file still has what OpsX wrote. It's an operation: approval, then the operator, then a read-back.</p>
      <input value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} placeholder="Why roll back (shown to approvers)" className="h-8 rounded-md border bg-transparent px-2 text-sm" />
      <div className="flex gap-2">
        <Button size="sm" disabled={busy} onClick={() => void submit()}>{busy ? "Requesting…" : "Request rollback"}</Button>
        <Button size="sm" variant="ghost" onClick={onCancel}>Cancel</Button>
      </div>
      <ErrorBlock error={err} what="the rollback" />
    </div>
  );
}
