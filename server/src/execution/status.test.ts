import { describe, expect, it } from "vitest";
import { statusOf, type StatusRow } from "./status";

const NOW = new Date("2026-12-14T12:00:00Z");
const ago = (m: number) => new Date(NOW.getTime() - m * 60_000);
const row = (o: Partial<StatusRow> = {}): StatusRow => ({ instance: "i-1", aws_state: "running", aws_seen: ago(10), aws_gone: null, reach: "reachable", via: "SSH", detail: "OpsX signed in over SSH.", checked_at: ago(3), last_ok_at: ago(3), ...o });
const of = (o: Partial<StatusRow>) => { const s = statusOf(row(o), NOW); return [s.power, s.reach]; };

describe("a server's status", () => {
  it.each([
    ["running and answering", {}, ["running", "reachable"]],
    ["running but not answering is a connection problem, not a stopped server", { reach: "unreachable", last_ok_at: ago(60) }, ["running", "unreachable"]],
    ["stopped by AWS", { aws_state: "stopped", aws_seen: ago(2), reach: "unreachable" }, ["stopped", "unreachable"]],
    ["starting", { aws_state: "pending", reach: "unknown" }, ["starting", "unknown"]],
    ["stopping", { aws_state: "stopping", reach: "unreachable" }, ["stopping", "unreachable"]],
    ["not AWS and not answering: nobody knows", { instance: null, aws_state: null, aws_seen: null, reach: "unreachable" }, ["unknown", "unreachable"]],
    ["not AWS and answering: it runs", { instance: null, aws_state: null, aws_seen: null }, ["running", "reachable"]],
    ["an old AWS answer isn't today's", { aws_state: "stopped", aws_seen: ago(120), reach: "unreachable" }, ["unknown", "unreachable"]],
    ["an old check isn't today's", { checked_at: ago(30) }, ["running", "unknown"]],
    ["it answered after AWS said stopped: it runs", { aws_state: "stopped", aws_seen: ago(10), checked_at: ago(1) }, ["running", "reachable"]],
    ["stopped after it last answered", { aws_state: "stopped", aws_seen: ago(1), checked_at: ago(4) }, ["stopped", "unknown"]],
    ["gone from AWS", { aws_gone: ago(30), reach: "unreachable" }, ["terminated", "unreachable"]],
    ["nothing known", { instance: null, aws_state: null, aws_seen: null, reach: null, checked_at: null, last_ok_at: null }, ["unknown", "unknown"]],
  ] as Array<[string, Partial<StatusRow>, string[]]>)("%s", (_, o, want) => expect(of(o)).toEqual(want));

  it("says why, and when it last worked", () => {
    const s = statusOf(row({ instance: null, aws_state: null, aws_seen: null, reach: "unreachable", detail: "Timed out.", last_ok_at: ago(90) }), NOW);
    expect(s.power_why).toContain("doesn't guess");
    expect([s.reach_why, s.last_ok_at]).toEqual(["Timed out.", ago(90).toISOString()]);
  });
});
