import { createHash, createHmac } from "node:crypto";
import { gzipSync } from "node:zlib";
import { billingPolicy } from "../aws/billing";
import { policyDocument } from "../aws/policy";
import { config } from "../config";
import { CONF_HELPER, CONF_READER, FS_HELPER, FS_INSTALLER, FS_READER, INSTALLER, REC_AGENT, REC_HELPER, REC_INSTALLER, SSM_DOCUMENTS, WRAPPER } from "../operations/splunkctl-bundle";
import { proofPublicKey } from "../security/proof-signing";

// What OpsX needs inside an AWS account, and the one script an administrator runs in AWS CloudShell to create it
// (ADR-0018). Pure. OpsX never holds AWS admin rights: the script runs with the person's own sign-in.
//
// Agents are installed by SSM documents whose content is fixed when the administrator creates them: OpsX may only
// start them, on instances tagged opsx-enroll=allowed, and has no right to change a document. So a person who takes
// over OpsX can reinstall the official agents there, and nothing else.

/** The same for this OpsX on every run, so running the script again updates instead of duplicating. */
export const instanceTag = (): string => proofPublicKey().keyId.slice(0, 8);
export const externalIdFor = (account: string): string =>
  createHmac("sha256", Buffer.from(config.masterKey(), "base64")).update(`opsx-aws-external-id:${account}`).digest("hex").slice(0, 40);

export const ENROLL_TAG = { key: "opsx-enroll", value: "allowed" };
export const roleNames = (tag = instanceTag()) => ({ read: `OpsX-Read-${tag}`, servers: `OpsX-Servers-${tag}`, stack: `OpsX-Connect-${tag}` });

export type ServerCapability = "files" | "discover" | "splunk_config_read" | "splunk_control";
/** Per capability: the document OpsX talks to, and the one that installs what it needs. */
export const SERVER_DOCS: Record<ServerCapability, { channel: string; installer: string }> = {
  files: { channel: "OpsX-FileRead", installer: "OpsX-Install-Files" },
  discover: { channel: "OpsX-RecoveryExport", installer: "OpsX-Install-Recovery" },
  splunk_config_read: { channel: "OpsX-SplunkConfig", installer: "OpsX-Install-Splunk" },
  splunk_control: { channel: "OpsX-SplunkControl", installer: "OpsX-Install-Splunk" },
};

const sha = (s: string | Buffer) => createHash("sha256").update(s).digest("hex");
const wrap = (b64: string) => b64.replace(/(.{1,200})/g, "$1\n").trimEnd();

interface Bundle {
  files: Array<[string, string]>;
  /** Lines run inside the folder that holds the files, as root. */
  run: string[];
  /** A command that proves it's installed. */
  present: string;
}
const BUNDLES: Record<string, Bundle> = {
  "OpsX-Install-Files": {
    files: [["opsx-fsread", FS_READER], ["fsread.py", FS_HELPER], ["install.sh", FS_INSTALLER]],
    // The reader may read what these groups may, when they exist: logs, and Splunk's own files.
    run: ['G=""', 'for g in adm splunk; do getent group "$g" >/dev/null && G="$G --group $g"; done', "bash ./install.sh $G"],
    present: "/usr/local/bin/opsx-fsread",
  },
  "OpsX-Install-Recovery": {
    files: [["opsx-recover", REC_AGENT], ["recover.py", REC_HELPER], ["install.sh", REC_INSTALLER]],
    run: ["bash ./install.sh"],
    present: "/usr/local/bin/opsx-recover",
  },
  "OpsX-Install-Splunk": {
    files: [["opsx-splunkctl", WRAPPER], ["opsx-splunkconf", CONF_READER], ["splunkconf.py", CONF_HELPER], ["install.sh", INSTALLER]],
    run: ["bash ./install.sh --config"],
    present: "/usr/local/bin/opsx-splunkctl",
  },
};
export const bundleSha = (installer: string): string => sha(BUNDLES[installer]!.files.map(([n, b]) => `${n}:${sha(b)}`).join("\n")).slice(0, 16);

