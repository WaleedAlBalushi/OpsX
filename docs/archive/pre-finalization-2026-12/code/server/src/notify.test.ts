import { describe, expect, it } from "vitest";
import { formatSituation } from "./notify";

describe("situation notifications (email)", () => {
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
        "Broken — Aster Finance · Forwarder uf-01 lost · 2 related alarms",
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
    ).toBe("Worse: Broken — Aster · t");
    expect(
      formatSituation("resolved", {
        title: "t",
        condition: "broken",
        who: "Aster",
        members: 3,
        analysis: {},
      }),
    ).toBe(
      "Resolved — Aster · t (all 3 alarms recovered, verified)",
    );
  });
});
