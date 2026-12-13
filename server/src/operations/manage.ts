// Management roles of an AWS account (ADR-0027): from read-only to approved changes without pasting anything. The roles are
// made by the administrator's own sign-in (one command, or the connection script); OpsX knows their names and its external
// id, so it finds them by itself, proves what they allow with DryRun calls, and lets changes be requested, never run unasked.
import { CreateSnapshotCommand, CreateTagsCommand, EC2Client, RebootInstancesCommand, StartInstancesCommand, StopInstancesCommand } from "@aws-sdk/client-ec2";
import { GetCallerIdentityCommand, STSClient } from "@aws-sdk/client-sts";
import { audit } from "../audit";
import { assumeRole, HTTP } from "../aws/client";
import { one, query, tx } from "../db";
import { assumable } from "../onboarding/aws-account";
import { externalId, MANAGED_TIERS, roleNames, type ManagedTier } from "../onboarding/aws-kit";
import { seal } from "../security/secretbox";
import { ACTIONS, type Tier } from "./catalog";
import { errText } from "./run";
import { changeRole } from "./store";

export interface RoleCheck {
  name: string;
  state: "ok" | "warn" | "fail";
  detail: string;
}
export interface RoleTest {
  status: "ok" | "partial" | "fail";
  checks: RoleCheck[];
}

/** Signs in with a change role and asks AWS (DryRun: nothing happens) whether it may do each routine action. Stores the answer. */
export async function testChangeRole(id: string): Promise<RoleTest | null> {
  const c = await one<{ account_ref: string; tier: Tier; account_id: string | null; regions: string[] }>(
    "SELECT c.account_ref, c.tier, a.account_id, a.regions FROM aws_change_connections c JOIN aws_accounts a ON a.id = c.account_ref WHERE c.id = $1", [id]);
  const role = c && (await changeRole(c.account_ref, c.tier));
  if (!c || !role) return null;
  const region = c.regions[0]!;
  const checks: RoleCheck[] = [];
  const aws = { region, requestHandler: HTTP, maxAttempts: 1, credentials: assumeRole({ mode: "assume_role", roleArn: role.roleArn, externalId: role.externalId }, region, "opsx-change-test") };
  try {
    const who = await new STSClient(aws).send(new GetCallerIdentityCommand({}));
    const same = !c.account_id || who.Account === c.account_id;
    checks.push({ name: "Assume the change role", state: same ? "ok" : "fail", detail: same ? `Signed in as ${who.Arn}.` : `The role is in account ${who.Account}, not ${c.account_id}.` });
  } catch (e) {
    checks.push({ name: "Assume the change role", state: "fail", detail: `${errText(e)} Check the trust policy (principal and external ID).` });
  }
  if (checks[0]!.state === "ok" && c.tier !== "routine")
    checks.push({ name: `${c.tier} actions`, state: "ok", detail: "Role assumed. These actions aren't dry-run tested (some can't be without a real target); a missing permission makes AWS refuse the operation and nothing changes." });
  if (checks[0]!.state === "ok" && c.tier === "routine") {
    const any = (type: string) => one<{ id: string }>("SELECT resource_id AS id FROM aws_resources WHERE account_id = $1 AND region = $2 AND type = $3 AND gone_at IS NULL LIMIT 1", [c.account_ref, region, type]);
    const [inst, vol] = [await any("ec2_instance"), await any("ebs_volume")];
    const ec2 = new EC2Client(aws);
    const ids = { InstanceIds: inst ? [inst.id] : [], DryRun: true };
    const probes: Array<[string, boolean, () => Promise<unknown>]> = [
      ["ec2:StartInstances", !!inst, () => ec2.send(new StartInstancesCommand(ids))],
      ["ec2:StopInstances", !!inst, () => ec2.send(new StopInstancesCommand(ids))],
      ["ec2:RebootInstances", !!inst, () => ec2.send(new RebootInstancesCommand(ids))],
      ["ec2:CreateTags", !!inst, () => ec2.send(new CreateTagsCommand({ Resources: ids.InstanceIds, Tags: [{ Key: "opsx:test", Value: "dry-run" }], DryRun: true }))],
      ["ec2:CreateSnapshot", !!vol, () => ec2.send(new CreateSnapshotCommand({ VolumeId: vol!.id, DryRun: true }))],
    ];
    for (const [name, has, run] of probes) {
      if (!has) {
        checks.push({ name, state: "warn", detail: `No discovered resource in ${region} to check it against.` });
        continue;
      }
      try {
        await run();
        checks.push({ name, state: "warn", detail: "AWS answered without the dry-run result; couldn't confirm." });
      } catch (e) {
        const n = (e as { name?: string }).name;
        checks.push(n === "DryRunOperation" ? { name, state: "ok", detail: "Allowed (checked with DryRun; nothing was changed)." } : n === "UnauthorizedOperation" ? { name, state: "fail", detail: "Not allowed by the role's policy." } : { name, state: "warn", detail: errText(e) });
      }
    }
  }
  const status = checks.some((x) => x.state === "fail") ? "fail" : checks.some((x) => x.state === "warn") ? "partial" : "ok";
  await query("UPDATE aws_change_connections SET doctor = $2, doctor_at = NOW() WHERE id = $1", [id, JSON.stringify({ status, checks })]);
  return { status, checks };
}

