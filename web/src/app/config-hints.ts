// Where to look in a Splunk's configuration for a problem (Phase 4, ADR-0014 §6). Pure. These are places that can
// explain a problem of this kind, never a claim that a file caused it: the investigation decides from evidence.
// Issue kinds and subjects are the baseline kinds (server/src/assurance/baseline.ts): an index name, "index/value"
// for a host or sourcetype (or "index/host|sourcetype" for a log type), a forwarder host, or "app/name" for a search.

export interface ConfigHint {
  label: string;
  why: string;
  /** Opens the Effective view (btool) for this .conf, optionally one stanza and app. */
  effective?: { conf: string; stanza?: string; app?: string };
  /** Opens a file in the explorer (path relative to SPLUNK_HOME). */
  file?: string;
}

const LOG = "var/log/splunk/splunkd.log";
const splitSource = (subject: string) => {
  const at = subject.indexOf("/");
  return at < 0 ? { index: subject, value: "" } : { index: subject.slice(0, at), value: subject.slice(at + 1) };
};

export function configHints(kind: string | null | undefined, subject: string | null | undefined): ConfigHint[] {
  const s = (subject ?? "").trim();
  switch (kind) {
    case "telemetry_index":
    case "ingestion_allowance":
      return [
        { label: `Inputs that send to ${s}`, why: "Which monitor, network or scripted inputs write to this index, and whether one is disabled. Look for index = " + s + ".", effective: { conf: "inputs" } },
        { label: `Index ${s}`, why: "The index exists, where it lives, and size or retention limits.", effective: { conf: "indexes", stanza: s } },
        { label: "splunkd.log", why: "Input, parsing and queue errors around the time data stopped.", file: LOG },
      ];
    case "telemetry_volume":
      return [
        { label: `Inputs that send to ${s}`, why: "An input switched off, narrowed (whitelist/blacklist) or pointed elsewhere can lower volume.", effective: { conf: "inputs" } },
        { label: "Filtering transforms", why: "Transforms that route events to nullQueue or another index drop volume silently.", effective: { conf: "transforms" } },
        { label: "metrics.log", why: "Throughput per index and sourcetype as Splunk measured it.", file: "var/log/splunk/metrics.log" },
      ];
    case "telemetry_quality":
      return [
        { label: "Timestamp and line-breaking rules", why: "TIME_FORMAT, TIME_PREFIX, MAX_TIMESTAMP_LOOKAHEAD and LINE_BREAKER decide event time and boundaries.", effective: { conf: "props" } },
        { label: `Index ${s}`, why: "Settings of the index the late or badly parsed data lands in.", effective: { conf: "indexes", stanza: s } },
        { label: "splunkd.log", why: "DateParserVerbose and AggregatorMiningProcessor warnings show timestamp and line-breaking problems.", file: LOG },
      ];
    case "telemetry_sourcetype":
    case "telemetry_logtype": {
      const { index, value } = splitSource(s);
      const sourcetype = value.includes("|") ? value.split("|")[1] : value;
      return [
        { label: `Sourcetype ${sourcetype}`, why: "How this sourcetype is parsed and which transforms it runs (props.conf).", effective: { conf: "props", stanza: sourcetype } },
        { label: `Inputs that send to ${index}`, why: `Inputs that set sourcetype = ${sourcetype} or write to index ${index}.`, effective: { conf: "inputs" } },
        { label: "Transforms", why: "Routing or filtering transforms the sourcetype's props reference.", effective: { conf: "transforms" } },
      ];
    }
    case "telemetry_host": {
      const { index, value } = splitSource(s);
      return [
        { label: `Inputs that send to ${index}`, why: `On this Splunk: network inputs and host overrides for ${value}. The sending host's own inputs.conf lives on that host (Server files, if it's registered).`, effective: { conf: "inputs" } },
        { label: "Host rewriting transforms", why: "Transforms that set MetaData:Host can change which host events are filed under.", effective: { conf: "transforms" } },
        { label: "splunkd.log", why: "Connection and input errors around the time the host went quiet.", file: LOG },
      ];
    }
    case "telemetry_forwarder":
      return [
        { label: "Receiving ports", why: "The splunktcp:// inputs this Splunk listens on for forwarders (and SSL settings).", effective: { conf: "inputs" } },
        { label: "splunkd.log", why: `TcpInputProc lines show connections from ${s || "the forwarder"} closing or being refused.`, file: LOG },
        { label: "Deployment classes", why: "If this Splunk is a deployment server: which apps the forwarder should receive.", effective: { conf: "serverclass" } },
      ];
    case "scheduled_search": {
      const at = s.indexOf("/");
      const app = at > 0 ? s.slice(0, at) : undefined;
      const name = at > 0 ? s.slice(at + 1) : s;
      return [
        { label: `Saved search ${name}`, why: "Its schedule, whether it's enabled, its dispatch window and time range.", effective: { conf: "savedsearches", stanza: name, ...(app ? { app } : {}) } },
        { label: "Search limits", why: "Scheduler concurrency and search limits that cause skipped or late runs (limits.conf [scheduler], [search]).", effective: { conf: "limits" } },
        { label: "Role quotas", why: "srchJobsQuota and cumulative quotas of the owner's role (authorize.conf).", effective: { conf: "authorize" } },
        { label: "scheduler.log", why: "Each run: status skipped, deferred or success, and the reason.", file: "var/log/splunk/scheduler.log" },
      ];
    }
    case "index_retention":
      return [{ label: `Index ${s}`, why: "frozenTimePeriodInSecs, maxTotalDataSizeMB and the paths that decide retention.", effective: { conf: "indexes", stanza: s } }];
    default:
      // Splunk's own health report and anything without a known kind.
      return [
        { label: "Server settings", why: "General, clustering and SSL settings of this Splunk (server.conf).", effective: { conf: "server" } },
        { label: "Health report thresholds", why: "What makes a health feature turn yellow or red (health.conf).", effective: { conf: "health" } },
        { label: "splunkd.log", why: "Errors and warnings from splunkd itself.", file: LOG },
      ];
  }
}

/** Link targets in the Configuration Explorer (Effective runs btool straight away with run=1). */
export function hintLink(splunkId: string, h: ConfigHint, situationId?: string): string {
  const q = new URLSearchParams({ splunk: splunkId });
  // The investigation it came from: Save as evidence attaches there by default.
  if (situationId) q.set("situation", situationId);
  if (h.effective) {
    q.set("conf", h.effective.conf);
    if (h.effective.stanza) q.set("stanza", h.effective.stanza);
    if (h.effective.app) q.set("app", h.effective.app);
    q.set("run", "1");
    return `/splunk/config/effective?${q}`;
  }
  q.set("path", h.file ?? LOG);
  return `/splunk/config?${q}`;
}
