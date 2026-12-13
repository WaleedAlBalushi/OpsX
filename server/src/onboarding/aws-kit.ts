import { createHmac, timingSafeEqual } from "node:crypto";
import { gzipSync } from "node:zlib";
import { billingPolicy } from "../aws/billing";
import { policyDocument } from "../aws/policy";
import { config } from "../config";
import { tierPolicy, type Tier } from "../operations/catalog";
import { proofPublicKey } from "../security/proof-signing";
import { CONNECT_CONTENT, CONNECT_PAYLOAD } from "./connect-bundle";
import { CONNECT_RELEASE } from "./connect-release";

// The one connection command (ADR-0021), and the IAM roles its script creates in an AWS account (ADR-0018). Pure.
// OpsX never holds administrator rights: the script (deploy/connect/connect.py) runs with the person's own sign-in.
//
// Agents are installed by SSM documents whose content is fixed when the administrator creates them: OpsX may only start
// them, on instances tagged opsx-enroll=allowed, and has no right to change a document.

/** The same for this OpsX on every run, so running the script again updates instead of duplicating. */
export const instanceTag = (): string => proofPublicKey().keyId.slice(0, 8);
export const externalId = (): string => createHmac("sha256", Buffer.from(config.masterKey(), "base64")).update("opsx-aws-external-id").digest("hex").slice(0, 40);

export const ENROLL_TAG = { key: "opsx-enroll", value: "allowed" };
export const roleNames = (tag = instanceTag()) => ({ read: `OpsX-Read-${tag}`, servers: `OpsX-Servers-${tag}`, cost: `OpsX-Cost-${tag}`, routine: `OpsX-Operator-Routine-${tag}`, modify: `OpsX-Operator-Modify-${tag}` });
/** Where the script writes its progress: names and states, never a secret. */
export const reportName = (tag = instanceTag()) => `/opsx/connect/${tag}`;

export type ServerCapability = "files" | "discover" | "splunk_config_read" | "splunk_control" | "splunk_config_apply" | "commands";
/** Per capability: the document OpsX talks to, and the one that installs what it needs. */
export const SERVER_DOCS: Record<ServerCapability, { channel: string; installer: string }> = {
  files: { channel: "OpsX-FileRead", installer: "OpsX-Install-Files" },
  discover: { channel: "OpsX-RecoveryExport", installer: "OpsX-Install-Recovery" },
  splunk_config_read: { channel: "OpsX-SplunkConfig", installer: "OpsX-Install-Splunk" },
  splunk_control: { channel: "OpsX-SplunkControl", installer: "OpsX-Install-Splunk" },
  splunk_config_apply: { channel: "OpsX-SplunkConfigApply", installer: "OpsX-Install-SplunkChange" },
  commands: { channel: "OpsX-Commands", installer: "OpsX-Install-Diagnostic" },
};
/**
 * Read-only server capabilities; service control (status and logs, and start, stop and restart as approved operations),
 * which the person running the script allows; and configuration changes (a separate yes there and in OpsX).
 */
export const READ_CAPS: ServerCapability[] = ["discover", "files", "splunk_config_read"];
export const CHANGE_CAPS: ServerCapability[] = ["splunk_config_apply"];
export const serverCaps = (control: boolean, commands: boolean): ServerCapability[] => [...READ_CAPS, ...(control ? (["splunk_control"] as const) : []), ...(commands ? (["commands"] as const) : [])];

export function parseInstall(stdout: string): { have: string | null; want: string; link: string | null } | null {
  const m = /^OPSXINSTALL1 \S+ have=(\S+) want=(\S+)$/m.exec(stdout);
  return m ? { have: m[1] === "none" ? null : m[1]!, want: m[2]!, link: /^OPSXLINK1\.\S+$/m.exec(stdout)?.[0] ?? null } : null;
}

/** In the bundle the template carries these; the script fills in its own OpsX's values (deploy/connect/connect.py). */
export const TEMPLATE_TAG = "@@TAG@@";
export const TEMPLATE_EXT = "@@EXTERNAL_ID@@";

