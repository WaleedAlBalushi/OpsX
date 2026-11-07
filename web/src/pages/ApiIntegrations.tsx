import { useState } from "react";
import { api } from "../api";
import { useAuth } from "../auth";
import { Topbar } from "../kit";
import { ErrorNote, Loading, useLoad } from "../ui";
import { EmptyState, SummaryCards } from "../console/ds";
import { Tag } from "../console/deck";
import { PolicyControl, STUDIO_TABS } from "./ServersAccess";

// Workflow Studio › API integrations (U6). One question: which systems can workflows read through an integration
// package, and what can each operation do? A package describes an API as data; once a SOC lead or admin who didn't
// import it approves it, each operation is a node. Operations that may change a system are refused (ADR-0009).

interface Op {
  key: string;
  title: string;
  description?: string;
  method: string;
  path: string;
  readOnly?: boolean;
  params?: Array<{
    name: string;
    in: string;
    type: string;
    required?: boolean;
  }>;
}
interface Pkg {
  id: string;
  key: string;
  version: string;
  name: string;
  status: "draft" | "approved" | "disabled";
  min_role: string;
  needs_approval: boolean;
  manifest: {
    description?: string;
    auth: string;
    basePath?: string;
    operations: Op[];
  };
  created_by: string | null;
  created_by_name: string | null;
  approved_by_name: string | null;
  created_at: string;
}

const STATUS = {
  approved: { tone: "ok" as const, word: "Approved" },
  draft: { tone: "warn" as const, word: "Waiting for approval" },
  disabled: { tone: "unk" as const, word: "Disabled" },
};

const EXAMPLE = `{
  "key": "acme-fw",
  "name": "Acme Firewall",
  "version": "1.0.0",
  "auth": "header",
  "authHeader": "X-API-Key",
  "basePath": "/api/v2",
  "healthPath": "/system/status",
  "operations": [
    { "key": "status", "title": "System status", "method": "GET", "path": "/system/status" },
    { "key": "policy", "title": "One policy", "method": "GET", "path": "/policy/{id}",
      "params": [{ "name": "id", "in": "path", "type": "number", "required": true, "min": 1 }] },
    { "key": "search", "title": "Search logs", "method": "POST", "readOnly": true, "path": "/logs/search",
      "params": [{ "name": "q", "in": "body", "type": "string", "required": true }],
      "body": { "query": "{{q}}", "limit": 100 }, "output": "results" }
  ]
}`;

