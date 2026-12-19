// Phase 5 AWS rebuild, stage C3 (PHASE5_AWS_REVIEW.md §5.6): what a security indicator means in plain words, how sure
// OpsX is, what to do, and which approved action (if any) can do it. Pure; OpsX never changes anything here.
//
// Classes (owner brief §6):
// - configuration: AWS settings say so (a fact about configuration, read from AWS).
// - exposure_path: settings allow traffic along a path OpsX followed (rule + address + route); never tested.
// - verified: OpsX tested it. OpsX doesn't test reachability, so nothing is in this class today.
// - unknown: the input wasn't read (set by the page from coverage, not here).

export type FindingClass = "configuration" | "exposure_path" | "verified" | "unknown";

export interface Guide {
  class: FindingClass;
  plain: string; // what is wrong, in plain words
  why: string; // why it matters
  response: string; // what to do
  action: null | { kind: "security_group_rules"; label: string };
}

const SSH_RDP = /\b(22|3389)\b|all traffic/i;

export function guideFor(i: { id: string; title: string; severity: string }): Guide {
  const kind = i.id.split(":")[0];
  switch (kind) {
    case "sg-open":
      return {
        class: "configuration",
        plain: SSH_RDP.test(i.title)
          ? "A firewall rule lets anyone on the internet try to connect for remote login."
          : "A firewall rule lets anyone on the internet connect to these ports.",
        why: SSH_RDP.test(i.title)
          ? "Remote-login ports open to the world are scanned constantly; a weak or leaked key is enough to get in."
          : "Anything listening on these ports can be reached from anywhere.",
        response: "Limit the rule's source to the addresses that need it (an office or VPN range), or remove it if unused. Check first that nothing depends on it (lab access often does).",
        action: { kind: "security_group_rules", label: "Preview a narrower rule" },
      };
    case "reachable":
      return {
        class: "exposure_path",
        plain: "The instance has a public address, a route to the internet and a rule that lets the internet in.",
        why: "Every piece needed to reach it from the internet is configured. OpsX didn't test a connection.",
        response: "Narrow or remove the open rule on its security group; if it doesn't need a public address, remove that.",
        action: { kind: "security_group_rules", label: "Preview a narrower rule" },
      };
    case "rds-public":
      return { class: "configuration", plain: "The database accepts connections from outside the VPC.", why: "Databases should be reachable only from the applications that use them.", response: "Turn off public accessibility and limit its security group to the application's sources.", action: null };
    case "s3-public":
      return { class: "configuration", plain: "The bucket's policy makes its content public.", why: "Anyone can read (or list) what is in it.", response: "Remove the public statement unless the bucket is meant to serve public files.", action: null };
    case "s3-block":
      return { class: "configuration", plain: "The bucket doesn't block public access.", why: "A later policy or ACL change could make it public by mistake.", response: "Turn on Block Public Access unless it must be public.", action: null };
    case "s3-enc":
    case "ebs-enc":
    case "rds-enc":
      return { class: "configuration", plain: "Data at rest isn't encrypted.", why: "A copied snapshot or disk is readable without a key.", response: "Encrypt new resources by default; existing ones need a copy to an encrypted target.", action: null };
    case "root-mfa":
      return { class: "configuration", plain: "The account's root user can sign in without a second factor.", why: "Root can do anything in the account, including closing it.", response: "Add MFA to the root user (account owner, in the AWS console).", action: null };
    case "root-keys":
      return { class: "configuration", plain: "The root user has access keys.", why: "A leaked root key gives full control of the account.", response: "Delete the root access keys; use IAM roles instead.", action: null };
    case "user-mfa":
      return { class: "configuration", plain: "A person can sign in to the console without MFA.", why: "A stolen password is enough to sign in.", response: "Require MFA for the user.", action: null };
    case "key-age":
    case "key-idle":
      return { class: "configuration", plain: "An access key is old or unused.", why: "Old and forgotten keys are the ones that leak unnoticed.", response: "Rotate it, or delete it if unused.", action: null };
    case "admin":
      return { class: "configuration", plain: "Full administrator rights are attached.", why: "Anyone using this identity can change everything.", response: "Check it is intended; prefer narrower policies.", action: null };
    case "trust-any":
      return { class: "configuration", plain: "Any AWS principal may assume this role.", why: "Someone outside the account could act with its rights.", response: "Limit the trust policy to the accounts or services that need it.", action: null };
    case "no-trail":
      return { class: "configuration", plain: "No trail records API activity in every Region.", why: "Changes in other Regions leave no audit record.", response: "Create a multi-Region CloudTrail trail.", action: null };
    case "pw-policy":
      return { class: "configuration", plain: "The account has no password policy.", why: "People can set weak passwords.", response: "Set an account password policy.", action: null };
    case "kms-rot":
      return { class: "configuration", plain: "A customer key doesn't rotate automatically.", why: "Rotation limits how much data one key protects over time.", response: "Turn on automatic rotation if your policy asks for it.", action: null };
    default:
      return { class: "configuration", plain: i.title, why: "", response: "", action: null };
  }
}
