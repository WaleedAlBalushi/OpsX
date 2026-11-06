import { useParams } from "react-router-dom";
import { api } from "../api";
import { Topbar } from "../kit";
import { ErrorNote, Loading, useLoad } from "../ui";
import { Heading, Metric, Panel } from "../console/ui";

// AWS Operations: what exists across authorized AWS accounts, how it connects, and what evidence exists about its health.
// No AWS connector exists yet, so this page shows only what each view will need. It never shows a sample number.
// Design: docs/AWS_OPERATIONS_DESIGN.md.

export const AWS_TABS = [
  { label: "Overview", to: "/aws" },
  { label: "Accounts & Regions", to: "/aws/accounts" },
  { label: "EC2 & Compute", to: "/aws/compute" },
  { label: "VPC & Networking", to: "/aws/network" },
  { label: "Storage & EBS", to: "/aws/storage" },
  { label: "Cloud Monitoring", to: "/aws/monitoring" },
  { label: "Change Timeline", to: "/aws/changes" },
];

interface Plan {
  title: string;
  question: string;
  shows: string[];
  evidence: string[];
  limits: string[];
}

const PLANS: Record<string, Plan> = {
  accounts: {
    title: "Accounts & Regions",
    question: "Which AWS accounts and Regions do we monitor, and who relates to them?",
    shows: [
      "Registered accounts and their monitored Regions",
      "Customers and environments related to each account, as many-to-many",
      "Region view: resources, alarms and Splunk environments",
    ],
    evidence: ["Each account registered in OpsX", "sts:GetCallerIdentity to prove the account", "ec2:DescribeRegions"],
    limits: ["One account isn't one customer", "Unhealthy instances in a Region aren't a Region outage"],
  },
  compute: {
    title: "EC2 & Compute",
    question: "Are the instances we depend on available?",
    shows: [
      "Name, ID, account, Region, zone and type",
      "Instance state and status checks",
      "VPC, subnet, attached volumes and networking",
      "CPU and network history, alarms and recent changes",
      "Link to Splunk Operations when an instance hosts Splunk",
    ],
    evidence: ["ec2:DescribeInstances", "ec2:DescribeInstanceStatus", "cloudwatch:GetMetricData"],
    limits: [
      "Memory and filesystem use need CloudWatch Agent data",
      "An EC2 status check says nothing about whether Splunk is healthy",
    ],
  },
  network: {
    title: "VPC & Networking",
    question: "How are these environments connected on the network?",
    shows: [
      "VPCs, subnets, route tables, gateways, security groups and network ACLs",
      "Network interfaces, VPN connections, peering and endpoints",
      "A network map that keeps configuration, measured activity and inferred connectivity apart",
    ],
    evidence: ["ec2:DescribeVpcs and related Describe calls", "VPN tunnel metrics, for AWS-managed VPNs", "VPC Flow Logs, if available and authorized"],
    limits: ["Configuration doesn't prove connectivity", "Read-only: not a network configuration tool"],
  },
  storage: {
    title: "Storage & EBS",
    question: "Are storage performance or capacity about to cause a problem?",
    shows: [
      "Volumes, attachments, size and type",
      "Performance metrics and alarms",
      "Links to the Splunk instance a volume serves",
      "Filesystem use, where agent data exists",
    ],
    evidence: ["ec2:DescribeVolumes", "cloudwatch:GetMetricData", "CloudWatch Agent metrics for filesystem use"],
    limits: ["EBS metrics don't show space used inside the filesystem"],
  },
  monitoring: {
    title: "Cloud Monitoring & Health",
    question: "Which resources have monitoring, and what is alarming?",
    shows: [
      "Existing CloudWatch alarms",
      "AWS Health events, where the account allows it",
      "Which resources have which metrics, and which are unavailable",
      "Evidence collection status per account and Region",
    ],
    evidence: ["cloudwatch:DescribeAlarms", "cloudwatch:ListMetrics", "health:DescribeEvents"],
    limits: ["The AWS Health API needs a qualifying AWS Support plan. Without one it shows Not available"],
  },
  changes: {
    title: "AWS Change Timeline",
    question: "What changed in AWS around the time a problem started?",
    shows: [
      "Instance, network, security group and EBS changes",
      "The same timeline beside Splunk failures in an investigation",
    ],
    evidence: ["cloudtrail:LookupEvents, 90 days of management events per Region"],
    limits: ["A change at the same time isn't proof of cause", "Older events need a trail or CloudTrail Lake"],
  },
};