/** The IAM part as a CloudFormation template: reviewable, repeatable, removable. The same for every account. */
export function iamTemplate(tag = instanceTag(), ext = externalId()): Record<string, unknown> {
  const n = roleNames(tag);
  const trust = {
    Version: "2012-10-17",
    Statement: [{ Effect: "Allow", Principal: { AWS: { Ref: "Principal" } }, Action: "sts:AssumeRole", Condition: { StringEquals: { "sts:ExternalId": ext } } }],
  };
  const tags = [{ Key: "opsx:instance", Value: tag }];
  const docs = (caps: ServerCapability[]) => [...new Set(caps.flatMap((c) => [SERVER_DOCS[c].channel, SERVER_DOCS[c].installer]))].map((d) => ({ "Fn::Sub": `arn:aws:ssm:*:\${AWS::AccountId}:document/${d}` }));
  const role = (name: string, description: string, policies: unknown[]) => ({ Type: "AWS::IAM::Role", Properties: { RoleName: name, Description: description, AssumeRolePolicyDocument: trust, Tags: tags, Policies: policies } });
  const policy = (name: string, statements: unknown[]) => ({ PolicyName: name, PolicyDocument: { Version: "2012-10-17", Statement: statements } });
  return {
    AWSTemplateFormatVersion: "2010-09-09",
    Description: `OpsX connection ${tag}: roles OpsX may assume. Delete this stack to disconnect.`,
    Parameters: { Principal: { Type: "String", Description: "The IAM role OpsX runs as" }, Cost: { Type: "String", Default: "no", AllowedValues: ["yes", "no"] }, Control: { Type: "String", Default: "no", AllowedValues: ["yes", "no"] }, Change: { Type: "String", Default: "no", AllowedValues: ["yes", "no"] }, Commands: { Type: "String", Default: "no", AllowedValues: ["yes", "no"] } },
    Conditions: { Control: { "Fn::Equals": [{ Ref: "Control" }, "yes"] }, Cost: { "Fn::Equals": [{ Ref: "Cost" }, "yes"] }, Change: { "Fn::Equals": [{ Ref: "Change" }, "yes"] }, Commands: { "Fn::Equals": [{ Ref: "Commands" }, "yes"] } },
    Resources: {
      ReadRole: role(n.read, "OpsX: read-only (inventory, security)", [{ PolicyName: "OpsXReadOnly", PolicyDocument: policyDocument([], null) }]),
      CostRole: { ...role(n.cost, "OpsX: read-only (cost)", [{ PolicyName: "OpsXBillingReadOnly", PolicyDocument: billingPolicy() }]), Condition: "Cost" },
      ServersRole: role(n.servers, "OpsX: starts OpsX's own SSM documents on instances tagged opsx-enroll=allowed", [
        policy("OpsXServers", [
          { Sid: "OnlyOpsXDocuments", Effect: "Allow", Action: ["ssm:SendCommand", "ssm:GetDocument"], Resource: docs(READ_CAPS) },
          { Sid: "OnlyAllowedInstances", Effect: "Allow", Action: "ssm:SendCommand", Resource: { "Fn::Sub": "arn:aws:ec2:*:${AWS::AccountId}:instance/*" }, Condition: { StringEquals: { [`ssm:resourceTag/${ENROLL_TAG.key}`]: ENROLL_TAG.value } } },
          { Sid: "ReadResultsAndAgents", Effect: "Allow", Action: ["ssm:GetCommandInvocation", "ssm:DescribeInstanceInformation"], Resource: "*" },
          { Sid: "ReadTheScriptsProgress", Effect: "Allow", Action: "ssm:GetParameter", Resource: { "Fn::Sub": `arn:aws:ssm:*:\${AWS::AccountId}:parameter${reportName(tag)}` } },
        ]),
        { "Fn::If": ["Control", policy("OpsXSplunkControl", [{ Sid: "OnlyOpsXControlDocument", Effect: "Allow", Action: ["ssm:SendCommand", "ssm:GetDocument"], Resource: docs(["splunk_control"]).slice(0, 1) }]), { Ref: "AWS::NoValue" }] },
        { "Fn::If": ["Change", policy("OpsXSplunkChange", [{ Sid: "OnlyOpsXChangeDocuments", Effect: "Allow", Action: ["ssm:SendCommand", "ssm:GetDocument"], Resource: docs(CHANGE_CAPS) }]), { Ref: "AWS::NoValue" }] },
        { "Fn::If": ["Commands", policy("OpsXDiagnosticCommands", [{ Sid: "OnlyOpsXCommandDocuments", Effect: "Allow", Action: ["ssm:SendCommand", "ssm:GetDocument"], Resource: docs(["commands"]) }]), { Ref: "AWS::NoValue" }] },
      ]),
    },
  };
}