export function ApiIntegrations() {
  const me = useAuth().me?.user;
  const admin = me?.role === "admin";
  const lead = admin || me?.role === "soc_lead";
  const pkgs = useLoad(() => api.get<Pkg[]>("/integration-packages"));
  const [q, setQ] = useState("");
  const [error, setError] = useState<unknown>(null);
  const act = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
      pkgs.reload();
    } catch (e) {
      setError(e);
    }
  };
  const list = pkgs.data ?? [];
  const shown = q ? list.filter((p) => p.status === q) : list;
  return (
    <>
      <Topbar
        crumbs={["Workflow Studio", "API integrations"]}
        tabs={STUDIO_TABS("integrations")}
      />
      <div className="page stack">
        <div className="page-head">
          <div>
            <h1>Which systems can workflows read through an integration?</h1>
            <p className="muted small">
              A package describes a system's API as data: sign-in, operations,
              typed parameters. When a SOC lead or admin who didn't import it
              approves it, each operation appears in the node list. Only reads
              are accepted; operations that may change a system are refused
              (ADR-0009).
            </p>
          </div>
        </div>
        <ErrorNote error={pkgs.error ?? error} />
        {!pkgs.data && !pkgs.error && <Loading />}
        {pkgs.data && (
          <>
            <SummaryCards
              label="Packages by state"
              value={q}
              onChange={setQ}
              items={[
                { key: "", label: "Packages", count: list.length },
                {
                  key: "approved",
                  label: "Approved",
                  count: list.filter((p) => p.status === "approved").length,
                  tone: "ok",
                },
                {
                  key: "draft",
                  label: "Waiting for approval",
                  count: list.filter((p) => p.status === "draft").length,
                  tone: "warn",
                },
                {
                  key: "disabled",
                  label: "Disabled",
                  count: list.filter((p) => p.status === "disabled").length,
                },
              ]}
            />
            {list.length === 0 && (
              <EmptyState title="No integration package yet">
                An admin imports a package (JSON) below. To read an API without
                a package, use the HTTP request node (GET and HEAD only).
              </EmptyState>
            )}
            {shown.map((p) => (
              <section key={p.id} className="card stack">
                <div className="section-head">
                  <div>
                    <h2>
                      {p.name}{" "}
                      <span className="muted small mono">
                        {p.key} {p.version}
                      </span>
                    </h2>
                    <p className="muted small">
                      {p.manifest.description
                        ? `${p.manifest.description} · `
                        : ""}
                      sign-in {p.manifest.auth}
                      {p.manifest.basePath
                        ? ` · base ${p.manifest.basePath}`
                        : ""}{" "}
                      · imported by {p.created_by_name ?? "—"}
                      {p.approved_by_name
                        ? ` · approved by ${p.approved_by_name}`
                        : ""}
                    </p>
                  </div>
                  <div className="row" style={{ gap: 6, alignItems: "center" }}>
                    <Tag tone={STATUS[p.status].tone}>
                      {STATUS[p.status].word}
                    </Tag>
                    {lead && p.status !== "approved" && (
                      <button
                        className="btn btn-sm"
                        disabled={p.created_by === me?.id}
                        title={
                          p.created_by === me?.id
                            ? "Another SOC lead or admin approves a package you imported"
                            : undefined
                        }
                        onClick={() =>
                          act(() =>
                            api.post(`/integration-packages/${p.id}/approve`),
                          )
                        }
                      >
                        Approve
                      </button>
                    )}
                    {lead && p.status === "approved" && (
                      <button
                        className="btn btn-sm"
                        onClick={() =>
                          act(() =>
                            api.post(`/integration-packages/${p.id}/disable`),
                          )
                        }
                      >
                        Disable
                      </button>
                    )}
                    {admin && p.status === "draft" && (
                      <button
                        className="btn btn-sm"
                        onClick={() =>
                          act(() => api.del(`/integration-packages/${p.id}`))
                        }
                      >
                        Delete
                      </button>
                    )}
                  </div>
                </div>
                <div
                  className="row"
                  style={{ gap: 8, alignItems: "center", flexWrap: "wrap" }}
                >
                  <span className="dk-label">Who may use it</span>
                  <PolicyControl
                    minRole={p.min_role}
                    needsApproval={p.needs_approval}
                    canEdit={lead}
                    path={`/integration-packages/${p.id}/policy`}
                    onDone={pkgs.reload}
                  />
                </div>
                <div className="flush-table">
                  <table>
                    <thead>
                      <tr>
                        <th>Operation</th>
                        <th>Request</th>
                        <th>Parameters</th>
                      </tr>
                    </thead>
                    <tbody>
                      {p.manifest.operations.map((o) => (
                        <tr key={o.key}>
                          <td>
                            <strong>{o.title}</strong>
                            {o.description && (
                              <div className="muted small">{o.description}</div>
                            )}
                          </td>
                          <td>
                            <span className="mono small">
                              {o.method} {o.path}
                            </span>
                            {o.readOnly &&
                              o.method !== "GET" &&
                              o.method !== "HEAD" && (
                                <div className="muted small">
                                  declared read-only by the author
                                </div>
                              )}
                          </td>
                          <td className="small">
                            {(o.params ?? [])
                              .map(
                                (x) =>
                                  `${x.name}${x.required ? "*" : ""} (${x.type}, ${x.in})`,
                              )
                              .join(" · ") || "—"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            ))}
            {admin && <ImportPackage onDone={pkgs.reload} />}
          </>
        )}
      </div>
    </>
  );
}

function ImportPackage({ onDone }: { onDone: () => void }) {
  const [text, setText] = useState("");
  const [check, setCheck] = useState<{
    ok: boolean;
    problems?: string[];
    operations?: Array<{ key: string; method: string; path: string }>;
  } | null>(null);
  const [error, setError] = useState<unknown>(null);
  const run = async (save: boolean) => {
    setError(null);
    try {
      if (save) {
        await api.post("/integration-packages", { manifest: text });
        setText("");
        setCheck(null);
        onDone();
      } else
        setCheck(
          await api.post("/integration-packages/check", { manifest: text }),
        );
    } catch (e) {
      setError(e);
    }
  };
  return (
    <section className="card stack">
      <h2>Import a package</h2>
      <p className="muted small">
        Paste the package JSON. Check it first: every problem is listed.
        Importing saves a draft; another SOC lead or admin approves it.{" "}
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => setText(EXAMPLE)}
        >
          Show an example
        </button>
      </p>
      <textarea
        className="mono"
        rows={12}
        value={text}
        onChange={(e) => setText(e.target.value)}
        spellCheck={false}
      />
      <div className="row" style={{ gap: 8 }}>
        <button
          className="btn"
          disabled={!text.trim()}
          onClick={() => run(false)}
        >
          Check
        </button>
        <button
          className="btn btn-primary"
          disabled={!check?.ok}
          onClick={() => run(true)}
        >
          Import as draft
        </button>
      </div>
      {check && !check.ok && (
        <ul className="dk-lines">
          {check.problems!.map((p, i) => (
            <li key={i}>
              <Tag tone="bad">Problem</Tag>
              <span>{p}</span>
            </li>
          ))}
        </ul>
      )}
      {check?.ok && (
        <p className="small">
          <Tag tone="ok">OK</Tag> {check.operations!.length} operation(s), all
          reads:{" "}
          {check.operations!.map((o) => `${o.method} ${o.path}`).join(" · ")}
        </p>
      )}
      <ErrorNote error={error} />
    </section>
  );
}
