import { ApplicationFailure, log, proxyActivities, sleep } from "@temporalio/workflow";
import type { ChainVerificationInput, ChainVerificationResult } from "@opsx/contracts";
import type * as activities from "./activities";

export { awsDiscovery, awsDoctor } from "./aws/workflows";
export { operationPreview, operationRun, operatorCheck } from "./ops/workflows";
export { recoveryPointCopy, recoveryPointVerify } from "./backup/workflows";

// Workflow code runs in Temporal's deterministic sandbox: no I/O here, only activities, timers and plain logic.
// Its progress (which chain, which batch, the verified head) lives in the workflow history, so a worker that is
// killed mid-run is replaced by the next one, which replays the history and continues from the last completed
// batch instead of starting over.

const { listChains, verifyBatch, recordProgress, finishRun } = proxyActivities<typeof activities>({
  startToCloseTimeout: "2 minutes",
  retry: { initialInterval: "2 seconds", backoffCoefficient: 2, maximumInterval: "1 minute", maximumAttempts: 20 },
});

export async function chainVerification(input: ChainVerificationInput): Promise<ChainVerificationResult> {
  const result: ChainVerificationResult = { chains: 0, eventsChecked: 0, broken: [] };
  try {
    const chains = await listChains(input.orgId);
    result.chains = chains.length;
    for (const chain of chains) {
      let afterSeq = 0;
      let anchor: string | null = null; // genesis: the first event has no previous hash
      let checkedInChain = 0;
      for (;;) {
        const r: activities.BatchOut = await verifyBatch({
          orgId: input.orgId,
          tenantId: chain.tenantId,
          afterSeq,
          anchor,
          limit: input.batchSize,
        });
        result.eventsChecked += r.checked;
        checkedInChain += r.checked;
        if (!r.ok) {
          result.broken.push({ tenantId: chain.tenantId, badEventId: r.badId, checked: checkedInChain });
          break;
        }
        if (r.done) break;
        afterSeq = r.lastSeq;
        anchor = r.head;
        await recordProgress({
          orgId: input.orgId,
          runId: input.runId,
          chains: result.chains,
          eventsChecked: result.eventsChecked,
        });
        if (input.pauseMs > 0) await sleep(input.pauseMs); // durable timer: survives worker restarts
      }
    }
    await finishRun({ orgId: input.orgId, runId: input.runId, status: "completed", result });
    log.info("chain verification finished", { runId: input.runId, ...result, broken: result.broken.length });
    return result;
  } catch (e) {
    await finishRun({
      orgId: input.orgId,
      runId: input.runId,
      status: "failed",
      result,
      error: e instanceof Error ? e.message : String(e),
    });
    throw ApplicationFailure.nonRetryable(`Chain verification failed: ${e instanceof Error ? e.message : String(e)}`);
  }
}
