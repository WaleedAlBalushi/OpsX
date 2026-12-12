// Pure planning logic for cloning, disaster recovery readiness and portability.
// Nothing here acts: every executable step is an operation that goes through the catalog, policy and approval.

// ---------------------------------------------------------------- Clone plans

export interface CloneStep {
  n: number;
  kind: "operation" | "check" | "manual";
  title: string;
  action?: string;
  account?: "source" | "target";
  target?: { type: string; id: string | null; from_step?: number };
  input?: Record<string, unknown>;
  detail?: string;
  operation_id?: string | null;
}

export function clonePlan(o: {
  instances: Array<{ id: string; name: string | null; logical: string }>;
  sourceAccount: string;
  sourceRegion: string;
  targetAccount: string;
  targetRegion: string;
  stackName: string;
  manual: Array<{ resource: string; why: string }>;
}): CloneStep[] {
  const steps: CloneStep[] = [];
  const add = (s: Omit<CloneStep, "n">) =>
    steps.push({ ...s, n: steps.length + 1, operation_id: null });
  const crossRegion = o.sourceRegion !== o.targetRegion;
  const crossAccount = o.sourceAccount !== o.targetAccount;
  for (const i of o.instances) {
    const label = i.name ?? i.id;
    add({
      kind: "operation",
      title: `Create an image of ${label}`,
      action: "ec2.create_image",
      account: "source",
      target: { type: "ec2_instance", id: i.id },
      input: { name: `opsx-clone ${label}`.slice(0, 128), no_reboot: false },
      detail:
        "With a reboot, so the disks are consistent. The image includes every attached volume.",
    });
    let from = steps.length;
    if (crossRegion) {
      add({
        kind: "operation",
        title: `Copy the image of ${label} to ${o.targetRegion}`,
        action: "ami.copy_region",
        account: "source",
        target: { type: "ami", id: null, from_step: from },
        input: {
          region: o.targetRegion,
          name: `opsx-clone ${label}`.slice(0, 128),
        },
      });
      from = steps.length;
    }
    if (crossAccount)
      add({
        kind: "operation",
        title: `Share the image of ${label} with account ${o.targetAccount}`,
        action: "ami.share",
        account: "source",
        target: { type: "ami", id: null, from_step: from },
        input: { account_id: o.targetAccount },
        detail:
          "Encrypted images need a customer-managed KMS key shared with the target account.",
      });
    add({
      kind: "check",
      title: `Note the image ID for ${label}`,
      detail: `It becomes the template parameter Ami${i.logical}.`,
      target: { type: "ami", id: null, from_step: steps.length },
    });
  }
  add({
    kind: "operation",
    title: `Prepare the deployment in ${o.targetAccount} / ${o.targetRegion}`,
    action: "cfn.change_set",
    account: "target",
    target: { type: "cfn_stack", id: o.stackName },
    input: { purpose: "clone" },
    detail: "AWS lists what it would create. Nothing is created yet.",
  });
  add({
    kind: "operation",
    title: "Execute the deployment",
    action: "cfn.execute",
    account: "target",
    target: { type: "cfn_stack", id: o.stackName },
    input: { purpose: "clone" },
  });
  add({
    kind: "check",
    title: "Check the new instances are running with status checks passing",
    detail:
      "Resource 360° of each new instance (discovered after the deployment).",
  });
  add({
    kind: "check",
    title: "Check the applications",
    detail:
      "For Splunk: add the new server as a connection and run its Connection Doctor; search a known index.",
  });
  for (const m of o.manual)
    add({ kind: "manual", title: m.resource, detail: m.why });
  return steps;
}

// ---------------------------------------------------------------- Portability (read-only assessment)

export const PROVIDERS = ["aws_region", "azure", "gcp", "vmware"] as const;
export type Provider = (typeof PROVIDERS)[number];
export interface Portability {
  resource: string;
  type: string;
  method: "image" | "recreate" | "data" | "redeploy" | "rebuild";
  automation: "automated" | "partial" | "manual";
  how: string;
  notes: string[];
}

const NETWORK = new Set([
  "vpc",
  "subnet",
  "route_table",
  "internet_gateway",
  "security_group",
  "nat_gateway",
  "vpc_endpoint",
]);
const TOOL: Record<Exclude<Provider, "aws_region">, string> = {
  azure: "Azure Migrate (server replication)",
  gcp: "Google Cloud Migrate to Virtual Machines",
  vmware: "EC2 VM export (export-image to VMDK) and import into vSphere",
};
const NET_TOOL: Record<Exclude<Provider, "aws_region">, string> = {
  azure: "VNet, subnets, route tables and network security groups",
  gcp: "VPC network, subnets, routes and firewall rules",
  vmware: "port groups / NSX segments and firewall rules",
};