/** An installer document: fixed content, two allowed words. `check` says what is there; `install` is safe to repeat. */
export function installerDocument(name: string): string {
  const b = BUNDLES[name];
  if (!b) throw new Error(`Unknown installer ${name}.`);
  const version = bundleSha(name);
  const mark = `/etc/opsx/installed-${name.toLowerCase()}`;
  const lines = [
    "#!/bin/bash",
    "set -euo pipefail",
    "umask 077",
    "set -- {{ commandLine }}",
    `have=$(cat ${mark} 2>/dev/null || true)`,
    `[ -x ${b.present} ] || have=""`,
    `if [ "$1" = check ]; then echo "OPSXINSTALL1 ${name} have=\${have:-none} want=${version}"; exit 0; fi`,
    "D=$(mktemp -d /root/opsx-enroll.XXXXXX)",
    "trap 'rm -rf \"$D\"' EXIT",
    ...b.files.flatMap(([n, body]) => [`base64 -d <<'OPSXB64' | gzip -dc > "$D/${n}"`, ...wrap(gzipSync(body, { level: 9 }).toString("base64")).split("\n"), "OPSXB64"]),
    `cd "$D"`,
    ...b.files.map(([n, body]) => `echo '${sha(body)}  ${n}' | sha256sum -c --quiet -`),
    ...b.run,
    `install -d -m 0755 /etc/opsx && echo ${version} > ${mark}`,
    `echo "OPSXINSTALL1 ${name} have=${version} want=${version}"`,
  ];
  return JSON.stringify({
    schemaVersion: "2.2",
    description: `OpsX onboarding (ADR-0018): installs the agent files embedded in this document (bundle ${version}) with OpsX's own installer. Accepts only 'check' or 'install'.`,
    parameters: { commandLine: { type: "String", description: "check or install", allowedPattern: "^'(check|install)'$" } },
    mainSteps: [{ action: "aws:runShellScript", name: "opsxInstall", inputs: { timeoutSeconds: "600", runCommand: lines } }],
  });
}

export function parseInstall(stdout: string): { have: string | null; want: string } | null {
  const m = /^OPSXINSTALL1 \S+ have=(\S+) want=(\S+)$/m.exec(stdout);
  return m ? { have: m[1] === "none" ? null : m[1]!, want: m[2]! } : null;
}

/** Every document the chosen server capabilities need (name → content), installers last. */
export function documentsFor(caps: ServerCapability[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const c of caps) out.set(SERVER_DOCS[c].channel, SSM_DOCUMENTS[SERVER_DOCS[c].channel as keyof typeof SSM_DOCUMENTS]);
  for (const c of caps) out.set(SERVER_DOCS[c].installer, installerDocument(SERVER_DOCS[c].installer));
  return out;
}

export interface ConnectPlan {
  account: string;
  regions: string[];
  /** OpsX's own role, when OpsX has one; empty = the script asks which instance OpsX runs on. */
  principal: string | null;
  cost: boolean;
  servers: ServerCapability[];
}

