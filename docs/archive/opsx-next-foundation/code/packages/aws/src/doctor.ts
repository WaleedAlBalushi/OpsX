import { CloudTrailClient, LookupEventsCommand } from "@aws-sdk/client-cloudtrail";
import { DescribeAlarmsCommand, CloudWatchClient } from "@aws-sdk/client-cloudwatch";
import { DescribeInstancesCommand, EC2Client } from "@aws-sdk/client-ec2";
import { GetCallerIdentityCommand, STSClient } from "@aws-sdk/client-sts";
import { baseIdentity, classify, fixFor, instrument, sdkConfig, type AwsTarget } from "./client";
import type { AwsCollector } from "./collectors/types";
import { makeCtx } from "./engine";
import type { Ledger } from "./ledger";

// AWS Connection Doctor (ported from OpsX v2 `aws/doctor.ts`). Each step says what was tried, what happened and the
// fix. Read-only: EC2 permissions are tested with DryRun; others with the smallest read. No secret, key or token is
// ever in a step.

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
  baseIdentity: string | null;
  steps: AwsStep[];
  checkedAt: string;
}

/** A role ARN names the role, not a secret. Show it without the session part. */
export function identityText(arn: string): string {
  const m = /^arn:aws[\w-]*:sts::\d{12}:assumed-role\/([^/]+)\/(.+)$/.exec(arn);
  if (m) return `role ${m[1]} (session ${m[2]})`;
  const u = /^arn:aws[\w-]*:iam::\d{12}:(user|role)\/(.+)$/.exec(arn);
  return u ? `${u[1]} ${u[2]}` : arn;
}

export function summarizeSteps(steps: AwsStep[]): AwsDoctorResult["status"] {
  if (steps.some((s) => s.state === "fail"))
    return steps.some((s) => s.state === "ok" && s.name.startsWith("Region")) ? "partial" : "failed";
  return steps.some((s) => s.state === "warn") ? "partial" : "ok";
}

async function attempt(name: string, send: () => Promise<unknown>, action: string): Promise<AwsStep> {
  try {
    await send();
    return { name, state: "ok", detail: "Allowed (smallest read)." };
  } catch (e) {
    const c = classify(e);
    if (c.code === "DryRunOperation") return { name, state: "ok", detail: "Allowed (dry run, no data read)." };
    return {
      name,
      state: c.kind === "permission" ? "warn" : "fail",
      detail: `${c.code}: ${c.message}`.slice(0, 600),
      fix: fixFor(c.kind, action),
    };
  }
}

export async function runDoctor(input: {
  target: AwsTarget;
  expectedAccountId: string;
  regions: string[];
  collectors: AwsCollector[];
  ledger: Ledger;
}): Promise<AwsDoctorResult> {
  const { target, ledger } = input;
  const steps: AwsStep[] = [];
  const done = (
    status: AwsDoctorResult["status"],
    accountId: string | null,
    identity: string | null,
    base: string | null,
  ) => ({
    status,
    accountId,
    identity,
    baseIdentity: base,
    steps,
    checkedAt: new Date().toISOString(),
  });

  // 1. Base identity: who OpsX is before assuming the customer's role.
  let base: string | null = null;
  try {
    const b = await baseIdentity(target.homeRegion);
    base = b.arn;
    steps.push({
      name: "Base identity",
      state: "ok",
      detail: `OpsX runs as ${b.arn ? identityText(b.arn) : "unknown"} (account ${b.account}).`,
    });
  } catch (e) {
    const c = classify(e);
    steps.push({
      name: "Base identity",
      state: "fail",
      detail: `${c.code}: ${c.message}`.slice(0, 600),
      fix: fixFor("credentials"),
    });
    return done("failed", null, null, null);
  }

  // 2. Assume the customer's read-only role with the connection's external ID.
  let accountId: string | null = null;
  let identity: string | null = null;
  const sts = instrument(new STSClient(sdkConfig(target, target.homeRegion, ledger)), ledger, target.homeRegion);
  try {
    const me = await sts.send(new GetCallerIdentityCommand({}));
    accountId = me.Account ?? null;
    identity = me.Arn ? identityText(me.Arn) : null;
    steps.push({
      name: "Assume role",
      state: "ok",
      detail: `Assumed ${identity ?? target.roleArn} with this connection's external ID.`,
    });
  } catch (e) {
    const c = classify(e);
    steps.push({
      name: "Assume role",
      state: "fail",
      detail: `${c.code}: ${c.message}`.slice(0, 600),
      fix:
        c.kind === "permission"
          ? "The role's trust policy doesn't allow OpsX's base identity with this external ID. Deploy the trust policy OpsX generated for this connection."
          : fixFor(c.kind),
    });
    return done("failed", null, null, base);
  } finally {
    sts.destroy();
  }

  // 3. The account must be the registered one, so OpsX never reads an account by accident.
  if (accountId !== input.expectedAccountId) {
    steps.push({
      name: "Account",
      state: "fail",
      detail: `The role belongs to ${accountId}, but ${input.expectedAccountId} is registered.`,
      fix: "Use the role of the registered account, or correct the account ID.",
    });
    return done("failed", accountId, identity, base);
  }
  steps.push({ name: "Account", state: "ok", detail: `Matches the registered account ${accountId}.` });

  // 4. Each Region answers.
  for (const region of input.regions) {
    const ec2 = instrument(new EC2Client(sdkConfig(target, region, ledger)), ledger, region);
    const cw = instrument(new CloudWatchClient(sdkConfig(target, region, ledger)), ledger, region);
    const ct = instrument(new CloudTrailClient(sdkConfig(target, region, ledger)), ledger, region);
    try {
      const reach = await attempt(
        `Region ${region}`,
        () => ec2.send(new DescribeInstancesCommand({ DryRun: true, MaxResults: 5 })),
        "ec2:DescribeInstances",
      );
      const ok = reach.state !== "fail";
      steps.push(ok ? { name: `Region ${region}`, state: "ok", detail: "EC2 endpoint answered." } : reach);
      if (ok) {
        steps.push(
          await attempt(
            `${region} · cloudwatch:DescribeAlarms`,
            () => cw.send(new DescribeAlarmsCommand({ MaxRecords: 1 })),
            "cloudwatch:DescribeAlarms",
          ),
        );
        // Change detection: one event of history, the smallest read. Without it changes are found later, by the scheduled reads.
        steps.push(
          await attempt(
            `${region} · cloudtrail:LookupEvents`,
            () => ct.send(new LookupEventsCommand({ MaxResults: 1 })),
            "cloudtrail:LookupEvents",
          ),
        );
      }
    } finally {
      ec2.destroy();
      cw.destroy();
      ct.destroy();
    }
  }

  // 5. One permission probe per collector in the home Region. A denied probe is a warning: that part stays unknown.
  if (steps.some((s) => s.name === `Region ${input.regions[0]}` && s.state === "ok"))
    for (const col of input.collectors) {
      const { ctx, close } = makeCtx(
        target,
        accountId,
        col.scope === "global" ? "global" : input.regions[0]!,
        target.homeRegion,
        ledger,
      );
      try {
        const s = await attempt(`Coverage · ${col.title}`, () => col.probe(ctx), col.actions.join(", "));
        steps.push(s.state === "ok" ? { ...s, detail: `${s.detail} (${col.actions.join(", ")})` } : s);
      } finally {
        close();
      }
    }
  return done(summarizeSteps(steps), accountId, identity, base);
}
