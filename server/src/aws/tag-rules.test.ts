import { describe, expect, it } from "vitest";
import { awsIssues } from "./aws-checks";
import { configHistory, historyDiffs } from "./config-history";
import { orgAccounts } from "./collectors/org";
import { attribution, customerFor, resourceOwner, type TagRule } from "./tag-rules";

describe("attribution with OpsX evidence (D5)", () => {
  const link = (name: string, customer: string | null, customerId: string | null) => ({ connection: { name, customer, customerId } });
  it("keeps the account's customer when nothing OpsX knows disagrees", () => {
    const a = attribution({ customerId: "aster", how: "account", rules: [] }, "Aster", [link("Splunk 01", "Aster", "aster")]);
    expect(a).toMatchObject({ id: "aster", how: "account" });
  });
  it("leaves it unattributed when an OpsX connection on it belongs to another customer (R18)", () => {
    const a = attribution({ customerId: "aster", how: "account", rules: [] }, "Aster", [link("Splunk-02 – Cedar", "Cedar", "cedar")]);
    expect(a).toMatchObject({ id: null, how: "evidence_conflict" });
    expect(a.note).toMatch(/Cedar/);
  });
  it("a tag rule still wins over a connection", () => {
    const a = attribution({ customerId: "aster", how: "tag_rule", rules: [{ tag_key: "customer", tag_value: "aster" }] }, "Aster", [link("Splunk-02 – Cedar", "Cedar", "cedar")]);
    expect(a).toMatchObject({ id: "aster", how: "tag_rule" });
  });
});

describe("resource owner from evidence only (part 4)", () => {
  const none = { customerId: null, how: "shared", rules: [] };
  const server = (customerId: string | null, ownership: string | null = null) => ({ name: "srv-1", customerId, customer: customerId ? "Aster" : null, ownership });
  it("a shared account's untagged resource without a registered server is unassigned, never the linked customer", () => {
    expect(resourceOwner(none, null, [], null, "shared")).toMatchObject({ id: null, kind: "unassigned", how: "unassigned" });
    // The account is linked to Cedar but not dedicated: customerFor gets no owners, so nothing is guessed.
    expect(customerFor({ account_id: "acc-1", tags: {} }, [], []).customerId).toBeNull();
  });
  it("the OpsX server registered on the instance decides: a customer, shared or internal", () => {
    expect(resourceOwner(none, null, [], server("aster"), "shared")).toMatchObject({ id: "aster", kind: "customer", how: "server" });
    expect(resourceOwner(none, null, [], server(null, "internal"), "shared")).toMatchObject({ id: null, kind: "internal" });
    expect(resourceOwner(none, null, [], server(null), "shared")).toMatchObject({ id: null, kind: "shared" });
  });
  it("a tag rule wins over the registered server; a rule conflict stays unassigned", () => {
    expect(resourceOwner({ customerId: "cedar", how: "tag_rule", rules: [{ tag_key: "customer", tag_value: "cedar" }] }, "Cedar", [], server("aster"), "shared")).toMatchObject({ id: "cedar", kind: "customer" });
    expect(resourceOwner({ customerId: null, how: "conflict", rules: [] }, null, [], server("aster"), "shared")).toMatchObject({ id: null, kind: "unassigned" });
  });
  it("AWS problems use the same order: tag rule, then the registered server, never a shared account's customer", () => {
    const base = {
      now: new Date("2026-12-12T08:00:00Z"),
      accounts: [{ id: "acc-1", name: "Lab", customers: [] }], // shared account: no owner from aws_account_owners
      coverage: [],
      budgets: [],
      serverCustomers: { "i-a": "cu-aster" },
    };
    const inst = (id: string, tags: Record<string, string>) => ({ accountId: "acc-1", region: "eu-north-1", type: "ec2_instance", id, name: id, state: "running", config: {}, status: { instanceStatus: "impaired", systemStatus: "ok" }, statusAt: "2026-12-12T07:59:00Z", tags });
    const of = (rules: TagRule[], tags: Record<string, string>, id = "i-a") => awsIssues({ ...base, rules, resources: [inst(id, tags)] }).find((i) => i.key.includes(":status:"))?.customerId;
    expect(of([], {})).toBe("cu-aster");
    expect(of([rule("Customer", "cedar", "cu-cedar")], { Customer: "cedar" })).toBe("cu-cedar");
    expect(of([], {}, "i-unregistered") ?? null).toBeNull();
  });
  it("a dedicated account still attributes by account; an internal account makes it internal", () => {
    expect(resourceOwner({ customerId: "aster", how: "account", rules: [] }, "Aster", [], null, "dedicated")).toMatchObject({ id: "aster", kind: "customer" });
    expect(resourceOwner(none, null, [], null, "internal")).toMatchObject({ id: null, kind: "internal" });
  });
});

// Test data only.
const rule = (
  key: string,
  value: string,
  customer: string,
  account: string | null = null,
): TagRule => ({
  id: `${key}${value}`,
  account_id: account,
  tag_key: key,
  tag_value: value,
  customer_id: customer,
});