/** The tiers OpsX sets up by itself. Building new infrastructure needs a deploy role too and stays a set-up by hand. */
export const MANAGED_TIERS = ["routine", "modify"] as const satisfies readonly Tier[];
export type ManagedTier = (typeof MANAGED_TIERS)[number];
export const manageStack = (tag = instanceTag()): string => `OpsX-Manage-${tag}`;
/**
 * The roles OpsX changes AWS with, apart from every reading role: one per tier, only in the given Regions, only for OpsX's
 * own role with its external id. The same template for every account; the connection script and Cloud › Accounts use it.
 */
export function manageTemplate(tag = instanceTag(), ext = externalId()): Record<string, unknown> {
  const n = roleNames(tag);
  const role = (tier: ManagedTier, description: string, condition?: string) => {
    const p = tierPolicy(tier, [], "*");
    // The account's own Regions, given when the stack is made (a list, which the generated policy leaves open).
    const statements = p.Statement.map((s) => ("Condition" in s && s.Condition && "StringEquals" in s.Condition && "aws:RequestedRegion" in s.Condition.StringEquals
      ? { ...s, Condition: { StringEquals: { ...s.Condition.StringEquals, "aws:RequestedRegion": { Ref: "Regions" } } } } : s));
    return {
      Type: "AWS::IAM::Role", ...(condition ? { Condition: condition } : {}),
      Properties: {
        RoleName: n[tier], Description: description, Tags: [{ Key: "opsx:instance", Value: tag }],
        AssumeRolePolicyDocument: { Version: "2012-10-17", Statement: [{ Effect: "Allow", Principal: { AWS: { Ref: "Principal" } }, Action: "sts:AssumeRole", Condition: { StringEquals: { "sts:ExternalId": ext } } }] },
        Policies: [{ PolicyName: `OpsX${tier === "routine" ? "Routine" : "Modify"}`, PolicyDocument: { Version: p.Version, Statement: statements } }],
      },
    };
  };
  return {
    AWSTemplateFormatVersion: "2010-09-09",
    Description: `OpsX connection ${tag}: roles for approved changes. Delete this stack to take them away; reading goes on.`,
    Parameters: { Principal: { Type: "String", Description: "The IAM role OpsX runs as" }, Regions: { Type: "CommaDelimitedList", Description: "The only Regions OpsX may change something in" }, Modify: { Type: "String", Default: "no", AllowedValues: ["yes", "no"] } },
    Conditions: { Modify: { "Fn::Equals": [{ Ref: "Modify" }, "yes"] } },
    Resources: { RoutineRole: role("routine", "OpsX: start, stop and reboot instances, tags, snapshots (each approved in OpsX)"), ModifyRole: role("modify", "OpsX: changes to existing resources (each approved in OpsX)", "Modify") },
  };
}

/**
 * The one command that gives OpsX its management roles in an account it reads already (AWS CloudShell, an administrator's
 * own sign-in). It shows what it makes and asks; nothing that exists is replaced, and an earlier stack is updated in place.
 */
