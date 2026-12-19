import { one, query } from "../db";
import { requireApproval, WaitForApproval } from "./approvals";
import { resolve, resolveAll } from "./expressions";
import { loops, order } from "./graph";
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
  remoteCommands: boolean;
  codeNodes: boolean;
  limits: Limits;
}> {
  const s = await one<{
    enabled: boolean;
    remote_commands: boolean;
    code_nodes: boolean;
    limits: Partial<Limits>;
  }>(
    "SELECT enabled, remote_commands, code_nodes, limits FROM workflow_settings WHERE id = 1",
  );
  return {
    enabled: s?.enabled ?? true,
    remoteCommands: s?.remote_commands ?? true,
    codeNodes: s?.code_nodes ?? true,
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
  started_by: string | null;
  starter_role: string | null;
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

// One pass through a list of nodes: the whole graph for a target, or a For each's body for one item. Each pass has
// its own state, so items never see each other's outputs.
interface Frame {
  run: Run;
  limits: Limits;
  signal: AbortSignal;
  target: TargetRef | null;
  key: string; // target key of the branch
  itemKey: string; // "<for each id>:<index>", "" outside a loop
  itemLabel: string | null;
  item: unknown;
  loop: { index: number; count: number } | null;
  state: Map<string, NodeState>;
  done: Map<string, PrevStep>; // `${node}|${item}` -> step from before a restart
  failed: number;
  waiting: number; // steps (or items) waiting for a person
  itemsFailed: number;
  items: number;
  result: { status: string; message: string } | null;
}

interface PrevStep {
  node_id: string;
  item_key: string;
  status: string;
  port: string | null;
  output: unknown;
}

const isTarget = (v: unknown): v is TargetRef =>
  !!v &&
  typeof v === "object" &&
  typeof (v as TargetRef).key === "string" &&
  typeof (v as TargetRef).type === "string" &&
  typeof (v as TargetRef).name === "string";

function labelOf(item: unknown, index: number): string {
  if (isTarget(item)) return item.name;
  if (item && typeof item === "object") {
    const o = item as Record<string, unknown>;
    for (const k of ["name", "host", "key", "id"])
      if (typeof o[k] === "string" || typeof o[k] === "number")
        return String(o[k]).slice(0, 120);
  }
  if (typeof item === "string" || typeof item === "number")
    return String(item).slice(0, 120);
  return `#${index + 1}`;
}

async function saveStep(
  f: Frame,
  id: string,
  nodeTypeKey: string,
  cls: string,
  status: NodeState["status"] | "waiting",
  port: string | null,
  output: unknown,
  evidence: unknown,
  error: string | null,
  attempt = 1,
) {
  await query(
    `INSERT INTO workflow_steps (run_id, node_id, target_key, item_key, item_label, node_type, class, status, port, attempt, output, evidence, error, finished_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, NOW())
     ON CONFLICT (run_id, node_id, target_key, item_key) DO UPDATE SET status = EXCLUDED.status, port = EXCLUDED.port, attempt = EXCLUDED.attempt,
       output = EXCLUDED.output, evidence = EXCLUDED.evidence, error = EXCLUDED.error, finished_at = NOW()`,
    [
      f.run.id,
      id,
      f.key,
      f.itemKey,
      f.itemLabel,
      nodeTypeKey,
      cls,
      status,
      port,
      attempt,
      JSON.stringify(cap(output, f.limits.maxOutputBytes)),
      evidence ? JSON.stringify(cap(evidence, 16_384)) : null,
      error,
    ],
  );
}

const liveEdges = (f: Frame, id: string) =>
  f.run.definition.edges.filter((e) => {
    if (e.to !== id) return false;
    const s = f.state.get(e.from);
    return (
      s && s.status === "ok" && (s.port === "*" || (e.port ?? "out") === s.port)
    );
  });

// Runs the given nodes in order. Returns false when a failing step stopped this pass.
async function runNodes(
  f: Frame,
  ids: string[],
  loopMap: ReturnType<typeof loops>,
  skip: Set<string>,
): Promise<boolean> {
  const d = f.run.definition;
  const typeOf = (id: string) =>
    d.nodes.find((x) => x.id === id)?.type ?? "logic.collect@1";
  for (const id of ids) {
    if (skip.has(id)) continue;
    const n = d.nodes.find((x) => x.id === id)!;
    const t = nodeType(n.type);
    if (!t) throw new Error(`Unknown node type ${n.type}.`);
    const incoming = d.edges.filter((e) => e.to === id);
    const live = liveEdges(f, id);
    const l = loopMap.get(id);
    const skipLoop = async (why: string) => {
      if (!l?.collect) return;
      f.state.set(l.collect, { status: "skipped", port: "out", output: null });
      await saveStep(
        f,
        l.collect,
        "logic.collect@1",
        "logic",
        "skipped",
        null,
        null,
        null,
        why,
      );
    };
    if (t.class !== "trigger" && live.length === 0) {
      f.state.set(id, { status: "skipped", port: "out", output: null });
      const why = incoming.length
        ? "Not reached: the branch before it didn't lead here."
        : "Not connected to the trigger.";
      await saveStep(f, id, n.type, t.class, "skipped", null, null, null, why);
      await skipLoop(why);
      continue;
    }
    // Resume: a finished step from before a restart is reused, never run again.
    const prev = f.done.get(`${id}|${f.itemKey}`);
    const collectDone = l?.collect
      ? f.done.get(`${l.collect}|${f.itemKey}`)
      : undefined;
    if (
      prev &&
      (prev.status === "ok" ||
        prev.status === "failed" ||
        prev.status === "skipped") &&
      (!l || (collectDone && collectDone.status !== "running"))
    ) {
      f.state.set(id, {
        status: prev.status as NodeState["status"],
        port: prev.port ?? "out",
        output: prev.output,
      });
      if (l?.collect && collectDone)
        f.state.set(l.collect, {
          status: collectDone.status as NodeState["status"],
          port: collectDone.port ?? "out",
          output: collectDone.output,
        });
      if (prev.status === "failed") f.failed++;
      continue;
    }
    if (prev?.status === "running" && !t.retrySafe) {
      f.state.set(id, { status: "failed", port: "out", output: null });
      await saveStep(
        f,
        id,
        n.type,
        t.class,
        "failed",
        null,
        null,
        null,
        "Interrupted by a runner restart; not repeated because this step has an effect.",
      );
      f.failed++;
      if ((n.onError ?? "stop") === "stop") return false;
      continue;
    }
    if (f.signal.aborted || (await cancelled(f.run.id)))
      throw new Error("cancelled");
    const input =
      t.type === "logic.merge"
        ? Object.fromEntries(
            live.map((e) => [e.from, f.state.get(e.from)!.output]),
          )
        : (f.state.get(live[0]?.from ?? "")?.output ?? null);
    const scope = {
      params: f.run.params,
      target: f.target,
      input,
      item: f.item,
      loop: f.loop,
      run: { id: f.run.id, mode: f.run.mode },
      nodes: Object.fromEntries(
        [...f.state.entries()].map(([k, v]) => [
          k,
          { output: v.output, status: v.status },
        ]),
      ),
    };
    // Settings are filled in from references and computed expressions. "raw" fields (e.g. a Transform's own
    // expression) are passed to the node as written. A failing expression fails this step, never the whole run.
    const merged: Record<string, unknown> = {
      ...Object.fromEntries(
        t.fields
          .filter((x) => x.default !== undefined)
          .map((x) => [x.key, x.default]),
      ),
      ...(n.config ?? {}),
    };
    const raw = new Set(t.fields.filter((x) => x.raw).map((x) => x.key));
    let config: Record<string, unknown> = {};
    let configError: string | null = null;
    try {
      for (const [k, v] of Object.entries(merged))
        config[k] = raw.has(k) ? v : await resolveAll(v, scope);
    } catch (e) {
      // A dry run has no real data yet, so an expression that can't run then is shown as written.
      if (f.run.mode === "dry_run")
        config = Object.fromEntries(
          Object.entries(merged).map(([k, v]) => [
            k,
            raw.has(k) ? v : resolve(v, scope),
          ]),
        );
      else configError = errText(e);
    }
    await query(
      `INSERT INTO workflow_steps (run_id, node_id, target_key, item_key, item_label, node_type, class, status) VALUES ($1, $2, $3, $4, $5, $6, $7, 'running')
       ON CONFLICT (run_id, node_id, target_key, item_key) DO UPDATE SET status = 'running', started_at = NOW()`,
      [f.run.id, id, f.key, f.itemKey, f.itemLabel, n.type, t.class],
    );
    const tries = configError
      ? 0
      : 1 + (t.retrySafe ? Math.min(3, n.retries ?? 0) : 0);
    const timeoutMs =
      Math.min(600, n.timeoutSec ?? f.limits.nodeTimeoutSec) * 1000;
    let res: NodeResult | null = null;
    let error: string | null = configError;
    let wait: string | null = null;
    let attempt = 0;
    for (; attempt < tries && !res; attempt++) {
      try {
        res = await withTimeout(timeoutMs, f.signal, (s) => {
          const ctx = {
            mode: f.run.mode,
            config,
            input,
            scope,
            target: f.target,
            params: f.run.params,
            runId: f.run.id,
            workflowId: f.run.workflow_id,
            signal: s,
            limits: f.limits,
            log: () => undefined,
            startedBy: { id: f.run.started_by, role: f.run.starter_role },
            approval: (reason: string, request: Record<string, unknown>) =>
              requireApproval(
                {
                  runId: f.run.id,
                  nodeId: id,
                  targetKey: f.key,
                  itemKey: f.itemKey,
                  requestedBy: f.run.started_by,
                  hours: f.limits.approvalHours,
                },
                reason,
                request,
              ),
          };
          return Promise.resolve(
            f.run.mode === "dry_run" ? t.dryRun(ctx) : t.execute(ctx),
          );
        });
        error = null;
      } catch (e) {
        if (e instanceof WaitForApproval) {
          wait = e.message;
          break;
        }
        error = errText(e);
      }
    }
    if (wait) {
      // Paused for a person: this path stops here; the run waits once everything else is done.
      f.waiting++;
      f.state.set(id, { status: "skipped", port: "out", output: null });
      await saveStep(
        f,
        id,
        n.type,
        t.class,
        "waiting",
        null,
        { waiting: wait },
        null,
        wait,
      );
      if (l) await skipLoop("Its For each waits for an approval.");
      return false;
    }
    if (!res) {
      f.failed++;
      const cont = (n.onError ?? "stop") === "continue";
      f.state.set(id, {
        status: cont ? "ok" : "failed",
        port: "out",
        output: { error },
      });
      await saveStep(
        f,
        id,
        n.type,
        t.class,
        "failed",
        null,
        { error },
        null,
        error,
        Math.max(1, attempt),
      );
      if (l) await skipLoop("Its For each failed before running any item.");
      if (!cont) return false;
      continue;
    }
    if (l) {
      // For each: the step itself records the list size; its body runs once per item, then Collect gathers.
      const items = (res.output as { items: unknown[] }).items;
      const out = {
        ...(res.output as object),
        items: undefined,
        count: items.length,
      };
      f.state.set(id, { status: "ok", port: "each", output: out });
      await saveStep(
        f,
        id,
        n.type,
        t.class,
        "ok",
        "each",
        out,
        res.evidence ?? null,
        null,
        attempt,
      );
      let collected;
      try {
        collected = await runItems(f, id, l, items, config, loopMap);
      } catch (e) {
        if (!(e instanceof WaitForApproval)) throw e;
        // Some items wait for a person: Collect waits too, the others already ran and are kept.
        f.waiting++;
        return false;
      }
      f.state.set(l.collect!, { status: "ok", port: "out", output: collected });
      await saveStep(
        f,
        l.collect!,
        "logic.collect@1",
        "logic",
        "ok",
        "out",
        collected,
        null,
        null,
      );
      continue;
    }
    f.state.set(id, {
      status: "ok",
      port: res.port ?? "out",
      output: res.output,
    });
    await saveStep(
      f,
      id,
      n.type,
      t.class,
      "ok",
      res.port ?? "out",
      res.output,
      res.evidence ?? null,
      null,
      attempt,
    );
    if (t.type === "output.result" && f.run.mode !== "dry_run")
      f.result = res.output as { status: string; message: string };
  }
  return true;
}

interface ItemResult {
  index: number;
  key: string | null;
  name: string;
  status: "ok" | "warn" | "failed" | "not_run";
  output: unknown;
  message: string | null;
  error: string | null;
}

// Runs a For each's body once per item with limited parallelism. Every item is checkpointed on its own, so a
// restarted runner skips the items that finished, and one failing item never discards the others.
async function runItems(
  f: Frame,
  loopId: string,
  l: { body: string[]; collect: string | null },
  items: unknown[],
  config: Record<string, unknown>,
  loopMap: ReturnType<typeof loops>,
) {
  const d = f.run.definition;
  const parallel = Math.max(
    1,
    Math.min(Number(config.concurrency) || 5, 50, f.limits.maxParallelTargets),
  );
  const stopOnError = config.onItemError === "stop";
  const results: ItemResult[] = items.map((it, i) => ({
    index: i,
    key: isTarget(it) ? it.key : null,
    name: labelOf(it, i),
    status: "not_run",
    output: null,
    message: null,
    error: null,
  }));
  let next = 0;
  let stop = false;
  let waitingItems = 0;
  const worker = async () => {
    while (next < items.length && !stop) {
      const i = next++;
      const item = items[i];
      const child: Frame = {
        ...f,
        target: isTarget(item) ? item : f.target,
        itemKey: `${loopId}:${i}`,
        itemLabel: results[i]!.name,
        item,
        loop: { index: i, count: items.length },
        state: new Map(f.state),
        failed: 0,
        waiting: 0,
        result: null,
      };
      child.state.set(loopId, {
        status: "ok",
        port: "each",
        output: { item, index: i },
      });
      let error: string | null = null;
      try {
        await runNodes(child, l.body, loopMap, new Set());
      } catch (e) {
        if (errText(e) === "cancelled") throw e;
        error = errText(e);
        child.failed++;
      }
      if (child.waiting) {
        waitingItems++;
        continue;
      }
      // What reached Collect: one step's output, or several keyed by node ID.
      const into = l.collect ? liveEdges(child, l.collect) : [];
      const output =
        into.length === 1
          ? child.state.get(into[0]!.from)!.output
          : into.length
            ? Object.fromEntries(
                into.map((e) => [e.from, child.state.get(e.from)!.output]),
              )
            : null;
      const r = results[i]!;
      r.output = output;
      r.message = child.result?.message ?? null;
      r.error =
        error ??
        (child.failed
          ? (l.body
              .map(
                (id) =>
                  (child.state.get(id)?.output as { error?: unknown } | null)
                    ?.error,
              )
              .find((e): e is string => typeof e === "string") ??
            "A step failed.")
          : null);
      r.status = child.failed
        ? "failed"
        : child.result?.status === "fail"
          ? "failed"
          : child.result?.status === "warn"
            ? "warn"
            : "ok";
      if (r.status === "failed" && stopOnError) stop = true;
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(parallel, items.length) }, worker),
  );
  if (waitingItems)
    throw new WaitForApproval(
      `${waitingItems} item${waitingItems === 1 ? "" : "s"} wait for approval.`,
    );
  const count = (s: ItemResult["status"]) =>
    results.filter((r) => r.status === s).length;
  const failed = count("failed");
  f.items += items.length;
  f.itemsFailed += failed + count("not_run");
  return {
    items: results,
    count: items.length,
    ok: count("ok"),
    warn: count("warn"),
    failed,
    notRun: count("not_run"),
  };
}

// One target's pass through the whole graph. Returns that target's result for the run summary.
async function runBranch(
  run: Run,
  target: TargetRef | null,
  limits: Limits,
  signal: AbortSignal,
) {
  const d = run.definition;
  const ids = order(d) ?? [];
  const key = target?.key ?? "";
  const loopMap = loops(d);
  const inLoop = new Set<string>();
  for (const l of loopMap.values()) {
    for (const b of l.body) inLoop.add(b);
    if (l.collect) inLoop.add(l.collect);
  }
  const prev = await query<PrevStep>(
    "SELECT node_id, item_key, status, port, output FROM workflow_steps WHERE run_id = $1 AND target_key = $2",
    [run.id, key],
  );
  const f: Frame = {
    run,
    limits,
    signal,
    target,
    key,
    itemKey: "",
    itemLabel: null,
    item: null,
    loop: null,
    state: new Map(),
    done: new Map(prev.map((r) => [`${r.node_id}|${r.item_key}`, r])),
    failed: 0,
    waiting: 0,
    itemsFailed: 0,
    items: 0,
    result: null,
  };
  await runNodes(f, ids, loopMap, inLoop);
  return {
    target: key,
    name: target?.name ?? null,
    failed: f.failed,
    waiting: f.waiting,
    items: f.items,
    itemsFailed: f.itemsFailed,
    result: f.result,
  };
}
// Runs a whole run: every target branch with limited parallelism. One failed target never discards the others.
export async function executeRun(
  runId: string,
  signal: AbortSignal,
): Promise<void> {
  const run = await one<Run>(
    `SELECT r.id, r.workflow_id, r.definition, r.mode, r.params, r.targets, r.started_at, r.started_by, u.role::text AS starter_role
     FROM workflow_runs r LEFT JOIN users u ON u.id = r.started_by WHERE r.id = $1`,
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
          waiting: 0,
          items: 0,
          itemsFailed: 0,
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
    // Items of a For each fail on their own: some failed items make the run partial, all of them failed.
    const items = results.reduce((a, r) => a + r.items, 0);
    const itemsFailed = results.reduce((a, r) => a + r.itemsFailed, 0);
    const waiting = results.some((r) => r.waiting > 0);
    status = waiting
      ? "waiting"
      : bad === results.length
        ? "failed"
        : bad > 0
          ? "partial"
          : itemsFailed === 0
            ? "completed"
            : itemsFailed === items
              ? "failed"
              : "partial";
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
    waiting: results.filter((r) => r.waiting > 0).length,
    items: results.reduce((a, r) => a + r.items, 0),
    itemsFailed: results.reduce((a, r) => a + r.itemsFailed, 0),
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
      items: r.items,
      itemsFailed: r.itemsFailed,
      result: r.result,
      error: r.error ?? null,
    })),
  };
  await query(
    "UPDATE workflow_runs SET status = $2, summary = $3, error = $4, finished_at = CASE WHEN $2 = 'waiting' THEN NULL ELSE NOW() END WHERE id = $1 AND status = 'running'",
    [
      runId,
      status,
      JSON.stringify(summary),
      error === "cancelled" ? null : error,
    ],
  );
}
