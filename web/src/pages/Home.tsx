import { Link } from "react-router-dom";
import { CircleHelp } from "lucide-react";
import { api } from "../api";
import { useAuth } from "../auth";
import { ErrorNote, Kpi, Loading, PageHead, useLoad } from "../ui";

interface Overview {
  counts: Record<string, number>;
  assurance: { evaluated: number; condition: string; reason: string };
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
      done: c.expectations > 0,
      title: "Define a service package",
      note: "What you promise: the expectations OpsX will check.",
      to: "/packages",
    },
    {
      done: c.assignments > 0,
      title: "Assign the package to a customer",
      note: "Links the promise to the customer.",
      to: "/customers",
    },
    {
      done: c.connections > 0,
      title: "Add a connection",
      note: "Where the evidence comes from (SIEM, cloud, notifications).",
      to: "/connections",
    },
    {
      done: c.connections_tested > 0,
      title: "Run the Connection Doctor",
      note: "Check network, certificate, login and permissions before going live.",
      to: "/connections",
    },
  ];
  const doneCount = steps.filter((s) => s.done).length;

  return (
    <>
      <PageHead
        title={`Welcome, ${me?.user.name.split(" ")[0]}`}
        sub="Are we delivering what we promised — and what proves it?"
      />
      <div
        className="alert alert-warn"
        role="status"
        style={{ display: "flex", gap: 10, alignItems: "flex-start" }}
      >
        <CircleHelp
          size={18}
          style={{ flex: "none", marginTop: 2 }}
          aria-hidden="true"
        />
        <div>
          <strong>Assurance status: Unknown.</strong>{" "}
          <span className="muted">
            {data.assurance.reason} OpsX never shows green without evidence.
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
          label="Service packages"
          value={c.packages}
          note={`${c.expectations} expectations`}
          to="/packages"
        />
        <Kpi
          label="Connections"
          value={c.connections}
          note={`${c.connections_ok} fully verified`}
          to="/connections"
        />
        <Kpi
          label="Checks running"
          value={data.assurance.evaluated}
          note="start after a baseline is approved"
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
