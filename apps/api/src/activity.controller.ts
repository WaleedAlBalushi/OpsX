import { Controller, Get, Param, Post, Query } from "@nestjs/common";
import {
  can,
  PLATFORM_TASK_QUEUE,
  WORKFLOWS,
  type ActivityRow,
  type ChainVerificationInput,
  type VerificationRun,
} from "@opsx/contracts";
import { isUuid } from "@opsx/db";
import { Auth } from "./auth/guard";
import { ctxOf, fullCtxOf, type AuthContext } from "./auth/session";
import { inContext } from "./db";
import { recordBy } from "./evidence";
import { problems } from "./http";
import { temporal } from "./temporal";

// Activity & Evidence: the hash-chained record of every action, and durable verification runs (Temporal).

@Controller("activity")
export class ActivityController {
  /** Newest first, cursor = the last `id` of the previous page. */
  @Get()
  async list(
    @Auth() a: AuthContext,
    @Query("before") before?: string,
    @Query("limit") limitRaw?: string,
    @Query("q") q?: string,
  ): Promise<{ items: ActivityRow[]; next: string | null }> {
    const limit = Math.min(Math.max(Number(limitRaw) || 50, 1), 200);
    const cursor = before && /^\d{1,18}$/.test(before) ? before : null;
    const search = q?.trim().slice(0, 100) || null;
    const items = await inContext(ctxOf(a), (tx) =>
      tx.query<ActivityRow>(
        `SELECT e.id::text, e.seq::text, e.occurred_at, e.tenant_id, t.name AS tenant_name, e.actor_type, e.actor_label,
                e.action, e.target_type, e.target_id, e.outcome, e.detail
         FROM activity_events e LEFT JOIN tenants t ON t.id = e.tenant_id
         WHERE ($1::bigint IS NULL OR e.id < $1::bigint)
           AND ($3::text IS NULL OR e.action ILIKE '%' || $3 || '%' OR e.actor_label ILIKE '%' || $3 || '%')
         ORDER BY e.id DESC LIMIT $2`,
        [cursor, limit + 1, search],
      ),
    );
    const more = items.length > limit;
    const page = more ? items.slice(0, limit) : items;
    return { items: page, next: more ? page[page.length - 1]!.id : null };
  }

  /** One row per evidence chain visible in this scope. */
  @Get("chains")
  chains(@Auth() a: AuthContext) {
    return inContext(ctxOf(a), (tx) =>
      tx.query(
        `SELECT h.tenant_id, t.name AS tenant_name, h.seq::int AS events, h.head, h.updated_at
         FROM chain_heads h LEFT JOIN tenants t ON t.id = h.tenant_id
         ORDER BY t.name NULLS FIRST`,
      ),
    );
  }
}

@Controller("evidence/verifications")
export class VerificationsController {
  @Get()
  list(@Auth() a: AuthContext): Promise<VerificationRun[]> {
    if (!a.hasOrgWideBinding) return Promise.resolve([]);
    return inContext(fullCtxOf(a), (tx) =>
      tx.query<VerificationRun>(
        `SELECT r.id, r.workflow_id, r.status, u.email AS requested_by, r.started_at, r.finished_at, r.chains,
                r.events_checked::int, r.broken_chains, r.result
         FROM verification_runs r LEFT JOIN users u ON u.id = r.requested_by
         ORDER BY r.started_at DESC LIMIT 20`,
      ),
    );
  }

  @Get(":id")
  async one(@Auth() a: AuthContext, @Param("id") id: string): Promise<VerificationRun> {
    if (!isUuid(id) || !a.hasOrgWideBinding) throw problems.notFound("That verification run");
    const r = await inContext(fullCtxOf(a), (tx) =>
      tx.one<VerificationRun>(
        `SELECT r.id, r.workflow_id, r.status, u.email AS requested_by, r.started_at, r.finished_at, r.chains,
                r.events_checked::int, r.broken_chains, r.result
         FROM verification_runs r LEFT JOIN users u ON u.id = r.requested_by WHERE r.id = $1`,
        [id],
      ),
    );
    if (!r) throw problems.notFound("That verification run");
    return r;
  }

  /**
   * Starts a durable verification of every evidence chain in the organization. Runs in the worker as a Temporal
   * workflow: it survives worker and API restarts and continues from the last verified batch.
   * `batch` and `pauseMs` exist so a run can be slowed down on purpose (restart drills); defaults verify quickly.
   */
  @Post()
  async start(@Auth() a: AuthContext, @Query("batch") batchRaw?: string, @Query("pauseMs") pauseRaw?: string) {
    if (!can(a.bindings, { kind: "evidence.verify" }))
      throw problems.forbidden("Only a Platform Admin or Security Admin can start a verification.");
    const batchSize = Math.min(Math.max(Number(batchRaw) || 500, 1), 5000);
    const pauseMs = Math.min(Math.max(Number(pauseRaw) || 0, 0), 60_000);
    const workflowId = `chain-verify-${a.orgId}-${Date.now()}`;
    const run = await inContext(fullCtxOf(a), async (tx) => {
      const r = await tx.one<{ id: string }>(
        "INSERT INTO verification_runs (org_id, workflow_id, requested_by) VALUES ($1, $2, $3) RETURNING id",
        [a.orgId, workflowId, a.user.id],
      );
      await recordBy(tx, a, {
        tenantId: null,
        action: "evidence.verification_requested",
        targetType: "verification_run",
        targetId: r!.id,
        outcome: "succeeded",
        detail: { workflowId, batchSize, pauseMs },
      });
      return r!;
    });
    const input: ChainVerificationInput = { orgId: a.orgId, runId: run.id, batchSize, pauseMs };
    try {
      const c = await temporal();
      await c.workflow.start(WORKFLOWS.chainVerification, {
        taskQueue: PLATFORM_TASK_QUEUE,
        workflowId,
        args: [input],
      });
    } catch (e) {
      await inContext(fullCtxOf(a), (tx) =>
        tx.query(`UPDATE verification_runs SET status = 'failed', finished_at = now(), result = $2 WHERE id = $1`, [
          run.id,
          JSON.stringify([{ error: `Temporal: ${(e as Error).message}`.slice(0, 300) }]),
        ]),
      );
      throw problems.unavailable("The job service (Temporal) isn't reachable, so the verification couldn't start.");
    }
    return { id: run.id, workflowId };
  }
}
