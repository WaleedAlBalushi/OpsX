// Run with: npm test (the server's vitest with globals). No vitest import: the production build type-checks this file.
declare const describe: (name: string, fn: () => void) => void;
declare const it: (name: string, fn: () => void) => void;
declare const expect: (v: unknown) => { toBe: (w: unknown) => void; toEqual: (w: unknown) => void; toContain: (w: unknown) => void };
import { configHints, hintLink } from "./config-hints";

describe("where to look in the configuration for a problem", () => {
  it("telemetry stopped: inputs, the index, splunkd.log", () => {
    const h = configHints("telemetry_index", "firewall");
    expect(h.map((x) => x.effective?.conf ?? x.file)).toEqual(["inputs", "indexes", "var/log/splunk/splunkd.log"]);
    expect(h[1].effective?.stanza).toBe("firewall");
  });
  it("a sourcetype or log type: its props stanza", () => {
    expect(configHints("telemetry_sourcetype", "firewall/pan:traffic")[0].effective).toEqual({ conf: "props", stanza: "pan:traffic" });
    expect(configHints("telemetry_logtype", "firewall/fw01|pan:threat")[0].effective).toEqual({ conf: "props", stanza: "pan:threat" });
  });
  it("scheduled search: its stanza in its app, limits, quotas, scheduler.log", () => {
    const h = configHints("scheduled_search", "search/Failed logins");
    expect(h[0].effective).toEqual({ conf: "savedsearches", stanza: "Failed logins", app: "search" });
    expect(h.map((x) => x.effective?.conf ?? x.file)).toEqual(["savedsearches", "limits", "authorize", "var/log/splunk/scheduler.log"]);
  });
  it("forwarder, quality, volume, retention and Splunk health each have their places", () => {
    expect(configHints("telemetry_forwarder", "fw-host")[0].effective?.conf).toBe("inputs");
    expect(configHints("telemetry_quality", "web")[0].effective?.conf).toBe("props");
    expect(configHints("telemetry_volume", "web")[1].effective?.conf).toBe("transforms");
    expect(configHints("index_retention", "web")).toEqual([{ label: "Index web", why: "frozenTimePeriodInSecs, maxTotalDataSizeMB and the paths that decide retention.", effective: { conf: "indexes", stanza: "web" } }]);
    expect(configHints(null, null)[0].effective?.conf).toBe("server");
  });
  it("links open the Effective view (running btool) or the file", () => {
    expect(hintLink("abc", configHints("scheduled_search", "search/Failed logins")[0])).toBe("/splunk/config/effective?splunk=abc&conf=savedsearches&stanza=Failed+logins&app=search&run=1");
    expect(hintLink("abc", { label: "x", why: "y", file: "var/log/splunk/scheduler.log" })).toBe("/splunk/config?splunk=abc&path=var%2Flog%2Fsplunk%2Fscheduler.log");
    expect(hintLink("abc", { label: "x", why: "y", file: "f" }, "s1")).toBe("/splunk/config?splunk=abc&situation=s1&path=f");
  });
});