/** The IAM part as a CloudFormation template: reviewable, repeatable, removable. */
export function iamTemplate(p: ConnectPlan): Record<string, unknown> {
  const n = roleNames();
  const trust = {
    Version: "2012-10-17",
    Statement: [{ Effect: "Allow", Principal: { AWS: { Ref: "Principal" } }, Action: "sts:AssumeRole", Condition: { StringEquals: { "sts:ExternalId": externalIdFor(p.account) } } }],
  };
  const tags = [{ Key: "opsx:instance", Value: instanceTag() }];
  const docs = [...documentsFor(p.servers).keys()].flatMap((d) => p.regions.map((r) => `arn:aws:ssm:${r}:${p.account}:document/${d}`));
  const resources: Record<string, unknown> = {
    ReadRole: {
      Type: "AWS::IAM::Role",
      Properties: {
        RoleName: n.read, Description: "OpsX: read-only (inventory, security, cost)", AssumeRolePolicyDocument: trust, Tags: tags,
        Policies: [
          { PolicyName: "OpsXReadOnly", PolicyDocument: policyDocument([], null) },
          ...(p.cost ? [{ PolicyName: "OpsXBillingReadOnly", PolicyDocument: billingPolicy() }] : []),
        ],
      },
    },
  };
  if (p.servers.length)
    resources.ServersRole = {
      Type: "AWS::IAM::Role",
      Properties: {
        RoleName: n.servers, Description: "OpsX: starts OpsX's own SSM documents on instances tagged opsx-enroll=allowed", AssumeRolePolicyDocument: trust, Tags: tags,
        Policies: [{
          PolicyName: "OpsXServers",
          PolicyDocument: {
            Version: "2012-10-17",
            Statement: [
              { Sid: "OnlyOpsXDocuments", Effect: "Allow", Action: "ssm:SendCommand", Resource: docs },
              { Sid: "OnlyAllowedInstances", Effect: "Allow", Action: "ssm:SendCommand", Resource: `arn:aws:ec2:*:${p.account}:instance/*`, Condition: { StringEquals: { [`ssm:resourceTag/${ENROLL_TAG.key}`]: ENROLL_TAG.value } } },
              { Sid: "CheckTheDocuments", Effect: "Allow", Action: "ssm:GetDocument", Resource: docs },
              { Sid: "ReadResultsAndAgents", Effect: "Allow", Action: ["ssm:GetCommandInvocation", "ssm:DescribeInstanceInformation"], Resource: "*" },
            ],
          },
        }],
      },
    };
  return {
    AWSTemplateFormatVersion: "2010-09-09",
    Description: `OpsX connection ${instanceTag()}: roles OpsX may assume. Delete this stack to disconnect.`,
    Parameters: { Principal: { Type: "String", Description: "The IAM role OpsX runs as" } },
    Resources: resources,
  };
}

const heredoc = (target: string, body: string) => [`base64 -d <<'OPSXB64' | gzip -dc > "${target}"`, wrap(gzipSync(body, { level: 9 }).toString("base64")), "OPSXB64"].join("\n");

/** The script for AWS CloudShell. Says what it will do, asks, and is safe to run again. `--remove` undoes it. */
export function connectScript(p: ConnectPlan): string {
  if (!/^\d{12}$/.test(p.account) || !p.regions.length || p.regions.some((r) => !/^[a-z]{2}(-[a-z]+)+-\d$/.test(r)))
    throw new Error("The script needs a 12-digit account and at least one Region.");
  if (p.principal && !/^arn:aws[\w-]*:iam::\d{12}:role\/[\w+=,.@/-]{1,128}$/.test(p.principal)) throw new Error("OpsX's role isn't a role ARN.");
  const n = roleNames();
  const docs = documentsFor(p.servers);
  const names = [...docs.keys()];
  return `#!/usr/bin/env bash
# Connects AWS account ${p.account} to OpsX (${instanceTag()}). Run it in AWS CloudShell, signed in as an administrator.
# It creates: role ${n.read} (read-only)${p.servers.length ? `, role ${n.servers} (starts OpsX's own SSM documents on servers you allow)` : ""},
# as the CloudFormation stack ${n.stack}${names.length ? `, and the SSM documents ${names.join(", ")}` : ""}.
# Safe to run again: it updates what it created. Undo everything: run it with --remove.
# Read everything first: run it with --review (writes the template and the documents to ./opsx-review, changes nothing).
set -euo pipefail
ACCOUNT=${p.account}
TAG=${instanceTag()}
STACK=${n.stack}
REGIONS="${p.regions.join(" ")}"
HOME_REGION=${p.regions[0]}
PRINCIPAL="${p.principal ?? ""}"
DOCS="${names.join(" ")}"
MODE=connect; YES=0; OPSX_INSTANCE=""
while [ $# -gt 0 ]; do case "$1" in
  --remove) MODE=remove ;; --review) MODE=review ;; --yes) YES=1 ;;
  --opsx-instance) OPSX_INSTANCE="\${2:-}"; shift ;;
  *) echo "Unknown option $1" >&2; exit 2 ;;
