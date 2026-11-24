import { ACTION } from "./catalog";
import { stateHash, type ActionDef, type Ec2Port, type Live, type Target, type Verify } from "./types";

// One operation, from precheck to verified result (ADR-0010 rule 4, ported from OpsX v2 `operations/run.ts`). The API
// accepting a request is never success: success is the read-back showing the expected state. When it can't be known
// whether AWS acted, the result is "unknown", never a guess.
//
// The steps are separate functions so the Temporal workflow can run each as its own activity (a worker killed during
// the read-back resumes there); `runOperation` composes them for the ported tests and keeps the semantics in one place.

interface AwsErr {
  name?: string;
  message?: string;
  $metadata?: { httpStatusCode?: number };
}

/** A 4xx answer means AWS refused the request: nothing happened. No answer or a 5xx: AWS may or may not have acted. */
export function refused(e: unknown): boolean {
  const s = (e as AwsErr)?.$metadata?.httpStatusCode;
  return typeof s === "number" && s >= 400 && s < 500;
}

export function errText(e: unknown): string {
  const x = e as AwsErr;
  const msg = `${x?.name && x.name !== "Error" ? `${x.name}: ` : ""}${x?.message ?? String(e)}`.slice(0, 500);
  if (x?.name === "TimeoutError" || /timed? ?out|ETIMEDOUT|ECONNRESET|ECONNREFUSED|EAI_AGAIN|socket hang up/i.test(msg))
    return `AWS didn't respond in time (${msg}).`;
  if (x?.name === "CredentialsProviderError" || /Could not load credentials/i.test(msg))
    return "OpsX has no usable base AWS identity on its host. Sign in again there (aws sso login).";
  if (x?.name === "UnauthorizedOperation" || x?.name === "AccessDenied" || x?.name === "AccessDeniedException")
    return `${msg} The Operator role doesn't allow this action; redeploy it from the connection's Setup tab.`;
  return msg;
}

export type Precheck = { ok: true; live: Live } | { ok: false; error: string; live: Live | null };

/** The resource is still as previewed and the action's precondition holds. */
export async function precheck(
  a: ActionDef,
  port: Ec2Port,
  t: Target,
  input: Record<string, unknown>,
  expectedHash: string,
): Promise<Precheck> {
  let live: Live | null;
  try {
    live = await a.read(port, t, input);
  } catch (e) {
    return { ok: false, error: `Couldn't read the resource before acting: ${errText(e)}`, live: null };
  }
  if (!live) return { ok: false, error: "The resource no longer exists in AWS.", live: null };
  if (stateHash(live) !== expectedHash)
    return { ok: false, error: "The resource changed after the preview. Nothing was done; preview it again.", live };
  const pre = a.precondition(live, input);
  if (pre) return { ok: false, error: pre, live };
  return { ok: true, live };
}

export type Sent =
  | { kind: "sent"; result: Record<string, unknown> }
  | { kind: "refused"; error: string }
  | { kind: "no_answer"; error: string };

/** No credentials could be obtained, so the request never left OpsX (not "no answer"). */
export function neverSent(e: unknown): boolean {
  const x = e as AwsErr;
  return (
    x?.name === "CredentialsProviderError" ||
    /Could not load credentials|Unable to load credentials|SSO session|Token is expired/i.test(x?.message ?? "")
  );
}

/** Sends the change once. Whether a "no answer" may be sent again is the caller's decision (`retrySafe`). */
export async function executeOnce(
  a: ActionDef,
  port: Ec2Port,
  t: Target,
  input: Record<string, unknown>,
  opKey: string,
): Promise<Sent> {
  try {
    return { kind: "sent", result: await a.execute(port, t, input, opKey) };
  } catch (e) {
    if (refused(e)) return { kind: "refused", error: `AWS refused the request: ${errText(e)}` };
    if (neverSent(e)) return { kind: "refused", error: `Nothing was sent: ${errText(e)}` };
    return { kind: "no_answer", error: errText(e) };
  }
}

