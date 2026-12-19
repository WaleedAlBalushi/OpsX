import { describe, expect, it } from "vitest";
import { awsIssues, type AwsCheckInput } from "./aws-checks";

const now = new Date("2026-11-11T12:00:00Z");
const fresh = new Date(now.getTime() - 5 * 60_000).toISOString();
const base = (over: Partial<AwsCheckInput> = {}): AwsCheckInput => ({
  now,
  accounts: [{ id: "a1", name: "Stockholm lab", customers: ["c1"] }],
  resources: [],
  coverage: [],
  budgets: [],
  ...over,
});
const inst = (over: Record<string, unknown>) => ({
  accountId: "a1",
  region: "eu-north-1",
  type: "ec2_instance",
  id: "i-1",
  name: "splunk-01",
  state: "running",
  config: {},
  status: { instanceStatus: "ok", systemStatus: "ok" },
  statusAt: fresh,
  ...over,
});

describe("AWS checks → OpsX issues", () => {
  it("an impaired status check is Broken, for the account's only customer", () => {
    const [i] = awsIssues(
      base({
        resources: [
          inst({ status: { instanceStatus: "impaired", systemStatus: "ok" } }),
        ],
      }),
    );
    expect(i).toMatchObject({
      key: "aws:status:a1:eu-north-1:i-1",
      customerId: "c1",
    });
    expect(i!.result.condition).toBe("broken");
    expect(i!.result.explanation).toMatch(/instance status check .* impaired/);
  });

  it("no verdict without a fresh reading, while initializing, or for a stopped instance", () => {
    const r = awsIssues(
      base({
        resources: [
          inst({
            id: "i-old",
            statusAt: new Date(now.getTime() - 60 * 60_000).toISOString(),
          }),
          inst({
            id: "i-init",
            status: { instanceStatus: "initializing", systemStatus: "ok" },
          }),
          inst({ id: "i-stopped", state: "stopped" }),
        ],
      }),
    );
    expect(r).toEqual([]);
  });

  it("a passing instance yields a Healthy result so an open issue can recover", () => {
    expect(
      awsIssues(base({ resources: [inst({})] }))[0]!.result.condition,
    ).toBe("healthy");
  });

  it("an alarm in ALARM is Degraded; INSUFFICIENT_DATA gives no verdict", () => {
    const r = awsIssues(
      base({
        resources: [
          {
            ...inst({}),
            type: "cloudwatch_alarm",
            id: "cpu-high",
            state: "ALARM",
            config: { metric: "CPUUtilization", threshold: 90 },
            status: null,
            statusAt: null,
          },
          {
            ...inst({}),
            type: "cloudwatch_alarm",
            id: "no-data",
            state: "INSUFFICIENT_DATA",
            config: {},
            status: null,
            statusAt: null,
          },
        ],
      }),
    );
    expect(r).toHaveLength(1);
    expect(r[0]!.result).toMatchObject({
      condition: "degraded",
      actual: "ALARM",
    });
  });

  it("only active HIGH / CRITICAL findings become issues", () => {
    const f = (id: string, severity: string, state: string | null) => ({
      ...inst({}),
      type: "securityhub_finding",
      id,
      name: `finding ${id}`,
      state,
      config: { severity },
      status: null,
      statusAt: null,
    });
    const r = awsIssues(
      base({
        resources: [
          f("1", "CRITICAL", "NEW"),
          f("2", "HIGH", "RESOLVED"),
          f("3", "MEDIUM", "NEW"),
          f("4", "HIGH", null),
        ],
      }),
    );
    expect(r.map((x) => [x.key.split(":").pop(), x.result.condition])).toEqual([
      ["1", "broken"],
      ["4", "degraded"],
    ]);
  });

  it("an unreadable account is one Unknown issue (AWS evidence unavailable), never a resource outage", () => {
    const [i] = awsIssues(
      base({
        coverage: [
          {
            accountId: "a1",
            region: "eu-north-1",
            collector: "ec2.instances",
            state: "denied",
            lastAttempt: fresh,
            lastSuccess: null,
            error: null,
            missingAction: "ec2:DescribeInstances",
          },
        ],
      }),
    );
    expect(i!.title).toBe("AWS evidence unavailable · Stockholm lab");
    expect(i!.result).toMatchObject({
      condition: "unknown",
      evidence: "integration_failed",
    });
    expect(i!.result.explanation).toMatch(
      /missing ec2:DescribeInstances.*not a statement that resources are down/,
    );
  });

  it("a budget at or over its limit is Degraded and shared (no customer)", () => {
    const [i] = awsIssues(
      base({
        budgets: [
          {
            billingId: "b1",
            name: "Monthly",
            limit: 100,
            actual: 104.5,
            unit: "USD",
            readAt: fresh,
          },
        ],
      }),
    );
    expect(i).toMatchObject({ key: "aws:budget:b1:Monthly", customerId: null });
    expect(i!.result.condition).toBe("degraded");
  });

  it("an account shared by several customers raises issues without a customer", () => {
    const [i] = awsIssues(
      base({
        accounts: [{ id: "a1", name: "shared", customers: ["c1", "c2"] }],
        resources: [
          inst({ status: { instanceStatus: "ok", systemStatus: "impaired" } }),
        ],
      }),
    );
    expect(i!.customerId).toBeNull();
  });
});
