// OpsX's own SSM Command documents and how the Connection Doctor recognises them (pure). Each one runs exactly one
// fixed program with an anchored argument pattern; OpsX never uses AWS-RunShellScript. The Doctor checks the document
// the connection is configured with, and says which role it plays, so a reader connection never needs rights on the
// diagnostic document (or the other way round).

export type DocKind = "diagnostic" | "commands" | "control" | "reader" | "applier" | "files" | "recovery";

export interface KnownDocument {
  name: string;
  kind: DocKind;
  label: string;
  /** What the document must run (exact line), or null for the diagnostic one (a runuser line). */
  run: string | null;
  /** Requests it must accept and refuse (as OpsX quotes them). */
  accepts: string[];
  refuses: string[];
  source: string;
}

export const KNOWN_DOCUMENTS: KnownDocument[] = [
  {
    name: "OpsX-Diagnostic", kind: "diagnostic", label: "allow-listed diagnostic commands as opsx-diag", run: null,
    accepts: ["'uname' '-s'"], refuses: ["'uname' '-s'; id", "$(id)"], source: "docs/operations/remote-commands.md",
  },
  {
    // Set up by Add connection (ADR-0027). The older OpsX-Diagnostic above stays valid where someone made it by hand.
    name: "OpsX-Commands", kind: "commands", label: "read-only diagnostic commands from the server's own list (as the unprivileged user opsx-diag)",
    run: "/usr/local/bin/opsx-diag {{ commandLine }}",
    accepts: ["'uname' '-s'", "'df' '-h'", "'journalctl' '-u' 'nginx.service' '-n' '50' '--no-pager'"], refuses: ["uname -s", "'uname' '-s'; id", "'uname' '$(id)'", "'cat' '/etc/passwd' | sh"],
    source: "deploy/diagnostics/OpsX-Commands.ssm.json",
  },
  {
    name: "OpsX-SplunkControl", kind: "control", label: "the Splunk control wrapper (status, start, stop, restart, logs)",
    run: "/usr/local/bin/opsx-splunkctl {{ commandLine }}",
    accepts: ["'status'", "'logs' '200'", "'uname' '-s'"], refuses: ["'rm' '-rf'", "'status'; id", "'logs' '200' 'x'"],
    source: "deploy/splunk-control/OpsX-SplunkControl.ssm.json",
  },
  {
    name: "OpsX-SplunkConfig", kind: "reader", label: "the read-only Splunk configuration reader",
    run: "/usr/local/bin/opsx-splunkconf {{ commandLine }}",
    accepts: ["'info' 'e30'", "'list' 'eyJwYXRoIjoiZXRjIn0'", "'uname' '-s'"],
    refuses: ["'stage' 'e30'", "'apply' 'e30'", "'list' 'e30;id'", "'list' 'e30' 'e30'", "'list' 'e3 0'"],
    source: "deploy/splunk-config/OpsX-SplunkConfig.ssm.json",
  },
  {
    name: "OpsX-SplunkConfigApply", kind: "applier", label: "the Splunk configuration apply step (approved changes only)",
    run: "/usr/local/bin/opsx-splunkconf-apply {{ commandLine }}",
    accepts: ["'stage' 'e30'", "'apply' 'e30'", "'restore' 'e30'", "'uname' '-s'"],
    refuses: ["'list' 'e30'", "'read' 'e30'", "'stage' 'e30;id'", "'stage'"],
    source: "deploy/splunk-config/OpsX-SplunkConfigApply.ssm.json",
  },
  {
    name: "OpsX-FileRead", kind: "files", label: "the read-only server file reader (as the unprivileged user opsx-fsread)",
    run: "/usr/local/bin/opsx-fsread {{ commandLine }}",
    accepts: ["'info' 'e30'", "'list' 'eyJwYXRoIjoiZXRjIn0'", "'read' 'e30'", "'find' 'e30'", "'stat' 'e30'", "'uname' '-s'"],
    refuses: ["'stage' 'e30'", "'btool' 'e30'", "'list' 'e30;id'", "'list' 'e30' 'e30'", "'cat' '/etc/shadow'"],
    source: "deploy/server-files/OpsX-FileRead.ssm.json",
  },
  {
    name: "OpsX-RecoveryExport", kind: "recovery", label: "the recovery agent (discovery and exports; never returns file content)",
    run: "/usr/local/bin/opsx-recover {{ commandLine }}",
    accepts: ["'info' 'e30'", "'discover' 'e30'", "'inventory' 'eyJwYWdlIjowfQ'", "'status' 'e30'", "'uname' '-s'"],
    refuses: ["'read' 'e30'", "'list' 'e30'", "'discover' 'e30;id'", "'discover' 'e30' 'e30'", "'cat' '/etc/shadow'"],
    source: "deploy/recovery/OpsX-RecoveryExport.ssm.json",
  },
];
export const DOCUMENT_NAMES = KNOWN_DOCUMENTS.map((d) => d.name);
export const knownDocument = (name: string) => KNOWN_DOCUMENTS.find((d) => d.name === name) ?? null;

