
// Telemetry · Sources · Edit level. Any engineer changes how long a source may be silent (its reporting level),
// with a reason; every change is a new version kept with who, when and why.
// Owner APIs: POST /api/baseline/:id/level, GET /api/baseline/:id/history.

export const LEVELS: Array<{
  key: string;
  label: string;
  max: number | null;
  hint: string;
}> = [
  {
    key: "critical",
    label: "Critical",
    max: 10,
    hint: "firewall, EDR, domain controller, proxy",
  },
  {
    key: "high",
    label: "High",
    max: 30,
    hint: "servers, VPN, identity, email",
  },
  { key: "standard", label: "Standard", max: 120, hint: "most other logs" },
  { key: "low", label: "Low", max: 1440, hint: "batch jobs, daily exports" },
  {
    key: "not_watched",
    label: "Not watched",
    max: null,
    hint: "testing only, or the customer asked us not to watch it",
  },
];
export const levelLabel = (k: string | null) =>
  LEVELS.find((l) => l.key === k)?.label ?? "Learned (no level yet)";

