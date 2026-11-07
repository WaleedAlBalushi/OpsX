import { beforeEach, describe, expect, it, vi } from "vitest";
import { classify } from "./client";
import {
  metricQueries,
  normalizeInstance,
  normalizeStatus,
  normalizeVolume,
  pointsFrom,
} from "./reads";
import { identityText, summarizeSteps } from "./doctor";

// Fake AWS: each command answers by its class name. `behave` decides per test.
let behave: Record<string, () => unknown> = {};
let credentials: () => Promise<unknown> = async () => ({
  accessKeyId: "ASIAEXAMPLE",
  secretAccessKey: "x",
  sessionToken: "t",
  expiration: new Date(Date.now() + 3_600_000),
});
const fakeClient = () => ({
  send: async (cmd: object) => {
    const name = cmd.constructor.name;
    const f = behave[name];
    if (!f) throw Object.assign(new Error("not mocked"), { name: "NotMocked" });
    return f();
  },
  config: { credentials: () => credentials() },
  destroy: () => undefined,
});
vi.mock("./client", async (orig) => {
  const real = await orig<typeof import("./client")>();
  return {
    ...real,
    clientsFor: () => ({
      ec2: fakeClient(),
      cloudwatch: fakeClient(),
      sts: fakeClient(),
    }),
    destroy: () => undefined,
  };
});
const dryRunOk = () => {
  throw Object.assign(
    new Error("Request would have succeeded, but DryRun flag is set."),
    { name: "DryRunOperation" },
  );
};
const denied = () => {
  throw Object.assign(
    new Error("You are not authorized to perform this operation."),
    { name: "UnauthorizedOperation" },
  );
};

describe("classify", () => {
  it("names each failure the way OpsX reports it", () => {
    expect(
      classify(
        Object.assign(
          new Error("Could not load credentials from any providers"),
          { name: "CredentialsProviderError" },
        ),
      ).kind,
    ).toBe("credentials");
    expect(
      classify(Object.assign(new Error("x"), { name: "UnauthorizedOperation" }))
        .kind,
    ).toBe("permission");
    expect(
      classify(Object.assign(new Error("x"), { name: "AccessDenied" })).kind,
    ).toBe("permission");
    expect(
      classify(Object.assign(new Error("x"), { name: "ExpiredToken" })).kind,
    ).toBe("auth");
    expect(
      classify(
        Object.assign(new Error("connect ETIMEDOUT 1.2.3.4:443"), {
          name: "Error",
        }),
      ).kind,
    ).toBe("network");
    expect(
      classify(Object.assign(new Error("x"), { name: "RequestLimitExceeded" }))
        .kind,
    ).toBe("throttled");
    expect(
      classify(Object.assign(new Error("x"), { name: "OptInRequired" })).kind,
    ).toBe("region");
  });
});

describe("normalize", () => {
  it("keeps only what 4a needs and never the public address itself", () => {
    const r = normalizeInstance({
      InstanceId: "i-0a828f3c47457b734",
      State: { Name: "running" },
      InstanceType: "t3.large",
      Placement: { AvailabilityZone: "eu-north-1a" },
      PublicIpAddress: "13.48.0.1",
      Tags: [{ Key: "Name", Value: "OpsX" }],
      BlockDeviceMappings: [
        { DeviceName: "/dev/sda1", Ebs: { VolumeId: "vol-1" } },
      ],
    } as never);
    expect(r).toMatchObject({
      id: "i-0a828f3c47457b734",
      name: "OpsX",
      state: "running",
    });
    expect(r.config).toMatchObject({
      instanceType: "t3.large",
      zone: "eu-north-1a",
      hasPublicIp: true,
      volumes: [{ volumeId: "vol-1", device: "/dev/sda1" }],
    });
    expect(JSON.stringify(r)).not.toContain("13.48.0.1");
  });
  it("lists volume attachments and failing status checks", () => {
    expect(
      normalizeVolume({
        VolumeId: "vol-1",
        Size: 50,
        State: "in-use",
        Attachments: [
          { InstanceId: "i-1", Device: "/dev/sda1", State: "attached" },
        ],
      } as never).config.attachments,
    ).toEqual([{ instanceId: "i-1", device: "/dev/sda1", state: "attached" }]);
    const s = normalizeStatus({
      InstanceId: "i-1",
      InstanceState: { Name: "running" },
      InstanceStatus: {
        Status: "impaired",
        Details: [{ Name: "reachability", Status: "failed" }],
      },
      SystemStatus: {
        Status: "ok",
        Details: [{ Name: "reachability", Status: "passed" }],
      },
    } as never);
    expect(s).toMatchObject({
      instanceStatus: "impaired",
      systemStatus: "ok",
      failing: ["reachability: failed"],
    });
  });
});