export type Checked = Verify | { error: string };

/** One read-back. A failed read is not a result: the caller reads again until the action's timeout. */
export async function verifyOnce(
  a: ActionDef,
  port: Ec2Port,
  t: Target,
  input: Record<string, unknown>,
  result: Record<string, unknown>,
  sinceMs: number,
  nowMs: number,
): Promise<Checked> {
  try {
    return await a.verify(port, t, input, result, sinceMs, nowMs);
  } catch (e) {
    return { error: errText(e) };
  }
}

export type Final = "succeeded" | "failed" | "unknown";
export interface Outcome {
  status: Final;
  result: Record<string, unknown>;
  error: string | null;
  before: Live | null;
  after: Record<string, unknown> | null;
}

export const unknownAfterTimeout = (a: ActionDef, readError: string | null): string =>
  `The expected state wasn't seen within ${Math.round(a.timeoutMs / 60_000)} min${readError ? ` (last read failed: ${readError})` : ""}. AWS may still finish it.`;
export const noAnswer = (error: string): string =>
  `No clear answer from AWS: ${error} AWS may have acted; check the resource and its API calls.`;

// --- Composed run (tests, and the semantics the workflow follows) -------------------------------------------------------

export interface OpRow {
  key: string;
  action: string;
  input: Record<string, unknown>;
  stateHash: string;
  target: Target;
}

export interface Deps {
  port: Ec2Port;
  /** The kill switch: checked before sending. Paused = nothing is sent. */
  paused(): Promise<boolean>;
  step(name: string, detail?: string): Promise<void>;
  sleep(ms: number): Promise<void>;
  now(): number;
}

export async function runOperation(op: OpRow, d: Deps): Promise<Outcome | { status: "paused" }> {
  const a = ACTION.get(op.action);
  const fail = (error: string, before: Live | null = null): Outcome => ({
    status: "failed",
    result: {},
    error,
    before,
    after: null,
  });
  if (!a) return fail(`Unknown action ${op.action}.`);
  const pc = await precheck(a, d.port, op.target, op.input, op.stateHash);
  if (!pc.ok) return fail(pc.error, pc.live);
  if (await d.paused()) return { status: "paused" };
  await d.step("prechecked", "The resource is as previewed.");
  let sent: Sent;
  for (let attempt = 1; ; attempt++) {
    sent = await executeOnce(a, d.port, op.target, op.input, op.key);
    if (sent.kind !== "no_answer" || !a.retrySafe || attempt >= 2) break;
    await d.step("retry", `No clear answer from AWS (${sent.error}); sending again (safe for this action).`);
    await d.sleep(5_000);
  }
  if (sent.kind === "refused") return fail(sent.error, pc.live);
  if (sent.kind === "no_answer")
    return { status: "unknown", result: {}, error: noAnswer(sent.error), before: pc.live, after: null };
  await d.step("sent", "AWS accepted the request. Reading the result back.");
  const since = d.now();
  let last: Record<string, unknown> | null = null;
  let note: string | undefined;
  let readError: string | null = null;
  while (d.now() - since < a.timeoutMs) {
    const v = await verifyOnce(a, d.port, op.target, op.input, sent.result, since, d.now());
    if ("error" in v) readError = v.error;
    else {
      readError = null;
      last = v.observed;
      note = v.note;
      if (v.done)
        return v.ok
          ? { status: "succeeded", result: { ...sent.result, note }, error: null, before: pc.live, after: v.observed }
          : {
              status: "failed",
              result: { ...sent.result, note },
              error: note ?? "The read-back shows it didn't happen.",
              before: pc.live,
              after: v.observed,
            };
    }
    await d.sleep(a.pollMs);
  }
  return {
    status: "unknown",
    result: { ...sent.result, note },
    error: unknownAfterTimeout(a, readError),
    before: pc.live,
    after: last,
  };
}