export function assess(
  rows: Array<{
    type: string;
    resource_id: string;
    name: string | null;
    config: Record<string, any>;
  }>,
  to: Provider,
): Portability[] {
  return rows.map((r): Portability => {
    const resource = r.name ?? r.resource_id;
    const p = (
      method: Portability["method"],
      automation: Portability["automation"],
      how: string,
      notes: string[] = [],
    ): Portability => ({
      resource,
      type: r.type,
      method,
      automation,
      how,
      notes,
    });
    if (r.type === "ec2_instance") {
      const notes: string[] = [];
      const platform = String(r.config.platform ?? "");
      if (/windows/i.test(platform))
        notes.push(
          "Windows licensing changes with the provider (bring-your-own or the provider's licence).",
        );
      if (/marketplace|red hat|sql server/i.test(platform))
        notes.push(
          "Licensed or Marketplace software may not be exportable or transferable.",
        );
      if (to === "aws_region")
        return p(
          "image",
          "automated",
          "Image → copy to the Region → deploy the template (OpsX operations).",
          notes,
        );
      notes.push(
        "Drivers and agents (ENA/NVMe, cloud-init, SSM agent) need changing for the destination hypervisor.",
      );
      if (to === "vmware")
        notes.push(
          "AWS VM export has restrictions (for example some licensed images can't be exported); MEDIUM confidence until checked for this image.",
        );
      return p(
        "image",
        "partial",
        `${TOOL[to]}; OpsX prepares the AWS side (image, consistency) and lists the dependencies.`,
        notes,
      );
    }
    if (r.type === "ebs_volume")
      return to === "aws_region"
        ? p(
            "data",
            "automated",
            "Snapshot → copy to the Region (OpsX operations).",
          )
        : p(
            "data",
            "partial",
            "Travels with the server image, or is copied at file level (rsync, robocopy) for data disks.",
            [
              "Application consistency: stop or quiesce the application before the final copy.",
            ],
          );
    if (NETWORK.has(r.type))
      return to === "aws_region"
        ? p(
            "recreate",
            r.type === "nat_gateway" || r.type === "vpc_endpoint"
              ? "manual"
              : "automated",
            "Infrastructure template (CloudFormation) deployed in the Region.",
          )
        : p(
            "recreate",
            "manual",
            `Redesign as ${NET_TOOL[to]}; the OpsX template is the source definition, not something the other provider runs.`,
            [
              "Address ranges, rules and routes must be translated; nothing is copied automatically.",
            ],
          );
    if (r.type.startsWith("rds"))
      return to === "aws_region"
        ? p(
            "data",
            "partial",
            "Database snapshot copy and restore in the Region (not an OpsX operation yet).",
          )
        : p(
            "data",
            "manual",
            "Database migration (native dump/restore or a migration service); the managed engine is replaced by the provider's.",
            ["Plan downtime or replication for the cut-over."],
          );
    if (r.type.startsWith("lambda"))
      return p(
        "rebuild",
        "manual",
        "Rewrite for the provider's functions service (triggers, permissions and SDK calls differ).",
      );
    if (r.type.startsWith("s3"))
      return to === "aws_region"
        ? p("data", "partial", "S3 replication or a copy job.")
        : p(
            "data",
            "partial",
            "Object copy with the provider's transfer service.",
            ["Bucket policies and encryption keys don't transfer."],
          );
    if (r.type.startsWith("ecs") || r.type.startsWith("eks"))
      return p(
        "redeploy",
        "partial",
        "Containers are portable: redeploy images with the destination's orchestrator; manifests and IAM bindings change.",
      );
    if (r.type.startsWith("iam"))
      return p(
        "rebuild",
        "manual",
        "Identities and permissions are rebuilt in the destination's model; nothing transfers.",
      );
    if (r.type.includes("load_balancer") || r.type === "elb")
      return p(
        "recreate",
        "manual",
        "Recreate listeners, health checks and certificates.",
      );
    return p(
      "rebuild",
      "manual",
      "Not assessed yet: treat as a manual rebuild.",
    );
  });
}
