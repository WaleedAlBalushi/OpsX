
// Telemetry · Sources: one searchable table of everything expected. Index, host and log type stay separate things,
// and a host can appear in several indexes. Selecting a row opens its evidence in a side panel.

export interface SourceRow {
  id: string;
  customer_id: string;
  customer_name: string;
  kind: string;
  subject: string;
  value: number;
  unit?: string;
  condition: string | null;
  actual: string | null;
  evaluated_at: string | null;
  stale: boolean | null;
  issue_id?: string | null;
  log_pattern?: string | null;
  log_role?: string | null;
}

const parse = (kind: string, subject: string) => {
  const slash = subject.indexOf("/");
  const index = slash < 0 ? subject : subject.slice(0, slash);
  const rest = slash < 0 ? "" : subject.slice(slash + 1);
  const bar = rest.indexOf("|");
  return kind === "telemetry_logtype"
    ? { index, host: rest.slice(0, bar), type: rest.slice(bar + 1) }
    : kind === "telemetry_sourcetype"
      ? { index, host: "", type: rest }
      : kind === "telemetry_index"
        ? { index, host: "", type: "" }
        : { index, host: rest, type: "" };
};
// A source as an engineer thinks of it: a host, an index or a sourcetype of one customer. A host owns its host check,
// its expected log types and its forwarder check; one expectation is never the identity of a source.
export type SourceType = "host" | "index" | "sourcetype";
export function sourceOf(r: { kind: string; subject: string }): { type: SourceType; name: string } | null {
  const p = parse(r.kind, r.subject);
  if (r.kind === "telemetry_host" || r.kind === "telemetry_logtype") return { type: "host", name: p.host };
  if (r.kind === "telemetry_forwarder") return { type: "host", name: r.subject };
  if (r.kind === "telemetry_sourcetype") return { type: "sourcetype", name: p.type };
  if (["telemetry_index", "telemetry_volume", "telemetry_quality"].includes(r.kind)) return { type: "index", name: p.index };
  return null;
}
export const sourcePath = (customerId: string, type: SourceType, name: string) =>
  `/telemetry/source/${customerId}/${type}/${encodeURIComponent(name)}`;

export interface SourceGroup {
  key: string;
  customerId: string;
  customerName: string;
  type: SourceType;
  name: string;
  indexes: string[];
  members: SourceRow[];
  state: string;
  logTypes: { expected: number; reporting: number; missing: number };
  main: SourceRow | null;
  issueId: string | null;
}
export function groupSources(rows: SourceRow[]): SourceGroup[] {
  const by = new Map<string, SourceGroup>();
  for (const r of rows) {
    const s = sourceOf(r);
    if (!s || !s.name) continue;
    const key = `${r.customer_id}|${s.type}|${s.name}`;
    const g =
      by.get(key) ??
      ({ key, customerId: r.customer_id, customerName: r.customer_name, type: s.type, name: s.name, indexes: [], members: [], state: "healthy", logTypes: { expected: 0, reporting: 0, missing: 0 }, main: null, issueId: null } as SourceGroup);
    g.members.push(r);
    const idx = parse(r.kind, r.subject).index;
    if (r.kind !== "telemetry_forwarder" && idx && !g.indexes.includes(idx)) g.indexes.push(idx);
    if (r.kind === `telemetry_${s.type}` && !g.main) g.main = r;
    if (r.kind === "telemetry_logtype") {
      g.logTypes.expected++;
      const st = stateOf(r);
      if (st === "healthy") g.logTypes.reporting++;
      else if (st === "broken" || st === "degraded") g.logTypes.missing++;
    }
    if (!g.issueId && r.issue_id) g.issueId = r.issue_id;
    by.set(key, g);
  }
  for (const g of by.values()) {
    const states = g.members.map(stateOf);
    g.state = ORDER.find((o) => states.includes(o)) ?? "unknown";
  }
  return [...by.values()].sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state) || a.name.localeCompare(b.name));
}

const stateOf = (r: SourceRow) =>
  !r.condition || r.stale ? "unknown" : r.condition;
const ORDER = ["broken", "degraded", "unknown", "healthy"];

// What an engineer asks first: is it reporting, has it stopped, is a log type missing, or can't OpsX tell.
export const CATEGORY = {
  reporting: "Reporting correctly",
  not_reporting: "Not reporting",
  missing: "Missing expected log types",
  unknown: "Cannot evaluate",
} as const;
export type Category = keyof typeof CATEGORY;
export const categoryOf = (r: SourceRow): Category => {
  const st = stateOf(r);
  if (st === "unknown") return "unknown";
  if (st === "healthy") return "reporting";
  return r.kind === "telemetry_logtype" || r.kind === "telemetry_sourcetype" ? "missing" : "not_reporting";
};

