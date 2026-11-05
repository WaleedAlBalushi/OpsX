import { duration } from "../facts";

// Service & Packages (R4 Step A): shared pieces — the tab bar, requirement types in plain words, the value form for
// each type, and how values read on screen. Editing a requirement should feel like filling in an agreement.

export const SERVICE_TABS = [
  { label: "Agreements", to: "/packages/agreements" },
  { label: "Packages", to: "/packages" },
  { label: "Services", to: "/packages/services" },
  { label: "Coverage", to: "/packages/coverage" },
];

export type Kind =
  | "source_count"
  | "reporting_level"
  | "steady_logtype"
  | "event_logtype"
  | "ingestion_allowance"
  | "retention"
  | "response_targets"
  | "infra_health"
  | "manual";
export interface KindInfo {
  kind: Kind;
  label: string;
  contractual: boolean;
  verifiable: boolean;
  hint: string;
}
export interface Requirement {
  key?: string;
  kind: Kind;
  name: string;
  params: Record<string, unknown>;
  contractual?: boolean;
  // Agreements only.
  serviceId?: string | null;
  serviceName?: string;
  service_name?: string;
  service_id?: string | null;
  origin?: "package" | "addon" | "custom";
  scope?: Record<string, unknown>;
}

const LEVEL_TEXT: Record<string, string> = {
  critical: "Critical (10 min)",
  high: "High (30 min)",
  standard: "Standard (2 h)",
  low: "Low (24 h)",
};
const list = (v: unknown) => (Array.isArray(v) ? v.join(", ") : "");

// What a requirement promises, in words (the Expected column).
export function expectedText(r: Requirement): string {
  const p = r.params ?? {};
  switch (r.kind) {
    case "source_count":
      return `${p.quantity ?? "?"} ${p.label ?? "sources"}${p.logTypes ? ` · suggested by ${list(p.logTypes)}` : ""}`;
    case "reporting_level":
      return LEVEL_TEXT[String(p.level)] ?? String(p.level ?? "?");
    case "steady_logtype":
      return `${list(p.logTypes)} arrive steadily`;
    case "event_logtype":
      return `${list(p.logTypes)} seen within ${p.seenWithinDays ?? "?"} days`;
    case "ingestion_allowance":
      return `${p.mibPerDay ?? "?"} MiB per day`;
    case "retention":
      return `${p.days ?? "?"} days searchable`;
    case "response_targets":
      return [
        p.mttaMinutes
          ? `acknowledge within ${duration(Number(p.mttaMinutes))}`
          : null,
        p.mttrMinutes
          ? `recover within ${duration(Number(p.mttrMinutes))}`
          : null,
      ]
        .filter(Boolean)
        .join(" · ");
    case "infra_health":
      return "serving Splunk servers healthy";
    case "manual":
      return String(p.text ?? "");
  }
}

// Default values when a requirement of a type is added.
export function defaultParams(kind: Kind): Record<string, unknown> {
  switch (kind) {
    case "source_count":
      return { quantity: 1, label: "sources" };
    case "reporting_level":
      return { level: "high" };
    case "steady_logtype":
      return { logTypes: [] };
    case "event_logtype":
      return { logTypes: [], seenWithinDays: 14 };
    case "ingestion_allowance":
      return { mibPerDay: 1024 };
    case "retention":
      return { days: 90 };
    case "response_targets":
      return { mttaMinutes: 60, mttrMinutes: 480 };
    case "infra_health":
      return {};
    case "manual":
      return { text: "", reviewEveryDays: 90 };
  }
}

function Num({
  label,
  value,
  onChange,
  hint,
}: {
  label: string;
  value: unknown;
  onChange: (v: number | undefined) => void;
  hint?: string;
}) {
  return (
    <label className="field">
      {label} {hint && <span className="hint">{hint}</span>}
      <input
        type="number"
        min="0"
        step="any"
        value={value === undefined || value === null ? "" : String(value)}
        onChange={(e) =>
          onChange(e.target.value === "" ? undefined : Number(e.target.value))
        }
      />
    </label>
  );
}
function TypesField({
  value,
  onChange,
  hint,
}: {
  value: unknown;
  onChange: (v: string[]) => void;
  hint: string;
}) {
  return (
    <label className="field">
      Log types <span className="hint">{hint}</span>
      <input
        value={list(value)}
        placeholder="e.g. pan:traffic, fortigate_traffic"
        onChange={(e) =>
          onChange(
            e.target.value
              .split(",")
              .map((x) => x.trim())
              .filter(Boolean),
          )
        }
      />
    </label>
  );
}