describe("metrics", () => {
  it("maps every result back to its instance and metric, dropping non-numbers", () => {
    const ids = ["i-a", "i-b"];
    const q = metricQueries(ids);
    expect(q).toHaveLength(8);
    expect(q[0]).toMatchObject({
      Id: "cpu_0",
      MetricStat: { Period: 300, Stat: "Average" },
    });
    const t = new Date("2026-11-07T10:00:00Z");
    const pts = pointsFrom(ids, [
      { Id: "cpu_1", Timestamps: [t], Values: [12.5] },
      { Id: "net_in_0", Timestamps: [t], Values: [Number.NaN] },
      { Id: "weird", Timestamps: [t], Values: [1] },
    ]);
    expect(pts).toEqual([
      { instanceId: "i-b", metric: "cpu", at: t.toISOString(), value: 12.5 },
    ]);
  });
});

describe("doctor", () => {
  beforeEach(() => {
    behave = {
      GetCallerIdentityCommand: () => ({
        Account: "123456789012",
        Arn: "arn:aws:sts::123456789012:assumed-role/OpsX-EC2-Role/i-0a828f3c47457b734",
      }),
      DescribeInstancesCommand: dryRunOk,
      DescribeInstanceStatusCommand: dryRunOk,
      DescribeVolumesCommand: dryRunOk,
      GetMetricDataCommand: () => ({ MetricDataResults: [] }),
      ListMetricsCommand: () => ({ Metrics: [] }),
      DescribeAlarmsCommand: () => ({ MetricAlarms: [] }),
    };
    credentials = async () => ({
      accessKeyId: "ASIAEXAMPLE",
      secretAccessKey: "x",
      sessionToken: "t",
      expiration: new Date(Date.now() + 3_600_000),
    });
  });
  const run = async (expected: string | null = "123456789012") => {
    const { runAwsDoctor } = await import("./doctor");
    return runAwsDoctor({
      auth: { mode: "default_chain" },
      regions: ["eu-north-1"],
      expectedAccountId: expected,
    });
  };
  it("passes with the instance role and every permission, and never prints a key", async () => {
    const r = await run();
    expect(r.status).toBe("ok");
    expect(r.identity).toBe("role OpsX-EC2-Role (session i-0a828f3c47457b734)");
    expect(JSON.stringify(r)).not.toContain("ASIAEXAMPLE");
  });
  it("reports a missing permission with its fix, as partial", async () => {
    behave.DescribeVolumesCommand = denied;
    const r = await run();
    expect(r.status).toBe("partial");
    expect(
      r.steps.find((s) => s.name.includes("DescribeVolumes")),
    ).toMatchObject({
      state: "warn",
      fix: "Add ec2:DescribeVolumes to the OpsX read-only policy.",
    });
  });
  it("refuses credentials of another account", async () => {
    const r = await run("999999999999");
    expect(r.status).toBe("failed");
    expect(r.steps.some((s) => s.name.startsWith("Region"))).toBe(false);
  });
  it("explains missing container credentials (hop limit)", async () => {
    credentials = async () => {
      throw Object.assign(
        new Error("Could not load credentials from any providers"),
        { name: "CredentialsProviderError" },
      );
    };
    const r = await run();
    expect(r.status).toBe("failed");
    expect(r.steps[0]?.fix).toContain("hop limit to 2");
  });
  it("warns when long-lived keys are in use", async () => {
    credentials = async () => ({
      accessKeyId: "AKIAEXAMPLE",
      secretAccessKey: "x",
    });
    expect((await run()).steps[0]?.state).toBe("warn");
  });
});

describe("text", () => {
  it("shows a role without secrets", () => {
    expect(identityText("arn:aws:iam::123456789012:role/OpsXReadOnly")).toBe(
      "role OpsXReadOnly",
    );
    expect(
      summarizeSteps([{ name: "Region eu-north-1", state: "ok", detail: "" }]),
    ).toBe("ok");
  });
});
