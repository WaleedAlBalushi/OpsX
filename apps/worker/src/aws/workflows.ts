import { condition, continueAsNew, defineSignal, proxyActivities, setHandler } from "@temporalio/workflow";
import type { AwsDoctorReport, ConnRef } from "@opsx/contracts";
import type * as activities from "./activities";

// Discovery workflows (deterministic: no I/O here). One long-running `awsDiscovery` per connection: plan → run the due
// collectors (3 at a time) → reclassify Regions → sleep until the next one is due or a refresh signal arrives.
// History is bounded with continue-as-new. A worker restart resumes the loop where it was.

const fast = proxyActivities<typeof activities>({
  startToCloseTimeout: "1 minute",
  retry: { initialInterval: "5 seconds", maximumAttempts: 5 },
});
const slow = proxyActivities<typeof activities>({
  startToCloseTimeout: "3 minutes",
  heartbeatTimeout: "2 minutes",
  retry: { initialInterval: "10 seconds", backoffCoefficient: 2, maximumAttempts: 3 },
});

export const refresh = defineSignal("refresh");
const PARALLEL = 3;
const CYCLES_PER_RUN = 100;

export async function awsDiscovery(ref: ConnRef): Promise<string> {
  let force = false;
  setHandler(refresh, () => {
    force = true;
  });
  for (let cycle = 0; cycle < CYCLES_PER_RUN; cycle++) {
    const plan = await fast.planCycle(ref, force);
    force = false;
    if (plan.stop) return plan.note ?? "stopped";
    for (let i = 0; i < plan.tasks.length; i += PARALLEL)
      await Promise.all(plan.tasks.slice(i, i + PARALLEL).map((t) => slow.runTask(ref, t)));
    if (plan.tasks.length) await fast.reclassify(ref);
    await condition(() => force, plan.sleepMs);
  }
  return continueAsNew<typeof awsDiscovery>(ref);
}

export async function awsDoctor(ref: ConnRef): Promise<AwsDoctorReport> {
  return slow.doctor(ref);
}