export function manageCommand(c: { account: string; principal: string; regions: string[]; modify: boolean }): string {
  if (!/^\d{12}$/.test(c.account) || !/^arn:aws[\w-]*:iam::\d{12}:role\/[\w+=,.@/-]+$/.test(c.principal) || !c.regions.length || !c.regions.every((r) => REGION.test(r))) throw new Error("Bad command data.");
  const tag = instanceTag(), stack = manageStack(tag);
  const own = c.principal.split(":")[4] === c.account;
  const assume = JSON.stringify({ Version: "2012-10-17", Statement: [{ Effect: "Allow", Action: "sts:AssumeRole", Resource: `arn:aws:iam::${c.account}:role/OpsX-*-${tag}` }] });
  const role = c.principal.split("/").pop()!;
  // base64 of the template: nothing in it for the terminal to change. In a subshell, so a refusal doesn't close CloudShell.
  return [
    "(set -e",
    `[ "$(aws sts get-caller-identity --query Account --output text)" = ${c.account} ] || { echo "OpsX: this is another AWS account. Open CloudShell in ${c.account}."; exit 1; }`,
    `echo "OpsX will create ${c.modify ? "two roles" : "one role"} for approved changes (stack ${stack}), only in ${c.regions.join(", ")}, only usable by ${role}."`,
    `read -r -p "Continue? [y/N] " a </dev/tty; [ "$a" = y ] || [ "$a" = Y ] || { echo "Nothing was changed."; exit 0; }`,
    `T=$(mktemp); echo ${gzipSync(JSON.stringify(manageTemplate()), { level: 9 }).toString("base64")} | base64 -d | gunzip > "$T"`,
    `R=${c.regions[0]}; for r in ${c.regions.join(" ")}; do aws cloudformation describe-stacks --region "$r" --stack-name ${stack} >/dev/null 2>&1 && R=$r; done`,
    `aws cloudformation deploy --region "$R" --stack-name ${stack} --template-file "$T" --capabilities CAPABILITY_NAMED_IAM --no-fail-on-empty-changeset --tags opsx:instance=${tag} --parameter-overrides Principal=${c.principal} Regions=${c.regions.join(",")} Modify=${c.modify ? "yes" : "no"}`,
    ...(own ? [`aws iam put-role-policy --role-name ${role} --policy-name OpsXAssume-${tag} --policy-document '${assume}'`] : []),
    `rm -f "$T"; echo "Done. OpsX checks it by itself now.")`,
  ].join("; ");
}

/** AWS CloudShell takes at most 65,412 characters as one command (AWS's quotas page). */
export const COMMAND_LIMIT = 65_412;
export const COMMAND_HOURS = 24;

export interface CommandInput {
  session: string;
  /** OpsX's own AWS role, when it has one. */
  principal: string | null;
  /** The EC2 instance OpsX runs on (opsxctl writes it), so the script needn't ask. */
  host: { instance: string; region: string } | null;
  /** AWS accounts OpsX reaches already: a server there needs no SSH route. */
  known: string[];
  /** EC2 instances whose Splunk this OpsX holds a connection for: there a new sign-in is optional. */
  linked: string[];
  /** The session's public keys: answers are encrypted for the first, SSH signs in with the second. */
  publicPem: string;
  sshPublic: string;
  /** Where the recovery agent may send packages (recovery.conf STORES), and OpsX's signing key for its plans. */
  recoveryStores?: string[];
  signingKey?: string;
  /** Servers OpsX connected before, so a run there updates instead of asking again (see KnownServer). */
  servers?: KnownServer[];
  /** The environment OpsX recorded for each connected AWS account. */
  envs?: Record<string, string>;
  /** The backup bucket OpsX uses (ADR-0016 amendment 4), so a run again doesn't ask for it. */
  storage?: { bucket: string; region: string } | null;
}

/**
 * One connected server, as compact as possible (the command has a size limit): its EC2 instance, the first 16 characters of
 * its SSH host key fingerprints, its environment's first letter, flags (1 service control, 2 Splunk connection works,
 * 4 reached over SSH, 8 a Splunk connection exists, 16 diagnostic commands) and the first 16 characters of the SSH key fingerprint OpsX signs in
 * with. No name, address or secret.
 */
export type KnownServer = [string | null, string[], string, number, string | null];
export const KNOWN_SERVERS = 100;

/**
 * Who may report for a session (ADR-0024): a code derived from the master key, the session and the time the command was
 * copied. It is in the command only; OpsX keeps the time and derives the code again. The script must start within an hour.
 */
export const TOKEN_SECONDS = 3600;
export const enrollToken = (session: string, iat: number): string =>
  createHmac("sha256", Buffer.from(config.masterKey(), "base64")).update(`opsx-enroll:${session}:${iat}`).digest("base64url");
export const macOf = (token: string, text: string): string => createHmac("sha256", token).update(text).digest("hex");
/** The text if one of these codes signed it (hex MAC of the text), else null. */
export function verified(text: string, mac: string, tokens: string[]): string | null {
  if (!/^[0-9a-f]{64}$/.test(mac)) return null;
  const got = Buffer.from(mac, "hex");
  return tokens.some((t) => timingSafeEqual(Buffer.from(macOf(t, text), "hex"), got)) ? text : null;
}

