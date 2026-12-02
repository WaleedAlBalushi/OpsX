import { query } from "../db";
import type { Check } from "../setup/doctor";

// SIEM adapters (ADR-0019). Every SIEM says what it supports and what really works on this connection; the platform
// asks here instead of assuming Splunk. First slice: the interface, Splunk Enterprise, and the two loops that decide
// which connections are watched. Splunk Cloud and Sentinel are described, not built: they claim nothing.
// Splunk-only tools (Search Studio, configuration, service control, macros) stay Splunk code on purpose.

export const SIEM_CAPABILITIES = ["search", "ingestion", "health", "configuration", "service_control", "infrastructure"] as const;
export type SiemCapability = (typeof SIEM_CAPABILITIES)[number];
export type CapabilityState =
  | { state: "ready"; detail: string }
  | { state: "not_set_up"; detail: string }
  | { state: "denied"; detail: string }
  | { state: "not_supported"; detail: string }
  | { state: "unknown"; detail: string };

/** What the database already knows about a connection: the last Doctor result and the server channels set up for it. */
export interface SiemFacts {
  host: string | null;
  status: string;
  checks: Check[] | null;
  channels: Array<{ capability: string; enabled: boolean }>;
}

export interface SiemAdapter {
  /** The connection kind it serves; null = none yet, because it isn't built. */
  kind: string | null;
  id: string;
  label: string;
  hosting: "self_hosted" | "vendor_cloud";
  available: boolean;
  capabilities(f: SiemFacts): Record<SiemCapability, CapabilityState>;
}

const notBuilt = (label: string) => Object.fromEntries(SIEM_CAPABILITIES.map((c) => [c, { state: "not_supported", detail: `${label} isn't built in OpsX yet.` }])) as Record<SiemCapability, CapabilityState>;

const CLOUD = /\.splunkcloud(gc)?\.com$/i;

export const splunkEnterprise: SiemAdapter = {
  id: "splunk_enterprise", kind: "splunk", label: "Splunk Enterprise", hosting: "self_hosted", available: true,
  capabilities(f) {
    const check = (name: string) => f.checks?.find((c) => c.name === name);
    const fromDoctor = (name: string, ok: string): CapabilityState => {
      const c = check(name);
      if (!f.checks || !c || c.state === "skip") return { state: "unknown", detail: "Not checked yet. Run the Connection Doctor." };
      return c.state === "fail" ? { state: "denied", detail: c.detail } : { state: "ready", detail: ok };
    };
    const cloud = CLOUD.test(f.host?.trim() ?? "");
    const channel = (cap: string, ok: string): CapabilityState => {
      if (cloud) return { state: "not_supported", detail: "Splunk runs this server; nobody else can reach it." };
      const c = f.channels.find((x) => x.capability === cap);
      return !c ? { state: "not_set_up", detail: "Enroll the server in Connect environment." } : c.enabled ? { state: "ready", detail: ok } : { state: "not_set_up", detail: "Switched off by an admin." };
    };
    const permission = check("Permission");
    const health: CapabilityState = permission && /list_health/.test(permission.detail) && permission.state !== "ok" ? { state: "denied", detail: permission.detail } : fromDoctor("Permission", "Health report and _internal.");
    return {
      search: fromDoctor("Test query", "Read-only searches."),
      ingestion: fromDoctor("Test query", "What arrives, per index, host and sourcetype."),
      health,
      configuration: channel("splunk_config_read", "Files and effective settings (btool), read-only."),
      service_control: channel("splunk_control", "Status, start, stop, restart; each action approved."),
      infrastructure: channel("splunk_config_read", "Its server is enrolled."),
    };
  },
};

export const SIEMS: SiemAdapter[] = [
  splunkEnterprise,
  { id: "splunk_cloud", kind: null, label: "Splunk Cloud", hosting: "vendor_cloud", available: false, capabilities: () => notBuilt("Splunk Cloud") },
  { id: "sentinel", kind: null, label: "Microsoft Sentinel", hosting: "vendor_cloud", available: false, capabilities: () => notBuilt("Microsoft Sentinel") },
];

/** The connection kinds that are SIEMs OpsX watches. The worker and the health loop ask here. */
export const siemKinds = (): string[] => SIEMS.filter((s) => s.available && s.kind).map((s) => s.kind!);

export async function siemConnections(allowed: string[] | null) {
  const rows = await query<{ id: string; name: string; kind: string; host: string | null; status: string; customer: string | null; last_test_result: Check[] | null; channels: SiemFacts["channels"] | null }>(
    `SELECT k.id, k.name, k.kind::text AS kind, k.host, k.status, c.name AS customer, k.last_test_result,
       (SELECT json_agg(json_build_object('capability', s.capability, 'enabled', s.enabled)) FROM server_capabilities s WHERE s.splunk_connection_id = k.id) AS channels
     FROM connections k LEFT JOIN customers c ON c.id = k.customer_id
     WHERE k.kind::text = ANY($1) AND ($2::uuid[] IS NULL OR k.customer_id = ANY($2)) ORDER BY lower(k.name)`,
    [siemKinds(), allowed],
  );
  return rows.map((r) => {
    const a = SIEMS.find((s) => s.kind === r.kind)!;
    return { id: r.id, name: r.name, siem: a.label, customer: r.customer, status: r.status, capabilities: a.capabilities({ host: r.host, status: r.status, checks: r.last_test_result, channels: r.channels ?? [] }) };
  });
}
