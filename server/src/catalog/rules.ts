// Service catalog rules (R4 Step A): requirement types, their values, and which approvals an agreement change needs.
// Pure — no I/O, tested. The catalog records what the customer expects; it never says anything is delivered (Step B
// compares it with what OpsX is configured to watch and what the evidence shows).

export const KINDS = [
  "source_count",
  "reporting_level",
  "steady_logtype",
  "event_logtype",
  "ingestion_allowance",
  "retention",
  "response_targets",
  "infra_health",
  "manual",
] as const;
export type Kind = (typeof KINDS)[number];
export const isKind = (v: unknown): v is Kind =>
  typeof v === "string" && (KINDS as readonly string[]).includes(v);

const LEVELS = ["critical", "high", "standard", "low"] as const;

// What each requirement type asks for, in plain words, and whether it is a contractual commitment (approved by the
// agreement's contract owner) or part of SOC Engineering's operational baseline (approved by a SOC Lead).
export const KIND_INFO: Record<
  Kind,
  { label: string; contractual: boolean; verifiable: boolean; hint: string }
> = {
  source_count: {
    label: "Number of sources",
    contractual: true,
    verifiable: true,
    hint: "How many sources of a kind (e.g. 5 firewalls). The log types listed only suggest candidates — a person maps the real sources.",
  },
  reporting_level: {
    label: "Reporting level",
    contractual: false,
    verifiable: true,
    hint: "How long the sources of this service may be silent (Critical 10 min · High 30 min · Standard 2 h · Low 24 h).",
  },
  steady_logtype: {
    label: "Log type that arrives steadily",
    contractual: false,
    verifiable: true,
    hint: "A log type expected all the time (e.g. traffic logs). Its silence is a problem.",
  },
  event_logtype: {
    label: "Event-driven log type (capability)",
    contractual: false,
    verifiable: true,
    hint: "A log type that comes only when something happens (e.g. threat events). Shown as seen within N days — silence alone never proves it is lost.",
  },
  ingestion_allowance: {
    label: "Daily ingestion allowance",
    contractual: true,
    verifiable: true,
    hint: "MiB per customer day.",
  },
  retention: {
    label: "Retention",
    contractual: true,
    verifiable: true,
    hint: "Days of searchable data. OpsX tells the configured setting, the real searchable history, and whether enough history exists yet to judge.",
  },
  response_targets: {
    label: "Response targets",
    contractual: true,
    verifiable: true,
    hint: "Time to acknowledge and to recover, measured on the Assurance KPIs.",
  },
  infra_health: {
    label: "Platform health",
    contractual: false,
    verifiable: true,
    hint: "The Splunk servers that serve this customer are healthy.",
  },
  manual: {
    label: "Not automatically verifiable",
    contractual: true,
    verifiable: false,
    hint: "A promise OpsX has no evidence for (e.g. a monthly service review). It can only be manually confirmed — never shown as Healthy.",
  },
};

type Params = Record<string, unknown>;
const positive = (v: unknown, max: number) =>
  typeof v === "number" && Number.isFinite(v) && v > 0 && v <= max;
const logTypes = (v: unknown) =>
  Array.isArray(v) &&
  v.length > 0 &&
  v.length <= 20 &&
  v.every(
    (x) =>
      typeof x === "string" &&
      /^[\x21-\x7e]{1,80}$/.test(x) &&
      !/["\\|]/.test(x),
  );

// The values a requirement of this type needs; an error message, or null when they are valid.
export function checkParams(kind: Kind, p: Params): string | null {
  switch (kind) {
    case "source_count":
      if (!positive(p.quantity, 100_000))
        return "quantity must be a positive number.";
      if (typeof p.label !== "string" || !p.label.trim() || p.label.length > 60)
        return "label must say what is counted (e.g. firewalls).";
      if (p.logTypes !== undefined && !logTypes(p.logTypes))
        return "logTypes must be up to 20 log type names or patterns (e.g. pan:*).";
      return null;
    case "reporting_level":
      return (LEVELS as readonly unknown[]).includes(p.level)
        ? null
        : `level must be one of: ${LEVELS.join(", ")}.`;
    case "steady_logtype":
      return logTypes(p.logTypes)
        ? null
        : "logTypes must list at least one log type.";
    case "event_logtype":
      if (!logTypes(p.logTypes))
        return "logTypes must list at least one log type.";
      return positive(p.seenWithinDays, 365)
        ? null
        : "seenWithinDays must be 1–365.";
    case "ingestion_allowance":
      return positive(p.mibPerDay, 10_000_000)
        ? null
        : "mibPerDay must be a positive number.";
    case "retention":
      return positive(p.days, 3650) ? null : "days must be 1–3650.";
    case "response_targets":
      return (p.mttaMinutes === undefined ||
        positive(p.mttaMinutes, 100_000)) &&
        (p.mttrMinutes === undefined || positive(p.mttrMinutes, 1_000_000)) &&
        (p.mttaMinutes !== undefined || p.mttrMinutes !== undefined)
        ? null
        : "give mttaMinutes and/or mttrMinutes as positive minutes.";
    case "infra_health":
      return null;
    case "manual":
      if (
        typeof p.text !== "string" ||
        p.text.trim().length < 3 ||
        p.text.length > 1000
      )
        return "text must describe the promise (3–1000 characters).";
      return p.reviewEveryDays === undefined ||
        positive(p.reviewEveryDays, 3650)
        ? null
        : "reviewEveryDays must be 1–3650.";
  }
}

export interface ReqLike {
  key: string;
  kind: Kind;
  name: string;
  params: Params;
  contractual: boolean;
  scope: Params;
}
export interface HeaderLike {
  packageId: string | null;
  contractRef: string | null;
  contractOwnerId: string | null;
  effectiveFrom: string | null;
  effectiveTo: string | null;
}
export interface Change {
  what: string;
  contractual: boolean;
}

const same = (a: unknown, b: unknown) =>
  JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
function sorted(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sorted);
  if (v && typeof v === "object")
    return Object.fromEntries(
      Object.keys(v as object)
        .sort()
        .map((k) => [k, sorted((v as Params)[k])]),
    );
  return v;
}
const show = (p: Params) =>
  Object.entries(p)
    .filter(([k]) => k !== "area")
    .map(([k, v]) => `${k} ${Array.isArray(v) ? v.join(", ") : String(v)}`)
    .join(" · ");

