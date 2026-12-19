import { inflateSync } from "node:zlib";

// Server File Explorer (ADR-0015), the pure part: how OpsX talks to the read-only file reader on a server (one verb +
// one base64url JSON argument; one compressed JSON answer), and the path rules OpsX checks before sending (the reader
// on the server enforces them too, plus the OS permissions of its unprivileged user).

export const FS_VERBS = ["info", "list", "read", "find", "stat"] as const;
export type FsVerb = (typeof FS_VERBS)[number];
export const FS_MARK = "OPSXFS1 ";

export type FsErrorCode = "refused" | "denied" | "failed" | "not_set_up" | "bad_answer";
export class FsError extends Error {
  constructor(
    readonly code: FsErrorCode,
    message: string,
  ) {
    super(message);
  }
}

// Mirrors of the reader's never-shown rules (defence in depth; the reader is the boundary).
const EXCLUDED = ["proc", "sys", "dev", "run"];
const NEVER = new Set(["etc/shadow", "etc/shadow-", "etc/gshadow", "etc/gshadow-", "etc/security/opasswd", "etc/sudoers"]);
const NEVER_NAMES = new Set(["id_rsa", "id_dsa", "id_ecdsa", "id_ed25519", ".netrc", ".pgpass", ".git-credentials", ".bash_history", ".zsh_history", "splunk.secret"]);

/** A request path relative to "/" ("" = the root). Throws for traversal, control characters, excluded or never-shown paths. */
export function cleanFsPath(p: unknown): string {
  if (typeof p !== "string" || p.length > 4096 || p.includes("\0")) throw new FsError("refused", "Not a valid path.");
  const rel = p.trim().replace(/^\/+|\/+$/g, "");
  if (rel === "") return "";
  const parts = rel.split("/");
  // eslint-disable-next-line no-control-regex
  if (parts.some((s) => s === "" || s === "." || s === ".." || /[\x00-\x1f]/.test(s))) throw new FsError("refused", "Not a valid path.");
  if (EXCLUDED.includes(parts[0])) throw new FsError("refused", `/${parts[0]} is always excluded from the file reader.`);
  if (NEVER.has(rel) || NEVER_NAMES.has(parts[parts.length - 1].toLowerCase()))
    throw new FsError("refused", "That file is protected (credentials, keys or history); OpsX never shows it.");
  return rel;
}

export function fsRequestArgv(verb: FsVerb, args: Record<string, unknown> = {}): string[] {
  const s = Buffer.from(JSON.stringify(args), "utf8").toString("base64url");
  if (s.length > 6000) throw new FsError("refused", "The request is too long.");
  return [verb, s];
}

/** The reader's answer, or an FsError that says plainly what went wrong. */
export function decodeFs(r: { exitCode: number | null; stdout: string; stderr: string; truncated?: boolean }): Record<string, unknown> {
  const line = r.stdout.split(/\r?\n/).find((l) => l.startsWith(FS_MARK));
  if (!line) {
    const why = (r.stderr || r.stdout).trim().slice(0, 300);
    if (r.exitCode === 3) throw new FsError("not_set_up", `The file reader isn't set up on the server: ${why || "no detail"}.`);
    if (r.exitCode === 2) throw new FsError("refused", `The file reader refused the request: ${why || "no detail"}.`);
    if (r.truncated) throw new FsError("bad_answer", "The reader's answer was cut off (too large for the channel).");
    throw new FsError("bad_answer", `The channel answered, but not as the OpsX file reader (exit ${r.exitCode}): ${why || "no output"}.`);
  }
  let v: unknown;
  try {
    v = JSON.parse(inflateSync(Buffer.from(line.slice(FS_MARK.length).trim(), "base64")).toString("utf8"));
  } catch {
    throw new FsError("bad_answer", "The reader's answer couldn't be decoded (cut off or damaged).");
  }
  if (!v || typeof v !== "object") throw new FsError("bad_answer", "The reader's answer wasn't an object.");
  const o = v as Record<string, unknown>;
  if (typeof o.error === "string") {
    const code: FsErrorCode = o.code === "refused" ? "refused" : o.code === "denied" ? "denied" : "failed";
    throw new FsError(code, code === "denied" ? `Permission denied: ${o.error.replace(/^permission denied:? ?/, "") || "the reader user can't read this"}.` : code === "refused" ? `Refused on the server: ${o.error}.` : `The reader failed: ${o.error}.`);
  }
  return o;
}
