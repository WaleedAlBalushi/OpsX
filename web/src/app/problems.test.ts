// Run with: npm test (the server's vitest with globals). No vitest import: the production build type-checks this file.
// Regression tests for P0 (docs/rebuild/UX_REDESIGN_PLAN.md §2.1): every screen counts open problems the same way and
// says whether a problem is the customer's own or shared.
import type { Situation } from "../pages/Situations";
import { awsOwnership, awsSplit, buildProblems, openByCustomer, openCount, splitOpen, telemetryHeadline, type Alarm } from "./problems";

declare const describe: (name: string, fn: () => void) => void;
declare const it: (name: string, fn: () => void) => void;
declare const expect: (v: unknown) => { toBe: (w: unknown) => void; toEqual: (w: unknown) => void };

const ASTER = "c-aster";
const CEDAR = "c-cedar";

const alarm = (id: string, over: Partial<Alarm> = {}): Alarm => ({
  id,
  title: `alarm ${id}`,
  condition: "broken",
  opened_at: "2026-11-25T08:00:00Z",
  closed_at: null,
  healthy_streak: 0,
  recovery_needed: 3,
  kind: "telemetry_host",
  customer_id: CEDAR,
  customer_name: "Cedar",
  connection_name: "Splunk-02",
  situation_id: null,
  ...over,
});
const situation = (id: string, members: Alarm[], over: Partial<Situation> = {}): Situation =>
  ({
    id,
    title: `situation ${id}`,
    condition: "broken",
    customer_id: CEDAR,
    customer_name: "Cedar",
    connection_id: null,
    connection_name: null,
    opened_at: "2026-11-25T08:00:00Z",
    closed_at: null,
    root_issue_id: members[0]?.id ?? null,
    root_level: "source",
    analysis: {},
    acknowledged_at: null,
    acknowledged_by_name: null,
    assigned_to: null,
    assigned_to_name: null,
    cause: null,
    members: members.map((m) => ({ id: m.id, title: m.title, condition: m.condition, opened_at: m.opened_at, closed_at: m.closed_at, pinned: false })),
    open: members.filter((m) => !m.closed_at).length,
    notes: [],
    ...over,
  }) as Situation;

describe("open problems: one definition for every screen", () => {
  it("counts a situation once, however many alarms it holds, plus alarms no situation holds", () => {
    const a = alarm("a1", { situation_id: "s1" });
    const b = alarm("a2", { situation_id: "s1" });
    const c = alarm("a3");
    const rows = buildProblems({ situations: [situation("s1", [a, b])], resolved: [] }, { open: [a, b, c], closed: [] });
    expect(rows.length).toBe(2);
    expect(openByCustomer(rows).get(CEDAR)).toEqual({ open: 2, broken: 2 });
  });

  it("keeps recovering problems open (acknowledged or healthy streak is not verified recovery)", () => {
    const a = alarm("a1", { healthy_streak: 2 });
    const rows = buildProblems({ situations: [], resolved: [] }, { open: [a], closed: [] });
    expect(rows[0]!.state).toBe("recovering");
    expect(splitOpen(rows, CEDAR).own.length).toBe(1);
    // A recovering problem is open but no longer counted as broken.
    expect(openByCustomer(rows).get(CEDAR)).toEqual({ open: 1, broken: 0 });
  });

  it("does not count resolved problems", () => {
    const a = alarm("a1", { closed_at: "2026-11-25T09:00:00Z" });
    const rows = buildProblems({ situations: [], resolved: [situation("s1", [a], { closed_at: "2026-11-25T09:00:00Z" })] }, { open: [], closed: [a] });
    expect(splitOpen(rows, null).own.length).toBe(0);
    expect(openByCustomer(rows).size).toBe(0);
  });

  it("never counts a shared problem as one customer's", () => {
    const own = alarm("a1", { customer_id: ASTER, customer_name: "Aster" });
    const shared = alarm("a2", { customer_id: null, customer_name: null, connection_name: "Splunk 01" });
    const rows = buildProblems({ situations: [], resolved: [] }, { open: [own, shared], closed: [] });
    const aster = splitOpen(rows, ASTER);
    expect(aster.own.length).toBe(1);
    expect(aster.shared.length).toBe(1);
    expect(aster.shared[0]!.customer).toBe("Shared · Splunk 01");
    expect(openByCustomer(rows).get(ASTER)).toEqual({ open: 1, broken: 1 });
    // Another customer sees the shared one too, never Aster's own.
    expect(splitOpen(rows, CEDAR).own.length).toBe(0);
    expect(splitOpen(rows, CEDAR).shared.length).toBe(1);
  });

  it("counts an AWS alarm once, with the AWS conditions, never as a problem or as 'Shared Splunk' (25 Nov lab budget)", () => {
    const budget = alarm("b1", { kind: "aws", customer_id: null, customer_name: null, connection_name: null, condition: "degraded", situation_id: "s9" });
    const host = alarm("a1");
    const rows = buildProblems({ situations: [situation("s9", [budget], { customer_id: null, customer_name: null })], resolved: [] }, { open: [budget, host], closed: [] });
    const all = splitOpen(rows, null);
    expect(all.own.length).toBe(1);
    expect(all.shared.length).toBe(0);
    expect(all.aws.length).toBe(1);
    expect(all.aws[0]!.customer).toBe("AWS account");
    expect(openCount(rows)).toBe(1);
    expect(openByCustomer(rows).get(CEDAR)).toEqual({ open: 1, broken: 1 });
  });

  it("All customers: own = every customer-owned problem, shared counted apart", () => {
    const rows = buildProblems(
      { situations: [], resolved: [] },
      { open: [alarm("a1"), alarm("a2", { customer_id: ASTER }), alarm("a3", { customer_id: null })], closed: [] },
    );
    const all = splitOpen(rows, null);
    expect(all.own.length).toBe(2);
    expect(all.shared.length).toBe(1);
  });
});

