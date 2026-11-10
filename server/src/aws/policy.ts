import { BASE_ACTIONS, COLLECTORS } from "./collectors";

// Least-privilege, read-only IAM policy generated from the collectors that are switched on (plan §5). Only the actions
// OpsX calls; no wildcards; no data reads. Regional reads are limited to the Regions in scope with
// aws:RequestedRegion; global reads (S3 bucket listing, Resource Explorer index lookup, enabled Regions) can't be.

export interface PolicyLine {
  action: string;
  scope: "regional" | "global";
  usedBy: string[];
}

export function policyLines(collectorsOff: string[]): PolicyLine[] {
  const map = new Map<string, PolicyLine>();
  const add = (action: string, scope: "regional" | "global", by: string) => {
    const l = map.get(action) ?? { action, scope, usedBy: [] };
    if (!l.usedBy.includes(by)) l.usedBy.push(by);
    map.set(action, l);
  };
  for (const [a, by] of BASE_ACTIONS.regional)
    if (!(a.startsWith("cloudtrail:") && collectorsOff.includes("cloudtrail.events"))) add(a, "regional", by);
  for (const [a, by] of BASE_ACTIONS.global) add(a, "global", by);
  for (const c of COLLECTORS)
    if (!collectorsOff.includes(c.id))
      for (const a of c.actions) add(a, c.scope, c.title);
  return [...map.values()].sort((x, y) => x.action.localeCompare(y.action));
}

export function policyDocument(
  collectorsOff: string[],
  regions: string[] | null,
) {
  const lines = policyLines(collectorsOff);
  const regional = lines
    .filter((l) => l.scope === "regional")
    .map((l) => l.action);
  const global = lines.filter((l) => l.scope === "global").map((l) => l.action);
  return {
    Version: "2012-10-17",
    Statement: [
      {
        Sid: "OpsXReadOnlyRegional",
        Effect: "Allow",
        Action: regional,
        Resource: "*",
        ...(regions?.length
          ? { Condition: { StringEquals: { "aws:RequestedRegion": regions } } }
          : {}),
      },
      ...(global.length
        ? [
            {
              Sid: "OpsXReadOnlyGlobal",
              Effect: "Allow",
              Action: global,
              Resource: "*",
            },
          ]
        : []),
    ],
  };
}

// Actions that read data or secrets. A collector must never declare one (checked by tests).
export const FORBIDDEN = [
  /^s3:GetObject/,
  /^dynamodb:(GetItem|Query|Scan|BatchGetItem)/,
  /^secretsmanager:GetSecretValue/,
  /^ssm:GetParameter/,
  /^kms:Decrypt/,
  /^logs:(GetLogEvents|FilterLogEvents|StartQuery)/,
  /:\*$/,
  /\*/,
];
