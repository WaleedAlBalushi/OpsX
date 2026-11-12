import {
  AccessAnalyzerClient,
  ListAnalyzersCommand,
  ListFindingsCommand as ListAAFindingsCommand,
} from "@aws-sdk/client-accessanalyzer";
import {
  CloudTrailClient,
  DescribeTrailsCommand,
  GetTrailStatusCommand,
} from "@aws-sdk/client-cloudtrail";
import {
  ConfigServiceClient,
  DescribeComplianceByConfigRuleCommand,
  DescribeConfigurationRecordersCommand,
  DescribeConfigurationRecorderStatusCommand,
} from "@aws-sdk/client-config-service";
import {
  GetFindingsCommand as GetGDFindingsCommand,
  GuardDutyClient,
  ListDetectorsCommand,
  ListFindingsCommand as ListGDFindingsCommand,
} from "@aws-sdk/client-guardduty";
import {
  GetAccessKeyLastUsedCommand,
  GetAccountAuthorizationDetailsCommand,
  GetAccountPasswordPolicyCommand,
  GetAccountSummaryCommand,
  GetLoginProfileCommand,
  IAMClient,
  ListAccessKeysCommand,
  ListMFADevicesCommand,
  type ManagedPolicyDetail,
} from "@aws-sdk/client-iam";
import {
  Inspector2Client,
  ListFindingsCommand as ListInspectorFindingsCommand,
} from "@aws-sdk/client-inspector2";
import {
  DescribeKeyCommand,
  GetKeyRotationStatusCommand,
  KMSClient,
  ListKeysCommand,
} from "@aws-sdk/client-kms";
import {
  GetBucketEncryptionCommand,
  GetBucketPolicyStatusCommand,
  GetPublicAccessBlockCommand,
  ListBucketsCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import {
  GetFindingsCommand as GetSHFindingsCommand,
  SecurityHubClient,
} from "@aws-sdk/client-securityhub";
import { ListWebACLsCommand, WAFV2Client } from "@aws-sdk/client-wafv2";
import {
  type AwsCollector,
  type LinkRow,
  NotEnabled,
  type ResourceRow,
  iso,
  paged,
  tagsOf,
} from "./types";

// B2 identity and security collectors. Metadata and findings only: no password, secret, key material, object or log
// content is read. Access key IDs are kept masked. Policy documents are stored as AWS returns them (they are
// configuration, not secrets) so a person can read them; OpsX never claims effective access from them.

const decode = (doc?: string) => {
  if (!doc) return null;
  try {
    return JSON.parse(decodeURIComponent(doc));
  } catch {
    return null;
  }
};
const mask = (id?: string) => (id ? `${id.slice(0, 4)}…${id.slice(-4)}` : null);
const notEnabled = (e: unknown, re: RegExp, msg: string) => {
  const m = String((e as Error)?.message ?? "");
  if (re.test(m) || re.test(String((e as Error)?.name ?? "")))
    throw new NotEnabled(msg);
  throw e;
};

export const iamAuthorization: AwsCollector = {
  id: "iam.authorization",
  title: "IAM users, groups, roles, policies",
  service: "iam",
  category: "identity",
  types: ["iam_user", "iam_group", "iam_role", "iam_policy"],
  scope: "global",
  actions: ["iam:GetAccountAuthorizationDetails"],
  intervalMin: 360,
  probe: (c) =>
    c.client(IAMClient).send(
      new GetAccountAuthorizationDetailsCommand({
        MaxItems: 1,
        Filter: ["User"],
      }),
    ),
  async collect(c) {
    const iam = c.client(IAMClient);
    const r = await paged(async (m) => {
      const o = await iam.send(
        new GetAccountAuthorizationDetailsCommand({
          MaxItems: 1000,
          Marker: m,
          Filter: ["User", "Group", "Role", "LocalManagedPolicy"],
        }),
      );
      return { items: [o], next: o.IsTruncated ? o.Marker : undefined };
    }, 20);
    const rows: ResourceRow[] = [];
    const links: LinkRow[] = [];
    const ev = (field: string) => ({
      call: "iam:GetAccountAuthorizationDetails",
      field,
    });
    const pages = r.items;
    for (const u of pages.flatMap((p) => p.UserDetailList ?? [])) {
      if (!u.UserName) continue;
      rows.push({
        type: "iam_user",
        id: u.UserName,
        arn: u.Arn ?? null,
        name: u.UserName,
        state: null,
        tags: tagsOf(u.Tags),
        config: {
          created: iso(u.CreateDate),
          groups: u.GroupList ?? [],
          attached: (u.AttachedManagedPolicies ?? []).map((p) => ({
            name: p.PolicyName,
            arn: p.PolicyArn,
          })),
          inline: (u.UserPolicyList ?? []).map((p) => ({
            name: p.PolicyName,
            document: decode(p.PolicyDocument),
          })),
          boundary: u.PermissionsBoundary?.PermissionsBoundaryArn ?? null,
        },
      });
      for (const g of u.GroupList ?? [])
        links.push({
          fromType: "iam_user",
          fromId: u.UserName,
          relation: "member_of",
          toType: "iam_group",
          toId: g,
          evidence: ev("UserDetailList[].GroupList"),
        });
      for (const p of u.AttachedManagedPolicies ?? [])
        if (p.PolicyArn)
          links.push({
            fromType: "iam_user",
            fromId: u.UserName,
            relation: "uses",
            toType: "iam_policy",
            toId: p.PolicyArn,
            evidence: ev("UserDetailList[].AttachedManagedPolicies"),
          });
    }
    for (const g of pages.flatMap((p) => p.GroupDetailList ?? [])) {
      if (!g.GroupName) continue;
      rows.push({
        type: "iam_group",
        id: g.GroupName,
        arn: g.Arn ?? null,
        name: g.GroupName,
        state: null,
        tags: {},
        config: {
          created: iso(g.CreateDate),
          attached: (g.AttachedManagedPolicies ?? []).map((p) => ({
            name: p.PolicyName,
            arn: p.PolicyArn,
          })),
          inline: (g.GroupPolicyList ?? []).map((p) => ({
            name: p.PolicyName,
            document: decode(p.PolicyDocument),
          })),
        },
      });
      for (const p of g.AttachedManagedPolicies ?? [])
        if (p.PolicyArn)
          links.push({
            fromType: "iam_group",
            fromId: g.GroupName,
            relation: "uses",
            toType: "iam_policy",
            toId: p.PolicyArn,
            evidence: ev("GroupDetailList[].AttachedManagedPolicies"),
          });
    }
    for (const ro of pages.flatMap((p) => p.RoleDetailList ?? [])) {
      if (!ro.RoleName) continue;
      const trust = decode(ro.AssumeRolePolicyDocument);
      rows.push({
        type: "iam_role",
        id: ro.RoleName,
        arn: ro.Arn ?? null,
        name: ro.RoleName,
        state: null,
        tags: tagsOf(ro.Tags),
        config: {
          created: iso(ro.CreateDate),
          path: ro.Path ?? null,
          serviceLinked: (ro.Path ?? "").startsWith("/aws-service-role/"),
          trust,
          trustedPrincipals: principalsOf(trust),
          attached: (ro.AttachedManagedPolicies ?? []).map((p) => ({
            name: p.PolicyName,
            arn: p.PolicyArn,
          })),
          inline: (ro.RolePolicyList ?? []).map((p) => ({
            name: p.PolicyName,
            document: decode(p.PolicyDocument),
          })),
          boundary: ro.PermissionsBoundary?.PermissionsBoundaryArn ?? null,
          instanceProfiles: (ro.InstanceProfileList ?? [])
            .map((i) => i.Arn)
            .filter(Boolean),
        },
        // Last use changes on every use: status, not configuration.
        status: {
          lastUsed: iso(ro.RoleLastUsed?.LastUsedDate),
          lastUsedRegion: ro.RoleLastUsed?.Region ?? null,
        },
      });
      for (const p of ro.AttachedManagedPolicies ?? [])
        if (p.PolicyArn)
          links.push({
            fromType: "iam_role",
            fromId: ro.RoleName,
            relation: "uses",
            toType: "iam_policy",
            toId: p.PolicyArn,
            evidence: ev("RoleDetailList[].AttachedManagedPolicies"),
          });
    }
    for (const p of pages.flatMap(
      (x) => x.Policies ?? [],
    ) as ManagedPolicyDetail[]) {
      if (!p.Arn) continue;
      const doc = (p.PolicyVersionList ?? []).find(
        (v) => v.IsDefaultVersion,
      )?.Document;
      rows.push({
        type: "iam_policy",
        id: p.Arn,
        arn: p.Arn,
        name: p.PolicyName ?? p.Arn,
        state: null,
        tags: {},
        config: {
          attachments: p.AttachmentCount ?? 0,
          boundaryUses: p.PermissionsBoundaryUsageCount ?? 0,
          description: p.Description?.slice(0, 300) ?? null,
          updated: iso(p.UpdateDate),
          document: decode(doc),
        },
      });
    }
    return { rows, links, complete: r.complete };
  },
};

// Who a trust policy lets assume the role (Principal of Allow statements), as written. Conditions are not evaluated.
export function principalsOf(doc: any): string[] {
  const out = new Set<string>();
  for (const s of [doc?.Statement ?? []].flat()) {
    if (s?.Effect !== "Allow") continue;
    const p = s.Principal;
    if (p === "*") out.add("*");
    else if (p && typeof p === "object")
      for (const v of Object.values(p))
        [v].flat().forEach((x) => out.add(String(x)));
  }
  return [...out].slice(0, 50);
}

export const iamCredentials: AwsCollector = {
  id: "iam.credentials",
  title: "IAM sign-in, MFA and access keys (metadata)",
  service: "iam",
  category: "identity",
  types: ["iam_credentials", "iam_account"],
  scope: "global",
  actions: [
    "iam:ListUsers",
    "iam:GetLoginProfile",
    "iam:ListMFADevices",
    "iam:ListAccessKeys",
    "iam:GetAccessKeyLastUsed",
    "iam:GetAccountSummary",
    "iam:GetAccountPasswordPolicy",
  ],
  intervalMin: 360,
  probe: (c) => c.client(IAMClient).send(new GetAccountSummaryCommand({})),
  async collect(c) {
    const iam = c.client(IAMClient);
    const { ListUsersCommand } = await import("@aws-sdk/client-iam");
    const users = await paged(async (m) => {
      const o = await iam.send(
        new ListUsersCommand({ MaxItems: 1000, Marker: m }),
      );
      return {
        items: o.Users ?? [],
        next: o.IsTruncated ? o.Marker : undefined,
      };
    }, 5);
    const rows: ResourceRow[] = [];
    for (const u of users.items.slice(0, 300)) {
      if (!u.UserName) continue;
      let console: string | null = null;
      try {
        console =
          iso(
            (
              await iam.send(
                new GetLoginProfileCommand({ UserName: u.UserName }),
              )
            ).LoginProfile?.CreateDate,
          ) ?? "yes";
      } catch (e) {
        if (!/NoSuchEntity/.test(String((e as Error).name))) throw e;
      }
      const mfa =
        (await iam.send(new ListMFADevicesCommand({ UserName: u.UserName })))
          .MFADevices ?? [];
      const keys =
        (await iam.send(new ListAccessKeysCommand({ UserName: u.UserName })))
          .AccessKeyMetadata ?? [];
      const keyRows = [];
      for (const k of keys) {
        const last = k.AccessKeyId
          ? (
              await iam.send(
                new GetAccessKeyLastUsedCommand({ AccessKeyId: k.AccessKeyId }),
              )
            ).AccessKeyLastUsed
          : undefined;
        keyRows.push({
          key: mask(k.AccessKeyId),
          status: k.Status ?? null,
          created: iso(k.CreateDate),
          lastUsed: iso(last?.LastUsedDate),
          lastService: last?.ServiceName ?? null,
        });
      }
      rows.push({
        type: "iam_credentials",
        id: u.UserName,
        arn: u.Arn ?? null,
        name: u.UserName,
        state: null,
        tags: {},
        config: {
          consolePassword: console !== null,
          consoleSince: console,
          mfaDevices: mfa.length,
          keys: keyRows.map((k) => ({
            key: k.key,
            status: k.status,
            created: k.created,
          })),
        },
        status: {
          passwordLastUsed: iso(u.PasswordLastUsed),
          keys: keyRows.map((k) => ({
            key: k.key,
            lastUsed: k.lastUsed,
            lastService: k.lastService,
          })),
        },
      });
    }
    const summary =
      (await iam.send(new GetAccountSummaryCommand({}))).SummaryMap ?? {};
    let policy: Record<string, unknown> | null = null;
    try {
      const p = (await iam.send(new GetAccountPasswordPolicyCommand({})))
        .PasswordPolicy;
      policy = p
        ? {
            minLength: p.MinimumPasswordLength ?? null,
            symbols: p.RequireSymbols ?? null,
            numbers: p.RequireNumbers ?? null,
            upper: p.RequireUppercaseCharacters ?? null,
            lower: p.RequireLowercaseCharacters ?? null,
            maxAgeDays: p.MaxPasswordAge ?? null,
            reuse: p.PasswordReusePrevention ?? null,
          }
        : null;
    } catch (e) {
      if (!/NoSuchEntity/.test(String((e as Error).name))) throw e;
    }
    rows.push({
      type: "iam_account",
      id: c.awsAccountId ?? "account",
      name: "Account security settings",
      state: null,
      tags: {},
      config: {
        rootMfa: summary.AccountMFAEnabled === 1,
        rootAccessKeys: (summary.AccountAccessKeysPresent ?? 0) > 0,
        users: summary.Users ?? null,
        roles: summary.Roles ?? null,
        passwordPolicy: policy,
      },
    });
    return {
      rows,
      links: [],
      complete: users.complete && users.items.length <= 300,
    };
  },
};

export const accessAnalyzer: AwsCollector = {
  id: "accessanalyzer.findings",
  title: "IAM Access Analyzer findings",
  service: "access-analyzer",
  category: "security",
  types: ["access_analyzer_finding"],
  scope: "regional",
  actions: ["access-analyzer:ListAnalyzers", "access-analyzer:ListFindings"],
  intervalMin: 60,
  probe: (c) =>
    c
      .client(AccessAnalyzerClient)
      .send(new ListAnalyzersCommand({ maxResults: 1 })),
  async collect(c) {
    const aa = c.client(AccessAnalyzerClient);
    const analyzers =
      (await aa.send(new ListAnalyzersCommand({ maxResults: 50 }))).analyzers ??
      [];
    const active = analyzers.filter((a) => a.status === "ACTIVE" && a.arn);
    if (!active.length)
      throw new NotEnabled(
        "No active IAM Access Analyzer in this Region. OpsX never creates one.",
      );
    const rows: ResourceRow[] = [];
    let complete = true;
    for (const a of active.slice(0, 5)) {
      const r = await paged(async (t) => {
        const o = await aa.send(
          new ListAAFindingsCommand({
            analyzerArn: a.arn!,
            maxResults: 100,
            nextToken: t,
            filter: { status: { eq: ["ACTIVE"] } },
          }),
        );
        return { items: o.findings ?? [], next: o.nextToken };
      }, 5);
      complete &&= r.complete;
      for (const f of r.items)
        if (f.id)
          rows.push({
            type: "access_analyzer_finding",
            id: f.id,
            name: `${f.resourceType ?? "Resource"} ${f.isPublic ? "is public" : "is shared outside the zone of trust"}`,
            state: f.status ?? null,
            tags: {},
            config: {
              source: "IAM Access Analyzer",
              analyzer: a.name ?? null,
              severity: f.isPublic ? "HIGH" : "MEDIUM",
              resource: f.resource ?? null,
              resourceType: f.resourceType ?? null,
              principal: f.principal ?? null,
              actions: (f.action ?? []).slice(0, 20),
              isPublic: f.isPublic ?? null,
              created: iso(f.createdAt),
            },
            status: { updated: iso(f.updatedAt) },
          });
    }
    return { rows, links: [], complete };
  },
};

export const securityHub: AwsCollector = {
  id: "securityhub.findings",
  title: "Security Hub findings (active, medium and above)",
  service: "securityhub",
  category: "security",
  types: ["securityhub_finding"],
  scope: "regional",
  actions: ["securityhub:GetFindings"],
  intervalMin: 60,
  probe: (c) =>
    c
      .client(SecurityHubClient)
      .send(new GetSHFindingsCommand({ MaxResults: 1 }))
      .catch((e) =>
        notEnabled(
          e,
          /not subscribed|InvalidAccess/i,
          "Security Hub isn't enabled in this Region.",
        ),
      ),
  async collect(c) {
    const sh = c.client(SecurityHubClient);
    let r;
    try {
      r = await paged(async (t) => {
        const o = await sh.send(
          new GetSHFindingsCommand({
            MaxResults: 100,
            NextToken: t,
            Filters: {
              RecordState: [{ Value: "ACTIVE", Comparison: "EQUALS" }],
              WorkflowStatus: [
                { Value: "NEW", Comparison: "EQUALS" },
                { Value: "NOTIFIED", Comparison: "EQUALS" },
              ],
              SeverityLabel: ["CRITICAL", "HIGH", "MEDIUM"].map((v) => ({
                Value: v,
                Comparison: "EQUALS" as const,
              })),
            },
          }),
        );
        return { items: o.Findings ?? [], next: o.NextToken };
      }, 5);
    } catch (e) {
      return notEnabled(
        e,
        /not subscribed|InvalidAccess/i,
        "Security Hub isn't enabled in this Region. OpsX never enables it (it is a paid service).",
      );
    }
    const rows: ResourceRow[] = r.items
      .filter((f) => f.Id)
      .map((f) => ({
        type: "securityhub_finding",
        id: f.Id!,
        name: f.Title?.slice(0, 200) ?? "Finding",
        state: f.Workflow?.Status ?? null,
        tags: {},
        config: {
          source: "Security Hub",
          product: f.ProductName ?? null,
          severity: f.Severity?.Label ?? null,
          resources: (f.Resources ?? [])
            .slice(0, 10)
            .map((x) => ({ type: x.Type ?? null, id: x.Id ?? null })),
          compliance: f.Compliance?.Status ?? null,
          generator: f.GeneratorId?.slice(0, 200) ?? null,
          firstSeen: f.FirstObservedAt ?? f.CreatedAt ?? null,
        },
        status: { lastSeen: f.LastObservedAt ?? f.UpdatedAt ?? null },
      }));
    return { rows, links: [], complete: r.complete };
  },
};

export const guardDuty: AwsCollector = {
  id: "guardduty.findings",
  title: "GuardDuty findings (not archived)",
  service: "guardduty",
  category: "security",
  types: ["guardduty_finding"],
  scope: "regional",
  actions: [
    "guardduty:ListDetectors",
    "guardduty:ListFindings",
    "guardduty:GetFindings",
  ],
  intervalMin: 60,
  probe: (c) =>
    c.client(GuardDutyClient).send(new ListDetectorsCommand({ MaxResults: 1 })),
  async collect(c) {
    const gd = c.client(GuardDutyClient);
    const det =
      (await gd.send(new ListDetectorsCommand({ MaxResults: 10 })))
        .DetectorIds ?? [];
    if (!det.length)
      throw new NotEnabled(
        "GuardDuty isn't enabled in this Region. OpsX never enables it (it is a paid service).",
      );
    const ids = await paged(async (t) => {
      const o = await gd.send(
        new ListGDFindingsCommand({
          DetectorId: det[0],
          MaxResults: 50,
          NextToken: t,
          FindingCriteria: {
            Criterion: { "service.archived": { Equals: ["false"] } },
          },
        }),
      );
      return { items: o.FindingIds ?? [], next: o.NextToken };
    }, 6);
    const rows: ResourceRow[] = [];
    for (let i = 0; i < ids.items.length; i += 50) {
      const o = await gd.send(
        new GetGDFindingsCommand({
          DetectorId: det[0],
          FindingIds: ids.items.slice(i, i + 50),
        }),
      );
      for (const f of o.Findings ?? []) {
        if (!f.Id) continue;
        const sev = f.Severity ?? 0;
        rows.push({
          type: "guardduty_finding",
          id: f.Id,
          name: f.Title?.slice(0, 200) ?? f.Type ?? "Finding",
          state: null,
          tags: {},
          config: {
            source: "GuardDuty",
            findingType: f.Type ?? null,
            severity: sev >= 7 ? "HIGH" : sev >= 4 ? "MEDIUM" : "LOW",
            score: sev,
            resourceType: f.Resource?.ResourceType ?? null,
            resources: [
              f.Resource?.InstanceDetails?.InstanceId,
              f.Resource?.AccessKeyDetails?.UserName,
            ]
              .filter(Boolean)
              .map((id) => ({ type: f.Resource?.ResourceType ?? null, id })),
            firstSeen: f.CreatedAt ?? null,
          },
          status: {
            lastSeen: f.UpdatedAt ?? null,
            count: f.Service?.Count ?? null,
          },
        });
      }
    }
    return { rows, links: [], complete: ids.complete };
  },
};

export const inspector: AwsCollector = {
  id: "inspector.findings",
  title: "Inspector findings (active, high and critical)",
  service: "inspector2",
  category: "security",
  types: ["inspector_finding"],
  scope: "regional",
  actions: ["inspector2:ListFindings"],
  intervalMin: 120,
  probe: (c) =>
    c
      .client(Inspector2Client)
      .send(new ListInspectorFindingsCommand({ maxResults: 1 })),
  async collect(c) {
    const ins = c.client(Inspector2Client);
    let r;
    try {
      r = await paged(async (t) => {
        const o = await ins.send(
          new ListInspectorFindingsCommand({
            maxResults: 100,
            nextToken: t,
            filterCriteria: {
              findingStatus: [{ comparison: "EQUALS", value: "ACTIVE" }],
              severity: [
                { comparison: "EQUALS", value: "CRITICAL" },
                { comparison: "EQUALS", value: "HIGH" },
              ],
            },
          }),
        );
        return { items: o.findings ?? [], next: o.nextToken };
      }, 5);
    } catch (e) {
      return notEnabled(
        e,
        /not enabled|isn't enabled|not been enabled/i,
        "Amazon Inspector isn't enabled in this Region. OpsX never enables it (it is a paid service).",
      );
    }
    const rows: ResourceRow[] = r.items
      .filter((f) => f.findingArn)
      .map((f) => ({
        type: "inspector_finding",
        id: f.findingArn!,
        name: f.title?.slice(0, 200) ?? "Finding",
        state: f.status ?? null,
        tags: {},
        config: {
          source: "Amazon Inspector",
          severity: f.severity ?? null,
          findingType: f.type ?? null,
          resources: (f.resources ?? [])
            .slice(0, 5)
            .map((x) => ({ type: x.type ?? null, id: x.id ?? null })),
          firstSeen: iso(f.firstObservedAt),
        },
        status: { lastSeen: iso(f.lastObservedAt) },
      }));
    return { rows, links: [], complete: r.complete };
  },
};

export const trails: AwsCollector = {
  id: "cloudtrail.trails",
  title: "CloudTrail trails",
  service: "cloudtrail",
  category: "security",
  types: ["cloudtrail_trail"],
  scope: "regional",
  actions: ["cloudtrail:DescribeTrails", "cloudtrail:GetTrailStatus"],
  intervalMin: 360,
  probe: (c) =>
    c
      .client(CloudTrailClient)
      .send(new DescribeTrailsCommand({ includeShadowTrails: false })),
  async collect(c) {
    const ct = c.client(CloudTrailClient);
    const list =
      (await ct.send(new DescribeTrailsCommand({ includeShadowTrails: false })))
        .trailList ?? [];
    const rows: ResourceRow[] = [];
    for (const t of list) {
      if (!t.TrailARN) continue;
      const st = await ct
        .send(new GetTrailStatusCommand({ Name: t.TrailARN }))
        .catch(() => null);
      rows.push({
        type: "cloudtrail_trail",
        id: t.TrailARN,
        arn: t.TrailARN,
        name: t.Name ?? t.TrailARN,
        state: st ? (st.IsLogging ? "logging" : "stopped") : null,
        tags: {},
        config: {
          multiRegion: t.IsMultiRegionTrail ?? false,
          organization: t.IsOrganizationTrail ?? false,
          homeRegion: t.HomeRegion ?? null,
          logValidation: t.LogFileValidationEnabled ?? false,
          kms: !!t.KmsKeyId,
          bucket: t.S3BucketName ?? null,
        },
        status: st
          ? {
              lastDelivery: iso(st.LatestDeliveryTime),
              lastError: st.LatestDeliveryError ?? null,
            }
          : null,
      });
    }
    return { rows, links: [], complete: true };
  },
};

export const configRecorders: AwsCollector = {
  id: "config.recorders",
  title: "AWS Config recorder and rule compliance",
  service: "config",
  category: "security",
  types: ["config_recorder"],
  scope: "regional",
  actions: [
    "config:DescribeConfigurationRecorders",
    "config:DescribeConfigurationRecorderStatus",
    "config:DescribeComplianceByConfigRule",
    // Not called by this collector: Resource 360° reads a resource's AWS Config history on demand.
    "config:GetResourceConfigHistory",
  ],
  intervalMin: 360,
  probe: (c) =>
    c
      .client(ConfigServiceClient)
      .send(new DescribeConfigurationRecordersCommand({})),
  async collect(c) {
    const cs = c.client(ConfigServiceClient);
    const recs =
      (await cs.send(new DescribeConfigurationRecordersCommand({})))
        .ConfigurationRecorders ?? [];
    if (!recs.length)
      throw new NotEnabled(
        "AWS Config isn't recording in this Region. OpsX never turns it on (it is a paid service).",
      );
    const st =
      (await cs.send(new DescribeConfigurationRecorderStatusCommand({})))
        .ConfigurationRecordersStatus ?? [];
    const comp = await paged(async (t) => {
      const o = await cs.send(
        new DescribeComplianceByConfigRuleCommand({ NextToken: t }),
      );
      return { items: o.ComplianceByConfigRules ?? [], next: o.NextToken };
    }, 5);
    const nonCompliant = comp.items
      .filter((x) => x.Compliance?.ComplianceType === "NON_COMPLIANT")
      .map((x) => x.ConfigRuleName)
      .filter(Boolean);
    const rows: ResourceRow[] = recs
      .filter((r) => r.name)
      .map((r) => {
        const s = st.find((x) => x.name === r.name);
        return {
          type: "config_recorder",
          id: r.name!,
          name: r.name!,
          state: s?.recording ? "recording" : "stopped",
          tags: {},
          config: {
            allSupported: r.recordingGroup?.allSupported ?? null,
            globalTypes: r.recordingGroup?.includeGlobalResourceTypes ?? null,
            rules: comp.items.length,
          },
          status: {
            lastStatus: s?.lastStatus ?? null,
            lastStart: iso(s?.lastStartTime),
            nonCompliantRules: nonCompliant.slice(0, 100),
          },
        };
      });
    return { rows, links: [], complete: comp.complete };
  },
};

export const kmsKeys: AwsCollector = {
  id: "kms.keys",
  title: "KMS keys (metadata, rotation)",
  service: "kms",
  category: "security",
  types: ["kms_key"],
  scope: "regional",
  actions: ["kms:ListKeys", "kms:DescribeKey", "kms:GetKeyRotationStatus"],
  intervalMin: 360,
  probe: (c) => c.client(KMSClient).send(new ListKeysCommand({ Limit: 1 })),
  async collect(c) {
    const kms = c.client(KMSClient);
    const keys = await paged(async (m) => {
      const o = await kms.send(new ListKeysCommand({ Limit: 1000, Marker: m }));
      return {
        items: o.Keys ?? [],
        next: o.Truncated ? o.NextMarker : undefined,
      };
    }, 3);
    const rows: ResourceRow[] = [];
    for (const k of keys.items.slice(0, 200)) {
      if (!k.KeyId) continue;
      const d = (await kms.send(new DescribeKeyCommand({ KeyId: k.KeyId })))
        .KeyMetadata;
      if (!d) continue;
      let rotation: boolean | null = null;
      if (
        d.KeyManager === "CUSTOMER" &&
        d.KeySpec === "SYMMETRIC_DEFAULT" &&
        d.KeyState === "Enabled"
      )
        rotation =
          (
            await kms
              .send(new GetKeyRotationStatusCommand({ KeyId: k.KeyId }))
              .catch(() => null)
          )?.KeyRotationEnabled ?? null;
      rows.push({
        type: "kms_key",
        id: k.KeyId,
        arn: d.Arn ?? null,
        name: d.Description?.slice(0, 120) || k.KeyId,
        state: d.KeyState ?? null,
        tags: {},
        config: {
          manager: d.KeyManager ?? null,
          spec: d.KeySpec ?? null,
          usage: d.KeyUsage ?? null,
          created: iso(d.CreationDate),
          multiRegion: d.MultiRegion ?? null,
          rotation,
          deletion: iso(d.DeletionDate),
        },
      });
    }
    return {
      rows,
      links: [],
      complete: keys.complete && keys.items.length <= 200,
    };
  },
};

export const wafAcls: AwsCollector = {
  id: "wafv2.web_acls",
  title: "WAF web ACLs (Regional)",
  service: "wafv2",
  category: "security",
  types: ["waf_web_acl"],
  scope: "regional",
  actions: ["wafv2:ListWebACLs"],
  intervalMin: 360,
  probe: (c) =>
    c
      .client(WAFV2Client)
      .send(new ListWebACLsCommand({ Scope: "REGIONAL", Limit: 1 })),
  async collect(c) {
    const w = c.client(WAFV2Client);
    const r = await paged(async (m) => {
      const o = await w.send(
        new ListWebACLsCommand({
          Scope: "REGIONAL",
          Limit: 100,
          NextMarker: m,
        }),
      );
      return {
        items: o.WebACLs ?? [],
        next:
          o.NextMarker && (o.WebACLs ?? []).length ? o.NextMarker : undefined,
      };
    }, 3);
    const rows: ResourceRow[] = r.items
      .filter((a) => a.Id)
      .map((a) => ({
        type: "waf_web_acl",
        id: a.Id!,
        arn: a.ARN ?? null,
        name: a.Name ?? a.Id!,
        state: null,
        tags: {},
        config: { description: a.Description?.slice(0, 200) ?? null },
      }));
    return { rows, links: [], complete: r.complete };
  },
};

// S3 bucket access settings: public access block, whether the bucket policy makes it public, default encryption.
// Settings only; no object is listed or read.
export const s3Security: AwsCollector = {
  id: "s3.security",
  title: "S3 bucket access and encryption settings",
  service: "s3",
  category: "security",
  types: ["s3_bucket_security"],
  scope: "global",
  actions: [
    "s3:ListAllMyBuckets",
    "s3:GetBucketPublicAccessBlock",
    "s3:GetBucketPolicyStatus",
    "s3:GetEncryptionConfiguration",
  ],
  intervalMin: 360,
  probe: (c) =>
    c.client(S3Client).send(new ListBucketsCommand({ MaxBuckets: 1 })),
  async collect(c) {
    const list = await paged(async (t) => {
      const o = await c
        .client(S3Client)
        .send(
          new ListBucketsCommand({ MaxBuckets: 1000, ContinuationToken: t }),
        );
      return { items: o.Buckets ?? [], next: o.ContinuationToken };
    });
    const rows: ResourceRow[] = [];
    for (const b of list.items.slice(0, 200)) {
      if (!b.Name) continue;
      const s3 = c.client(S3Client, b.BucketRegion || c.apiRegion);
      const absent = (e: unknown, code: RegExp) =>
        code.test(String((e as Error).name)) ? null : Promise.reject(e);
      const pab = await s3
        .send(new GetPublicAccessBlockCommand({ Bucket: b.Name }))
        .then(
          (o) => o.PublicAccessBlockConfiguration ?? null,
          (e) => absent(e, /NoSuchPublicAccessBlockConfiguration/),
        );
      const pol = await s3
        .send(new GetBucketPolicyStatusCommand({ Bucket: b.Name }))
        .then(
          (o) => o.PolicyStatus?.IsPublic ?? false,
          (e) => absent(e, /NoSuchBucketPolicy/),
        );
      const enc = await s3
        .send(new GetBucketEncryptionCommand({ Bucket: b.Name }))
        .then(
          (o) =>
            o.ServerSideEncryptionConfiguration?.Rules?.[0]
              ?.ApplyServerSideEncryptionByDefault?.SSEAlgorithm ?? null,
          (e) => absent(e, /ServerSideEncryptionConfigurationNotFound/),
        );
      rows.push({
        type: "s3_bucket_security",
        id: b.Name,
        name: b.Name,
        state: null,
        tags: {},
        region: b.BucketRegion || "global",
        config: {
          blockPublicAcls: pab?.BlockPublicAcls ?? false,
          ignorePublicAcls: pab?.IgnorePublicAcls ?? false,
          blockPublicPolicy: pab?.BlockPublicPolicy ?? false,
          restrictPublicBuckets: pab?.RestrictPublicBuckets ?? false,
          publicByPolicy: pol ?? false,
          encryption: enc,
        },
      });
    }
    return {
      rows,
      links: [],
      complete: list.complete && list.items.length <= 200,
    };
  },
};