// The value form for one requirement, by type.
export function RequirementFields({
  r,
  onChange,
}: {
  r: Requirement;
  onChange: (params: Record<string, unknown>) => void;
}) {
  const p = r.params ?? {};
  const set = (k: string, v: unknown) => {
    const next = { ...p };
    if (
      v === undefined ||
      (Array.isArray(v) && v.length === 0 && k !== "logTypes")
    )
      delete next[k];
    else next[k] = v;
    onChange(next);
  };
  switch (r.kind) {
    case "source_count":
      return (
        <div className="form">
          <Num
            label="How many"
            value={p.quantity}
            onChange={(v) => set("quantity", v)}
          />
          <label className="field">
            Counted as
            <input
              value={String(p.label ?? "")}
              placeholder="firewalls"
              onChange={(e) => set("label", e.target.value)}
            />
          </label>
          <TypesField
            value={p.logTypes}
            onChange={(v) => set("logTypes", v.length ? v : undefined)}
            hint="optional · only suggests candidates; a person maps the real sources"
          />
        </div>
      );
    case "reporting_level":
      return (
        <label className="field">
          Level
          <select
            value={String(p.level ?? "high")}
            onChange={(e) => set("level", e.target.value)}
          >
            {Object.entries(LEVEL_TEXT).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
      );
    case "steady_logtype":
      return (
        <TypesField
          value={p.logTypes}
          onChange={(v) => set("logTypes", v)}
          hint="expected all the time"
        />
      );
    case "event_logtype":
      return (
        <div className="form">
          <TypesField
            value={p.logTypes}
            onChange={(v) => set("logTypes", v)}
            hint="come only when something happens"
          />
          <Num
            label="Seen within (days)"
            value={p.seenWithinDays}
            onChange={(v) => set("seenWithinDays", v)}
            hint="shows the capability works; silence alone never proves loss"
          />
        </div>
      );
    case "ingestion_allowance":
      return (
        <Num
          label="MiB per day"
          value={p.mibPerDay}
          onChange={(v) => set("mibPerDay", v)}
        />
      );
    case "retention":
      return (
        <Num
          label="Days searchable"
          value={p.days}
          onChange={(v) => set("days", v)}
        />
      );
    case "response_targets":
      return (
        <div className="form">
          <Num
            label="Acknowledge within (min)"
            value={p.mttaMinutes}
            onChange={(v) => set("mttaMinutes", v)}
          />
          <Num
            label="Recover within (min)"
            value={p.mttrMinutes}
            onChange={(v) => set("mttrMinutes", v)}
          />
        </div>
      );
    case "infra_health":
      return (
        <p className="muted small">
          No values: the Splunk servers that serve the customer must be healthy.
        </p>
      );
    case "manual":
      return (
        <div className="form">
          <label className="field">
            The promise
            <input
              value={String(p.text ?? "")}
              placeholder="Monthly service review meeting"
              onChange={(e) => set("text", e.target.value)}
            />
          </label>
          <Num
            label="Review every (days)"
            value={p.reviewEveryDays}
            onChange={(v) => set("reviewEveryDays", v)}
          />
        </div>
      );
  }
}

// One requirement being edited: type, name, values, remove. Used by services and agreement drafts.
export function RequirementEditor({
  r,
  kinds,
  onChange,
  onRemove,
  fixedKind,
}: {
  r: Requirement;
  kinds: KindInfo[];
  onChange: (r: Requirement) => void;
  onRemove: () => void;
  fixedKind?: boolean;
}) {
  const info = kinds.find((k) => k.kind === r.kind);
  return (
    <div className="card stack" style={{ gap: 8, padding: 12 }}>
      <div
        className="row"
        style={{ gap: 8, alignItems: "end", flexWrap: "wrap" }}
      >
        <label className="field" style={{ flex: "1 1 220px" }}>
          Requirement
          <input
            value={r.name}
            onChange={(e) => onChange({ ...r, name: e.target.value })}
          />
        </label>
        <label className="field" style={{ flex: "1 1 220px" }}>
          Type
          <select
            value={r.kind}
            disabled={fixedKind}
            onChange={(e) => {
              const kind = e.target.value as Kind;
              onChange({ ...r, kind, params: defaultParams(kind) });
            }}
          >
            {kinds.map((k) => (
              <option key={k.kind} value={k.kind}>
                {k.label}
              </option>
            ))}
          </select>
        </label>
        <button type="button" className="btn btn-sm" onClick={onRemove}>
          Remove
        </button>
      </div>
      {info && (
        <span className="muted small">
          <span className={`chip tone-${info.contractual ? "info" : "muted"}`}>
            {info.contractual ? "Contract" : "Operational"}
          </span>{" "}
          {info.hint}
        </span>
      )}
      <RequirementFields
        r={r}
        onChange={(params) => onChange({ ...r, params })}
      />
    </div>
  );
}
