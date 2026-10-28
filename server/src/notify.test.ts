import { describe, expect, it } from "vitest";
import { formatIssue, slackUrl } from "./notify";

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
  it("says what, who, why and what OpsX found", () => {
    expect(
      formatIssue("opened", {
        title: "Host keeps sending · opsx_aster/PCERF-L",
        condition: "broken",
        explanation: "No new events for 40 min.",
        who: "Aster Finance",
        conclusion: "Only host PCERF-L stopped.",
      }),
    ).toBe(
      ":red_circle: Broken — Aster Finance · Host keeps sending · opsx_aster/PCERF-L\nWhy: No new events for 40 min.\nOpsX investigated: Only host PCERF-L stopped.",
    );
    expect(
      formatIssue("resolved", {
        title: "t",
        condition: "broken",
        explanation: "",
        who: "Aster",
      }),
    ).toBe(":large_green_circle: Resolved — Aster · t");
  });
});
