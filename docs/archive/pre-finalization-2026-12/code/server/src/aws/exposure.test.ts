import { describe, expect, it } from "vitest";
import {
  iamCredentials,
  principalsOf,
  securityHub,
} from "./collectors/security";
import type { CollectCtx } from "./collectors/types";
import { indicators, naclAllows } from "./exposure";
import type { Row } from "./topology";

let n = 0;
const row = (
  type: string,
  id: string,
  config: Record<string, unknown> = {},
  extra: Partial<Row> = {},
): Row => ({
  id: `r${++n}`,
  region: "eu-north-1",
  type,
  resource_id: id,
  name: null,
  state: null,
  tags: {},
  config,
  status: null,
  observed_at: "2026-11-10T10:00:00Z",
  ...extra,
});
const acl = (entries: unknown[]) =>
  row("network_acl", "acl-1", {
    vpcId: "vpc-1",
    subnets: ["subnet-pub"],
    entries,
  });
const base = [
  row("subnet", "subnet-pub", { vpcId: "vpc-1", zone: "a" }),
  row("route_table", "rtb-1", {
    vpcId: "vpc-1",
    main: false,
    subnets: ["subnet-pub"],
    routes: [
      {
        destination: "0.0.0.0/0",
        target: "igw-1",
        targetType: "internet_gateway",
        state: "active",
      },
    ],
  }),
  row("security_group", "sg-ssh", {
    vpcId: "vpc-1",
    ingress: [
      {
        protocol: "tcp",
        from: 22,
        to: 22,
        cidrs: ["0.0.0.0/0"],
        ipv6: [],
        groups: [],
      },
    ],
    egress: [],
  }),
  row(
    "ec2_instance",
    "i-1",
    {
      subnetId: "subnet-pub",
      vpcId: "vpc-1",
      securityGroups: ["sg-ssh"],
      hasPublicIp: true,
    },
    { state: "running" },
  ),
];

describe("naclAllows", () => {
  it("applies the first matching inbound rule from anywhere", () => {
    const a = acl([
      {
        rule: 100,
        egress: false,
        action: "deny",
        protocol: "6",
        cidr: "0.0.0.0/0",
        from: 22,
        to: 22,
      },
      {
        rule: 200,
        egress: false,
        action: "allow",
        protocol: "all",
        cidr: "0.0.0.0/0",
        from: null,
        to: null,
      },
    ]);
    expect(naclAllows(a, 22, "tcp")).toBe(false);
    expect(naclAllows(a, 443, "tcp")).toBe(true);
    expect(naclAllows(undefined, 22, "tcp")).toBeNull();
  });
});

describe("indicators", () => {
  it("says an instance is configured as reachable only when address, route, NACL and security group all allow it", () => {
    const allow = acl([
      {
        rule: 100,
        egress: false,
        action: "allow",
        protocol: "all",
        cidr: "0.0.0.0/0",
        from: null,
        to: null,
      },
    ]);
    const ids = indicators([...base, allow]).map((i) => i.id);
    expect(ids).toContain("reachable:i-1");
    expect(ids).toContain("sg-open:sg-ssh");
    const deny = acl([
      {
        rule: 100,
        egress: false,
        action: "deny",
        protocol: "all",
        cidr: "0.0.0.0/0",
        from: null,
        to: null,
      },
    ]);
    expect(indicators([...base, deny]).map((i) => i.id)).not.toContain(
      "reachable:i-1",
    );
    const reach = indicators([...base, allow]).find(
      (i) => i.id === "reachable:i-1",
    )!;
    expect(reach.severity).toBe("high");
    expect(reach.evidence.map((e) => e.source)).toEqual([
      "ec2:DescribeInstances",
      "ec2:DescribeRouteTables",
      "ec2:DescribeNetworkAcls",
      "ec2:DescribeSecurityGroups",
    ]);
    expect(reach.limits).toMatch(/doesn't prove/);
  });
  it("never claims effective access from an attached policy", () => {
    const i = indicators([
      row("iam_role", "ops", {
        attached: [
          {
            name: "AdministratorAccess",
            arn: "arn:aws:iam::aws:policy/AdministratorAccess",
          },
        ],
        trustedPrincipals: [],
      }),
    ]).find((x) => x.id.startsWith("admin:"))!;
    expect(i.severity).toBe("info");
    expect(i.limits).toMatch(/SCPs, permission boundaries/);
  });
  it("flags root without MFA, console users without MFA, public buckets and missing trails", () => {
    const ids = indicators([
      row(
        "iam_account",
        "1",
        { rootMfa: false, rootAccessKeys: false, passwordPolicy: {} },
        { region: "global" },
      ),
      row(
        "iam_credentials",
        "bob",
        { consolePassword: true, mfaDevices: 0, keys: [] },
        { region: "global" },
      ),
      row("s3_bucket_security", "b", {
        publicByPolicy: true,
        encryption: "AES256",
      }),
      ...base,
    ]).map((i) => i.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        "root-mfa",
        "user-mfa:bob",
        "s3-public:b",
        "no-trail",
      ]),
    );
  });

  it("does not report a missing trail when the trail read was denied", () => {
    const ids = indicators(base, Date.now(), (_r, c) =>
      c === "cloudtrail.trails" ? "no permission" : null,
    ).map((i) => i.id);
    expect(ids).not.toContain("no-trail");
    expect(indicators(base).map((i) => i.id)).toContain("no-trail");
  });
});

