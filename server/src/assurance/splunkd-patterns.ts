import type { Pattern } from "../connectors/splunkd-log";

// Turns splunkd.log patterns into "worth a look" vs background, and says in plain words what each
// Splunk component does and what can break when it logs errors. General meaning only — not a diagnosis.

export type PatternClass = "new" | "rising" | "steady" | "occasional" | "noise";

const RANK: Record<string, number> = { FATAL: 0, CRIT: 0, ERROR: 1, WARN: 2 };

// Messages Splunk logs routinely that are not a problem by themselves. Kept short and conservative;
// each one stays visible under "Known noise".
export const KNOWN_NOISE: Array<{
  component: RegExp;
  pattern: RegExp;
  why: string;
}> = [
  {
    component: /^HttpListener$/,
    pattern: /Socket error from .* while (idling|accessing)/i,
    why: "A client closed its connection to the REST port; Splunk logs this for every hang-up.",
  },
  {
    component: /^ApplicationLicense$/,
    pattern: /app license disabled by conf setting/i,
    why: "App licence checking is switched off in Splunk's own configuration.",
  },
  {
    component: /^ProxyConfig$/,
    pattern: /proxy/i,
    why: "Splunk reports how it treats proxy settings; no data is affected.",
  },
  {
    component: /^WorkloadManager$/,
    pattern: /not supported|cgroup/i,
    why: "Workload management is not available on this operating system or container.",
  },
  {
    component: /^ExecProcessor$/,
    pattern:
      /DeprecationWarning|FutureWarning|SyntaxWarning|versionSearch = re\.search/,
    why: "A bundled script prints a Python deprecation notice; the script still runs.",
  },
];

export function noiseReason(p: Pattern): string | null {
  return (
    KNOWN_NOISE.find(
      (n) => n.component.test(p.component) && n.pattern.test(p.pattern),
    )?.why ?? null
  );
}

// new: first seen in the last 24 h of a longer range · rising: last 24 h ≥ 3× the daily average before
// · steady: seen on most days of the range · noise: known list.
export function classify(
  p: Pattern,
  rangeHours: number,
  now = new Date(),
): PatternClass {
  if (noiseReason(p)) return "noise";
  const days = rangeHours / 24;
  if (days <= 1) return "occasional";
  const dayAgo = now.getTime() - 86_400_000;
  if (p.first && p.first.getTime() >= dayAgo) return "new";
  const before = (p.count - p.last24h) / Math.max(1, days - 1);
  if (p.last24h >= 5 && p.last24h >= 3 * before) return "rising";
  if (p.days >= Math.max(2, Math.ceil(days * 0.8))) return "steady";
  return "occasional";
}

// Errors are always worth a look (unless known noise); a warning only when it is new or rising.
export const worthALook = (level: string, c: PatternClass) =>
  c !== "noise" && (level !== "WARN" || c === "new" || c === "rising");

export function rankPatterns<T extends Pattern & { class: PatternClass }>(
  list: T[],
): T[] {
  const order: Record<PatternClass, number> = {
    new: 0,
    rising: 1,
    occasional: 2,
    steady: 3,
    noise: 4,
  };
  return [...list].sort(
    (a, b) =>
      (RANK[a.level] ?? 3) - (RANK[b.level] ?? 3) ||
      order[a.class] - order[b.class] ||
      b.count - a.count,
  );
}

