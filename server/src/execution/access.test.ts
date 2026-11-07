import { describe, expect, it } from "vitest";
import {
  execCapability,
  routesFor,
  selectorMatches,
  selectorProblem,
  type Binding,
  type ExecConnection,
  type ServerRow,
} from "./access";

const A = "11111111-1111-1111-1111-111111111111";
const B = "22222222-2222-2222-2222-222222222222";
const web: ServerRow = {
  id: "s1",
  name: "web01",
  address: "10.0.0.5",
  os: "linux",
  customer_id: A,
  environment: "production",
  tags: { role: "web" },
  aws_instance_id: null,
};
const ssmOnly: ServerRow = {
  ...web,
  id: "s2",
  name: "db01",
  address: null,
  aws_instance_id: "i-0123456789abcdef0",
};
const ssh: ExecConnection = {
  id: "k1",
  name: "Aster SSH",
  kind: "ssh",
  status: "ok",
  customer_id: A,
};
const ssm: ExecConnection = {
  id: "k2",
  name: "Lab SSM",
  kind: "aws_ssm",
  status: "ok",
  customer_id: null,
};
const bind = (x: Partial<Binding>): Binding => ({
  id: "b" + Math.random(),
  connection_id: "k1",
  server_id: null,
  selector: null,
  priority: 100,
  enabled: true,
  ...x,
});

describe("execution access", () => {
  it("never accepts a rule without a condition", () => {
    expect(selectorProblem({})).toMatch(/at least one condition/);
    expect(selectorMatches({}, web)).toBe(false);
    expect(selectorMatches({ tag: { key: "role", value: "web" } }, web)).toBe(
      true,
    );
    expect(
      selectorMatches({ environment: "PRODUCTION", os: "linux" }, web),
    ).toBe(true);
    expect(selectorMatches({ customerId: B }, web)).toBe(false);
  });
  it("prefers an explicit binding, then rules by priority", () => {
    const r = routesFor(
      web,
      [
        bind({ selector: { os: "linux" }, priority: 5, connection_id: "k2" }),
        bind({ server_id: "s1" }),
      ],
      [ssh, ssm],
    );
    expect(r.map((x) => x.connectionId)).toEqual(["k1", "k2"]);
    expect(r[0]!.explicit).toBe(true);
    // SSM can't reach a server without an EC2 instance link.
    expect(r[1]!.usable).toBe(false);
    expect(execCapability(r)).toMatchObject({
      available: true,
      why: expect.stringMatching(/Aster SSH \(SSH, set for this server\)/),
    });
  });
  it("says why a server can't be reached", () => {
    expect(execCapability(routesFor(web, [], [ssh])).why).toMatch(
      /No execution connection reaches this server/,
    );
    expect(
      execCapability(routesFor(ssmOnly, [bind({ server_id: "s2" })], [ssh]))
        .why,
    ).toMatch(/no address for SSH/);
    expect(
      execCapability(
        routesFor(web, [bind({ server_id: "s1", enabled: false })], [ssh]),
      ).why,
    ).toMatch(/switched off/);
    expect(
      execCapability(
        routesFor(
          web,
          [bind({ server_id: "s1" })],
          [{ ...ssh, status: "partial" }],
        ),
      ).why,
    ).toMatch(/hasn't fully passed \(partial\)/);
  });
  it("keeps a customer's connection inside that customer", () => {
    const other = { ...web, customer_id: B };
    expect(
      execCapability(
        routesFor(other, [bind({ selector: { os: "linux" } })], [ssh]),
      ).why,
    ).toMatch(/belongs to another customer/);
    expect(
      execCapability(
        routesFor(
          ssmOnly,
          [
            bind({
              selector: { tag: { key: "role", value: "web" } },
              connection_id: "k2",
            }),
          ],
          [ssm],
        ),
      ).available,
    ).toBe(true);
  });
});
