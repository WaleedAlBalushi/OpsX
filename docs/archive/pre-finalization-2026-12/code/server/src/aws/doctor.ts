import {
  DescribeInstanceStatusCommand,
  DescribeInstancesCommand,
  DescribeVolumesCommand,
} from "@aws-sdk/client-ec2";
import {
  DescribeAlarmsCommand,
  GetMetricDataCommand,
  ListMetricsCommand,
} from "@aws-sdk/client-cloudwatch";
import { GetCallerIdentityCommand } from "@aws-sdk/client-sts";
import { CloudTrailClient, LookupEventsCommand } from "@aws-sdk/client-cloudtrail";
import { classify, clientsFor, destroy, fixFor, sdkConfig, type AwsAuth } from "./client";
import type { AwsCollector } from "./collectors/types";
import { makeCtx } from "./discovery";

// AWS Connection Doctor. Same idea as the Splunk one: each step says what was tried, what happened and the fix.
// Read-only: EC2 permissions are tested with DryRun (AWS answers "would have succeeded" without returning data);
// CloudWatch has no DryRun, so the smallest possible read is used. No secret, key or token is ever in a step.

export interface AwsStep {
  name: string;
  state: "ok" | "warn" | "fail" | "skip";
  detail: string;
  fix?: string;
}

export interface AwsDoctorResult {
  status: "ok" | "partial" | "failed";
  accountId: string | null;
  identity: string | null;
  steps: AwsStep[];
}

// A role ARN names the role, not a secret. Show it without the session part (the instance ID after the role).
export function identityText(arn: string): string {
  const m = /^arn:aws[\w-]*:sts::\d{12}:assumed-role\/([^/]+)\/(.+)$/.exec(arn);
  if (m) return `role ${m[1]} (session ${m[2]})`;
  const u = /^arn:aws[\w-]*:iam::\d{12}:(user|role)\/(.+)$/.exec(arn);
  return u ? `${u[1]} ${u[2]}` : arn;
}

// DryRun answers: "DryRunOperation" = allowed; "UnauthorizedOperation" = missing permission.
async function dryRun(
  send: () => Promise<unknown>,
  action: string,
): Promise<AwsStep> {
  try {
    await send();
    return { name: action, state: "ok", detail: "Allowed." };
  } catch (e) {
    const c = classify(e);
    if (c.code === "DryRunOperation")
      return {
        name: action,
        state: "ok",
        detail: "Allowed (dry run, no data read).",
      };
    return {
      name: action,
      state: c.kind === "permission" ? "warn" : "fail",
      detail: `${c.code}: ${c.message}`,
      fix: fixFor(c.kind, action),
    };
  }
}

async function smallRead(
  send: () => Promise<unknown>,
  action: string,
): Promise<AwsStep> {
  try {
    await send();
    return { name: action, state: "ok", detail: "Allowed (smallest read)." };
  } catch (e) {
    const c = classify(e);
    return {
      name: action,
      state: c.kind === "permission" ? "warn" : "fail",
      detail: `${c.code}: ${c.message}`,
      fix: fixFor(c.kind, action),
    };
  }
}

export function summarizeSteps(steps: AwsStep[]): AwsDoctorResult["status"] {
  if (steps.some((s) => s.state === "fail"))
    return steps.some((s) => s.state === "ok" && s.name.startsWith("Region"))
      ? "partial"
      : "failed";
  return steps.some((s) => s.state === "warn") ? "partial" : "ok";
}

