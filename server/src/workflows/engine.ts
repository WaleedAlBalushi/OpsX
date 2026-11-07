import { one, query } from "../db";
import { resolve } from "./expressions";
import { order } from "./graph";
import { nodeType } from "./registry";
import {
  DEFAULT_LIMITS,
  type Definition,
  type Limits,
  type NodeResult,
  type RunMode,
  type TargetRef,
} from "./types";

// The execution engine: walks the graph once per target (each target is an independent branch), passes outputs
// along active edges, enforces timeouts and retries, and checkpoints every step so a restarted runner resumes.
// It knows nothing about any specific node type.

export async function loadSettings(): Promise<{
  enabled: boolean;
  limits: Limits;
}> {
  const s = await one<{ enabled: boolean; limits: Partial<Limits> }>(
    "SELECT enabled, limits FROM workflow_settings WHERE id = 1",
  );
  return {
    enabled: s?.enabled ?? true,
    limits: { ...DEFAULT_LIMITS, ...(s?.limits ?? {}) },
  };
}

interface Run {
  id: string;
  workflow_id: string;
  definition: Definition;
  mode: RunMode;
  params: Record<string, unknown>;
  targets: TargetRef[];
  started_at: string | null;
}

interface NodeState {
  status: "ok" | "failed" | "skipped";
  port: string; // "*" = every port (dry run of a branching node)
  output: unknown;
}

const cap = (v: unknown, max: number): unknown => {
  const s = JSON.stringify(v ?? null);
  if (s.length <= max) return v ?? null;
  return {
    truncated: true,
    bytes: s.length,
    preview: s.slice(0, Math.min(2000, max)),
  };
};

const errText = (e: unknown) =>
  (e instanceof Error ? e.message : String(e)).slice(0, 2000);

async function cancelled(runId: string): Promise<boolean> {
  const r = await one<{ cancel_requested: boolean }>(
    "SELECT cancel_requested FROM workflow_runs WHERE id = $1",
    [runId],
  );
  return !!r?.cancel_requested;
}

