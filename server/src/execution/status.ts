// What OpsX knows about a server right now, as separate answers: is it powered on, can OpsX reach it, and when did that
// last work. Each comes from evidence (AWS's own state, Systems Manager's agent, a real SSH sign-in with the pinned key),
// with its time. An unreachable server is never called stopped: only AWS can say that it is.
import { query } from "../db";
import { commandLine } from "./commands";
import { ExecError, sshExec, ssmInstances, type SsmSettings } from "./adapters";
import { execConnection, pinOf } from "./run";

export type Power = "running" | "stopped" | "starting" | "stopping" | "terminated" | "unknown";
export type Reach = "reachable" | "unreachable" | "unknown";
export interface ServerStatus {
  power: Power;
  power_why: string;
  power_at: string | null;
  reach: Reach;
  reach_why: string;
  reach_at: string | null;
  last_ok_at: string | null;
}

/** AWS is read every few minutes; an older answer is not today's power state. */
export const POWER_FRESH_MIN = 45;
/** Checked every 5 minutes; three missed rounds and the answer is Unknown. */
export const REACH_FRESH_MIN = 20;
const AWS_STATE: Record<string, Power> = { running: "running", stopped: "stopped", pending: "starting", stopping: "stopping", "shutting-down": "stopping", terminated: "terminated" };
const WORD: Record<Power, string> = { running: "Running", stopped: "Stopped", starting: "Starting", stopping: "Stopping", terminated: "Terminated", unknown: "Unknown" };

export interface StatusRow {
  instance: string | null;
  aws_state: string | null;
  aws_seen: Date | null;
  aws_gone: Date | null;
  reach: Reach | null;
  via: string | null;
  detail: string | null;
  checked_at: Date | null;
  last_ok_at: Date | null;
}
const iso = (d: Date | null) => (d ? d.toISOString() : null);
const young = (d: Date | null, minutes: number, now: Date) => !!d && now.getTime() - d.getTime() <= minutes * 60_000;

/** Pure: the two answers from what is stored. */
export function statusOf(r: StatusRow, now = new Date()): ServerStatus {
  const reachFresh = young(r.checked_at, REACH_FRESH_MIN, now);
  let reach: Reach = reachFresh ? (r.reach ?? "unknown") : "unknown";
  let reachWhy = !r.checked_at ? "Not checked yet, or OpsX has no way in." : reachFresh ? (r.detail ?? "") : "The last check is too old to count.";
  let power: Power = "unknown";
  let why: string;
  let at: Date | null = null;
  const proof = reach === "reachable" ? r.checked_at : null;
  if (r.aws_gone && !proof) [power, why, at] = ["terminated", "AWS no longer lists this instance.", r.aws_gone];
  else if (r.aws_state && young(r.aws_seen, POWER_FRESH_MIN, now)) {
    power = AWS_STATE[r.aws_state] ?? "unknown";
    why = `AWS says ${r.aws_state}.`;
    at = r.aws_seen;
    // Reached after AWS was last read: it runs, whatever the older read said.
    if (proof && power !== "running" && proof > r.aws_seen!) [power, why, at] = ["running", "It answered OpsX after AWS was last read.", proof];
  } else if (proof) [power, why, at] = ["running", "It answers OpsX.", proof];
  else if (r.aws_state) why = `AWS said ${r.aws_state}, but that was read too long ago.`;
  else why = r.instance ? "Its instance isn't in OpsX's AWS inventory." : "Nothing says whether it runs, and OpsX doesn't guess.";
  // A stopped machine can't answer: that isn't a connection problem.
  if (power === "stopped" || power === "terminated") {
    if (reach === "unreachable") reachWhy = `${WORD[power]}, so it can't answer.`;
    if (reach === "reachable") [reach, reachWhy] = ["unknown", "It was stopped since the last check."];
  }
  return { power, power_why: why, power_at: iso(at), reach, reach_why: reachWhy, reach_at: iso(r.checked_at), last_ok_at: iso(r.last_ok_at) };
}

const ROWS = `SELECT s.id, s.aws_instance_id AS instance, i.state AS aws_state, i.observed_at AS aws_seen, i.gone_at AS aws_gone, t.reach, t.via, t.detail, t.checked_at, t.last_ok_at
  FROM servers s LEFT JOIN server_status t ON t.server_id = s.id
  LEFT JOIN LATERAL (SELECT state, observed_at, gone_at FROM aws_resources WHERE type = 'ec2_instance' AND resource_id = s.aws_instance_id ORDER BY gone_at IS NOT NULL, observed_at DESC LIMIT 1) i ON true
  WHERE s.deleted_at IS NULL`;
export async function serverStatuses(): Promise<Map<string, ServerStatus>> {
  return new Map((await query<StatusRow & { id: string }>(ROWS)).map((r) => [r.id, statusOf(r)]));
}

