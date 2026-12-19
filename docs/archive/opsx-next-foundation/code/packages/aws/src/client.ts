import { AssumeRoleCommand, GetCallerIdentityCommand, STSClient } from "@aws-sdk/client-sts";
import type { Ledger } from "./ledger";

// How OpsX Next reaches a customer AWS account (docs/04-security-and-cost.md D9 §3):
//   base identity (AWS SDK default chain: an SSO profile, an instance role, …; never long-lived keys by design)
//   → sts:AssumeRole into the customer's OpsX-ReadOnly role with the connection's own external ID.
// Credentials are cached per tenant + role + external ID and shared by every Region and collector (D10 C1), so a
// cycle doesn't call STS once per Region.
// Ported from OpsX v2 `aws/client.ts` (`classify`, `fixFor` unchanged in meaning).

export interface AwsTarget {
  tenantId: string;
  connectionId: string;
  roleArn: string;
  externalId: string;
  homeRegion: string;
}

interface Creds {
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
  expiration?: Date;
}
type Provider = () => Promise<Creds>;

// Every call is bounded: it never holds a worker for long.
export const HTTP = { connectionTimeout: 3_000, requestTimeout: 10_000, throwOnRequestTimeout: true };
export const ATTEMPTS = 2;
export const SESSION_SECONDS = 3600;
const REFRESH_BEFORE_MS = 5 * 60_000;

const cache = new Map<string, { creds: Creds | null; pending: Promise<Creds> | null }>();

/** Test hook. */
export function clearCredentialCache(): void {
  cache.clear();
}

function cacheKey(t: AwsTarget): string {
  return `${t.tenantId}|${t.roleArn}|${t.externalId}`;
}

/** A credentials provider for this target, shared across Regions. `ledger` records the STS calls too. */
export function providerFor(t: AwsTarget, ledger?: Ledger): Provider {
  const key = cacheKey(t);
  return async () => {
    let entry = cache.get(key);
    if (!entry) cache.set(key, (entry = { creds: null, pending: null }));
    const c = entry.creds;
    if (c?.expiration && c.expiration.getTime() - Date.now() > REFRESH_BEFORE_MS) return c;
    entry.pending ??= assume(t, ledger).finally(() => {
      entry!.pending = null;
    });
    entry.creds = await entry.pending;
    return entry.creds;
  };
}

async function assume(t: AwsTarget, ledger?: Ledger, sessionName = "opsx-discovery"): Promise<Creds> {
  // No `credentials`: the base identity comes from the SDK default chain.
  const sts = instrument(
    new STSClient({ region: t.homeRegion, requestHandler: HTTP, maxAttempts: ATTEMPTS }),
    ledger,
    t.homeRegion,
  );
  try {
    const out = await sts.send(
      new AssumeRoleCommand({
        RoleArn: t.roleArn,
        RoleSessionName: sessionName,
        DurationSeconds: SESSION_SECONDS,
        ExternalId: t.externalId,
      }),
    );
    const c = out.Credentials;
    if (!c?.AccessKeyId || !c.SecretAccessKey) throw new Error("AssumeRole returned no credentials.");
    return {
      accessKeyId: c.AccessKeyId,
      secretAccessKey: c.SecretAccessKey,
      sessionToken: c.SessionToken,
      expiration: c.Expiration,
    };
  } finally {
    sts.destroy();
  }
}

/** The base identity OpsX runs as (before AssumeRole): needed to write the role's trust policy. */
export async function baseIdentity(region: string): Promise<{ account: string | null; arn: string | null }> {
  const sts = new STSClient({ region, requestHandler: HTTP, maxAttempts: ATTEMPTS });
  try {
    const me = await sts.send(new GetCallerIdentityCommand({}));
    return { account: me.Account ?? null, arn: me.Arn ?? null };
  } finally {
    sts.destroy();
  }
}

/** Base config for any SDK v3 client of this target. */
export function sdkConfig(t: AwsTarget, region: string, ledger?: Ledger) {
  return { region, requestHandler: HTTP, maxAttempts: ATTEMPTS, credentials: providerFor(t, ledger) };
}

/**
 * Config for a client that changes AWS through an Operator role (Phase 3). Its own session name (`opsx-op-<n>`) links
 * every call to its operation in CloudTrail, so the credentials aren't shared through the read cache. `maxAttempts: 1`:
 * a write is sent once; whether it may be sent again is decided per action (`retrySafe`), not by the SDK.
 */
