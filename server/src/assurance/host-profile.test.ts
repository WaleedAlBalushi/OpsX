import { describe, expect, it } from "vitest";
import { parseHostReports } from "../connectors/splunk-reads";
import { profileHost } from "./host-profile";

const base = { indexes: ["opsx_sim_live"], firstSeen: null, lastSeen: null };
const at = new Date("2026-12-05T10:00:00Z");

describe("host profile", () => {
  it("takes the operating system and version a Windows host reports, and calls a Windows 10 host a workstation", () => {
    const p = profileHost({
      ...base,
      host: "BSTOLL-L",
      types: ["WinEventLog:Security", "WinHostMon", "stream:dns"],
      windows: { os: "Microsoft Windows 10 Pro", version: "10.0.17134", ip: null, last: at },
    });
    expect(p.os).toMatchObject({ value: "Microsoft Windows 10 Pro", basis: "reported" });
    expect(p.version).toMatchObject({ value: "10.0.17134", basis: "reported" });
    expect(p.type).toMatchObject({ value: "Workstation", basis: "reported" });
    expect(p.roles.map((r) => r.value)).toEqual(["Network capture (Splunk Stream)"]);
  });

  it("only infers Windows from log type names, never its version or type", () => {
    const p = profileHost({ ...base, host: "BGIST-L", types: ["WinEventLog:Security", "XmlWinEventLog:Microsoft-Windows-Sysmon/Operational"] });
    expect(p.os).toMatchObject({ value: "Windows", basis: "inferred" });
    expect(p.os!.evidence).toContain("WinEventLog:Security");
    expect(p.version).toBeNull();
    expect(p.type).toBeNull();
  });

  it("stays Unknown with no evidence, or with two operating system families at once", () => {
    expect(profileHost({ ...base, host: "x", types: ["stream:tcp"] }).os).toBeNull();
    expect(profileHost({ ...base, host: "relay", types: ["WinEventLog:System", "linux_secure"] }).os).toBeNull();
  });

  it("prefers the forwarder's report over names, and its connecting address", () => {
    const p = profileHost({ ...base, host: "web01", types: ["linux_secure", "access_combined"], forwarder: { os: "Linux", version: null, ip: "10.0.0.5", last: at } });
    expect(p.os).toMatchObject({ value: "Linux", basis: "reported" });
    expect(p.ip).toMatchObject({ value: "10.0.0.5", basis: "reported" });
    expect(p.type).toMatchObject({ value: "Server", basis: "inferred" });
  });

  it("reads an address from an AWS host name only as inferred", () => {
    expect(profileHost({ ...base, host: "ip-172-16-0-109.ec2.internal", types: ["linux_secure"] }).ip).toMatchObject({ value: "172.16.0.109", basis: "inferred" });
  });

  it("recognises a firewall and a cloud service from their log types", () => {
    const fw = profileHost({ ...base, host: "fw1", types: ["pan:traffic", "pan:system"] });
    expect(fw.os).toMatchObject({ value: "PAN-OS (Palo Alto Networks)", basis: "inferred" });
    expect(fw.type?.value).toBe("Network device");
    expect(fw.roles[0]?.value).toBe("Firewall");
    expect(profileHost({ ...base, host: "serverless", types: ["aws:cloudtrail", "aws:cloudwatchlogs"] }).type?.value).toBe("Cloud service");
  });

  it("keeps a forwarder's own version apart from the OS version, and drops a malformed address", () => {
    const [r] = parseHostReports([{ hostname: "h1", os: "Linux", fwd_version: "9.2.1", ip: "not an ip" }], "hostname");
    expect(r).toMatchObject({ host: "h1", os: "Linux", version: null, forwarderVersion: "9.2.1", ip: null });
  });
});
