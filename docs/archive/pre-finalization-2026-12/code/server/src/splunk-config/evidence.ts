import { createHash } from "node:crypto";
import type { BtoolAnswer } from "./protocol";

// Evidence excerpts (pure): the lines kept from a file window, and a readable text form of an effective view.

export const MAX_EVIDENCE = 64 * 1024;
export const MAX_LINES = 400;
export const sha = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");

/** Lines from..to (1-based, inclusive) of a window's text; the whole window when no range. Bounded. */
export function excerpt(text: string, from?: number | null, to?: number | null): { content: string; lines: string | null } {
  const all = text.replace(/\n$/, "").split("\n");
  let a = 1;
  let b = all.length;
  if (from && to) {
    a = Math.max(1, Math.min(from, to));
    b = Math.min(all.length, Math.max(from, to));
    if (a > all.length) return { content: "", lines: null };
  }
  if (b - a + 1 > MAX_LINES) b = a + MAX_LINES - 1;
  let content = all.slice(a - 1, b).join("\n");
  if (Buffer.byteLength(content, "utf8") > MAX_EVIDENCE) content = Buffer.from(content, "utf8").subarray(0, MAX_EVIDENCE - 100).toString("utf8").replace(/�*$/, "") + "\n… (cut at 64 KB)";
  return { content, lines: from && to ? `${a}-${b}` : null };
}

/** btool's merged result as text: each stanza, each setting with the file it came from. */
export function effectiveText(b: BtoolAnswer): string {
  const out: string[] = [`# btool ${b.conf} list${b.stanza ? ` [${b.stanza}]` : ""}${b.app ? ` --app=${b.app}` : ""} --debug (secrets hidden on the server)`];
  for (const s of b.stanzas) {
    out.push(`[${s.name}]    # header in ${b.files[s.file] ?? "?"}`);
    for (const [k, v, f] of s.settings ?? []) out.push(`${k} = ${v}    # ${b.files[f] ?? "?"}`);
    if (!s.settings && s.count) out.push(`# ${s.count} settings not sent (too many); capture one stanza instead`);
  }
  let text = out.join("\n");
  if (Buffer.byteLength(text, "utf8") > MAX_EVIDENCE) text = Buffer.from(text, "utf8").subarray(0, MAX_EVIDENCE - 100).toString("utf8") + "\n… (cut at 64 KB)";
  return text;
}