describe("customer tag rules", () => {
  const rules = [
    rule("Customer", "aster", "cu-aster"),
    rule("Customer", "cedar", "cu-cedar", "acc-2"),
    rule("Team", "soc", "cu-soc"),
  ];
  it("a matching tag decides the customer before the account's customer", () => {
    expect(
      customerFor({ account_id: "acc-1", tags: { Customer: "aster" } }, rules, [
        "cu-account",
      ]),
    ).toMatchObject({ customerId: "cu-aster", how: "tag_rule" });
    expect(
      customerFor({ account_id: "acc-1", tags: { Name: "x" } }, rules, [
        "cu-account",
      ]),
    ).toMatchObject({ customerId: "cu-account", how: "account" });
  });
  it("an account-scoped rule only applies in its account; values match exactly", () => {
    expect(
      customerFor(
        { account_id: "acc-1", tags: { Customer: "cedar" } },
        rules,
        [],
      ).how,
    ).toBe("shared");
    expect(
      customerFor(
        { account_id: "acc-2", tags: { Customer: "cedar" } },
        rules,
        [],
      ).customerId,
    ).toBe("cu-cedar");
    expect(
      customerFor(
        { account_id: "acc-1", tags: { Customer: "Aster" } },
        rules,
        [],
      ).how,
    ).toBe("shared");
  });
  it("two customers from two rules is a conflict, assigned to neither", () => {
    expect(
      customerFor(
        { account_id: "acc-1", tags: { Customer: "aster", Team: "soc" } },
        rules,
        ["cu-account"],
      ),
    ).toMatchObject({ customerId: null, how: "conflict" });
  });
  it("AWS issues take the instance's tag customer, also for an alarm on that instance", () => {
    const issues = awsIssues({
      now: new Date("2026-11-12T08:00:00Z"),
      accounts: [{ id: "acc-1", name: "Lab", customers: [] }],
      resources: [
        {
          accountId: "acc-1",
          region: "eu-north-1",
          type: "ec2_instance",
          id: "i-1",
          name: "a",
          state: "running",
          config: {},
          status: { instanceStatus: "impaired", systemStatus: "ok" },
          statusAt: "2026-11-12T07:59:00Z",
          tags: { Customer: "aster" },
        },
        {
          accountId: "acc-1",
          region: "eu-north-1",
          type: "cloudwatch_alarm",
          id: "cpu",
          name: "cpu",
          state: "ALARM",
          config: { dimensions: [{ name: "InstanceId", value: "i-1" }] },
          status: { since: "2026-11-12T07:00:00Z" },
          statusAt: null,
          tags: {},
        },
      ],
      coverage: [],
      budgets: [],
      rules,
    });
    const byKey = (k: string) => issues.find((i) => i.key.includes(k))!;
    expect(byKey(":status:").customerId).toBe("cu-aster");
    expect(byKey("cpu").customerId).toBe("cu-aster");
  });
});

describe("AWS Config history", () => {
  it("lists what changed between captured items, newest first", () => {
    const d = historyDiffs([
      {
        at: "2026-11-12",
        status: "OK",
        config: { instanceType: "t3.large", tags: [] },
        events: [],
      },
      {
        at: "2026-11-01",
        status: "OK",
        config: { instanceType: "t3.medium", tags: [] },
        events: [],
      },
    ]);
    expect(d[0]!.changed).toEqual(["instanceType"]);
    expect(d[1]!.changed).toEqual([]);
  });
  it("says Config isn't recording, without guessing; unsupported types make no call", async () => {
    const err = Object.assign(new Error("x"), {
      name: "NoAvailableConfigurationRecorderException",
    });
    const r = await configHistory(
      { mode: "default_chain" },
      "eu-north-1",
      "ec2_instance",
      "i-x1",
      { send: () => Promise.reject(err) },
    );
    expect(r).toMatchObject({ state: "not_enabled", items: [] });
    const u = await configHistory(
      { mode: "default_chain" },
      "eu-north-1",
      "iam_role",
      "r",
      { send: () => Promise.reject(new Error("must not call")) },
    );
    expect(u.state).toBe("not_supported");
  });
});

describe("AWS Organizations", () => {
  const ctx = (
    send: (c: { constructor: { name: string } }) => Promise<unknown>,
    account = "111111111111",
  ) =>
    ({
      region: "global",
      apiRegion: "eu-north-1",
      awsAccountId: account,
      client: () => ({ send, destroy() {} }),
    }) as never;
  it("lists member accounts without their e-mail; marks the management account", async () => {
    const r = await orgAccounts.collect(
      ctx(async (c) =>
        c.constructor.name === "DescribeOrganizationCommand"
          ? { Organization: { Id: "o-1", MasterAccountId: "111111111111" } }
          : {
              Accounts: [
                {
                  Id: "111111111111",
                  Name: "mgmt",
                  Email: "x@y",
                  Status: "ACTIVE",
                },
                {
                  Id: "222222222222",
                  Name: "prod",
                  Email: "p@y",
                  Status: "ACTIVE",
                },
              ],
            },
      ),
    );
    expect(r.rows.map((x) => [x.id, x.config.management])).toEqual([
      ["111111111111", true],
      ["222222222222", false],
    ]);
    expect(JSON.stringify(r.rows)).not.toContain("@");
  });
  it("a member account says Not enabled with the reason, not 'no permission'", async () => {
    const denied = Object.assign(new Error("denied"), {
      name: "AccessDeniedException",
    });
    await expect(
      orgAccounts.collect(
        ctx(
          async (c) =>
            c.constructor.name === "DescribeOrganizationCommand"
              ? { Organization: { Id: "o-1", MasterAccountId: "111111111111" } }
              : Promise.reject(denied),
          "333333333333",
        ),
      ),
    ).rejects.toMatchObject({ name: "NotEnabled" });
    const none = Object.assign(new Error("x"), {
      name: "AWSOrganizationsNotInUseException",
    });
    await expect(
      orgAccounts.collect(ctx(() => Promise.reject(none))),
    ).rejects.toMatchObject({ name: "NotEnabled" });
  });
});
