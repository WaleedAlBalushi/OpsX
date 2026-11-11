import {
  CloudWatchClient,
  DescribeAlarmsCommand,
  type MetricAlarm,
} from "@aws-sdk/client-cloudwatch";
import {
  iso,
  paged,
  type AwsCollector,
  type LinkRow,
  type ResourceRow,
} from "./types";

// CloudWatch metric alarms: the owner's own definitions of "unhealthy" for each resource, and their current state as
// AWS evaluates it. Read-only (cloudwatch:DescribeAlarms). The alarm's dimensions say which resource it watches.
const DIMENSION_TYPE: Record<string, string> = {
  InstanceId: "ec2_instance",
  VolumeId: "ebs_volume",
  DBInstanceIdentifier: "rds_instance",
  DBClusterIdentifier: "rds_cluster",
  FunctionName: "lambda_function",
  AutoScalingGroupName: "autoscaling_group",
  NatGatewayId: "nat_gateway",
  BucketName: "s3_bucket",
};

export function alarmRow(
  a: MetricAlarm,
): { row: ResourceRow; links: LinkRow[] } | null {
  if (!a.AlarmName) return null;
  const dims = (a.Dimensions ?? []).map((d) => ({
    name: d.Name ?? "",
    value: d.Value ?? "",
  }));
  const links: LinkRow[] = [];
  for (const d of dims) {
    const type = DIMENSION_TYPE[d.name];
    // An ELB dimension is "app/name/id"; the load balancer row is keyed by that same suffix.
    const lb = d.name === "LoadBalancer" ? "load_balancer" : null;
    const tg = d.name === "TargetGroup" ? "target_group" : null;
    const to = type ?? lb ?? tg;
    if (to && d.value)
      links.push({
        fromType: "cloudwatch_alarm",
        fromId: a.AlarmName,
        relation: "monitors",
        toType: to,
        toId: tg ? d.value.replace(/^targetgroup\//, "") : d.value,
        evidence: {
          call: "cloudwatch:DescribeAlarms",
          field: "MetricAlarms[].Dimensions[]",
          detail: `${d.name}=${d.value}`,
        },
      });
  }
  return {
    row: {
      type: "cloudwatch_alarm",
      id: a.AlarmName,
      arn: a.AlarmArn ?? null,
      name: a.AlarmName,
      state: a.StateValue ?? null,
      tags: {},
      config: {
        description: a.AlarmDescription?.slice(0, 300) ?? null,
        namespace: a.Namespace ?? null,
        metric: a.MetricName ?? (a.Metrics?.length ? "metric math" : null),
        statistic: a.Statistic ?? a.ExtendedStatistic ?? null,
        dimensions: dims,
        period: a.Period ?? null,
        evaluationPeriods: a.EvaluationPeriods ?? null,
        datapointsToAlarm: a.DatapointsToAlarm ?? null,
        threshold: a.Threshold ?? null,
        comparison: a.ComparisonOperator ?? null,
        treatMissing: a.TreatMissingData ?? null,
        actionsEnabled: a.ActionsEnabled ?? null,
        // Action targets are ARNs (SNS topics, Auto Scaling policies): counted, not stored.
        alarmActions: (a.AlarmActions ?? []).length,
        updated: iso(a.AlarmConfigurationUpdatedTimestamp),
      },
      // State changes on every evaluation: status, never a configuration change.
      status: {
        reason: a.StateReason?.slice(0, 400) ?? null,
        since: iso(a.StateUpdatedTimestamp),
      },
    },
    links,
  };
}

export const alarms: AwsCollector = {
  id: "cloudwatch.alarms",
  title: "CloudWatch alarms",
  service: "cloudwatch",
  category: "monitoring",
  types: ["cloudwatch_alarm"],
  scope: "regional",
  actions: ["cloudwatch:DescribeAlarms"],
  intervalMin: 5,
  probe: (c) =>
    c
      .client(CloudWatchClient)
      .send(new DescribeAlarmsCommand({ MaxRecords: 1 })),
  async collect(c) {
    const cw = c.client(CloudWatchClient);
    const r = await paged(async (t) => {
      const o = await cw.send(
        new DescribeAlarmsCommand({
          MaxRecords: 100,
          NextToken: t,
          AlarmTypes: ["MetricAlarm"],
        }),
      );
      return { items: o.MetricAlarms ?? [], next: o.NextToken };
    });
    const rows: ResourceRow[] = [];
    const links: LinkRow[] = [];
    for (const a of r.items) {
      const x = alarmRow(a);
      if (!x) continue;
      rows.push(x.row);
      links.push(...x.links);
    }
    return { rows, links, complete: r.complete };
  },
};