async function withTimeout<T>(
  ms: number,
  outer: AbortSignal,
  fn: (s: AbortSignal) => Promise<T>,
): Promise<T> {
  const ac = new AbortController();
  const onAbort = () => ac.abort();
  outer.addEventListener("abort", onAbort);
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      fn(ac.signal),
      new Promise<T>((_, rej) => {
        timer = setTimeout(() => {
          ac.abort();
          rej(new Error(`Timed out after ${Math.round(ms / 1000)} s.`));
        }, ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
    outer.removeEventListener("abort", onAbort);
  }
}

// One target's pass through the graph. Returns that target's result for the run summary.
async function runBranch(
  run: Run,
  target: TargetRef | null,
  limits: Limits,
  signal: AbortSignal,
) {
  const d = run.definition;
  const ids = order(d) ?? [];
  const key = target?.key ?? "";
  const state = new Map<string, NodeState>();
  const done = new Map(
    (
      await query<{
        node_id: string;
        status: string;
        port: string | null;
        output: unknown;
      }>(
        "SELECT node_id, status, port, output FROM workflow_steps WHERE run_id = $1 AND target_key = $2",
        [run.id, key],
      )
    ).map((r) => [r.node_id, r]),
  );
  let result: { status: string; message: string } | null = null;
  let failed = 0;
  for (const id of ids) {
    const n = d.nodes.find((x) => x.id === id)!;
    const t = nodeType(n.type);
    if (!t) throw new Error(`Unknown node type ${n.type}.`);
    const incoming = d.edges.filter((e) => e.to === id);
    const live = incoming.filter((e) => {
      const s = state.get(e.from);
      return (
        s &&
        s.status === "ok" &&
        (s.port === "*" || (e.port ?? "out") === s.port)
      );
    });
    const step = async (
      status: NodeState["status"],
      port: string | null,
      output: unknown,
      evidence: unknown,
      error: string | null,
      attempt = 1,
    ) =>
      query(
        `INSERT INTO workflow_steps (run_id, node_id, target_key, node_type, class, status, port, attempt, output, evidence, error, finished_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, NOW())
         ON CONFLICT (run_id, node_id, target_key) DO UPDATE SET status = EXCLUDED.status, port = EXCLUDED.port, attempt = EXCLUDED.attempt,
           output = EXCLUDED.output, evidence = EXCLUDED.evidence, error = EXCLUDED.error, finished_at = NOW()`,
        [
          run.id,
          id,
          key,
          n.type,
          t.class,
          status,
          port,
          attempt,
          JSON.stringify(cap(output, limits.maxOutputBytes)),
          evidence ? JSON.stringify(cap(evidence, 16_384)) : null,
          error,
        ],
      );
    if (t.class !== "trigger" && live.length === 0) {
      state.set(id, { status: "skipped", port: "out", output: null });
      await step(
        "skipped",
        null,
        null,
        null,
        incoming.length
          ? "Not reached: the branch before it didn't lead here."
          : "Not connected to the trigger.",
      );
      continue;
    }
    // Resume: a finished step from before a restart is reused, never run again.
    const prev = done.get(id);
    if (
      prev &&
      (prev.status === "ok" ||
        prev.status === "failed" ||
        prev.status === "skipped")
    ) {
      state.set(id, {
        status: prev.status as NodeState["status"],
        port: prev.port ?? "out",
        output: prev.output,
      });
      if (prev.status === "failed") failed++;
      continue;
    }
    if (prev?.status === "running" && !t.retrySafe) {
      state.set(id, { status: "failed", port: "out", output: null });
      await step(
        "failed",
        null,
        null,
        null,
        "Interrupted by a runner restart; not repeated because this step has an effect.",
      );
      failed++;
      if ((n.onError ?? "stop") === "stop") break;
      continue;
    }
    if (signal.aborted || (await cancelled(run.id)))
      throw new Error("cancelled");
    const input =
      t.type === "logic.merge"
        ? Object.fromEntries(
            live.map((e) => [e.from, state.get(e.from)!.output]),
          )
        : (state.get(live[0]?.from ?? "")?.output ?? null);
    const scope = {
      params: run.params,
      target,
      input,
      run: { id: run.id, mode: run.mode },
      nodes: Object.fromEntries(
        [...state.entries()].map(([k, v]) => [
          k,
          { output: v.output, status: v.status },
        ]),
      ),
    };
    const config = resolve(
      {
        ...Object.fromEntries(
          t.fields
            .filter((f) => f.default !== undefined)
            .map((f) => [f.key, f.default]),
        ),
        ...(n.config ?? {}),
      },
      scope,
    ) as Record<string, unknown>;
    await query(
      `INSERT INTO workflow_steps (run_id, node_id, target_key, node_type, class, status) VALUES ($1, $2, $3, $4, $5, 'running')
       ON CONFLICT (run_id, node_id, target_key) DO UPDATE SET status = 'running', started_at = NOW()`,
      [run.id, id, key, n.type, t.class],
    );
    const tries = 1 + (t.retrySafe ? Math.min(3, n.retries ?? 0) : 0);
    const timeoutMs =
      Math.min(600, n.timeoutSec ?? limits.nodeTimeoutSec) * 1000;
    let res: NodeResult | null = null;
    let error: string | null = null;
    let attempt = 0;
    for (; attempt < tries && !res; attempt++) {
      try {
        res = await withTimeout(timeoutMs, signal, (s) => {
          const ctx = {
            mode: run.mode,
            config,
            input,
            target,
            params: run.params,
            runId: run.id,
            workflowId: run.workflow_id,
            signal: s,
            limits,
            log: () => undefined,
          };
          return Promise.resolve(
            run.mode === "dry_run" ? t.dryRun(ctx) : t.execute(ctx),
          );
        });
        error = null;
      } catch (e) {
        error = errText(e);
      }
    }
    if (res) {
      state.set(id, {
        status: "ok",
        port: res.port ?? "out",
        output: res.output,
      });
      await step(
        "ok",
        res.port ?? "out",
        res.output,
        res.evidence ?? null,
        null,
        attempt,
      );
      if (t.type === "output.result" && run.mode !== "dry_run")
        result = res.output as { status: string; message: string };
    } else {
      failed++;
      const cont = (n.onError ?? "stop") === "continue";
      state.set(id, {
        status: cont ? "ok" : "failed",
        port: "out",
        output: { error },
      });
      await step("failed", null, { error }, null, error, attempt);
      if (!cont) break;
    }
  }
  return { target: key, name: target?.name ?? null, failed, result };
}

// Runs a whole run: every target branch with limited parallelism. One failed target never discards the others.
export async function executeRun(
  runId: string,
  signal: AbortSignal,
): Promise<void> {
  const run = await one<Run>(
    "SELECT id, workflow_id, definition, mode, params, targets, started_at FROM workflow_runs WHERE id = $1",
    [runId],
  );
  if (!run) return;
  const { limits } = await loadSettings();
  const branches: Array<TargetRef | null> = run.targets.length
    ? run.targets
    : [null];
  const results: Array<
    Awaited<ReturnType<typeof runBranch>> & { error?: string }
  > = [];
  let next = 0;
  const worker = async () => {
    while (next < branches.length && !signal.aborted) {
      const t = branches[next++]!;
      try {
        results.push(await runBranch(run, t, limits, signal));
      } catch (e) {
        if (errText(e) === "cancelled") throw e;
        results.push({
          target: t?.key ?? "",
          name: t?.name ?? null,
          failed: 1,
          result: null,
          error: errText(e),
        });
      }
    }
  };
  let status: string;
  let error: string | null = null;
  try {
    await withTimeout(limits.runTimeoutSec * 1000, signal, () =>
      Promise.all(
        Array.from(
          { length: Math.min(limits.maxParallelTargets, branches.length) },
          worker,
        ),
      ).then(() => undefined),
    );
    const bad = results.filter(
      (r) => r.failed > 0 || r.result?.status === "fail",
    ).length;
    status =
      bad === 0 ? "completed" : bad === results.length ? "failed" : "partial";
  } catch (e) {
    error = errText(e);
    status =
      error === "cancelled"
        ? "cancelled"
        : /Timed out/.test(error)
          ? "timed_out"
          : "failed";
  }
  const summary = {
    targets: results.length,
    ok: results.filter(
      (r) => r.failed === 0 && (r.result?.status ?? "ok") === "ok",
    ).length,
    warn: results.filter((r) => r.failed === 0 && r.result?.status === "warn")
      .length,
    failed: results.filter((r) => r.failed > 0 || r.result?.status === "fail")
      .length,
    branches: results.map((r) => ({
      target: r.target,
      name: r.name,
      failedSteps: r.failed,
      result: r.result,
      error: r.error ?? null,
    })),
  };
  await query(
    "UPDATE workflow_runs SET status = $2, summary = $3, error = $4, finished_at = NOW() WHERE id = $1 AND status = 'running'",
    [
      runId,
      status,
      JSON.stringify(summary),
      error === "cancelled" ? null : error,
    ],
  );
}