/** What the script needs besides its files. No secret but the enrollment code, which ends with the session. */
function paramsOf(c: CommandInput, iat: number) {
  if (!/^[0-9a-f-]{36}$/.test(c.session)) throw new Error("Bad session id.");
  const der = c.publicPem.replace(/-----[^-]+-----|\s/g, "");
  return { tag: instanceTag(), session: c.session, principal: c.principal, host: c.host, known: c.known, linked: c.linked, der, ssh: c.sshPublic, ext: externalId(), token: enrollToken(c.session, iat), exp: iat + TOKEN_SECONDS, sign: c.signingKey ?? "", stores: c.recoveryStores ?? [],
    servers: (c.servers ?? []).slice(0, KNOWN_SERVERS), envs: c.envs ?? {},
    storage: c.storage ?? null };
}

/**
 * The whole bundle inside the commands, for places without internet. Too large for one paste, so two lines, each within
 * CloudShell's limit: the first saves the larger part of the (public) bundle, the second adds the rest, which xz checks as a whole,
 * and starts the script. Only the second carries the enrollment code. Pasted out of order or cut, nothing starts.
 */
export function offlineParts(c: CommandInput, iat: number): [string, string] {
  const half = Math.ceil(CONNECT_PAYLOAD.length * 0.54); // the second line also carries what the script needs to know
  const first = `mkdir -p ~/opsx-connect && printf %s '${CONNECT_PAYLOAD.slice(0, half)}' > ~/opsx-connect/.bundle-part1 && echo "OpsX: part 1 of 2 saved. Now paste part 2."`;
  const second =
    "python3 -c 'import base64,gzip,lzma,os,sys;os.umask(63);d=os.path.expanduser(\"~/opsx-connect\");os.makedirs(d+\"/agents\",448,True);" +
    'q=d+"/.bundle-part1";os.path.exists(q) or sys.exit("OpsX: paste part 1 first.");p=open(q).read()+sys.argv[1];' +
    'f=[x.split(b"\\n",1) for x in lzma.decompress(base64.b85decode(p)).split(b"\\0")]+[[b"params.json",gzip.decompress(base64.b64decode(sys.argv[2]))]];os.remove(q);' +
    `[open(os.path.join(d,n.decode()),"wb").write(t) for n,t in f];os.execv(sys.executable,[sys.executable,d+"/connect.py"])' '${CONNECT_PAYLOAD.slice(half)}' '${gzipSync(JSON.stringify(paramsOf(c, iat)), { level: 9 }).toString("base64")}'`;
  return [first, second];
}
/** Both parts, one per line (pasting this whole text in a terminal runs them in order). */
export const offlineCommand = (c: CommandInput, iat: number): string => offlineParts(c, iat).join("\n");

/** Whether the published bundle is this OpsX's bundle. Until it is published, only the offline command exists. */
export type Release = { base: string; file: string; sha256: string; key: string; content: string };
export const releaseReady = (r: Release | null = CONNECT_RELEASE): r is Release => r?.content === CONNECT_CONTENT;

/**
 * The short command (ADR-0024): downloads the bundle published for this OpsX version, checks its SHA-256 and its RSA
 * signature (key pinned here by its SHA-256) before anything of it runs, then unpacks it like the offline command.
 * Python's standard library only: CloudShell lists no openssl or xz.
 */
