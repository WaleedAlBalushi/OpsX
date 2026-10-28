import { Link } from "react-router-dom";
import { CircleAlert, CircleCheck, CircleHelp, CircleX } from "lucide-react";
import { api } from "../api";
import { useAuth } from "../auth";
import { ErrorNote, Kpi, Loading, PageHead, useLoad } from "../ui";

interface Overview {
  counts: Record<string, number>;
  assurance: {
    evaluated: number;
    condition: "healthy" | "degraded" | "broken" | "unknown";
    tally?: Record<string, number>;
    reason: string;
  };
}

export function Home() {
  const { me } = useAuth();
  const { data, error } = useLoad(() => api.get<Overview>("/overview"));
  if (error) return <ErrorNote error={error} />;
  if (!data) return <Loading />;
  const c = data.counts;
  const steps = [
    {
      done: c.customers > 0,
      title: "Add your first customer",
      note: "Who you deliver the service to.",
      to: "/customers",
    },
    {
      done: c.connections > 0,
      title: "Add a connection",
      note: "Where the evidence comes from (SIEM, cloud, notifications).",
      to: "/connections",
    },
    {
      done: c.connections_ok > 0,
      title: "Run the Connection Doctor",
      note: "Check network, certificate, login and permissions before going live.",
      to: "/connections",
    },
    {
      done: c.discovery_runs > 0,
      title: "Run discovery",
      note: "OpsX finds indexes, traffic rhythm, settings and monitor records.",
      to: "/connections",
    },
    {
      done: c.baseline_approved > 0,
      title: "Approve the proposed baseline",
      note: "Confirm what is expected for each customer. Checks start after approval.",
      to: "/customers",
    },
  ];
  const doneCount = steps.filter((s) => s.done).length;
  const a = data.assurance;
  const tone = {
    healthy: { cls: "alert-ok", Icon: CircleCheck, label: "Healthy" },
    degraded: { cls: "alert-warn", Icon: CircleAlert, label: "Degraded" },
    broken: { cls: "alert-bad", Icon: CircleX, label: "Broken" },
    unknown: { cls: "alert-warn", Icon: CircleHelp, label: "Unknown" },
  }[a.condition] ?? { cls: "alert-warn", Icon: CircleHelp, label: "Unknown" };
  const t = a.tally ?? {};

  return (
    <>
      <PageHead
        title={`Welcome, ${me?.user.name.split(" ")[0]}`}
        sub="Are we delivering what we promised — and what proves it?"
      />
      <div
        className={`alert ${tone.cls}`}
        role="status"
        style={{ display: "flex", gap: 10, alignItems: "flex-start" }}
      >
        <tone.Icon
          size={18}
          style={{ flex: "none", marginTop: 2 }}
          aria-hidden="true"
        />
        <div>
          <strong>Assurance status: {tone.label}.</strong>{" "}
          <span className="muted">
            {a.reason}{" "}
            {a.evaluated > 0
              ? `${t.healthy ?? 0} healthy · ${t.degraded ?? 0} degraded · ${t.broken ?? 0} broken · ${t.unknown ?? 0} unknown.`
              : "OpsX never shows green without evidence."}
          </span>
        </div>
      </div>
      <div className="grid4">
        <Kpi
          label="Customers"
          value={c.customers}
          note={`${c.live_customers} live`}
          to="/customers"
        />
        <Kpi
          label="Waiting for approval"
          value={c.baseline_proposed}
          note={`${c.baseline_approved} approved expectations`}
          to="/customers"
        />
        <Kpi
          label="Connections"
          value={c.connections}
          note={`${c.connections_ok} fully verified`}
          to="/connections"
        />
        <Kpi
          label="Open issues"
          value={c.open_issues}
          note={
            a.evaluated
              ? `${a.evaluated} checks running every 5 min`
              : "checks start after a baseline is approved"
          }
          to="/issues"
        />
      </div>
      <section className="card stack">
        <div className="page-head">
          <div>
            <h2>Get OpsX ready</h2>
            <p className="muted small">
              {doneCount} of {steps.length} done
            </p>
          </div>
        </div>
        <div className="steps">
          {steps.map((s, i) => (
            <Link
              key={s.title}
              to={s.to}
              className={`step${s.done ? " done" : ""}`}
            >
              <span className="num">{s.done ? "✓" : i + 1}</span>
              <span style={{ display: "flex", flexDirection: "column" }}>
                <strong style={{ fontSize: 14 }}>{s.title}</strong>
                <span className="muted small">{s.note}</span>
              </span>
            </Link>
          ))}
        </div>
      </section>
    </>
  );
}