esac; shift; done
die() { echo "Stopped: $*" >&2; exit 1; }
ask() { [ "$YES" = 1 ] && return 0; local a; read -r -p "$1 [y/N] " a </dev/tty || return 1; [ "$a" = y ] || [ "$a" = Y ]; }
export AWS_PAGER=""
D=$(mktemp -d); trap 'rm -rf "$D"' EXIT
${heredoc("$D/opsx-iam.json", JSON.stringify(iamTemplate(p), null, 1))}
${names.map((d) => heredoc(`$D/${d}.json`, docs.get(d)!)).join("\n")}
if [ "$MODE" = review ]; then mkdir -p opsx-review && cp "$D"/*.json opsx-review/ && echo "Written to ./opsx-review. Nothing was changed."; exit 0; fi

NOW=$(aws sts get-caller-identity --query Account --output text) || die "CloudShell has no AWS sign-in."
[ "$NOW" = "$ACCOUNT" ] || die "this is account $NOW, but the script is for $ACCOUNT. Switch accounts, or make a new command in OpsX."

# A document is only changed when OpsX created it (tag opsx:instance) or its content is already the same.
mine() { aws ssm list-tags-for-resource --region "$1" --resource-type Document --resource-id "$2" --query "TagList[?Key=='opsx:instance'].Value" --output text 2>/dev/null | grep -qx "$TAG"; }
same() { aws ssm get-document --region "$1" --name "$2" --query Content --output text 2>/dev/null | python3 -c 'import json,sys; sys.exit(0 if json.load(sys.stdin)==json.load(open(sys.argv[1])) else 1)' "$3" 2>/dev/null; }

if [ "$MODE" = remove ]; then
  ask "Remove OpsX's roles and documents from account $ACCOUNT?" || die "nothing was changed."
  for r in $REGIONS; do for d in $DOCS; do mine "$r" "$d" && aws ssm delete-document --region "$r" --name "$d" && echo "  removed $d ($r)" || true; done; done
  aws cloudformation delete-stack --region "$HOME_REGION" --stack-name "$STACK" && aws cloudformation wait stack-delete-complete --region "$HOME_REGION" --stack-name "$STACK" && echo "  removed the roles"
  echo "Done. Agents already installed on servers stay there; each has its own --uninstall."; exit 0
fi

echo "This will create or update in account $ACCOUNT:"
echo "  - CloudFormation stack $STACK in $HOME_REGION (IAM roles OpsX may use, with an external id)"
for d in $DOCS; do echo "  - SSM document $d in: $REGIONS"; done
[ -n "$PRINCIPAL" ] || echo "  - on the instance OpsX runs on: a role if it has none, and instance metadata set to IMDSv2 only, hop limit 2"
ask "Continue?" || die "nothing was changed."

if [ -z "$PRINCIPAL" ]; then
  echo "OpsX has no AWS role yet. Which EC2 instance in this account does OpsX run on?"
  [ -n "$OPSX_INSTANCE" ] || read -r -p "Instance id (i-…): " OPSX_INSTANCE </dev/tty
  [[ "$OPSX_INSTANCE" =~ ^i-[0-9a-f]{8,17}$ ]] || die "that isn't an instance id."
  PROFILE=$(aws ec2 describe-iam-instance-profile-associations --region "$HOME_REGION" --filters "Name=instance-id,Values=$OPSX_INSTANCE" "Name=state,Values=associated" --query 'IamInstanceProfileAssociations[0].IamInstanceProfile.Arn' --output text)
  if [ "$PROFILE" = None ] || [ -z "$PROFILE" ]; then
    R="OpsX-Server-$TAG"
    ask "Create the role $R (no rights of its own) and attach it to $OPSX_INSTANCE?" || die "OpsX needs a role to connect."
    aws iam get-role --role-name "$R" >/dev/null 2>&1 || aws iam create-role --role-name "$R" --tags "Key=opsx:instance,Value=$TAG" --assume-role-policy-document '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"ec2.amazonaws.com"},"Action":"sts:AssumeRole"}]}' >/dev/null
    aws iam get-instance-profile --instance-profile-name "$R" >/dev/null 2>&1 || { aws iam create-instance-profile --instance-profile-name "$R" >/dev/null; aws iam add-role-to-instance-profile --instance-profile-name "$R" --role-name "$R"; sleep 12; }
    aws ec2 associate-iam-instance-profile --region "$HOME_REGION" --instance-id "$OPSX_INSTANCE" --iam-instance-profile "Name=$R" >/dev/null
    PRINCIPAL=$(aws iam get-role --role-name "$R" --query Role.Arn --output text)
  else
    PRINCIPAL=$(aws iam get-instance-profile --instance-profile-name "\${PROFILE##*/}" --query 'InstanceProfile.Roles[0].Arn' --output text)
  fi
  # OpsX runs in containers, one network hop further away. IMDSv2 stays required.
  aws ec2 modify-instance-metadata-options --region "$HOME_REGION" --instance-id "$OPSX_INSTANCE" --http-tokens required --http-put-response-hop-limit 2 >/dev/null
