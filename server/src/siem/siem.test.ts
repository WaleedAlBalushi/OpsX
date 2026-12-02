import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { SIEM_CAPABILITIES, siemKinds, SIEMS, splunkEnterprise, type SiemFacts } from "./adapters";

const ok = (name: string, state: "ok" | "warn" | "fail" | "skip" = "ok", detail = "fine") => ({ name, state, detail });
const facts = (f: Partial<SiemFacts> = {}): SiemFacts => ({ host: "10.0.0.5", status: "ok", checks: [ok("Login"), ok("Permission"), ok("Test query")], channels: [], ...f });

describe("SIEM adapters", () => {
  it("claims nothing for a SIEM that isn't built, and watches only built ones", () => {
    for (const s of SIEMS.filter((x) => !x.available)) {
      expect(s.kind).toBeNull();
      for (const c of SIEM_CAPABILITIES) expect(s.capabilities(facts())[c].state).toBe("not_supported");
    }
    expect(siemKinds()).toEqual(["splunk"]);
  });
  it("says unknown, not ready, before the Doctor ran", () => {
    const c = splunkEnterprise.capabilities(facts({ checks: null, status: "not_tested" }));
    expect([c.search.state, c.ingestion.state, c.health.state]).toEqual(["unknown", "unknown", "unknown"]);
    expect(splunkEnterprise.capabilities(facts({ checks: [ok("Test query", "skip")] })).search.state).toBe("unknown");
  });
  it("shows a refused permission as denied, with the reason", () => {
    const c = splunkEnterprise.capabilities(facts({ checks: [ok("Permission", "warn", "The role has no list_health."), ok("Test query", "fail", "No search.")] }));
    expect(c.health).toEqual({ state: "denied", detail: "The role has no list_health." });
    expect(c.search.state).toBe("denied");
  });
  it("needs a server channel for configuration and control, and never offers them on Splunk Cloud", () => {
    expect(splunkEnterprise.capabilities(facts()).service_control.state).toBe("not_set_up");
    expect(splunkEnterprise.capabilities(facts({ channels: [{ capability: "splunk_control", enabled: true }] })).service_control.state).toBe("ready");
    expect(splunkEnterprise.capabilities(facts({ channels: [{ capability: "splunk_control", enabled: false }] })).service_control.state).toBe("not_set_up");
    const cloud = splunkEnterprise.capabilities(facts({ host: "acme.splunkcloud.com" }));
    expect([cloud.configuration.state, cloud.service_control.state, cloud.infrastructure.state]).toEqual(["not_supported", "not_supported", "not_supported"]);
  });
});

// The platform asks the adapters which connections are SIEMs. This number may only go down; new code uses siemKinds().
describe("ratchet: Splunk written into shared code", () => {
  it("doesn't grow", () => {
    const own = /^(splunk-config|search-studio|connectors|siem)\/|^operations\/(splunk-control|override)|^workflows\/nodes\/splunk|^onboarding\/linux-ssm/;
    const root = resolve(__dirname, "..");
    const files = (d: string): string[] => readdirSync(join(root, d)).flatMap((f) => (statSync(join(root, d, f)).isDirectory() ? files(join(d, f)) : [join(d, f)]));
    const n = files(".").filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts") && !own.test(f))
      .reduce((m, f) => m + readFileSync(join(root, f), "utf8").split("\n").filter((l) => /kind = 'splunk'|kind === "splunk"/.test(l)).length, 0);
    expect(n).toBeLessThanOrEqual(26);
  });
});
