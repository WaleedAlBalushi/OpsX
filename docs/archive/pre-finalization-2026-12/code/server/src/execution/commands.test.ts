import { describe, expect, it } from "vitest";
import {
  commandLine,
  findRule,
  matchTokens,
  parsePattern,
  tokenize,
  type Rule,
} from "./commands";

const rules: Rule[] = [
  { id: "1", name: "Uptime", pattern: "uptime", os: "linux" },
  { id: "2", name: "Disk", pattern: "df -h", os: "linux" },
  {
    id: "3",
    name: "Journal",
    pattern: "journalctl -u <unit> -n <lines:1-500> --no-pager",
    os: "linux",
  },
  {
    id: "4",
    name: "Tail a log",
    pattern: "tail -n <lines:1-500> <file:/var/log/>",
    os: "linux",
  },
  { id: "5", name: "Service", pattern: "systemctl status <unit>", os: "linux" },
];

describe("allowed commands", () => {
  it("refuses everything a shell would interpret", () => {
    for (const c of [
      "uptime; rm -rf /",
      "df -h | grep x",
      "cat $(id)",
      "echo `id`",
      "ls > /tmp/x",
      "ls *",
      "a && b",
      'echo "x"',
      "echo 'x'",
      "x\ny",
      "echo ~",
      "cmd /c dir %PATH%",
    ])
      expect("problem" in tokenize(c)).toBe(true);
    expect(tokenize("  journalctl   -u nginx -n 50 --no-pager ")).toEqual({
      argv: ["journalctl", "-u", "nginx", "-n", "50", "--no-pager"],
    });
  });
  it("matches typed commands to approved rules", () => {
    expect(findRule("uptime", rules, "linux")).toMatchObject({
      ok: true,
      rule: { id: "1" },
    });
    expect(
      findRule("journalctl -u nginx.service -n 200 --no-pager", rules, "linux"),
    ).toMatchObject({
      ok: true,
      params: { unit: "nginx.service", lines: 200 },
    });
    expect(
      findRule("tail -n 100 /var/log/syslog", rules, "linux"),
    ).toMatchObject({ ok: true, rule: { id: "4" } });
  });
  it("explains why a command isn't allowed", () => {
    expect(
      findRule("journalctl -u nginx -n 5000 --no-pager", rules, "linux"),
    ).toMatchObject({ ok: false, why: expect.stringMatching(/1–500/) });
    expect(findRule("tail -n 10 /etc/shadow", rules, "linux")).toMatchObject({
      ok: false,
      why: expect.stringMatching(/under \/var\/log\//),
    });
    expect(
      findRule("tail -n 10 /var/log/../../etc/shadow", rules, "linux"),
    ).toMatchObject({ ok: false });
    expect(findRule("rm -rf /tmp", rules, "linux")).toMatchObject({
      ok: false,
      why: expect.stringMatching(/no approved Linux rule for "rm"/),
    });
    expect(findRule("uptime", rules, "windows")).toMatchObject({ ok: false });
  });
  it("never lets a placeholder become an option", () => {
    expect(findRule("systemctl status --all", rules, "linux")).toMatchObject({
      ok: false,
      why: expect.stringMatching(/can't start with "-"/),
    });
    expect(findRule("systemctl status -H", rules, "linux")).toMatchObject({
      ok: false,
    });
  });
  it("checks patterns before they can be approved", () => {
    expect(parsePattern("<x> -h")).toMatchObject({
      problem: expect.stringMatching(/program name/),
    });
    expect(parsePattern("tail <f:/var/../>")).toHaveProperty("problem");
    expect(parsePattern("rm -rf $HOME")).toHaveProperty("problem");
    expect(parsePattern("ls <a> <a>")).toMatchObject({
      problem: expect.stringMatching(/twice/),
    });
    const p = parsePattern("ss -tlnp");
    expect("tokens" in p && matchTokens(["ss", "-tlnp"], p.tokens)).toEqual({
      params: {},
    });
  });
  it("quotes every argument for the remote side", () => {
    expect(commandLine(["journalctl", "-u", "nginx", "-n", "50"])).toBe(
      "'journalctl' '-u' 'nginx' '-n' '50'",
    );
  });
});
