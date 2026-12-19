import type { Tone } from "../status";

// What OpsX can and can't read in one AWS account, per service (collector) and per Region (final improvements part 3).
// Pure: the coverage rows the server recorded (state + AWS's own error, classified server-side in aws/denial.ts) become
// one plain cause per read. Only a missing IAM allow is something the OpsX IAM policy fixes; an organisation SCP, a
// support plan, a service not enabled or a Region where it doesn't exist never ask for IAM changes.

export type Kind = "org" | "iam" | "unknown" | "temporary" | "plan" | "not_enabled" | "never" | "unsupported" | "off" | "ok";

export const KIND: Record<Kind, { label: string; short: string; who: string; tone: Tone; problem: boolean }> = {
  org: { label: "Blocked by an organisation policy (SCP)", short: "Organisation policy", who: "Your AWS Organizations administrators. IAM can't override it", tone: "bad", problem: true },
  iam: { label: "IAM permission missing", short: "IAM permission", who: "You: add the action to the OpsX read-only policy", tone: "warn", problem: true },
  unknown: { label: "Refused, AWS didn't say why", short: "Refused", who: "Check AWS's error below", tone: "warn", problem: true },
  temporary: { label: "Temporary failure", short: "Temporary", who: "Nobody: OpsX retries on its next cycle", tone: "info", problem: false },
  plan: { label: "Needs an AWS support plan", short: "Support plan", who: "The account owner (AWS Business support or higher). Nothing to change in IAM", tone: "unk", problem: false },
  not_enabled: { label: "Service not enabled in AWS", short: "Not enabled", who: "The service owner, only if you want it. OpsX never enables services", tone: "unk", problem: false },
  never: { label: "Not read yet", short: "Not read yet", who: "Nobody: the collector reads it on its next cycle", tone: "unk", problem: false },
  unsupported: { label: "Not available in this Region", short: "Not in Region", who: "Nobody: AWS doesn't offer it there", tone: "unk", problem: false },
  off: { label: "Switched off in OpsX", short: "Off in OpsX", who: "An admin, in Collectors", tone: "unk", problem: false },
  ok: { label: "Readable", short: "Readable", who: "", tone: "ok", problem: false },
};
/** Worst first: what someone has to act on, then what only informs. */
export const KIND_ORDER: Kind[] = ["org", "iam", "unknown", "temporary", "plan", "not_enabled", "never", "unsupported", "off", "ok"];

export interface Row {
  region: string;
  collector: string;
  state: string;
  error: string | null;
  missing_action: string | null;
  last_success: string | null;
  denial: { cause: string; label: string; fix: string; iamFixes: boolean } | null;
}

export function kindOf(r: Pick<Row, "state" | "denial">, off = false): Kind {
  if (off) return "off";
  if (r.state === "complete" || r.state === "partial") return "ok";
  if (r.state === "not_supported") return "unsupported";
  if (r.state === "never") return "never";
  switch (r.denial?.cause) {
    case "scp":
    case "rcp":
      return "org";
    case "missing_allow":
    case "explicit_identity":
    case "boundary":
    case "session":
      return "iam";
    case "plan_required":
      return "plan";
    case "not_enabled":
      return "not_enabled";
    case "temporary":
      return "temporary";
  }
  if (r.state === "not_enabled") return "not_enabled";
  if (r.state === "failed") return "temporary";
  return "unknown";
}

export const worst = (kinds: Kind[]): Kind => KIND_ORDER.find((k) => kinds.includes(k)) ?? "never";

export interface Service {
  id: string;
  title: string;
  category: string;
  global: boolean;
  kind: Kind;
  cells: Array<{ region: string; kind: Kind; row: Row | null }>;
  /** The actions AWS refused (IAM only), and AWS's errors as read. */
  refused: string[];
  errors: string[];
  fix: string | null;
}

/** One entry per collector: its worst cause over the Regions it reads, and each Region's own cause. */
export function services(
  collectors: Array<{ id: string; title: string; categoryLabel: string; scope: "regional" | "global" }>,
  rows: Row[],
  regions: string[],
  global: string,
  off: string[],
): Service[] {
  const at = new Map(rows.map((r) => [`${r.collector}|${r.region}`, r]));
  return collectors.map((c) => {
    const isOff = off.includes(c.id);
    const where = c.scope === "global" ? [global] : regions;
    const cells = where.map((region) => {
      const row = at.get(`${c.id}|${region}`) ?? null;
      return { region, row, kind: isOff ? ("off" as Kind) : row ? kindOf(row) : ("never" as Kind) };
    });
    const bad = cells.filter((x) => x.kind !== "ok" && x.row);
    return {
      id: c.id,
      title: c.title,
      category: c.categoryLabel,
      global: c.scope === "global",
      kind: worst(cells.map((x) => x.kind)),
      cells,
      refused: [...new Set(bad.filter((x) => x.kind === "iam").map((x) => x.row!.missing_action).filter((a): a is string => !!a))],
      errors: [...new Set(bad.map((x) => x.row!.error).filter((e): e is string => !!e))],
      fix: bad.map((x) => x.row!.denial?.fix).find((f) => !!f) ?? null,
    };
  });
}

/** Totals for the summary line. */
export function tally(list: Service[]) {
  const n = (k: Kind) => list.filter((s) => s.kind === k).length;
  const on = list.filter((s) => s.kind !== "off");
  return {
    total: list.length,
    on: on.length,
    readable: n("ok"),
    problems: on.filter((s) => KIND[s.kind].problem).length,
    byKind: KIND_ORDER.map((k) => ({ kind: k, count: n(k) })).filter((x) => x.count > 0),
  };
}
