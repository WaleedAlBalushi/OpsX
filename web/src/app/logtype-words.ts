// Plain words for log types and their rhythm, for people who don't read sourcetype names. Presentation only: nothing
// here decides a status. An unknown sourcetype keeps its own name.

const CATEGORY: Array<[RegExp, string | ((m: RegExpMatchArray) => string)]> = [
  [/^(xml)?wineventlog:security$/i, "Windows security events"],
  [/^(xml)?wineventlog:system$/i, "Windows system events"],
  [/^(xml)?wineventlog:application$/i, "Windows application events"],
  [/sysmon/i, "Sysmon (process, network and file activity)"],
  [/^(xml)?wineventlog:microsoft-windows-applocker/i, "AppLocker (allowed and blocked programs)"],
  [/^(xml)?wineventlog:microsoft-windows-powershell/i, "PowerShell activity"],
  [/^(xml)?wineventlog:/i, "Windows event log"],
  [/^perfmon/i, "Windows performance metrics"],
  [/^winhostmon/i, "Windows host inventory"],
  [/^winregistry/i, "Windows registry changes"],
  [/^script:/i, "Windows scripted inventory"],
  [/^stream:(\w+)/i, (m) => `Network capture · ${m[1]!.toUpperCase()}`],
  [/^pan:traffic/i, "Firewall traffic"],
  [/^pan:threat/i, "Firewall threat events"],
  [/^pan:system/i, "Firewall system events"],
  [/^cisco:asa/i, "Firewall (Cisco ASA)"],
  [/^aws:cloudtrail/i, "AWS API activity (CloudTrail)"],
  [/^aws:cloudwatch/i, "AWS CloudWatch"],
  [/^aws:/i, "AWS service logs"],
  [/^(ms:)?o365/i, "Microsoft 365 activity"],
  [/^linux_secure/i, "Linux sign-ins and sudo"],
  [/^linux_audit|^auditd/i, "Linux audit"],
  [/^syslog/i, "Syslog"],
  [/^access_combined|^iis|^ms:iis|^apache|^nginx/i, "Web server access"],
  [/^symantec:ep/i, "Symantec endpoint protection"],
  [/^osquery/i, "osquery host state"],
  [/^splunkd/i, "Splunk's own logs"],
];

export function categoryOf(sourcetype: string): string {
  for (const [re, word] of CATEGORY) {
    const m = sourcetype.match(re);
    if (m) return typeof word === "string" ? word : word(m);
  }
  return sourcetype;
}

// The rhythm classes discovery learns (server baseline.ts classifyPair), in the user's words.
export const RHYTHM: Record<string, string> = {
  steady: "Continuous",
  regular: "Periodic (batches)",
  mostly_steady: "Continuous with pauses",
  event_driven: "Irregular (event-driven)",
  learning: "Still learning",
};

export function everyText(seconds: number | null | undefined): string | null {
  if (seconds == null || !Number.isFinite(seconds) || seconds <= 0) return null;
  if (seconds < 90) return `about every ${Math.round(seconds)} s`;
  if (seconds < 5400) return `about every ${Math.round(seconds / 60)} min`;
  return `about every ${Math.round(seconds / 3600)} h`;
}