export async function runAwsDoctor(input: {
  auth: AwsAuth;
  regions: string[];
  expectedAccountId: string | null;
  // Collectors switched on: each gets one permission probe in the home Region ("Coverage" steps).
  collectors?: AwsCollector[];
}): Promise<AwsDoctorResult> {
  const steps: AwsStep[] = [];
  const first = input.regions[0] ?? "us-east-1";
  const c0 = clientsFor(input.auth, first);
  let accountId: string | null = null;
  let identity: string | null = null;
  try {
    // 1. Credentials: from the instance role (default chain) or the assumed role. Only the kind is reported.
    try {
      const creds = await c0.sts.config.credentials();
      const temporary = !!creds.sessionToken;
      const expires = creds.expiration
        ? Math.round((creds.expiration.getTime() - Date.now()) / 60_000)
        : null;
      steps.push({
        name: "Credentials",
        state: temporary ? "ok" : "warn",
        detail: temporary
          ? `Temporary credentials from ${input.auth.mode === "assume_role" ? "the assumed role" : "the AWS default chain (instance role on EC2)"}${expires !== null ? `, valid for ${expires} more min` : ""}.`
          : "Long-lived access keys were found in the default chain.",
        ...(temporary
          ? {}
          : {
              fix: "Remove static keys from the OpsX server and use an instance role or assumed role instead.",
            }),
      });
    } catch (e) {
      const c = classify(e);
      steps.push({
        name: "Credentials",
        state: "fail",
        detail: `${c.code}: ${c.message}`,
        fix: fixFor("credentials"),
      });
      return { status: "failed", accountId, identity, steps };
    }
    // 2. Identity: which account and role these credentials belong to.
    try {
      const me = await c0.sts.send(new GetCallerIdentityCommand({}));
      accountId = me.Account ?? null;
      identity = me.Arn ? identityText(me.Arn) : null;
      steps.push({
        name: "Identity",
        state: "ok",
        detail: `Account ${accountId}, ${identity ?? "unknown identity"}.`,
      });
    } catch (e) {
      const c = classify(e);
      steps.push({
        name: "Identity",
        state: "fail",
        detail: `${c.code}: ${c.message}`,
        fix: fixFor(c.kind),
      });
      return { status: "failed", accountId, identity, steps };
    }
    // 3. Account: the one an engineer registered, so OpsX never reads an account by accident.
    if (input.expectedAccountId)
      steps.push(
        accountId === input.expectedAccountId
          ? {
              name: "Account",
              state: "ok",
              detail: `Matches the registered account ${input.expectedAccountId}.`,
            }
          : {
              name: "Account",
              state: "fail",
              detail: `Credentials belong to ${accountId}, but ${input.expectedAccountId} is registered.`,
              fix: "Use the role of the registered account, or correct the account ID.",
            },
      );
    else
      steps.push({
        name: "Account",
        state: "warn",
        detail: `No account ID registered. Seen: ${accountId}.`,
        fix: "Register the account ID so OpsX refuses credentials of any other account.",
      });
  } finally {
    destroy(c0);
  }
  if (steps.some((s) => s.name === "Account" && s.state === "fail"))
    return { status: "failed", accountId, identity, steps };

  // 4. Each Region, then 5. each read permission OpsX uses in 4a.
  for (const region of input.regions) {
    const c = clientsFor(input.auth, region);
    try {
      const reach = await dryRun(
        () =>
          c.ec2.send(
            new DescribeInstancesCommand({ DryRun: true, MaxResults: 5 }),
          ),
        "ec2:DescribeInstances",
      );
      const regionOk = reach.state === "ok" || reach.state === "warn";
      steps.push({
        name: `Region ${region}`,
        state: regionOk ? "ok" : "fail",
        detail: regionOk ? "EC2 endpoint answered." : reach.detail,
        ...(regionOk ? {} : { fix: reach.fix }),
      });
      if (!regionOk) continue;
      const end = new Date();
      const start = new Date(end.getTime() - 15 * 60_000);
      const perms = [
        { ...reach, name: `${region} · ec2:DescribeInstances` },
        await dryRun(
          () =>
            c.ec2.send(
              new DescribeInstanceStatusCommand({
                DryRun: true,
                MaxResults: 5,
              }),
            ),
          "ec2:DescribeInstanceStatus",
        ),
        await dryRun(
          () =>
            c.ec2.send(
              new DescribeVolumesCommand({ DryRun: true, MaxResults: 5 }),
            ),
          "ec2:DescribeVolumes",
        ),
        await smallRead(
          () =>
            c.cloudwatch.send(
              new GetMetricDataCommand({
                StartTime: start,
                EndTime: end,
                MetricDataQueries: [
                  {
                    Id: "probe",
                    MetricStat: {
                      Metric: {
                        Namespace: "AWS/EC2",
                        MetricName: "CPUUtilization",
                      },
                      Period: 300,
                      Stat: "Average",
                    },
                  },
                ],
              }),
            ),
          "cloudwatch:GetMetricData",
        ),
        await smallRead(
          () =>
            c.cloudwatch.send(
              new ListMetricsCommand({
                Namespace: "AWS/EC2",
                MetricName: "CPUUtilization",
                RecentlyActive: "PT3H",
              }),
            ),
          "cloudwatch:ListMetrics",
        ),
        await smallRead(
          () => c.cloudwatch.send(new DescribeAlarmsCommand({ MaxRecords: 1 })),
          "cloudwatch:DescribeAlarms",
        ),
      ];
      for (const p of perms)
        steps.push(
          p.name.includes(" · ") ? p : { ...p, name: `${region} · ${p.name}` },
        );
    } finally {
      destroy(c);
    }
  }
  if (input.collectors?.length && steps.some((s) => s.name === `Region ${first}` && s.state === "ok"))
    steps.push(...(await coverageSteps(input.auth, first, input.collectors, accountId)), await trailStep(input.auth, first));
  return { status: summarizeSteps(steps), accountId, identity, steps };
}

