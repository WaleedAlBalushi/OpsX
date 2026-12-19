// Splunk Configuration Explorer (ADR-0014), the pure part of the viewer: reading .conf text into tokens, stanzas and an
// outline, naming where a file sits, a line diff for comparing two files, and small formatters. No I/O.

export type TokenKind = "comment" | "stanza" | "key" | "eq" | "value" | "masked" | "plain" | "level-error" | "level-warn" | "time";
export interface Token {
  k: TokenKind;
  s: string;
}

const MASK = "********";
const KV = /^(\s*)([^=#[\s][^=]*?)(\s*=\s*)(.*)$/;

/** One .conf line as coloured tokens (comments, [stanza], key = value; hidden secrets marked). */
export function confTokens(line: string): Token[] {
  if (/^\s*#/.test(line)) return [{ k: "comment", s: line }];
  if (/^\s*\[.*\]\s*$/.test(line)) return [{ k: "stanza", s: line }];
  const m = KV.exec(line);
  if (!m) return [{ k: "plain", s: line }];
  const out: Token[] = [];
  if (m[1]) out.push({ k: "plain", s: m[1] });
  out.push({ k: "key", s: m[2] }, { k: "eq", s: m[3] });
  if (m[4].includes(MASK)) out.push({ k: "masked", s: m[4] });
  else if (m[4]) out.push({ k: "value", s: m[4] });
  return out;
}

const LEVEL = /\b(FATAL|ERROR|CRIT|WARN(?:ING)?)\b/;
const TIME = /^(\d{2}-\d{2}-\d{4} \d{2}:\d{2}:\d{2}(?:\.\d+)?(?: [+-]\d{4})?)/;
/** One log line: its timestamp and severity word marked. */
export function logTokens(line: string): Token[] {
  const out: Token[] = [];
  let rest = line;
  const t = TIME.exec(rest);
  if (t) {
    out.push({ k: "time", s: t[1] });
    rest = rest.slice(t[1].length);
  }
  const l = LEVEL.exec(rest);
  if (l) {
    out.push({ k: "plain", s: rest.slice(0, l.index) }, { k: /WARN/.test(l[1]) ? "level-warn" : "level-error", s: l[1] }, { k: "plain", s: rest.slice(l.index + l[1].length) });
  } else out.push({ k: "plain", s: rest });
  return out;
}

export type FileKind = "conf" | "log" | "xml" | "json" | "script" | "text";
/** How to colour a file, by its path (paths are relative to SPLUNK_HOME or to "/"). */
export function fileKind(path: string): FileKind {
  const n = path.toLowerCase();
  const base = n.split("/").pop() ?? n;
  if (/\.(conf|meta|spec|example|ini|cfg|cnf|toml|properties|repo|service|timer|socket|mount|network)$/.test(n) || n.endsWith("splunk-launch.conf")) return "conf";
  if (n.startsWith("var/log/") || /\.log(\.\d+)?(\.gz)?$/.test(n) || /^(syslog|messages|secure|auth\.log|kern\.log|dmesg)(\.\d+)?$/.test(base)) return "log";
  if (/\.(xml|html?|svg)$/.test(n)) return "xml";
  if (n.endsWith(".json") || n.endsWith(".manifest")) return "json";
  if (/\.(sh|bash|zsh|py|rb|pl|yaml|yml|env|tf|hcl)$/.test(n) || /^(dockerfile|makefile|\.bashrc|\.profile|\.bash_profile|\.zshrc|crontab|sshd_config|ssh_config|hosts|fstab|sudoers)$/.test(base)) return "script";
  return "text";
}

const SCRIPT_KV = /^(\s*(?:export\s+|-\s+)?)([A-Za-z_][\w.-]*)(\s*[:=]\s*|\s+)(.*)$/;
/** Scripts, YAML, .env and space-separated config (sshd_config): comments, and the key at the start of a line. */
export function scriptTokens(line: string): Token[] {
  if (/^\s*#/.test(line)) return [{ k: "comment", s: line }];
  const m = SCRIPT_KV.exec(line);
  if (!m || !m[4]) return [{ k: "plain", s: line }];
  const out: Token[] = [];
  if (m[1]) out.push({ k: "plain", s: m[1] });
  out.push({ k: "key", s: m[2] }, { k: "eq", s: m[3] }, { k: m[4].includes(MASK) ? "masked" : "value", s: m[4] });
  return out;
}

export interface OutlineItem {
  name: string;
  line: number; // 1-based
}
/** Stanza headers with their line numbers; settings before the first stanza show as "(global)". */
export function outline(text: string): OutlineItem[] {
  const out: OutlineItem[] = [];
  const lines = text.split("\n");
  let sawKv = false;
  lines.forEach((l, i) => {
    const m = /^\s*\[(.*)\]\s*$/.exec(l);
    if (m) out.push({ name: m[1], line: i + 1 });
    else if (!out.length && !sawKv && KV.test(l) && !/^\s*#/.test(l)) {
      sawKv = true;
      out.push({ name: "(global)", line: i + 1 });
    }
  });
  return out;
}

/** The stanza a line belongs to (null before any stanza). */
export function stanzaAt(items: OutlineItem[], line: number): OutlineItem | null {
  let cur: OutlineItem | null = null;
  for (const it of items) if (it.line <= line) cur = it;
  return cur && cur.name !== "(global)" ? cur : null;
}

/** Settings of one stanza in this file, in order (later lines win within a file, as in Splunk). */
export function settingsOf(text: string, stanza: string): Map<string, { value: string; line: number }> {
  const out = new Map<string, { value: string; line: number }>();
  let inside = false;
  text.split("\n").forEach((l, i) => {
    const h = /^\s*\[(.*)\]\s*$/.exec(l);
    if (h) {
      inside = h[1] === stanza;
      return;
    }
    if (!inside || /^\s*#/.test(l)) return;
    const m = KV.exec(l);
    if (m) out.set(m[2].trim(), { value: m[4].trim(), line: i + 1 });
  });
  return out;
}

export interface Place {
  layer: string;
  app: string | null;
  conf: string | null;
}
/** Where a file sits (system/local, an app's default or local, a user's folder) and its .conf name. */
export function placeOf(path: string): Place {
  const p = path.split("/");
  const base = p[p.length - 1] ?? "";
  const conf = base.endsWith(".conf") ? base.slice(0, -5) : null;
  if (p[0] === "var") return { layer: "logs", app: null, conf: null };
  if (p[1] === "system") return { layer: `system/${p[2] ?? ""}`, app: null, conf };
  if (p[1] === "apps") return { layer: p[3] ? `app ${p[3]}` : "app", app: p[2] ?? null, conf };
  if (p[1] === "users") return { layer: `user ${p[2] ?? ""}`, app: p[3] ?? null, conf };
  return { layer: p.slice(0, 2).join("/"), app: p[2] ?? null, conf };
}

/** The usual counterpart of a file: an app's default ↔ local, or system default ↔ local (it may not exist). */
export function counterpart(path: string): string | null {
  if (/\/default\//.test(path)) return path.replace("/default/", "/local/");
  if (/\/local\//.test(path)) return path.replace("/local/", "/default/");
  return null;
}

/** The setting on a line ("key = value"), or null for comments, stanzas and other lines. */
export function keyAtLine(text: string, line: number): string | null {
  const l = text.split("\n")[line - 1] ?? "";
  if (/^\s*[#[]/.test(l)) return null;
  const m = KV.exec(l);
  return m ? m[2].trim() : null;
}

// splunkd.log components that write about each kind of configuration (Splunk's component names in the log line).
const LOG_COMPONENTS: Record<string, string[]> = {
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
/** Which splunkd.log lines relate to a .conf file: its components, or lines naming the file itself. */
export function logFilterFor(conf: string | null, fileName: string): (line: string) => boolean {
  const comps = (conf && LOG_COMPONENTS[conf]) || [];
  const re = comps.length ? new RegExp(`\\s(${comps.map((c) => c.replace(/[.*+?^${}()|[\]\\:]/g, "\\$&")).join("|")})\\s`) : null;
  return (line) => (re ? re.test(line) : false) || (!!fileName && line.includes(fileName));
}
export const hasLogComponents = (conf: string | null) => !!conf && conf in LOG_COMPONENTS;

export type DiffOp ={ t: "same" | "add" | "del"; a: number | null; b: number | null; s: string };
/**
 * Line diff (Myers). a/b line numbers are 1-based. Returns null when the files differ too much to show
 * (more than maxD changed lines) or are too large; the caller then says so instead of a partial diff.
 */
export function diffLines(a: string[], b: string[], maxD = 2000): DiffOp[] | null {
  const n = a.length;
  const m = b.length;
  if (n + m > 40_000) return null;
  const max = n + m;
  const off = max + 1;
  const v = new Int32Array(2 * max + 3);
  const trace: Int32Array[] = [];
  for (let d = 0; d <= Math.min(max, maxD); d++) {
    trace.push(v.slice(off - d - 1, off + d + 2)); // k from -d-1 to d+1
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[off + k - 1] < v[off + k + 1]) ? v[off + k + 1] : v[off + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      v[off + k] = x;
      if (x >= n && y >= m) return backtrack(trace, a, b);
    }
  }
  return null;
}

function backtrack(trace: Int32Array[], a: string[], b: string[]): DiffOp[] {
  const ops: DiffOp[] = [];
  let x = a.length;
  let y = b.length;
  for (let d = trace.length - 1; d >= 0; d--) {
    const t = trace[d];
    const at = (k: number) => t[k + d + 1];
    const k = x - y;
    const prevK = k === -d || (k !== d && at(k - 1) < at(k + 1)) ? k + 1 : k - 1;
    const prevX = at(prevK);
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) {
      ops.push({ t: "same", a: x, b: y, s: a[x - 1] });
      x--;
      y--;
    }
    if (d > 0) {
      if (x === prevX) ops.push({ t: "add", a: null, b: y, s: b[y - 1] });
      else ops.push({ t: "del", a: x, b: null, s: a[x - 1] });
    }
    x = prevX;
    y = prevY;
  }
  return ops.reverse();
}

export interface SideRow {
  left: { n: number; s: string; t: "same" | "del" } | null;
  right: { n: number; s: string; t: "same" | "add" } | null;
}
/** Side-by-side rows: unchanged lines on both sides, a removed run next to the added run that replaced it. */
export function sideBySide(ops: DiffOp[]): SideRow[] {
  const rows: SideRow[] = [];
  let i = 0;
  while (i < ops.length) {
    const o = ops[i];
    if (o.t === "same") {
      rows.push({ left: { n: o.a!, s: o.s, t: "same" }, right: { n: o.b!, s: o.s, t: "same" } });
      i++;
      continue;
    }
    const dels: DiffOp[] = [];
    const adds: DiffOp[] = [];
    while (i < ops.length && ops[i].t !== "same") (ops[i].t === "del" ? dels : adds).push(ops[i++]);
    for (let k = 0; k < Math.max(dels.length, adds.length); k++)
      rows.push({
        left: dels[k] ? { n: dels[k].a!, s: dels[k].s, t: "del" } : null,
        right: adds[k] ? { n: adds[k].b!, s: adds[k].s, t: "add" } : null,
      });
  }
  return rows;
}

export const diffCounts = (ops: DiffOp[]) => ({
  added: ops.filter((o) => o.t === "add").length,
  removed: ops.filter((o) => o.t === "del").length,
});

/** Line indexes (0-based) whose text contains q, case-insensitive. */
export function findLines(lines: string[], q: string, limit = 5000): number[] {
  const s = q.trim().toLowerCase();
  if (!s) return [];
  const out: number[] = [];
  for (let i = 0; i < lines.length && out.length < limit; i++) if (lines[i].toLowerCase().includes(s)) out.push(i);
  return out;
}

export function sizeText(n: number | null | undefined): string {
  if (n === null || n === undefined) return "—";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/** "644" → "rw-r--r--". */
export function modeText(octal: string | null | undefined): string {
  if (!octal || !/^[0-7]{3,4}$/.test(octal)) return "—";
  const d = octal.slice(-3);
  const rwx = (c: string) => {
    const n = Number(c);
    return `${n & 4 ? "r" : "-"}${n & 2 ? "w" : "-"}${n & 1 ? "x" : "-"}`;
  };
  return [...d].map(rwx).join("");
}