export function operatorConfig(t: AwsTarget, region: string, sessionName: string, ledger?: Ledger) {
  let creds: Promise<Creds> | null = null;
  const credentials: Provider = async () => {
    const c = await (creds ??= assume(t, ledger, sessionName));
    if (c.expiration && c.expiration.getTime() - Date.now() < REFRESH_BEFORE_MS) creds = assume(t, ledger, sessionName);
    return creds;
  };
  return { region, requestHandler: HTTP, maxAttempts: 1, credentials };
}

interface Instrumentable {
  middlewareStack: {
    add(
      mw: (
        next: (args: unknown) => Promise<unknown>,
        ctx: { commandName?: string; clientName?: string },
      ) => (args: unknown) => Promise<unknown>,
      opts: Record<string, unknown>,
    ): void;
  };
}

/**
 * Adds the ledger to a client: every attempt (retries included, they are billed too) is recorded with its service,
 * operation and, for GetMetricData, the number of metrics requested (CloudWatch bills per metric).
 */
export function instrument<T>(client: T, ledger: Ledger | undefined, region: string): T {
  if (!ledger) return client;
  (client as unknown as Instrumentable).middlewareStack.add(
    (next, context) => async (args) => {
      const service = (context.clientName ?? "Unknown").replace(/Client$/, "");
      const operation = (context.commandName ?? "Unknown").replace(/Command$/, "");
      const input = (args as { input?: { MetricDataQueries?: unknown[] } }).input;
      const units = operation === "GetMetricData" ? (input?.MetricDataQueries?.length ?? 0) : 1;
      try {
        const out = await next(args);
        ledger.record({ region, service, operation, units, error: false });
        return out;
      } catch (e) {
        ledger.record({ region, service, operation, units, error: true });
        throw e;
      }
    },
    { step: "finalizeRequest", priority: "low", name: "opsxLedger", override: true },
  );
  return client;
}

// What went wrong, in OpsX's words. A failed AWS read means "AWS evidence unavailable", never "the server is down".
export type AwsFailure = "credentials" | "auth" | "permission" | "region" | "network" | "throttled" | "failed";

export function classify(error: unknown): { kind: AwsFailure; code: string; message: string } {
  const e = error as { name?: string; Code?: string; code?: string; message?: string };
  const code = e?.name ?? e?.Code ?? e?.code ?? "Error";
  // Long enough to keep AWS's explicit-deny wording, which comes after the ARNs.
  const message = String(e?.message ?? error).slice(0, 1200);
  const is = (...names: string[]) => names.some((n) => code === n || message.includes(n));
  if (
    code === "CredentialsProviderError" ||
    /Could not load credentials|Unable to load credentials|EC2 Metadata|Token is expired|SSO session/i.test(message)
  )
    return { kind: "credentials", code, message };
  if (
    is("UnauthorizedOperation", "AccessDenied", "AccessDeniedException", "UnauthorizedException", "AuthorizationError")
  )
    return { kind: "permission", code, message };
  if (is("AuthFailure", "InvalidClientTokenId", "ExpiredToken", "ExpiredTokenException", "SignatureDoesNotMatch"))
    return { kind: "auth", code, message };
  if (is("OptInRequired", "UnrecognizedClientException", "InvalidRegion")) return { kind: "region", code, message };
  if (is("Throttling", "ThrottlingException", "RequestLimitExceeded", "TooManyRequestsException"))
    return { kind: "throttled", code, message };
  if (
    is(
      "TimeoutError",
      "RequestTimeout",
      "ECONNREFUSED",
      "ENOTFOUND",
      "ETIMEDOUT",
      "ECONNRESET",
      "NetworkingError",
      "EAI_AGAIN",
    )
  )
    return { kind: "network", code, message };
  return { kind: "failed", code, message };
}

// A readable fix for each failure kind. Nothing here suggests a change OpsX would make: the owner makes it.
export function fixFor(kind: AwsFailure, action?: string): string {
  switch (kind) {
    case "credentials":
      return "OpsX found no usable base AWS identity. On the OpsX host, sign in again (`aws sso login --profile <profile>`), or attach an instance role when OpsX runs on EC2.";
    case "auth":
      return "AWS rejected the credentials (expired or invalid). Sign in again on the OpsX host and check its clock.";
    case "permission":
      return action
        ? `Add ${action} to the OpsX read-only policy.`
        : "Add the missing read permission to the OpsX read-only policy.";
    case "region":
      return "This Region isn't enabled for the account, or the name is wrong.";
    case "network":
      return "OpsX couldn't reach the AWS endpoint: check outbound HTTPS (443) from the OpsX host.";
    case "throttled":
      return "AWS limited the request rate. OpsX retries on the next cycle.";
    default:
      return "Unexpected AWS error. See the message.";
  }
}
