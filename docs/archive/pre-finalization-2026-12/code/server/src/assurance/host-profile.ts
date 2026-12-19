// Host profile: what a discovered host is (operating system, version, address, type, role) and where its data goes.
// Pure. Every answer says where it comes from:
// - "reported": the host said so itself (its forwarder's connection, or its Windows host-monitoring event);
// - "inferred": read from the names of the log types it sends, or from its host name. A guess with its reason.
// Nothing known → the field is null and the page says Unknown. A log type name never upgrades to "reported".

export type Basis = "reported" | "inferred";
export interface ProfileFact {
  value: string;
  basis: Basis;
  evidence: string;
}
export interface HostReportLite {
  os: string | null;
  version: string | null;
  ip: string | null;
  last: Date | null;
}
export interface HostProfile {
  host: string;
  os: ProfileFact | null;
  version: ProfileFact | null;
  ip: ProfileFact | null;
  type: ProfileFact | null;
  roles: ProfileFact[];
  indexes: string[];
  types: string[];
  firstSeen: string | null;
  lastSeen: string | null;
}

const WINDOWS = /^(xml)?wineventlog|^perfmon|^winhostmon|^winregistry|^winnetmon|^winprintmon|^msad|^windowsupdatelog|^wmi:/i;
const UNIX = /^linux|^unix:|^nix:|^auditd|^aix|^solaris/i;
const DEVICE_OS: Array<[RegExp, string]> = [
  [/^pan:/i, "PAN-OS (Palo Alto Networks)"],
  [/^cisco:asa/i, "Cisco ASA"],
  [/^cisco:ios/i, "Cisco IOS"],
  [/^(fgt_|fortinet|fortigate)/i, "FortiOS (Fortinet)"],
  [/^juniper/i, "Junos (Juniper)"],
];
const CLOUD = /^(aws:|azure|o365|ms:o365|ms:aad|gsuite|google:gcp|gcp:)/i;
const ROLES: Array<[RegExp, string]> = [
  [/^msad|directory service|dfs replication/i, "Domain controller"],
  [/^(access_combined|iis|ms:iis|apache|nginx)/i, "Web server"],
  [/^(pan:traffic|pan:threat|cisco:asa|fgt_traffic|fortigate_traffic|checkpoint|juniper)/i, "Firewall"],
  [/^(symantec:ep|mcafee|crowdstrike|carbonblack|sophos)/i, "Endpoint protection"],
  [/^(ms:dns|msdns|isc:bind|named)/i, "DNS server"],
  [/^stream:/i, "Network capture (Splunk Stream)"],
  [/^(ms:exchange|exchange|postfix|sendmail)/i, "Mail server"],
  [/^(mssql|oracle|mysql|postgres)/i, "Database server"],
  [/^splunkd|^splunk_/i, "Splunk server"],
];

const list = (types: string[]) => (types.length > 3 ? `${types.slice(0, 3).join(", ")} and ${types.length - 3} more` : types.join(", "));
const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : "date unknown");

export function profileHost(input: {
  host: string;
  types: string[];
  indexes: string[];
  firstSeen: Date | null;
  lastSeen: Date | null;
  forwarder?: HostReportLite | null;
  windows?: HostReportLite | null;
}): HostProfile {
  const { host, types, windows: win, forwarder: fwd } = input;
  const match = (re: RegExp) => types.filter((t) => re.test(t));

  let os: ProfileFact | null = null;
  let version: ProfileFact | null = null;
  if (win?.os) {
    os = { value: win.os, basis: "reported", evidence: `Windows host monitoring (WinHostMon, OperatingSystem) on ${day(win.last)}` };
    if (win.version) version = { value: win.version, basis: "reported", evidence: os.evidence };
  } else if (fwd?.os) {
    os = { value: fwd.os, basis: "reported", evidence: `its Splunk forwarder's connection (metrics.log) on ${day(fwd.last)}` };
  } else {
    const w = match(WINDOWS);
    const u = match(UNIX);
    const device = DEVICE_OS.map(([re, name]) => [name, match(re)] as const).find(([, m]) => m.length);
    // Two families at once (e.g. a collector forwarding both) is no answer: stay Unknown.
    if (w.length && !u.length) os = { value: "Windows", basis: "inferred", evidence: `log types ${list(w)}` };
    else if (u.length && !w.length) os = { value: "Linux / Unix", basis: "inferred", evidence: `log types ${list(u)}` };
    else if (device && !w.length && !u.length) os = { value: device[0], basis: "inferred", evidence: `log types ${list([...device[1]])}` };
  }

  let ip: ProfileFact | null = null;
  const ec2 = /^ip-(\d{1,3})-(\d{1,3})-(\d{1,3})-(\d{1,3})(\.|$)/.exec(host);
  if (fwd?.ip) ip = { value: fwd.ip, basis: "reported", evidence: "the address its forwarder connected from (NAT or a relay would show their own)" };
  else if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || /^[0-9a-f]*:[0-9a-f:]+$/i.test(host)) ip = { value: host, basis: "reported", evidence: "the host field of its events is an address" };
  else if (ec2) ip = { value: ec2.slice(1, 5).join("."), basis: "inferred", evidence: "read from its AWS private host name" };

  const roles = ROLES.flatMap(([re, name]) => {
    const m = match(re);
    return m.length ? [{ value: name, basis: "inferred" as const, evidence: `log types ${list(m)}` }] : [];
  });

  let type: ProfileFact | null = null;
  const cloud = match(CLOUD);
  if (os?.basis === "reported" && /server/i.test(os.value)) type = { value: "Server", basis: "reported", evidence: `operating system "${os.value}"` };
  else if (os?.basis === "reported" && /windows (7|8|10|11)\b/i.test(os.value)) type = { value: "Workstation", basis: "reported", evidence: `operating system "${os.value}"` };
  else if (DEVICE_OS.some(([re]) => match(re).length) && !match(WINDOWS).length && !match(UNIX).length)
    type = { value: "Network device", basis: "inferred", evidence: os?.evidence ?? "its log types" };
  else if (cloud.length && cloud.length === types.length) type = { value: "Cloud service", basis: "inferred", evidence: `log types ${list(cloud)}` };
  else if (roles.some((r) => ["Domain controller", "Mail server", "Database server", "DNS server", "Web server", "Splunk server"].includes(r.value)))
    type = { value: "Server", basis: "inferred", evidence: `its role (${roles.map((r) => r.value).join(", ")})` };

  return {
    host,
    os,
    version,
    ip,
    type,
    roles,
    indexes: [...new Set(input.indexes)].sort(),
    types: [...new Set(types)].sort(),
    firstSeen: input.firstSeen?.toISOString() ?? null,
    lastSeen: input.lastSeen?.toISOString() ?? null,
  };
}
