import { condition, defineSignal, proxyActivities, setHandler, sleep } from "@temporalio/workflow";
import type { ConnRef, OpRef, PreviewInput, PreviewOutput } from "@opsx/contracts";
import type * as activities from "./activities";

// The operation workflow (docs/02-architecture.md §3.2), deterministic: no I/O here. Each step is an activity, so a
// worker killed at any point resumes where it was: waiting for approvals, paused by the kill switch, or reading back.
//
//   approvals (signal "decided", expiry timer) → precheck (kill switch, role, policy, lock, state hash)
//   → send once (again only if the action is retry-safe and AWS gave no clear answer) → read back until the
//   expected state or the action's timeout → finish (evidence).
// Cancelling is possible until the change is sent, never after.

const fast = proxyActivities<typeof activities>({
  startToCloseTimeout: "2 minutes",
  retry: { initialInterval: "5 seconds", backoffCoefficient: 2, maximumAttempts: 6 },
});
// Sending a change is never retried by Temporal: whether a second send is safe is the action's decision.
const once = proxyActivities<typeof activities>({
  startToCloseTimeout: "2 minutes",
  retry: { maximumAttempts: 1 },
});

export const decided = defineSignal("decided");
export const cancel = defineSignal("cancel");
export const resume = defineSignal("resume");

const PAUSE_RECHECK = "5 minutes";
const APPROVAL_RECHECK_MS = 5 * 60_000;

export async function operationRun(ref: OpRef): Promise<string> {
  let wake = false;
  let cancelled = false;
  setHandler(decided, () => void (wake = true));
  setHandler(resume, () => void (wake = true));
  setHandler(cancel, () => {
    cancelled = true;
  });

  const info = await fast.opLoad(ref);
  if (!info) return "missing";
  if (["succeeded", "failed", "unknown", "rejected", "expired", "cancelled"].includes(info.status)) return info.status;
  const finish = async (f: activities.FinishInput) => {
    await fast.opFinish(ref, f);
    return f.status;
  };

  // 1. Approvals.
  if (info.status === "awaiting_approval") {
    for (;;) {
      const s = await fast.opApprovalState(ref);
      if (s.rejected)
        return finish({ status: "rejected", error: "An approver rejected the request. Nothing was sent to AWS." });
      if (s.enough) {
        await fast.opSetStatus(ref, "ready", "approved", "The required approvals are in.");
        break;
      }
      if (cancelled)
        return finish({ status: "cancelled", error: null, note: "Cancelled before anything was sent to AWS." });
      const left = info.expiresAtMs - Date.now();
      if (left <= 0)
        return finish({ status: "expired", error: "Not approved within 24 hours. Nothing was sent to AWS." });
      wake = false;
      // Woken by the "decided" signal; also re-reads every 5 minutes in case a signal was lost.
      await condition(() => wake || cancelled, Math.min(left, APPROVAL_RECHECK_MS));
    }
  }

  // 2. Precheck and send (the kill switch can stop it at either point; nothing has been sent while paused).
  let sent: Awaited<ReturnType<typeof activities.opExecute>> | null = null;
  for (let attempt = 1; ;) {
    if (cancelled)
      return finish({ status: "cancelled", error: null, note: "Cancelled before anything was sent to AWS." });
    if (attempt === 1) {
      const pc = await fast.opPrecheck(ref);
      if (pc.kind === "failed") return finish({ status: "failed", error: pc.error, before: pc.before });
      if (pc.kind === "paused") {
        await fast.opSetStatus(
          ref,
          "paused",
          "paused",
          `${pc.reason} Nothing was sent; it continues when operations resume.`,
        );
        wake = false;
        await condition(() => wake || cancelled, PAUSE_RECHECK);
        continue;
      }
    }
    try {
      sent = await once.opExecute(ref, attempt);
    } catch (e) {
      // The worker stopped or the call timed out while sending: AWS may or may not have acted.
      sent = { kind: "no_answer", error: `the worker lost track of the request (${(e as Error).message})` };
    }
    if (sent.kind === "paused") {
      await fast.opSetStatus(
        ref,
        "paused",
        "paused",
        `${sent.reason} Nothing was sent; it continues when operations resume.`,
      );
      wake = false;
      await condition(() => wake || cancelled, PAUSE_RECHECK);
      attempt = 1; // the resource may have changed while paused: precheck again
      continue;
    }
    if (sent.kind === "no_answer" && info.retrySafe && attempt < 2) {
      attempt++;
      await sleep("5 seconds");
      continue;
    }
    break;
  }
  if (sent.kind === "refused") return finish({ status: "failed", error: sent.error });
  if (sent.kind === "no_answer")
    return finish({
      status: "unknown",
      error: `No clear answer from AWS: ${sent.error}. AWS may have acted; check the resource and its API calls.`,
    });

  // 3. Read back until the expected state or the action's timeout. Only this decides success.
  const since = Date.now();
  let readError: string | null = null;
  let last: Record<string, unknown> | null = null;
  let note: string | null = null;
  while (Date.now() - since < info.timeoutMs) {
    const v = await fast.opVerify(ref, since);
    if ("error" in v) readError = v.error;
    else {
      readError = null;
      last = v.observed;
      note = v.note ?? null;
      if (v.done)
        return v.ok
          ? finish({ status: "succeeded", error: null, after: v.observed, note })
          : finish({ status: "failed", error: note ?? "The read-back shows it didn't happen.", after: v.observed });
    }
    await sleep(info.pollMs);
  }
  return finish({
    status: "unknown",
    error: `The expected state wasn't seen within ${Math.round(info.timeoutMs / 60_000)} min${readError ? ` (last read failed: ${readError})` : ""}. AWS may still finish it.`,
    after: last,
    note,
  });
}

export async function operationPreview(p: PreviewInput): Promise<PreviewOutput> {
  return fast.opPreview(p);
}

export async function operatorCheck(
  ref: ConnRef,
  tiers: Array<"routine" | "modify">,
): Promise<activities.OperatorCheck[]> {
  return fast.operatorCheck(ref, tiers);
}
