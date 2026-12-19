// Signature catalog (ADR-0026 §2): how OpsX recognises a program it finds running, and what a safe backup of it is.
// Recognition is data: these built-in entries plus the ones an admin adds (recovery_signatures). Applications with their
// own capture in the agent (Splunk, PostgreSQL, MySQL/MariaDB, Wazuh, OpsX, Docker) are recognised by the agent itself.

export type SignatureMethod = "files" | "maintenance" | "none";
export type SignatureCategory = "database" | "application" | "web" | "queue" | "search" | "cache" | "monitoring" | "security" | "other";

export interface Signature {
  id: string;
  name: string;
  /** Regular expressions (case-insensitive): the program's path, a container image, a systemd unit. Any one matches. */
  match: { exe?: string; image?: string; unit?: string };
  category: SignatureCategory;
  /** files: a live copy of its folders is safe · maintenance: consistent only while stopped · none: nothing to keep. */
  method: SignatureMethod;
  dataPaths: string[];
  configPaths: string[];
  notes: string;
  builtin: boolean;
}

const b = (id: string, name: string, match: Signature["match"], category: SignatureCategory, method: SignatureMethod, dataPaths: string[], configPaths: string[], notes: string): Signature =>
  ({ id: `builtin:${id}`, name, match, category, method, dataPaths, configPaths, notes, builtin: true });