interface Way {
  server_id: string;
  connection_id: string;
  kind: "ssh" | "aws_ssm";
  address: string | null;
  instance: string | null;
  settings: SsmSettings;
  name: string;
}
async function save(id: string, reach: Reach, via: string, detail: string): Promise<void> {
  await query(
    `INSERT INTO server_status (server_id, reach, via, detail, checked_at, last_ok_at) VALUES ($1, $2, $3, $4, NOW(), CASE WHEN $2 = 'reachable' THEN NOW() END)
     ON CONFLICT (server_id) DO UPDATE SET reach = EXCLUDED.reach, via = EXCLUDED.via, detail = EXCLUDED.detail, checked_at = NOW(), last_ok_at = COALESCE(EXCLUDED.last_ok_at, server_status.last_ok_at)`,
    [id, reach, via, detail.slice(0, 400)],
  );
}

/**
 * One round over every server OpsX has a way into. Systems Manager is asked once per account and Region, about all of its
 * servers; an SSH server gets a sign-in with its own key and `uname -s`, through one of OpsX's restricted users.
 */
export async function checkServers(): Promise<void> {
  const ways = await query<Way>(
    `SELECT DISTINCT ON (s.id) s.id AS server_id, s.name, s.address, s.aws_instance_id AS instance, k.id AS connection_id, k.kind::text AS kind, k.settings
     FROM servers s JOIN (SELECT server_id, connection_id FROM server_file_access WHERE enabled UNION SELECT server_id, connection_id FROM recovery_agents WHERE enabled
       UNION SELECT server_id, connection_id FROM execution_bindings WHERE enabled AND server_id IS NOT NULL) w ON w.server_id = s.id
     JOIN connections k ON k.id = w.connection_id AND k.kind IN ('ssh', 'aws_ssm')
     WHERE s.deleted_at IS NULL AND (k.kind = 'ssh' AND s.address IS NOT NULL OR k.kind = 'aws_ssm' AND s.aws_instance_id IS NOT NULL)
     ORDER BY s.id, k.kind = 'aws_ssm' DESC, k.created_at`,
  );
  const groups = new Map<string, Way[]>();
  for (const w of ways.filter((x) => x.kind === "aws_ssm")) {
    const k = JSON.stringify([w.settings.region, w.settings.accountId, w.settings.roleArn ?? ""]);
    groups.set(k, [...(groups.get(k) ?? []), w]);
  }
  for (const list of groups.values()) {
    let seen: Map<string, { ping: string; at: string | null }>;
    try {
      seen = await ssmInstances(list[0]!.settings, list.map((w) => w.instance!));
    } catch (e) {
      // AWS didn't answer OpsX: that says nothing about the servers.
      for (const w of list) await save(w.server_id, "unknown", "AWS Systems Manager", `OpsX couldn't ask AWS: ${(e as Error).message}`);
      continue;
    }
    for (const w of list) {
      const i = seen.get(w.instance!);
      if (i?.ping === "Online") await save(w.server_id, "reachable", "AWS Systems Manager", `Its agent is online${i.at ? ` (last seen ${i.at.slice(11, 16)} UTC)` : ""}.`);
      else await save(w.server_id, "unreachable", "AWS Systems Manager", i ? `Its agent is ${i.ping === "ConnectionLost" ? "not answering AWS" : i.ping}${i.at ? ` since ${i.at.slice(0, 16).replace("T", " ")} UTC` : ""}.` : "AWS Systems Manager doesn't list it (no agent, or no instance role).");
    }
  }
  const ssh = ways.filter((w) => w.kind === "ssh");
  // A few at a time: one that doesn't answer waits for its own timeout only.
  const worker = async () => {
    for (let w = ssh.shift(); w; w = ssh.shift()) {
      try {
        const k = await execConnection(w.connection_id);
        const pin = await pinOf(w.server_id, w.connection_id);
        if (!k || !pin) {
          await save(w.server_id, "unknown", "SSH", "Its SSH host key isn't trusted yet, so OpsX doesn't sign in.");
          continue;
        }
        const r = await sshExec({ host: w.address!, port: k.port, username: k.username ?? "", privateKey: k.secret ?? "", pin }, commandLine(["uname", "-s"]), { timeoutMs: 12_000, maxBytes: 1000, signal: new AbortController().signal });
        await save(w.server_id, "reachable", "SSH", r.exitCode === 0 ? "OpsX signed in over SSH." : `OpsX signed in, but its test ended with code ${r.exitCode}.`);
      } catch (e) {
        const kind = e instanceof ExecError ? e.kind : "";
        // It answered, only not the way OpsX needs: the machine is there.
        if (kind === "host_key_changed" || kind === "auth") await save(w.server_id, "reachable", "SSH", (e as Error).message);
        else await save(w.server_id, "unreachable", "SSH", (e as Error).message);
      }
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
}