const ROADMAP = [
  ["Design review", "This page and docs/AWS_OPERATIONS_DESIGN.md"],
  ["Lab account", "Read-only role in an authorized lab account, after approval"],
  ["Inventory", "Accounts, Regions, EC2, CloudWatch and EBS"],
  ["Networking", "VPC and network evidence, as access allows"],
  ["Assurance", "Issues, Topology, customer views and Reports"],
  ["Validation", "AWS unavailable, EC2 problems, and Splunk failure with and without AWS evidence"],
];

function PlanPanel({ plan }: { plan: Plan }) {
  const list = (head: string, items: string[]) => (
    <Panel title={head}>
      <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>
        {items.map((i) => (
          <li key={i}>{i}</li>
        ))}
      </ul>
    </Panel>
  );
  return (
    <div className="aws-grid">
      {list("Will show", plan.shows)}
      {list("Evidence it needs", plan.evidence)}
      {list("What it can't prove", plan.limits)}
    </div>
  );
}

function useAccounts() {
  return useLoad(() =>
    api.get<Array<{ id: string; kind: string; name: string }>>("/connections").then((all) => all.filter((k) => k.kind === "aws")),
  );
}

export function AwsPage() {
  const { tab } = useParams();
  const plan = tab ? PLANS[tab] : undefined;
  const { data, error } = useAccounts();
  const label = plan ? plan.title : "Overview";
  return (
    <>
      <Topbar crumbs={["AWS Operations", label]} tabs={AWS_TABS} />
      <Heading
        title={plan?.title ?? "AWS Operations"}
        sub={plan?.question ?? "What exists across our authorized AWS accounts, how it connects, and what evidence shows about its health. Read-only."}
      />
      <ErrorNote error={error} />
      {!data && !error && <Loading />}
      {data && (
        <>
          <Panel title="No AWS account connected" sub="This workspace is prepared. Real read-only collection starts after the access design is approved.">
            <p className="muted small" style={{ margin: 0 }}>
              OpsX shows no AWS numbers until it has read them from an authorized account. Splunk monitoring doesn't
              depend on this.
            </p>
          </Panel>
          {plan ? (
            <PlanPanel plan={plan} />
          ) : (
            <>
              <div className="cx-metrics">
                <Metric label="AWS accounts" value={data.length} />
                <Metric label="Monitored Regions" value="—" note="Not connected" />
                <Metric label="EC2 instances" value="—" note="Not connected" />
                <Metric label="CloudWatch alarms" value="—" note="Not connected" />
              </div>
              <Panel title="How it gets connected" flush>
                <table>
                  <thead>
                    <tr>
                      <th>Stage</th>
                      <th>What happens</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ROADMAP.map(([a, b]) => (
                      <tr key={a}>
                        <td>{a}</td>
                        <td>{b}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Panel>
            </>
          )}
        </>
      )}
    </>
  );
}

export function AwsCustomerNote() {
  return (
    <Panel title="No AWS evidence for this customer" sub="AWS accounts relate to customers once one is connected.">
      <p className="muted small" style={{ margin: 0 }}>
        Until then OpsX knows only the hosting a person records on the <a href="?tab=topology">Topology</a> tab, shown
        as Configured with unknown health.
      </p>
    </Panel>
  );
}