export const BUILTIN_SIGNATURES: Signature[] = [
  b("splunk-container", "Splunk (container)", { image: "(^|/)splunk(/|:|$)" }, "security", "files", [], [],
    "Captured through its volumes and mounted folders, copied live: warm and cold buckets are immutable, hot buckets crash-consistent (Splunk repairs them at start)."),
  b("wazuh-container", "Wazuh (container)", { image: "wazuh" }, "security", "files", [], [], "Configuration, rules and keys copied live; the indexer's data needs its own snapshot."),
  b("redis", "Redis", { exe: "/redis-server$", image: "(^|/)redis(:|$)" }, "cache", "files", ["/var/lib/redis"], ["/etc/redis"],
    "Its snapshot file (dump.rdb) is replaced atomically, so a live copy of the folder holds the last snapshot; writes after it are not in the backup."),
  b("mongodb", "MongoDB", { exe: "/mongod$", image: "(^|/)mongo(:|$)" }, "database", "maintenance", ["/var/lib/mongodb"], ["/etc/mongod.conf"],
    "A live file copy of MongoDB isn't consistent. Use mongodump or back it up in maintenance (service stopped)."),
  b("elasticsearch", "Elasticsearch / OpenSearch", { exe: "elasticsearch|opensearch", image: "elasticsearch|opensearch" }, "search", "maintenance",
    ["/var/lib/elasticsearch", "/var/lib/opensearch"], ["/etc/elasticsearch", "/etc/opensearch"],
    "Index files copied live aren't consistent. Use the engine's snapshot API (to S3) or back it up in maintenance; its configuration is safe to copy."),
  b("rabbitmq", "RabbitMQ", { exe: "beam\\.smp$|rabbitmq", image: "rabbitmq" }, "queue", "maintenance", ["/var/lib/rabbitmq"], ["/etc/rabbitmq"],
    "Queues copied live aren't consistent; export definitions or back it up in maintenance."),
  b("kafka", "Kafka", { exe: "kafka", image: "kafka" }, "queue", "maintenance", ["/var/lib/kafka"], ["/etc/kafka"], "Logs copied live aren't consistent; replicate or back it up in maintenance."),
  b("influxdb", "InfluxDB", { exe: "/influxd$", image: "influxdb" }, "database", "maintenance", ["/var/lib/influxdb"], ["/etc/influxdb"], "Use influx backup or maintenance."),
  b("clickhouse", "ClickHouse", { exe: "clickhouse", image: "clickhouse" }, "database", "maintenance", ["/var/lib/clickhouse"], ["/etc/clickhouse-server"], "Use clickhouse-backup or maintenance."),
  b("etcd", "etcd", { exe: "/etcd$", image: "(^|/)etcd(:|$)" }, "database", "maintenance", ["/var/lib/etcd"], ["/etc/etcd"], "Use etcdctl snapshot save or maintenance."),
  b("vault", "HashiCorp Vault", { exe: "/vault$", image: "(^|/)vault(:|$)" }, "security", "maintenance", ["/opt/vault/data", "/var/lib/vault"], ["/etc/vault.d"],
    "Holds secrets: use Vault's own snapshot (raft) and keep its unseal keys apart."),
  b("prometheus", "Prometheus", { exe: "/prometheus$", image: "prometheus" }, "monitoring", "files", ["/var/lib/prometheus"], ["/etc/prometheus"],
    "Copied live: the newest block may be incomplete (Prometheus drops it at start)."),
  b("grafana", "Grafana", { exe: "grafana", image: "grafana" }, "monitoring", "maintenance", ["/var/lib/grafana"], ["/etc/grafana"],
    "Its SQLite database copied live may be inconsistent; back it up in maintenance or export dashboards."),
  b("nginx", "nginx", { exe: "/nginx$", image: "(^|/)nginx(:|$)" }, "web", "files", ["/var/www"], ["/etc/nginx"], "Configuration and web content: safe to copy live."),
  b("apache", "Apache httpd", { exe: "/(apache2|httpd)$", image: "httpd" }, "web", "files", ["/var/www"], ["/etc/apache2", "/etc/httpd"], "Configuration and web content: safe to copy live."),
  b("haproxy", "HAProxy", { exe: "/haproxy$", image: "haproxy" }, "web", "files", [], ["/etc/haproxy"], "Configuration only."),
  b("memcached", "Memcached", { exe: "/memcached$", image: "memcached" }, "cache", "none", [], [], "Holds nothing that survives a restart: nothing to back up."),
  b("jenkins", "Jenkins", { exe: "", image: "jenkins", unit: "^jenkins" }, "application", "files", ["/var/lib/jenkins"], [], "Copied live: a build running during the copy may be incomplete."),
  b("filebeat", "Elastic Beats", { exe: "/(filebeat|metricbeat|auditbeat|winlogbeat)$" }, "monitoring", "files", ["/var/lib/filebeat"], ["/etc/filebeat"], "Configuration and its registry (read positions)."),
  b("fluentbit", "Fluent Bit / Fluentd", { exe: "fluent-?bit|fluentd" }, "monitoring", "files", [], ["/etc/fluent-bit", "/etc/td-agent"], "Configuration."),
  b("node", "Node.js application", { exe: "/node$" }, "application", "files", [], [], "A program's working folder, copied live; whatever database it uses is a resource of its own."),
  b("java", "Java application", { exe: "/java$" }, "application", "files", [], [], "A program's working folder, copied live; check what it writes."),
  b("python", "Python application", { exe: "/python[0-9.]*$" }, "application", "files", [], [], "A program's working folder, copied live."),
];

/** A signature as stored (admin-added), with regexes checked so one bad entry can't break discovery. */
export function customSignature(row: { id: string; name: string; match: Signature["match"]; category: SignatureCategory; method: SignatureMethod;
  data_paths: string[]; config_paths: string[]; notes: string | null }): Signature | null {
  for (const v of Object.values(row.match ?? {})) if (v && !validRegex(v)) return null;
  return { id: row.id, name: row.name, match: row.match ?? {}, category: row.category, method: row.method, dataPaths: row.data_paths, configPaths: row.config_paths, notes: row.notes ?? "", builtin: false };
}

export function validRegex(s: string): boolean {
  if (s.length > 200) return false;
  try {
    new RegExp(s, "i");
    return true;
  } catch {
    return false;
  }
}

/** The first signature that matches (admin-added ones first, so they can refine a built-in one). */
export function recognise(sigs: Signature[], what: { exe?: string | null; image?: string | null; unit?: string | null }): Signature | null {
  const ordered = [...sigs.filter((s) => !s.builtin), ...sigs.filter((s) => s.builtin)];
  for (const s of ordered) {
    for (const k of ["exe", "image", "unit"] as const) {
      const re = s.match[k];
      const v = what[k];
      if (re && v && new RegExp(re, "i").test(v)) return s;
    }
  }
  return null;
}
