import { describe, expect, it } from "vitest";
import { formatSituation, slackUrl } from "./notify";

describe("slack notifications", () => {
  it("accepts only https Slack webhook URLs", () => {
    expect(slackUrl("https://hooks.slack.com/services/T0/B0/x")?.pathname).toBe(
      "/services/T0/B0/x",
    );
    for (const bad of [
      "http://hooks.slack.com/services/x",
      "https://evil.example/services/x",
      "not a url",
    ])
      expect(slackUrl(bad)).toBeNull();
  });
  it("one message per situation: root cause, effects, impact, ruled out, change", () => {
    expect(
      formatSituation("opened", {
        title: "Forwarder uf-01 lost · 2 related alarms",
        condition: "broken",
        who: "Aster Finance",
        members: 3,
        analysis: {
          summary:
            "Probable root cause: Forwarder connected · uf-01 (forwarder), first seen 09:41 UTC.",
          chain: [
            { title: "Forwarder connected · uf-01" },
            { title: "Host keeps sending · h1" },
            { title: "Host keeps sending · h2" },
          ] as never,
          impact: ["2 sources blind for 37 min (alarm since 09:51 UTC)."],
          ruledOut: [{ name: "Splunk health", detail: "" }],
          changes: [{ title: "CR-0042 Firewall upgrade", when: "", note: "" }],
        },
      }),
    ).toBe(
      [
        ":red_circle: Broken — Aster Finance · Forwarder uf-01 lost · 2 related alarms",
        "Probable root cause: Forwarder connected · uf-01 (forwarder), first seen 09:41 UTC.",
        "Effects: Host keeps sending · h1 · Host keeps sending · h2",
        "Impact: 2 sources blind for 37 min (alarm since 09:51 UTC).",
        "Not observed: Splunk health",
        "Change at the time: CR-0042 Firewall upgrade",
      ].join("\n"),
    );
    expect(
      formatSituation("worse", {
        title: "t",
        condition: "broken",
        who: "Aster",
        members: 1,
        analysis: {},
      }),
    ).toBe(":red_circle: Worse: Broken — Aster · t");
    expect(
      formatSituation("resolved", {
        title: "t",
        condition: "broken",
        who: "Aster",
        members: 3,
        analysis: {},
      }),
    ).toBe(
      ":large_green_circle: Resolved — Aster · t (all 3 alarms recovered, verified)",
    );
  });
});
