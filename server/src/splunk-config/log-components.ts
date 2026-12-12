// splunkd.log components that write about each kind of configuration (Splunk's component name in the log line).
// The same list as web/src/app/conf-text.ts (LOG_COMPONENTS): the web filters what it shows, the server filters what
// it saves as a log excerpt (evidence is always re-read and filtered by OpsX on the server, never sent by a browser).
// Keep the two in step when one changes.

export const LOG_COMPONENTS: Record<string, string[]> = {
  inputs: ["TailReader", "TailingProcessor", "WatchedFile", "FileTracker", "TcpInputProc", "TcpInputConfig", "UDPInputProcessor", "ExecProcessor", "ModularInputs", "WinEventLog", "HttpInputDataHandler", "ArchiveProcessor"],
  props: ["DateParserVerbose", "AggregatorMiningProcessor", "LineBreakingProcessor", "regexExtractionProcessor", "HeaderProcessor", "CharsetConvertor"],
  transforms: ["regexExtractionProcessor", "TransformsProcessor", "DataProcessor"],
  outputs: ["TcpOutputProc", "TcpOutputFd", "AutoLoadBalancedConnectionStrategy", "TcpOutputQ", "IndexerDiscovery"],
  indexes: ["IndexProcessor", "BucketMover", "HotBucketRoller", "DatabaseDirectoryManager", "IndexWriter", "IndexConfig", "BucketReplicator"],
  savedsearches: ["SavedSplunker", "SearchScheduler", "DispatchManager", "DispatchReaper", "SavedSearchAdminHandler"],
  limits: ["SearchScheduler", "DispatchManager", "SavedSplunker", "ConcurrencyQuota"],
  authorize: ["AuthorizationManager", "UserManager", "ConcurrencyQuota"],
  authentication: ["AuthenticationManager", "AuthenticationProviderLDAP", "ScopedLDAPConnection", "SAMLConfig"],
  server: ["ServerConfig", "CMMaster", "CMSlave", "CMPeer", "CMManager", "KVStore", "SHCMaster", "SHCSlave", "SSLCommon", "HealthReporter"],
  web: ["UiHttpListener", "HttpListener", "WebServer"],
  serverclass: ["DeploymentServer", "DS_DC_Common", "DeployedApplication", "ClientSessionsManager"],
  deploymentclient: ["DeploymentClient", "DC:DeploymentClient", "DC:PhonehomeThread"],
  health: ["HealthReporter", "HealthChangeReporter", "PeriodicHealthReporter"],
};

/** Lines of a log window that come from the components acting on one .conf (all lines when no conf is given). */
export function filterLog(text: string, conf: string | null, max = 200): { lines: string[]; total: number } {
  const all = text.split("\n").filter((l) => l.trim().length > 0);
  const comps = conf ? LOG_COMPONENTS[conf] ?? [] : [];
  if (!conf) return { lines: all.slice(-max), total: all.length };
  const re = comps.length ? new RegExp(`\\s(${comps.map((c) => c.replace(/[.*+?^${}()|[\]\\:]/g, "\\$&")).join("|")})\\s`) : null;
  const file = `${conf}.conf`;
  const hit = all.filter((l) => (re ? re.test(l) : false) || l.includes(file));
  return { lines: hit.slice(-max), total: all.length };
}

/** Is this path a log (an excerpt of it is saved as kind "log")? Paths are relative to SPLUNK_HOME or to "/". */
export function isLogPath(path: string): boolean {
  const p = path.replace(/^\/+/, "").toLowerCase();
  const base = p.split("/").pop() ?? p;
  return p.startsWith("var/log/") || /\.log(\.\d+)?$/.test(p) || /^(syslog|messages|secure|kern\.log|auth\.log)(\.\d+)?$/.test(base);
}