export interface Inspection {
  kind: DocKind | null;
  ok: boolean;
  detail: string;
  fix?: string;
}

interface Parsed {
  runs: string[];
  pattern: string | null;
}
function parse(content: string): Parsed | null {
  try {
    const j = JSON.parse(content) as {
      parameters?: Record<string, { allowedPattern?: string }>;
      mainSteps?: Array<{ inputs?: { runCommand?: unknown } }>;
    };
    const runs = (j.mainSteps ?? []).flatMap((s) => (Array.isArray(s.inputs?.runCommand) ? s.inputs!.runCommand.map(String) : []));
    return { runs, pattern: j.parameters?.commandLine?.allowedPattern ?? null };
  } catch {
    return null; // a YAML document: fall back to text checks
  }
}

/** Repeat counts above 1,000 are rejected by AWS (the SSM agent validates with Go's regexp). */
export function repeatProblem(pattern: string): string | null {
  for (const m of pattern.matchAll(/\{(\d+)(?:,(\d*))?\}/g)) {
    const n = Math.max(Number(m[1]), m[2] ? Number(m[2]) : 0);
    if (n > 1000) return `The pattern repeats {${m[1]}${m[2] !== undefined ? `,${m[2]}` : ""}}: AWS allows at most 1,000.`;
  }
  return null;
}

/** What a document is and whether it's safe for its role. `name` is the configured document name. */
export function inspectDocument(name: string, content: string): Inspection {
  const p = parse(content);
  const expected = knownDocument(name);
  const runOf = (d: KnownDocument) => (p ? p.runs.some((r) => r.trim() === d.run) : content.includes(d.run!));
  // The apply program's path starts with the reader's: compare whole run lines, apply first.
  const order: DocKind[] = ["applier", "reader", "control", "files", "recovery", "commands"];
  let found: KnownDocument | null = null;
  for (const k of order) {
    const d = KNOWN_DOCUMENTS.find((x) => x.kind === k)!;
    if (runOf(d)) {
      found = d;
      break;
    }
  }
  if (!found && content.includes("runuser -u opsx-diag")) found = KNOWN_DOCUMENTS[0];
  if (!found || !content.includes("allowedPattern"))
    return {
      kind: null,
      ok: false,
      detail: `${name} exists but isn't one of OpsX's documents (it doesn't run one fixed OpsX program with an argument pattern).`,
      fix: expected ? `Create ${name} from ${expected.source}; OpsX never uses AWS-RunShellScript.` : "Use one of OpsX's documents: " + DOCUMENT_NAMES.join(", ") + ".",
    };
  if (expected && expected.kind !== found.kind)
    return {
      kind: found.kind,
      ok: false,
      detail: `${name} is named like ${expected.label}, but it runs ${found.label}.`,
      fix: `Recreate ${name} from ${expected.source}.`,
    };
  if (p?.pattern && found.kind !== "diagnostic") {
    const rp = repeatProblem(p.pattern);
    let re: RegExp | null = null;
    try {
      re = rp ? null : new RegExp(p.pattern);
    } catch {
      re = null;
    }
    if (!re) return { kind: found.kind, ok: false, detail: rp ?? `${name}'s argument pattern isn't a valid regular expression.`, fix: `Recreate ${name} from ${found.source}.` };
    const wrongly = found.refuses.filter((x) => re!.test(x));
    const missing = found.accepts.filter((x) => !re!.test(x));
    if (wrongly.length)
      return { kind: found.kind, ok: false, detail: `${name}'s pattern accepts requests it must refuse (${wrongly[0]}).`, fix: `Recreate ${name} from ${found.source}.` };
    if (missing.length)
      return { kind: found.kind, ok: false, detail: `${name}'s pattern refuses requests OpsX sends (${missing[0]}): it's an older or edited copy.`, fix: `Update ${name} from ${found.source}.` };
  }
  return { kind: found.kind, ok: true, detail: `${name} only runs ${found.label}.` };
}
