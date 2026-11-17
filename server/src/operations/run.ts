import {
  ACTION,
  stateHash,
  type Ec2Port,
  type Live,
  type Target,
} from "./catalog";

// One operation, from precheck to verified result (ADR-0010 rule 4). The API accepting a request is never success:
// success is the read-back showing the expected state. When it can't be known whether AWS acted, the result is
// "unknown", never a guess.

export interface OpRow {
  id: string;
  number: number;
  action: string;
  input: Record<string, unknown>;
  state_hash: string;
  resource_type: string;
  resource_id: string;
  resource_name: string | null;
  region: string;
  result: Record<string, unknown>;
  started_at: string | Date | null;
}

export type Final = "succeeded" | "failed" | "unknown" | "queued";
export interface Outcome {
  status: Final;
  result: Record<string, unknown>;
  error: string | null;
  before: Live | null;
  after: Record<string, unknown> | null;
}

export interface Deps {
  port: Ec2Port;
  tags: Record<string, string>;
  paused(): Promise<boolean>;
  status(
    s: "executing" | "verifying",
    patch?: { result?: Record<string, unknown> },
  ): Promise<void>;
  step(name: string, detail?: string): Promise<void>;
  sleep(ms: number): Promise<void>;
  now(): number;
}

interface AwsErr {
  name?: string;
  message?: string;
  $metadata?: { httpStatusCode?: number };
}
// A 4xx answer means AWS refused the request: nothing happened. No answer or a 5xx: AWS may or may not have acted.
export function refused(e: unknown): boolean {
  const s = (e as AwsErr)?.$metadata?.httpStatusCode;
  return typeof s === "number" && s >= 400 && s < 500;
}
export function errText(e: unknown): string {
  const x = e as AwsErr;
  const msg =
    `${x?.name && x.name !== "Error" ? `${x.name}: ` : ""}${x?.message ?? String(e)}`.slice(
      0,
      500,
    );
  // No answer from AWS: say so plainly (the SDK's own text is technical).
  if (x?.name === "TimeoutError" || /timed? ?out|ETIMEDOUT|ECONNRESET|ECONNREFUSED|EAI_AGAIN|socket hang up/i.test(msg))
    return `AWS didn't respond in time (${msg}). Nothing was changed; try again, and if it repeats run the account's Connection Doctor.`;
  if (x?.name === "CredentialsProviderError" || /Could not load credentials/i.test(msg))
    return "OpsX has no AWS credentials here (no instance role or credential chain found). Nothing was changed; run the account's Connection Doctor.";
  if (
    x?.name === "UnauthorizedOperation" ||
    x?.name === "AccessDenied" ||
    x?.name === "AccessDeniedException"
  )
    return `${msg} The change role doesn't allow this action; check its policy (AWS Operations › Accounts & Regions › Control Center).`;
  return msg;
}

const target = (op: OpRow, tags: Record<string, string>): Target => ({
  resource_type: op.resource_type,
  resource_id: op.resource_id,
  name: op.resource_name,
  region: op.region,
  tags,
});

export async function runOperation(op: OpRow, d: Deps): Promise<Outcome> {
  const a = ACTION.get(op.action);
  const fail = (error: string, before: Live | null = null): Outcome => ({
    status: "failed",
    result: {},
    error,
    before,
    after: null,
  });
  if (!a) return fail(`Unknown action ${op.action}.`);
  const t = target(op, d.tags);
  let live: Live | null;
  try {
    live = await a.read(d.port, t, op.input);
  } catch (e) {
    return fail(`Couldn't read the resource before acting: ${errText(e)}`);
  }
  if (!live) return fail("The resource no longer exists in AWS.");
  if (stateHash(live) !== op.state_hash)
    return fail(
      "The resource changed after the preview. Nothing was done; preview it again.",
      live,
    );
  const pre = a.precondition(live, op.input);
  if (pre) return fail(pre, live);
  if (await d.paused())
    return {
      status: "queued",
      result: {},
      error: null,
      before: live,
      after: null,
    };
  await d.step("prechecked", "The resource is as previewed.");

  await d.status("executing");
  let result: Record<string, unknown> = {};
  for (let attempt = 1; ; attempt++) {
    try {
      result = await a.execute(d.port, t, op.input, op.id);
      break;
    } catch (e) {
      if (refused(e))
        return { ...fail(`AWS refused the request: ${errText(e)}`, live) };
      if (a.retrySafe && attempt < 2) {
        await d.step(
          "retry",
          `No clear answer from AWS (${errText(e)}); sending again (safe for this action).`,
        );
        await d.sleep(5_000);
        continue;
      }
      return {
        status: "unknown",
        result: {},
        error: `No clear answer from AWS: ${errText(e)}. AWS may have acted; check the resource and the Activity Log.`,
        before: live,
        after: null,
      };
    }
  }
  await d.step("sent", "AWS accepted the request. Reading the result back.");
  await d.status("verifying", { result });
  return { ...(await verifyOperation(op, d, result, d.now())), before: live };
}

// Also used to resume after an operator restart.
export async function verifyOperation(
  op: OpRow,
  d: Deps,
  result: Record<string, unknown>,
  sinceMs: number,
): Promise<Outcome> {
  const a = ACTION.get(op.action);
  if (!a)
    return {
      status: "failed",
      result,
      error: `Unknown action ${op.action}.`,
      before: null,
      after: null,
    };
  const t = target(op, d.tags);
  let last: Record<string, unknown> | null = null;
  let note: string | undefined;
  let readError: string | null = null;
  while (d.now() - sinceMs < a.timeoutMs) {
    try {
      const v = await a.verify(d.port, t, op.input, result, sinceMs);
      last = v.observed;
      note = v.note;
      readError = null;
      if (v.done)
        return v.ok
          ? {
              status: "succeeded",
              result: { ...result, note },
              error: null,
              before: null,
              after: v.observed,
            }
          : {
              status: "failed",
              result: { ...result, note },
              error: note ?? "The read-back shows it didn't happen.",
              before: null,
              after: v.observed,
            };
    } catch (e) {
      readError = errText(e);
    }
    await d.sleep(a.pollMs);
  }
  return {
    status: "unknown",
    result: { ...result, note },
    error: `The expected state wasn't seen within ${Math.round(a.timeoutMs / 60_000)} min${readError ? ` (last read failed: ${readError})` : ""}. AWS may still finish it.`,
    before: null,
    after: last,
  };
}
