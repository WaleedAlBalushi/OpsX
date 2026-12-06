import type { Situation } from "../pages/Situations";

// One definition of "open problem" for every screen (P0 of docs/rebuild/UX_REDESIGN_PLAN.md). Pure: no React, no fetch,
// so the rules are unit-tested (problems.test.ts) and the sidebar, the header picker, the customer cards, the
// Command Center and Investigations all count the same thing.
//
// - A problem is one situation (related alarms grouped under one probable cause) or one open alarm that no situation
//   holds yet. Alarms are not problems: one problem can carry several alarms.
// - Open = not verified recovered: Active, or Recovering (healthy checks adding up, not verified yet).
//   Acknowledged is not recovered.
// - Scope is always explicit: a problem belongs to one customer, or it is shared (a Splunk or AWS account that serves
//   several customers, or none). Shared problems never count as one customer's.
// - AWS is counted once, as AWS conditions: one per root cause from the AWS command center. OpsX's own AWS alarms
//   (status checks, CloudWatch alarms, findings, unreadable checks, budgets) are the same facts, so they are listed with
//   the alarms but never added to the problem count (25 Nov lab: the budget was counted twice). Configuration hygiene
//   rules are findings, not conditions.

export const PROBLEM_DEFINITION =
  "A problem is one situation (related alarms grouped under one probable cause) or one open Splunk or telemetry alarm not grouped yet. Open means not verified recovered: active or recovering. Shared problems (a Splunk serving several customers) are counted apart, never as one customer's. AWS is counted once, as AWS conditions.";

export interface Alarm {
  id: string;
  title: string;
  condition: string;
  opened_at: string;
  closed_at: string | null;
  healthy_streak: number;
  recovery_needed: number;
  kind: string | null;
  customer_id: string | null;
  customer_name: string | null;
  connection_name: string | null;
  situation_id: string | null;
}
export type ProblemState = "active" | "recovering" | "resolved";
export interface Problem {
  key: string;
  to: string;
  title: string;
  situationId: string | null;
  condition: string;
  customerId: string | null;
  customer: string;
  area: string;
  state: ProblemState;
  opened: string;
  owner: string | null;
  acknowledged: boolean;
  alarms: Array<{ id: string; title: string; condition: string; closed_at: string | null }>;
  summary: string | null;
  cause: { text: string; confirmed: boolean } | null;
  impact: number;
  recovery: { streak: number; needed: number } | null;
  closed: string | null;
  levelLabel: string | null;
  /** "aws": an OpsX alarm on AWS facts; counted with the AWS conditions, not as a problem. */
  source: "splunk" | "aws";
  /** The alarm that best explains it (a situation's root, else its first open member), for detail reads. */
  rootAlarmId: string | null;
}

const AWS_AREA = "AWS Operations";
const sharedName = (area: string, connection: string | null) =>
  area === AWS_AREA ? "AWS account" : connection ? `Shared · ${connection}` : "Shared Splunk";

export const areaOf = (k: string | null | undefined) =>
  k === "aws" ? "AWS Operations" : k?.startsWith("telemetry") || k === "ingestion_allowance" || k === "customer_allowance" ? "Telemetry" : "Splunk Operations";

/** Situations plus the alarms no situation holds, as problems. Same rows as the Open alarms page. */
export function buildProblems(
  sit: { situations: Situation[]; resolved: Situation[] } | null | undefined,
  iss: { open: Alarm[]; closed: Alarm[] } | null | undefined,
  levelLabel: Record<string, string> = {},
): Problem[] {
  const alarms = [...(iss?.open ?? []), ...(iss?.closed ?? [])];
  const byId = new Map(alarms.map((a) => [a.id, a]));
  const fromSituation = (s: Situation, resolved: boolean): Problem => {
    const live = s.members.filter((m) => !m.closed_at);
    const recovering = !resolved && live.length > 0 && live.every((m) => (byId.get(m.id)?.healthy_streak ?? 0) > 0);
    const area = areaOf(byId.get(s.root_issue_id ?? "")?.kind ?? byId.get(s.members[0]?.id ?? "")?.kind);
    return {
      key: s.id,
      to: `/issues/situations/${s.id}`,
      title: s.title,
      situationId: s.id,
      condition: resolved ? "healthy" : s.condition,
      customerId: s.customer_id,
      customer: s.customer_name ?? sharedName(area, s.connection_name),
      area,
      source: area === AWS_AREA ? "aws" : "splunk",
      rootAlarmId: s.root_issue_id ?? live[0]?.id ?? s.members[0]?.id ?? null,
      state: resolved ? "resolved" : recovering ? "recovering" : "active",
      opened: s.opened_at,
      owner: s.assigned_to_name,
      acknowledged: !!s.acknowledged_at,
      alarms: s.members,
      summary: s.analysis?.summary ?? null,
      cause: s.cause ? { text: s.cause, confirmed: true } : s.analysis?.cause ? { text: s.analysis.cause, confirmed: false } : null,
      impact: s.analysis?.potential?.total ?? s.analysis?.impact?.length ?? 0,
      recovery: live.length
        ? { streak: Math.min(...live.map((m) => byId.get(m.id)?.healthy_streak ?? 0)), needed: byId.get(live[0]!.id)?.recovery_needed ?? 3 }
        : null,
      closed: s.closed_at,
      levelLabel: levelLabel[s.analysis?.level ?? s.root_level ?? ""] ?? null,
    };
  };
  const grouped = new Set([...(sit?.situations ?? []), ...(sit?.resolved ?? [])].flatMap((s) => s.members.map((m) => m.id)));
  const loose = alarms
    .filter((a) => !grouped.has(a.id))
    .map(
      (a): Problem => ({
        key: a.id,
        to: `/issues/${a.id}`,
        title: a.title,
        situationId: null,
        condition: a.closed_at ? "healthy" : a.condition,
        customerId: a.customer_id,
        customer: a.customer_name ?? sharedName(areaOf(a.kind), a.connection_name),
        area: areaOf(a.kind),
        source: areaOf(a.kind) === AWS_AREA ? "aws" : "splunk",
        rootAlarmId: a.id,
        state: a.closed_at ? "resolved" : a.healthy_streak > 0 ? "recovering" : "active",
        opened: a.opened_at,
        owner: null,
        acknowledged: false,
        alarms: [],
        summary: null,
        cause: null,
        impact: 0,
        recovery: a.closed_at ? null : { streak: a.healthy_streak, needed: a.recovery_needed },
        closed: a.closed_at,
        levelLabel: null,
      }),
    );
  return [
    ...(sit?.situations ?? []).map((s) => fromSituation(s, false)),
    ...(sit?.resolved ?? []).map((s) => fromSituation(s, true)),
    ...loose,
  ];
}