export function shortCommand(c: CommandInput, iat: number, r: Release | null = CONNECT_RELEASE): string | null {
  if (!releaseReady(r)) return null;
  const data = JSON.stringify({ ...paramsOf(c, iat), url: r.base, file: r.file, sha256: r.sha256, key: r.key });
  if (data.includes("'")) throw new Error("Bad command data.");
  // shortcut: a network error ends with Python's own message, not ours; enough while the bundle sits on GitHub.
  const starter = [
    "import hashlib as H,json,lzma,os,sys,time,urllib.request as U",
    "p=json.loads(sys.argv[1]);os.umask(63)", // 0o077: params.json holds the enrollment code
    'time.time()<p["exp"] or sys.exit("OpsX: this command expired. Copy a new one on the OpsX page.")',
    'g=lambda n:U.urlopen(p["url"]+n,timeout=60).read()',
    'b=g(p["file"]);s=json.loads(g(p["file"]+".sig"));n=bytes.fromhex(s["n"]);h=H.sha256(b)',
    'h.hexdigest()==p["sha256"] and H.sha256(n).hexdigest()==p["key"] and pow(int(s["sig"],16),65537,int.from_bytes(n,"big")).to_bytes(len(n),"big")==b"\\0\\1"+b"\\xff"*(len(n)-54)+bytes.fromhex("003031300d060960864801650304020105000420")+h.digest() or sys.exit("OpsX: the download is not the signed bundle. Nothing was run.")',
    'd=os.path.expanduser("~/opsx-connect");os.makedirs(d+"/agents",448,True)',
    '[open(os.path.join(d,x.decode()),"wb").write(t) for x,t in (y.split(b"\\n",1) for y in lzma.decompress(b).split(b"\\0"))]',
    'open(d+"/params.json","w").write(json.dumps(p));os.execv(sys.executable,[sys.executable,d+"/connect.py"])',
  ].join(";");
  return `python3 -c '${starter}' '${data}'`;
}

// ---- What the script reports ---------------------------------------------------------------------------------------------

export interface ReportServer {
  id: string;
  region: string;
  name: string;
  ip: string | null;
  state: "waiting" | "ready" | "skipped";
  detail: string;
}
export interface Report {
  session: string;
  stage: "configuring" | "connecting" | "done" | "failed";
  account: string;
  regions: string[];
  cost: boolean;
  control: boolean;
  change: boolean;
  commands: boolean;
  manage: boolean;
  environment: "production" | "staging" | "test" | "lab";
  servers: ReportServer[];
  message: string;
  /** The backup bucket the script set up (ok: deletion protection proven with the person's own sign-in), if any. */
  storage: { bucket: string; region: string; ok: boolean; detail: string } | null;
}

const REGION = /^[a-z]{2}(-[a-z]+)+-\d$/;
const IP = /^\d{1,3}(\.\d{1,3}){3}$/;
const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");

/** Reads the progress parameter. It comes from outside, so every field is checked; null = not a report of this script. */
export function readReport(text: string): Report | null {
  let v: Record<string, unknown>;
  try {
    v = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (v?.v !== 1 || !/^[0-9a-f-]{36}$/.test(str(v.s, 40)) || !/^\d{12}$/.test(str(v.account, 20))) return null;
  const stage = (["configuring", "connecting", "done", "failed"] as const).find((s) => s === v.stage);
  const regions = (Array.isArray(v.regions) ? v.regions : []).map((r) => str(r, 30)).filter((r) => REGION.test(r)).slice(0, 10);
  if (!stage || !regions.length) return null;
  const servers = (Array.isArray(v.servers) ? (v.servers as Array<Record<string, unknown>>) : []).slice(0, 25).flatMap((s): ReportServer[] => {
    const state = (["waiting", "ready", "skipped"] as const).find((x) => x === s?.s);
    return state && /^i-[0-9a-f]{8,17}$/.test(str(s.i, 30)) && REGION.test(str(s.r, 30)) ? [{ id: str(s.i, 30), region: str(s.r, 30), name: str(s.n, 40), ip: IP.test(str(s.ip, 20)) ? str(s.ip, 20) : null, state, detail: str(s.d, 120) }] : [];
  });
  return {
    session: str(v.s, 40), stage, account: str(v.account, 20), regions, cost: v.cost === true, control: v.control === true, change: v.change === true, commands: v.commands === true, manage: v.manage === true,
    environment: (["production", "staging", "test", "lab"] as const).find((x) => x === v.env) ?? "production", servers, message: str(v.msg, 300),
    storage: storageOf(v.storage),
  };
}

const BUCKET = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/;
function storageOf(v: unknown): Report["storage"] {
  const s = (v ?? {}) as Record<string, unknown>;
  const bucket = str(s.b, 63), region = str(s.r, 30);
  return BUCKET.test(bucket) && REGION.test(region) && (s.s === "ok" || s.s === "failed") ? { bucket, region, ok: s.s === "ok", detail: str(s.d, 200) } : null;
}