// What changed between the active agreement and a new version, and which kind of approval each change needs. A
// first agreement is all contractual (it records the contract) plus operational for its operational requirements.
export function diffAgreement(
  active: { header: HeaderLike; reqs: ReqLike[] } | null,
  next: { header: HeaderLike; reqs: ReqLike[] },
): { changes: Change[]; needsOps: boolean; needsContract: boolean } {
  const changes: Change[] = [];
  if (!active) {
    changes.push({ what: "New service agreement", contractual: true });
    for (const r of next.reqs)
      if (!r.contractual)
        changes.push({
          what: `Operational requirement: ${r.name}`,
          contractual: false,
        });
  } else {
    const h = (label: string, a: unknown, b: unknown) => {
      if (!same(a ?? null, b ?? null))
        changes.push({
          what: `${label}: ${a ?? "—"} → ${b ?? "—"}`,
          contractual: true,
        });
    };
    h("Base package", active.header.packageId, next.header.packageId);
    h("Contract reference", active.header.contractRef, next.header.contractRef);
    h(
      "Contract owner",
      active.header.contractOwnerId,
      next.header.contractOwnerId,
    );
    h("Effective from", active.header.effectiveFrom, next.header.effectiveFrom);
    h("Effective to", active.header.effectiveTo, next.header.effectiveTo);
    const before = new Map(active.reqs.map((r) => [r.key, r]));
    const after = new Map(next.reqs.map((r) => [r.key, r]));
    for (const [k, r] of after) {
      const b = before.get(k);
      if (!b)
        changes.push({ what: `Added: ${r.name}`, contractual: r.contractual });
      else {
        if (!same(b.params, r.params))
          changes.push({
            what: `${r.name}: ${show(b.params)} → ${show(r.params)}`,
            contractual: r.contractual,
          });
        if (!same(b.scope, r.scope))
          changes.push({
            what: `${r.name}: scope changed`,
            contractual: false,
          });
        if (b.name !== r.name)
          changes.push({
            what: `Renamed: ${b.name} → ${r.name}`,
            contractual: r.contractual,
          });
      }
    }
    for (const [k, b] of before)
      if (!after.has(k))
        changes.push({
          what: `Removed: ${b.name}`,
          contractual: b.contractual,
        });
  }
  return {
    changes,
    needsOps: changes.some((c) => !c.contractual),
    needsContract: changes.some((c) => c.contractual),
  };
}

export type Role = "viewer" | "engineer" | "soc_lead" | "admin";

// Who may give which approval. Nobody approves their own version. Operational: a SOC Lead or Admin. Contractual: the
// contract owner named on the agreement in force (or on the new one when there is none yet), or an Admin.
export function canApprove(input: {
  as: "ops" | "contract";
  user: { id: string; role: Role };
  authorId: string | null;
  contractOwnerId: string | null;
}): string | null {
  const { as, user } = input;
  if (input.authorId && input.authorId === user.id)
    return "Nobody approves their own agreement change.";
  if (as === "ops")
    return user.role === "admin" || user.role === "soc_lead"
      ? null
      : "A SOC Lead or Admin approves operational requirements.";
  if (user.role === "admin") return null;
  return input.contractOwnerId && input.contractOwnerId === user.id
    ? null
    : "Only the agreement's contract owner (or an Admin) approves contractual commitments.";
}

// The day an agreement takes effect, in the customer's time zone, as YYYY-MM-DD.
export function todayIn(timeZone: string, now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}