// What a Splunk component does and what can break when it logs errors (matched by name prefix).
const COMPONENTS: Array<{ prefix: string[]; area: string; harm: string }> = [
  {
    prefix: [
      "TcpOutputProc",
      "TcpOutputFd",
      "AutoLoadBalancedConnectionStrategy",
    ],
    area: "Forwarding data out",
    harm: "Data from this Splunk may not reach the indexers — delayed or lost if the queue fills.",
  },
  {
    prefix: ["TcpInputProc", "TcpInputConfig", "TcpInputFd"],
    area: "Receiving from forwarders",
    harm: "Forwarders may not be able to deliver data, so hosts look silent.",
  },
  {
    prefix: ["HttpInputDataHandler", "HttpEventCollector", "HECStorage"],
    area: "HTTP Event Collector",
    harm: "Events sent over HEC may be refused; the senders' data is missing.",
  },
  {
    prefix: [
      "IndexProcessor",
      "IndexWriter",
      "BucketMover",
      "HotBucketRoller",
      "DatabaseDirectoryManager",
      "IndexConfig",
      "HotDBManager",
    ],
    area: "Indexing and buckets",
    harm: "Data may not be written, rolled or kept for the agreed retention.",
  },
  {
    prefix: ["DiskMon", "DiskSpace"],
    area: "Disk space",
    harm: "Below Splunk's minimum free space, indexing pauses and searches stop.",
  },
  {
    prefix: ["DateParserVerbose", "DateParser"],
    area: "Timestamps",
    harm: "Events are stored with a wrong time, so searches for the real time miss them.",
  },
  {
    prefix: ["LineBreakingProcessor", "AggregatorMiningProcessor"],
    area: "Event breaking",
    harm: "Events are split or merged wrongly or truncated; detections may miss fields.",
  },
  {
    prefix: [
      "TailReader",
      "TailingProcessor",
      "WatchedFile",
      "BatchReader",
      "FileClassifierManager",
    ],
    area: "File monitoring",
    harm: "Monitored files may not be read, so their data is missing.",
  },
  {
    prefix: ["ExecProcessor", "ModularInputs", "ModInputs"],
    area: "Scripted and modular inputs",
    harm: "An input script or app is failing; the data it collects is missing.",
  },
  {
    prefix: [
      "DispatchManager",
      "SearchScheduler",
      "SavedSplunker",
      "DispatchReaper",
      "DispatchSearch",
      "SearchParser",
      "SearchOperator",
    ],
    area: "Searches and scheduling",
    harm: "Scheduled searches, reports or alerts may be skipped, late or failing.",
  },
  {
    prefix: [
      "KVStore",
      "KVStorageProvider",
      "KVService",
      "MongodRunner",
      "MongoClient",
      "IPCBroker",
    ],
    area: "KV store",
    harm: "Apps and lookups that rely on the KV store may fail.",
  },
  {
    prefix: ["HttpClientRequest", "HttpClient"],
    area: "Calls between Splunk's own services",
    harm: "A Splunk process could not reach another one (KV store, app server, sidecar); the feature using it fails.",
  },
  {
    prefix: [
      "LMStackMgr",
      "LicenseUsage",
      "LMSlaveInfo",
      "LMTracker",
      "LMConfig",
      "LicenseMgr",
    ],
    area: "Licensing",
    harm: "Licence warnings; repeated violations can block searching.",
  },
  {
    prefix: ["X509Verify", "SSLCommon", "SSLOptions", "TLS"],
    area: "Certificates and TLS",
    harm: "Secure connections may fail, or use certificates that should not be trusted.",
  },
  {
    prefix: ["HttpListener", "HTTPServer", "UiHttpListener"],
    area: "REST and web server",
    harm: "API clients — OpsX included — or Splunk Web may fail to connect.",
  },
  {
    prefix: [
      "CMMaster",
      "CMSlave",
      "CMPeer",
      "CMRepJob",
      "ClusteringMgr",
      "SHCMaster",
      "SHCSlave",
      "SHCRaft",
    ],
    area: "Clustering",
    harm: "Replication or cluster membership is affected; search results may be incomplete.",
  },
  {
    prefix: ["DeploymentClient", "DeploymentServer", "DS_DC_Common", "DC:"],
    area: "Deployment server",
    harm: "App and configuration updates may not reach the forwarders.",
  },
  {
    prefix: [
      "AuthenticationManager",
      "UserManager",
      "AuthenticationProvider",
      "JsonWebToken",
      "AuthorizationManager",
    ],
    area: "Sign-in and tokens",
    harm: "Users or tokens (including OpsX's) may be refused.",
  },
  {
    prefix: [
      "PeriodicHealthReporter",
      "HealthReporter",
      "HealthChangeReporter",
    ],
    area: "Splunk's health report",
    harm: "A health indicator changed state; see SIEM health for the feature.",
  },
];

export function explain(component: string): { area: string; harm: string } {
  const hit = COMPONENTS.find((c) =>
    c.prefix.some((p) => component.startsWith(p)),
  );
  return (
    hit ?? {
      area: "Other Splunk component",
      harm: "No general description in OpsX for this component — read the line itself.",
    }
  );
}