// One step per collector: can OpsX read this service? DryRun where AWS supports it, otherwise the smallest read.
// A denied probe is a warning (that part of the account stays unknown), never a failed connection.
export async function coverageSteps(
  auth: AwsAuth,
  region: string,
  collectors: AwsCollector[],
  accountId: string | null,
): Promise<AwsStep[]> {
  const out: AwsStep[] = [];
  for (const col of collectors) {
    const apiRegion = region;
    const { ctx, close } = makeCtx({ id: "doctor", auth, awsAccountId: accountId }, col.scope === "global" ? "global" : region, apiRegion);
    const name = `Coverage · ${col.title}`;
    try {
      await col.probe(ctx);
      out.push({ name, state: "ok", detail: `Allowed (${col.actions.join(", ")}).` });
    } catch (e) {
      const c = classify(e);
      if (c.code === "DryRunOperation") out.push({ name, state: "ok", detail: `Allowed (dry run, no data read).` });
      else
        out.push({
          name,
          state: "warn",
          detail: `${c.code}: ${c.message}`.slice(0, 300),
          fix: c.kind === "permission" ? `Add ${col.actions.join(", ")} to the OpsX read-only policy (Accounts & Regions › IAM policy), or switch this collector off.` : fixFor(c.kind),
        });
    } finally {
      close();
    }
  }
  return out;
}

// CloudTrail change detection: one event of history, the smallest read.
async function trailStep(auth: AwsAuth, region: string): Promise<AwsStep> {
  const ct = new CloudTrailClient(sdkConfig(auth, region));
  const name = "Coverage · CloudTrail write events (change detection)";
  try {
    await ct.send(new LookupEventsCommand({ MaxResults: 1 }));
    return { name, state: "ok", detail: "Allowed (cloudtrail:LookupEvents)." };
  } catch (e) {
    const c = classify(e);
    return {
      name,
      state: "warn",
      detail: `${c.code}: ${c.message}`.slice(0, 300),
      fix: c.kind === "permission" ? "Add cloudtrail:LookupEvents to the OpsX read-only policy. Without it, changes are still found by the scheduled re-reads, only later." : fixFor(c.kind),
    };
  } finally {
    ct.destroy();
  }
}