export const isOpen = (p: Pick<Problem, "state">) => p.state !== "resolved";

export interface Split<T> {
  /** The chosen customer's own (or, for All customers, every customer-owned one). */
  own: T[];
  /** Shared: no single customer owns it. Shown with a customer chosen, but never counted as theirs. */
  shared: T[];
  /** Open alarms on AWS facts: listed, but counted once with the AWS conditions. */
  aws: T[];
}

/** Open problems in scope, split into the customer's own, shared, and AWS alarms. scope null = All customers. */
export function splitOpen(rows: Problem[], scope: string | null): Split<Problem> {
  const open = rows.filter(isOpen);
  const counted = open.filter((r) => r.source !== "aws");
  return {
    own: counted.filter((r) => (scope ? r.customerId === scope : !!r.customerId)),
    shared: counted.filter((r) => !r.customerId),
    aws: open.filter((r) => r.source === "aws" && (!scope || !r.customerId || r.customerId === scope)),
  };
}

/** The number the sidebar badge shows: every open problem, all customers and shared, AWS alarms excluded. */
export const openCount = (rows: Problem[]) => rows.filter((r) => isOpen(r) && r.source !== "aws").length;

/** Open problems per customer (own only), for the header picker, the sidebar and the customer cards. */
export function openByCustomer(rows: Problem[]): Map<string, { open: number; broken: number }> {
  const out = new Map<string, { open: number; broken: number }>();
  for (const r of rows) {
    if (!isOpen(r) || !r.customerId || r.source === "aws") continue;
    const c = out.get(r.customerId) ?? { open: 0, broken: 0 };
    c.open += 1;
    if (r.condition === "broken" && r.state === "active") c.broken += 1;
    out.set(r.customerId, c);
  }
  return out;
}

// --- AWS -----------------------------------------------------------------------------------------------------------

export interface AwsItem {
  id: string;
  tone: "bad" | "warn" | "unk";
  kind: string;
}
export interface AwsScopeInfo {
  customerId: string | null;
  owners: Array<{ id: string; name: string }>;
  shared: boolean;
}

/** Root-cause conditions only; hygiene rules are configuration findings, listed on AWS Security. */
export function awsSplit<T extends AwsItem>(queue: T[]): { problems: T[]; findings: T[] } {
  return { problems: queue.filter((q) => q.kind !== "hygiene"), findings: queue.filter((q) => q.kind === "hygiene") };
}

/**
 * Whose AWS problems these are. "customer" only when the account belongs to exactly the chosen customer; an account
 * attributed to several customers (or none) is "shared" and its conditions are never one customer's problems.
 */
export function awsOwnership(scope: AwsScopeInfo | null | undefined, customerId: string | null): "customer" | "shared" | "all" {
  if (!customerId) return "all";
  if (!scope) return "shared";
  return !scope.shared && scope.owners.length === 1 && scope.owners[0]!.id === customerId ? "customer" : "shared";
}

// --- Telemetry --------------------------------------------------------------------------------------------------------

/**
 * The Telemetry Sources headline. It must agree with the customer's Telemetry state, which is the worst of every
 * telemetry check: silence (index, host, log type), expected log types, volume, data quality and forwarders. So a
 * host that reports while its volume or forwarder check fails never reads "All sources reporting".
 */
export function telemetryHeadline(c: { notReporting: number; late: number; unknown: number; watched: number; logTypes: number; gaps: number }): string {
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
  if (c.notReporting) return `${c.notReporting} of ${c.watched} not reporting`;
  if (c.late) return `${c.late} of ${c.watched} late`;
  const parts = [c.logTypes ? `${plural(c.logTypes, "log type")} missing` : "", c.gaps ? `${plural(c.gaps, "volume, quality or forwarder check")} failing` : ""].filter(Boolean);
  if (parts.length) return `Sources reporting, but ${parts.join(" and ")}`;
  if (c.unknown) return `${c.unknown} of ${c.watched} can't be checked now`;
  return `All ${c.watched} sources reporting`;
}

/** "1 problem" / "3 problems". */
export const problems = (n: number) => `${n} problem${n === 1 ? "" : "s"}`;