describe("Telemetry headline agrees with the customer's Telemetry state", () => {
  const base = { notReporting: 0, late: 0, unknown: 0, watched: 43, logTypes: 0, gaps: 0 };
  it("says all sources report only when no telemetry check fails", () => {
    expect(telemetryHeadline(base)).toBe("All 43 sources reporting");
  });
  it("never says 'all reporting' while a volume, quality or forwarder check fails (the 25 Nov contradiction)", () => {
    expect(telemetryHeadline({ ...base, gaps: 1 })).toBe("Sources reporting, but 1 volume, quality or forwarder check failing");
    expect(telemetryHeadline({ ...base, gaps: 2, logTypes: 1 })).toBe("Sources reporting, but 1 log type missing and 2 volume, quality or forwarder checks failing");
  });
  it("puts a failure before an unknown, and silence before everything", () => {
    expect(telemetryHeadline({ ...base, unknown: 3, gaps: 1 })).toBe("Sources reporting, but 1 volume, quality or forwarder check failing");
    expect(telemetryHeadline({ ...base, notReporting: 2, gaps: 1 })).toBe("2 of 43 not reporting");
    expect(telemetryHeadline({ ...base, unknown: 3 })).toBe("3 of 43 can't be checked now");
  });
});

describe("AWS conditions: root causes are problems, hygiene rules are findings", () => {
  it("leaves hygiene out of the problem count", () => {
    const q = [
      { id: "1", tone: "bad" as const, kind: "health" },
      { id: "2", tone: "warn" as const, kind: "exposure" },
      { id: "3", tone: "warn" as const, kind: "hygiene" },
      { id: "4", tone: "unk" as const, kind: "hygiene" },
    ];
    const s = awsSplit(q);
    expect(s.problems.length).toBe(2);
    expect(s.findings.length).toBe(2);
  });

  it("treats an account shared by several customers as shared, never one customer's", () => {
    const both = { customerId: ASTER, owners: [{ id: ASTER, name: "Aster" }, { id: CEDAR, name: "Cedar" }], shared: true };
    expect(awsOwnership(both, ASTER)).toBe("shared");
    const mine = { customerId: ASTER, owners: [{ id: ASTER, name: "Aster" }], shared: false };
    expect(awsOwnership(mine, ASTER)).toBe("customer");
    const nobody = { customerId: ASTER, owners: [], shared: true };
    expect(awsOwnership(nobody, ASTER)).toBe("shared");
    expect(awsOwnership(both, null)).toBe("all");
    expect(awsOwnership(null, ASTER)).toBe("shared");
  });
});