fi
echo "OpsX's role: $PRINCIPAL"

for r in $REGIONS; do for d in $DOCS; do
  f="$D/$d.json"
  if ! aws ssm describe-document --region "$r" --name "$d" >/dev/null 2>&1; then
    aws ssm create-document --region "$r" --name "$d" --document-type Command --document-format JSON --content "file://$f" --tags "Key=opsx:instance,Value=$TAG" >/dev/null && echo "  created $d ($r)"
  elif same "$r" "$d" "$f"; then echo "  $d ($r) is already right"
  elif mine "$r" "$d"; then
    V=$(aws ssm update-document --region "$r" --name "$d" --document-format JSON --content "file://$f" --document-version '$LATEST' --query DocumentDescription.DocumentVersion --output text)
    aws ssm update-document-default-version --region "$r" --name "$d" --document-version "$V" >/dev/null && echo "  updated $d ($r)"
  else die "$d in $r exists with other content and OpsX didn't create it. Compare it with --review, then delete or rename it."; fi
done; done

aws cloudformation deploy --region "$HOME_REGION" --stack-name "$STACK" --template-file "$D/opsx-iam.json" --capabilities CAPABILITY_NAMED_IAM --no-fail-on-empty-changeset --parameter-overrides "Principal=$PRINCIPAL" --tags "opsx:instance=$TAG"
P_ACCOUNT=$(echo "$PRINCIPAL" | cut -d: -f5)
ROLES="arn:aws:iam::$ACCOUNT:role/OpsX-*-$TAG"
if [ "$P_ACCOUNT" = "$ACCOUNT" ]; then
  aws iam put-role-policy --role-name "\${PRINCIPAL##*/}" --policy-name "OpsXAssume-$TAG" --policy-document "{\\"Version\\":\\"2012-10-17\\",\\"Statement\\":[{\\"Effect\\":\\"Allow\\",\\"Action\\":\\"sts:AssumeRole\\",\\"Resource\\":\\"$ROLES\\"}]}"
else
  echo; echo "One more step in account $P_ACCOUNT, where OpsX runs: allow its role \${PRINCIPAL##*/} the action sts:AssumeRole on $ROLES"
fi
${p.servers.length ? `
echo; echo "Servers OpsX may install its agents on (tag ${ENROLL_TAG.key}=${ENROLL_TAG.value}). SSM sees these:"
[ "$YES" = 0 ] || echo "  --yes never allows servers. Run the script again without it, or set the tag yourself."
[ "$YES" = 1 ] || for r in $REGIONS; do
  aws ssm describe-instance-information --region "$r" --filters "Key=PlatformTypes,Values=Linux" --query "InstanceInformationList[?PingStatus=='Online'].InstanceId" --output text | tr '\\t' '\\n' | while read -r i; do
    [[ "$i" =~ ^i- ]] || continue
    N=$(aws ec2 describe-tags --region "$r" --filters "Name=resource-id,Values=$i" "Name=key,Values=Name" --query 'Tags[0].Value' --output text)
    if ask "  Allow $i ($N, $r)?"; then aws ec2 create-tags --region "$r" --resources "$i" --tags "Key=${ENROLL_TAG.key},Value=${ENROLL_TAG.value}" && echo "    allowed"; fi
  done
done` : ""}
echo; echo "Done. Go back to OpsX: it notices by itself within a minute."
`;
}
