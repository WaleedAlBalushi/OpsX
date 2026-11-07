import { runCommand } from "../../execution/run";
import { tokenize } from "../../execution/commands";
import { loadSettings } from "../engine";
import type { NodeContext, NodeType } from "../types";

// Remote command (Workflow Studio U4, class 1 diagnostic). Runs one allowed command on the target server through its
// execution connection (SSH or AWS SSM). What may run is decided by the approved allow-list, not by this node; the
// node never receives a shell.

async function run(c: NodeContext, dry: boolean) {
  if (c.target?.type !== "server")
    throw new Error(
      "Remote command needs a server as its target (Select targets › Servers, or the workflow's targets).",
    );
  const s = await loadSettings();
  if (!s.remoteCommands)
    throw new Error("Remote commands are switched off by an admin.");
  const command = String(c.config.command ?? "");
  const timeoutMs =
    Math.min(
      s.limits.execTimeoutSec,
      Math.max(5, Number(c.config.timeoutSec) || 30),
    ) * 1000;
  const r = await runCommand({
    serverId: c.target.key,
    command,
    via:
      c.config.via && c.config.via !== "auto"
        ? String(c.config.via)
        : undefined,
    timeoutMs,
    maxBytes: s.limits.execMaxOutputBytes,
    signal: c.signal,
    dryRun: dry,
    who: { runId: c.runId, workflowId: c.workflowId },
    starterRole: c.startedBy.role,
    approval: c.approval,
  });
  if (dry)
    return {
      output: {
        ...r,
        note: "Dry run: allowed and reachable; nothing was sent to the server.",
      },
    };
  const exit = (r as { exitCode: number | null }).exitCode;
  if (c.config.failOnExit !== false && exit !== 0)
    throw new Error(
      `${r.command} ended with code ${exit ?? "none"} on ${c.target.name}${
        (r as { stderr?: string }).stderr
          ? `: ${String((r as { stderr: string }).stderr)
              .trim()
              .slice(0, 300)}`
          : ""
      }`,
    );
  const { stdout, stderr, ...rest } = r as Record<string, unknown>;
  return {
    output: { stdout, stderr, exitCode: exit, ok: exit === 0, ...rest },
    evidence: {
      ...rest,
      stdoutBytes: String(stdout ?? "").length,
      stderrBytes: String(stderr ?? "").length,
    },
  };
}

export const remoteCommand: NodeType = {
  type: "exec.command",
  version: 1,
  title: "Remote command",
  category: "Servers",
  class: "diagnostic",
  description:
    "Runs one allowed command on the target server (SSH or AWS SSM) and returns stdout, stderr and the exit code. The command must match an approved rule in Servers & access › Allowed commands; no shell, no pipes.",
  fields: [
    {
      key: "command",
      label: "Command",
      kind: "expression",
      required: true,
      expressions: true,
      help: "e.g. uptime · df -h · journalctl -u {{ params.unit }} -n 200 --no-pager\nUse Parse text after it to turn the output into fields.",
    },
    {
      key: "via",
      label: "Through",
      kind: "connection",
      connectionKind: "exec",
      default: "auto",
      help: "Auto = the first way that works for each server.",
    },
    {
      key: "timeoutSec",
      label: "Timeout (s)",
      kind: "number",
      default: 30,
      min: 5,
      max: 120,
    },
    {
      key: "failOnExit",
      label: "Fail the step when the exit code isn't 0",
      kind: "boolean",
      default: true,
    },
  ],
  targets: ["server"],
  // A command is never repeated after a runner restart: OpsX can't know whether it already ran.
  retrySafe: false,
  validate: (c) => {
    const cmd = String(c.command ?? "");
    if (!cmd || cmd.includes("{{")) return [];
    const t = tokenize(cmd);
    return "problem" in t ? [t.problem] : [];
  },
  dryRun: (c) => run(c, true),
  execute: (c) => run(c, false),
};

export const EXEC_NODES = [remoteCommand];
