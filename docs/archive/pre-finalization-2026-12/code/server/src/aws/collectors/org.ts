import {
  DescribeOrganizationCommand,
  ListAccountsCommand,
  OrganizationsClient,
} from "@aws-sdk/client-organizations";
import {
  iso,
  NotEnabled,
  paged,
  type AwsCollector,
  type ResourceRow,
} from "./types";

// AWS Organizations (plan §5, Stage D): member accounts OpsX could also monitor. Suggestions only — OpsX never
// registers an account by itself; an admin does, with its own read-only role. Read-only
// (organizations:DescribeOrganization, organizations:ListAccounts). Account e-mail addresses are never stored.
// Only the management account (or a delegated administrator) may list accounts; from a member account OpsX shows
// "Not enabled" with that reason, not "no permission".
const ORG_REGION = "us-east-1";

export const orgAccounts: AwsCollector = {
  id: "organizations.accounts",
  title: "AWS Organizations accounts",
  service: "organizations",
  category: "identity",
  types: ["org_account"],
  scope: "global",
  actions: ["organizations:DescribeOrganization", "organizations:ListAccounts"],
  intervalMin: 360,
  probe: (c) =>
    c
      .client(OrganizationsClient, ORG_REGION)
      .send(new DescribeOrganizationCommand({}))
      .catch(notInOrg),
  async collect(c) {
    const org = c.client(OrganizationsClient, ORG_REGION);
    const o = (
      await org.send(new DescribeOrganizationCommand({})).catch(notInOrg)
    ).Organization;
    const management = o?.MasterAccountId ?? null;
    let listed;
    try {
      listed = await paged(async (t) => {
        const r = await org.send(
          new ListAccountsCommand({ MaxResults: 20, NextToken: t }),
        );
        return { items: r.Accounts ?? [], next: r.NextToken };
      }, 20);
    } catch (e) {
      if (
        (e as Error)?.name === "AccessDeniedException" &&
        management &&
        c.awsAccountId &&
        management !== c.awsAccountId
      )
        throw new NotEnabled(
          `This account is a member of organization ${o?.Id ?? ""}. Only the management account (${management}) or a delegated administrator can list member accounts: register that account in OpsX to see suggestions.`,
        );
      throw e;
    }
    const rows: ResourceRow[] = listed.items
      .filter((a) => a.Id)
      .map((a) => ({
        type: "org_account",
        id: a.Id!,
        arn: a.Arn ?? null,
        name: a.Name ?? a.Id!,
        state: a.State ?? a.Status ?? null,
        tags: {},
        config: {
          organization: o?.Id ?? null,
          management: a.Id === management,
          joinedMethod: a.JoinedMethod ?? null,
          joined: iso(a.JoinedTimestamp),
        },
      }));
    return { rows, links: [], complete: listed.complete };
  },
};

function notInOrg(e: unknown): never {
  if ((e as Error)?.name === "AWSOrganizationsNotInUseException")
    throw new NotEnabled("This account isn't part of an AWS organization.");
  throw e;
}