describe("identity collectors", () => {
  it("reads trust principals as written", () => {
    expect(
      principalsOf({
        Statement: [
          {
            Effect: "Allow",
            Principal: {
              Service: "ec2.amazonaws.com",
              AWS: ["arn:aws:iam::1:root"],
            },
          },
          { Effect: "Deny", Principal: "*" },
        ],
      }).sort(),
    ).toEqual(["arn:aws:iam::1:root", "ec2.amazonaws.com"]);
  });
  it("keeps access key IDs masked and never asks for a secret", async () => {
    const sent: string[] = [];
    const ctx: CollectCtx = {
      region: "global",
      apiRegion: "eu-north-1",
      awsAccountId: "1",
      client: () =>
        ({
          send: async (cmd: { constructor: { name: string } }) => {
            sent.push(cmd.constructor.name);
            switch (cmd.constructor.name) {
              case "ListUsersCommand":
                return {
                  Users: [{ UserName: "bob", Arn: "arn:aws:iam::1:user/bob" }],
                };
              case "GetLoginProfileCommand":
                return { LoginProfile: { CreateDate: new Date("2026-01-01") } };
              case "ListMFADevicesCommand":
                return { MFADevices: [] };
              case "ListAccessKeysCommand":
                return {
                  AccessKeyMetadata: [
                    {
                      AccessKeyId: "AKIAABCDEFGHIJKLMNOP",
                      Status: "Active",
                      CreateDate: new Date("2026-01-01"),
                    },
                  ],
                };
              case "GetAccessKeyLastUsedCommand":
                return {
                  AccessKeyLastUsed: {
                    LastUsedDate: new Date("2026-11-01"),
                    ServiceName: "s3",
                  },
                };
              case "GetAccountSummaryCommand":
                return {
                  SummaryMap: {
                    AccountMFAEnabled: 1,
                    AccountAccessKeysPresent: 0,
                  },
                };
              case "GetAccountPasswordPolicyCommand":
                throw Object.assign(new Error("none"), {
                  name: "NoSuchEntityException",
                });
            }
            throw new Error(`unexpected ${cmd.constructor.name}`);
          },
          destroy: () => undefined,
        }) as never,
    };
    const r = await iamCredentials.collect(ctx);
    const text = JSON.stringify(r);
    expect(text).not.toContain("AKIAABCDEFGHIJKLMNOP");
    expect(text).toContain("AKIA…MNOP");
    expect(
      sent.some((s) => /Secret|Generate|Create|Update|Delete/.test(s)),
    ).toBe(false);
    expect(
      r.rows.find((x) => x.type === "iam_account")!.config.passwordPolicy,
    ).toBeNull();
  });
  it("Security Hub not subscribed is 'not enabled', not 'no findings'", async () => {
    const ctx = {
      region: "eu-north-1",
      apiRegion: "eu-north-1",
      awsAccountId: "1",
      client: () =>
        ({
          send: async () => {
            throw Object.assign(
              new Error("Account is not subscribed to AWS Security Hub"),
              { name: "InvalidAccessException" },
            );
          },
          destroy: () => undefined,
        }) as never,
    } as CollectCtx;
    await expect(securityHub.collect(ctx)).rejects.toMatchObject({
      name: "NotEnabled",
    });
  });
});
