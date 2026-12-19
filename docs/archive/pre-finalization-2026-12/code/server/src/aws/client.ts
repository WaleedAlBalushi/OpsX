import { CloudWatchClient } from "@aws-sdk/client-cloudwatch";
import { EC2Client } from "@aws-sdk/client-ec2";
import { AssumeRoleCommand, STSClient } from "@aws-sdk/client-sts";
// Local shapes, so OpsX depends only on the three client packages.
interface AwsCredentialIdentity {
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
  expiration?: Date;
}
type AwsCredentialIdentityProvider = () => Promise<AwsCredentialIdentity>;

// How OpsX gets AWS credentials. Read-only use only; OpsX never stores long-lived access keys.
//  - default_chain: the AWS SDK default chain. On EC2 that is the instance role through IMDSv2 (temporary
//    credentials). Elsewhere it is whatever the standard chain finds (environment, shared profile, SSO, web identity),
//    so OpsX can later run on-premises without code changes.
//  - assume_role: start from the default chain, then sts:AssumeRole into a read-only role in another account, with
//    an external ID. Used when one OpsX reads several accounts.
export type AwsAuth =
  | { mode: "default_chain" }
  | { mode: "assume_role"; roleArn: string; externalId: string | null };

// Every AWS call is bounded: it never holds up the worker or a page for long.
// throwOnRequestTimeout: without it this SDK version only logs a warning and the call keeps waiting.
export const HTTP = { connectionTimeout: 3_000, requestTimeout: 10_000, throwOnRequestTimeout: true };
export const ATTEMPTS = 2;

export function assumeRole(
  auth: Extract<AwsAuth, { mode: "assume_role" }>,
  region: string,
  sessionName = "opsx-readonly",
): AwsCredentialIdentityProvider {
  let cached: AwsCredentialIdentity | null = null;
  return async () => {
    if (cached?.expiration && cached.expiration.getTime() - Date.now() > 60_000)
      return cached;
    const sts = new STSClient({
      region,
      requestHandler: HTTP,
      maxAttempts: ATTEMPTS,
    });
    const out = await sts.send(
      new AssumeRoleCommand({
        RoleArn: auth.roleArn,
        RoleSessionName: sessionName,
        DurationSeconds: 900,
        ...(auth.externalId ? { ExternalId: auth.externalId } : {}),
      }),
    );
    const c = out.Credentials;
    if (!c?.AccessKeyId || !c.SecretAccessKey)
      throw new Error("AssumeRole returned no credentials.");
    cached = {
      accessKeyId: c.AccessKeyId,
      secretAccessKey: c.SecretAccessKey,
      sessionToken: c.SessionToken,
      expiration: c.Expiration,
    };
    return cached;
  };
}

export interface AwsClients {
  ec2: EC2Client;
  cloudwatch: CloudWatchClient;
  sts: STSClient;
}

// Shared base config for any AWS SDK v3 client (collectors create the clients they need). AssumeRole providers are
// cached per role and Region, so a collection cycle doesn't call STS once per collector.
const providers = new Map<string, AwsCredentialIdentityProvider>();
export function sdkConfig(auth: AwsAuth, region: string) {
  let credentials: AwsCredentialIdentityProvider | undefined;
  if (auth.mode === "assume_role") {
    const key = `${auth.roleArn}|${auth.externalId ?? ""}|${region}`;
    credentials = providers.get(key);
    if (!credentials) {
      credentials = assumeRole(auth, region, "opsx-collector");
      providers.set(key, credentials);
    }
  }
  return {
    region,
    requestHandler: HTTP,
    maxAttempts: ATTEMPTS,
    ...(credentials ? { credentials } : {}),
  };
}

// One set of clients per account and Region. `credentials` undefined = the SDK default chain.
export function clientsFor(auth: AwsAuth, region: string): AwsClients {
  const credentials =
    auth.mode === "assume_role" ? assumeRole(auth, region) : undefined;
  const base = {
    region,
    requestHandler: HTTP,
    maxAttempts: ATTEMPTS,
    ...(credentials ? { credentials } : {}),
  };
  return {
    ec2: new EC2Client(base),
    cloudwatch: new CloudWatchClient(base),
    sts: new STSClient(base),
  };
}

export function destroy(c: AwsClients) {
  c.ec2.destroy();
  c.cloudwatch.destroy();
  c.sts.destroy();
}

// What went wrong, in OpsX's words. A failed AWS read means "AWS evidence unavailable", never "the server is down".
export type AwsFailure =
  | "credentials"
  | "auth"
  | "permission"
  | "region"
  | "network"
  | "throttled"
  | "failed";

export function classify(error: unknown): {
  kind: AwsFailure;
  code: string;
  message: string;
} {
  const e = error as {
    name?: string;
    Code?: string;
    code?: string;
    message?: string;
    $metadata?: { httpStatusCode?: number };
  };
  const code = e?.name ?? e?.Code ?? e?.code ?? "Error";
  // Long enough to keep AWS's explicit-deny wording, which comes after the ARNs.
  const message = String(e?.message ?? error).slice(0, 1200);
  const is = (...names: string[]) =>
    names.some((n) => code === n || message.includes(n));
  if (
    code === "CredentialsProviderError" ||
    /Could not load credentials|Unable to load credentials|EC2 Metadata/i.test(
      message,
    )
  )
    return { kind: "credentials", code, message };
  if (
    is(
      "UnauthorizedOperation",
      "AccessDenied",
      "AccessDeniedException",
      "UnauthorizedException",
      "AuthorizationError",
    )
  )
    return { kind: "permission", code, message };
  if (
    is(
      "AuthFailure",
      "InvalidClientTokenId",
      "ExpiredToken",
      "ExpiredTokenException",
      "SignatureDoesNotMatch",
    )
  )
    return { kind: "auth", code, message };
  if (is("OptInRequired", "UnrecognizedClientException", "InvalidRegion"))
    return { kind: "region", code, message };
  if (
    is(
      "Throttling",
      "ThrottlingException",
      "RequestLimitExceeded",
      "TooManyRequestsException",
    )
  )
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
      return "OpsX found no AWS credentials. On EC2: attach the read-only instance role and, because OpsX runs in containers, set the instance metadata hop limit to 2 (IMDSv2 stays required). Elsewhere: provide credentials through the standard AWS chain.";
    case "auth":
      return "AWS rejected the credentials (expired or invalid). Check the role and the server clock.";
    case "permission":
      return action
        ? `Add ${action} to the OpsX read-only policy.`
        : "Add the missing read permission to the OpsX read-only policy.";
    case "region":
      return "This Region isn't enabled for the account, or the name is wrong.";
    case "network":
      return "OpsX couldn't reach the AWS endpoint: check outbound HTTPS (443) from the OpsX server.";
    case "throttled":
      return "AWS limited the request rate. OpsX retries on the next cycle.";
    default:
      return "Unexpected AWS error. See the message.";
  }
}
