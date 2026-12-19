import { proxyActivities } from "@temporalio/workflow";
import type { RpRef } from "@opsx/contracts";
import type * as activities from "./activities";

// Backup workflows (deterministic: no I/O here). Each is one durable activity with a heartbeat-free, bounded run.

const io = proxyActivities<typeof activities>({
  startToCloseTimeout: "30 minutes",
  retry: { initialInterval: "10 seconds", backoffCoefficient: 2, maximumAttempts: 3 },
});

export async function recoveryPointVerify(ref: RpRef, actor: string) {
  return io.rpVerify(ref, actor);
}

export async function recoveryPointCopy(ref: RpRef, copyId: string, actor: string) {
  return io.rpCopy(ref, copyId, actor);
}
