import { describe, expect, it } from "vitest";
import { addressProblem, headerProblem, pathProblem } from "./http-api";
import { buildRequest, validateManifest, type Manifest } from "./integrations";

const good: Manifest = {
  key: "acme-fw",
  name: "Acme Firewall",
  version: "1.0.0",
  auth: "header",
  authHeader: "X-API-Key",
  basePath: "/api/v2",
  operations: [
    {
      key: "status",
      title: "System status",
      method: "GET",
      path: "/system/status",
      output: "results",
    },
    {
      key: "policy",
      title: "One policy",
      method: "GET",
      path: "/policy/{id}",
      params: [
        {
          name: "id",
          in: "path",
          type: "number",
          required: true,
          min: 1,
          max: 100000,
        },
        {
          name: "vdom",
          in: "query",
          type: "string",
          pattern: "[a-z0-9_]{1,20}",
        },
      ],
    },
    {
      key: "search",
      title: "Search logs",
      method: "POST",
      readOnly: true,
      path: "/logs/search",
      params: [
        { name: "q", in: "body", type: "string", required: true },
        { name: "rows", in: "body", type: "number", max: 500 },
      ],
      body: { query: "{{q}}", limit: "{{rows}}", sort: "time" },
    },
  ],
};

describe("integration packages", () => {
  it("accepts a package of reads", () => {
    expect(validateManifest(good)).toHaveProperty("manifest");
  });
  it("refuses operations that may change the system, and names every problem", () => {
    const r = validateManifest({
      ...good,
      key: "Bad Key",
      operations: [
        {
          key: "del",
          title: "Delete",
          method: "DELETE",
          path: "/policy/{id}",
          params: [{ name: "id", in: "path", type: "number" }],
        },
        { key: "x", title: "X", method: "GET", path: "/a/{missing}" },
        { key: "w", title: "W", method: "PUT", readOnly: true, path: "/a" },
        { key: "y", title: "Y", method: "GET", path: "https://evil.example/x" },
        { key: "z", title: "Z", method: "GET", path: "/a", output: "items[" },
      ],
    });
    const p = "problems" in r ? r.problems.join("\n") : "";
    expect(p).toMatch(/key: lowercase/);
    expect(p).toMatch(
      /DELETE may change the system\. External change operations are switched off \(ADR-0009\)/,
    );
    expect(p).toMatch(/\{missing\} in the path needs a path parameter/);
    expect(p).toMatch(/\(w\): PUT may change the system/);
    expect(p).toMatch(
      /operations\[3\] \(y\): path: The path must start with \//,
    );
    expect(p).toMatch(/output: .*at character/);
  });
  it("builds requests from typed values and refuses bad ones", () => {
    const [, policy, search] = good.operations as [
      unknown,
      Manifest["operations"][number],
      Manifest["operations"][number],
    ];
    expect(buildRequest(policy, { id: "42", vdom: "root" })).toEqual({
      path: "/policy/42",
      query: { vdom: "root" },
      body: undefined,
    });
    expect(buildRequest(policy, { id: 0 })).toEqual({
      problem: "id must be at least 1.",
    });
    expect(buildRequest(policy, { id: 5, vdom: "root;drop" })).toMatchObject({
      problem: expect.stringMatching(/doesn't match/),
    });
    expect(buildRequest(search, { q: "action=deny", rows: "50" })).toEqual({
      path: "/logs/search",
      query: {},
      body: { query: "action=deny", limit: 50, sort: "time" },
    });
    expect(buildRequest(search, {})).toEqual({ problem: "q is required." });
  });
  it("keeps path values to one plain segment", () => {
    const op = {
      key: "o",
      title: "O",
      method: "GET" as const,
      path: "/u/{name}",
      params: [{ name: "name", in: "path" as const, type: "string" as const }],
    };
    expect(buildRequest(op, { name: "../admin" })).toMatchObject({
      problem: expect.stringMatching(/one plain path segment/),
    });
    expect(buildRequest(op, { name: "web01" })).toMatchObject({
      path: "/u/web01",
    });
  });
});

describe("HTTP guards", () => {
  it("never calls metadata, loopback or (without permission) private addresses", () => {
    expect(addressProblem("169.254.169.254", true)).toMatch(/cloud metadata/);
    expect(addressProblem("127.0.0.1", true)).toMatch(/loopback/);
    expect(addressProblem("::ffff:127.0.0.1", true)).toMatch(/loopback/);
    expect(addressProblem("fd00:ec2::254", true)).toMatch(/metadata/);
    expect(addressProblem("10.1.2.3", false)).toMatch(/private address/);
    expect(addressProblem("10.1.2.3", true)).toBeNull();
    expect(addressProblem("172.20.0.5", false)).toMatch(/private/);
    expect(addressProblem("8.8.8.8", false)).toBeNull();
  });
  it("accepts paths only, and no credential headers from workflows", () => {
    expect(pathProblem("/api/x?y=1")).toBeNull();
    expect(pathProblem("/redirect?url=http://169.254.169.254/")).toBeNull(); // a value; the host can't change
    expect(pathProblem("/x://y")).toMatch(/not a URL/);
    expect(pathProblem("//evil.example/x")).toMatch(/not a URL/);
    expect(pathProblem("/a/../b")).toMatch(/\.\./);
    expect(pathProblem("/a/%2e%2e/b")).toMatch(/\.\./);
    expect(pathProblem("/a b")).toMatch(/spaces/);
    expect(headerProblem("Authorization", "x")).toMatch(/set by OpsX/);
    expect(headerProblem("X-Trace", "a\r\nInjected: 1")).toMatch(
      /invalid value/,
    );
    expect(headerProblem("Accept", "application/json")).toBeNull();
  });
});