/** Registers a change role; the role ARN and external id are stored sealed. Throws 23505 when the account has this tier. */
export const addChangeRole = (accountRef: string, account: string | null, tier: Tier, role: { roleArn: string; externalId: string }, by: string | null): Promise<string> =>
  tx(async (c) => {
    const s = await c.query<{ id: string }>("INSERT INTO secrets (purpose, ciphertext) VALUES ('aws_change_role', $1) RETURNING id", [seal(JSON.stringify(role))]);
    const k = await c.query<{ id: string }>("INSERT INTO connections (name, kind, host, port, use_tls, secret_id) VALUES ($1, 'aws_change', 'sts.amazonaws.com', 443, true, $2) RETURNING id", [`AWS change · ${account ?? accountRef.slice(0, 8)} · ${tier}`, s.rows[0]!.id]);
    return (await c.query<{ id: string }>("INSERT INTO aws_change_connections (connection_id, account_ref, tier, created_by) VALUES ($1, $2, $3, $4) RETURNING id", [k.rows[0]!.id, accountRef, tier, by])).rows[0]!.id;
  });

/** Requests for this tier's actions in this one account, each with another person's approval. Made once; a rule that covers the account already stays the only one. */
async function allowRequests(accountRef: string, account: string, tier: ManagedTier, by: string | null): Promise<void> {
  const actions = ACTIONS.filter((a) => a.tier === tier).map((a) => a.id);
  if (await one("SELECT 1 FROM operation_policies WHERE effect <> 'deny' AND (account_ref = $1 OR account_ref IS NULL) AND (actions @> $2 OR cardinality(actions) = 0)", [accountRef, actions])) return;
  const row = await one<{ id: string }>(
    "INSERT INTO operation_policies (effect, roles, actions, account_ref, note, created_by) VALUES ('approve', $1, $2, $3, $4, $5) RETURNING id",
    [tier === "routine" ? ["engineer", "soc_lead", "admin"] : ["soc_lead", "admin"], actions, accountRef, `AWS ${account}: ${tier} actions may be requested; another person approves each one (management enabled)`, by]);
  await audit({ system: "onboarding" }, "operation.policy_added", { type: "operation_policy", id: row!.id }, { effect: "approve", actions, account, accountRef });
}

export interface ManageResult {
  ready: ManagedTier[];
  detail: string;
}
/** Looks for OpsX's management roles in an account and puts the ones that answer to use. Safe to repeat; asks AWS, changes nothing there. */
export async function enableManagement(accountRef: string, by: string | null): Promise<ManageResult> {
  const a = await one<{ account: string | null; regions: string[] }>("SELECT COALESCE(account_id, expected_account_id) AS account, regions FROM aws_accounts WHERE id = $1", [accountRef]);
  if (!a?.account || !a.regions.length) return { ready: [], detail: "OpsX doesn't know this account's number yet. Test its read connection first." };
  const names = roleNames();
  const ready: ManagedTier[] = [];
  const notes: string[] = [];
  let refused = "";
  for (const tier of MANAGED_TIERS) {
    const have = await one<{ id: string }>("SELECT id FROM aws_change_connections WHERE account_ref = $1 AND tier = $2", [accountRef, tier]);
    let id = have?.id;
    if (!id) {
      const why = await assumable(a.account, names[tier], a.regions[0]!);
      if (why) {
        if (tier === "routine") refused = why;
        continue;
      }
      id = await addChangeRole(accountRef, a.account, tier, { roleArn: `arn:aws:iam::${a.account}:role/${names[tier]}`, externalId: externalId() }, by);
      await audit({ system: "onboarding" }, "aws_change.created", { type: "aws_change_connection", id }, { accountRef, account: a.account, tier, agreedBy: by });
    }
    const t = await testChangeRole(id);
    if (!t || t.checks[0]?.state !== "ok") {
      refused = t?.checks[0]?.detail ?? "The role didn't answer.";
      continue;
    }
    ready.push(tier);
    const bad = t.checks.filter((c) => c.state === "fail").map((c) => c.name);
    notes.push(`${tier}: ${bad.length ? `signs in, but AWS refuses ${bad.join(", ")}` : `${t.checks.filter((c) => c.state === "ok").length} of ${t.checks.length} checks passed`}`);
    await allowRequests(accountRef, a.account, tier, by);
  }
  return { ready, detail: ready.length ? `Management works (${notes.join("; ")}). Every change still needs another person's approval.` : `No management role answers yet. Last answer from AWS: ${refused.slice(0, 220)}` };
}
