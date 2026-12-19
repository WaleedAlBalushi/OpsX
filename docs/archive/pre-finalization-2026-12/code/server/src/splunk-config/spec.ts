// Setting explanations (Phase 4 §2, "contextual explanations where reliable"). The only source is Splunk's own .spec
// file for that .conf on that server (etc/system/README/<conf>.conf.spec): the version of Splunk that runs there says
// what the setting means. OpsX doesn't write or guess explanations; when the spec has no entry, it says so.

export interface SpecEntry {
  /** The stanza the entry is listed under in the spec ("default", "monitor://<path>", …), or null before any stanza. */
  stanza: string | null;
  /** The setting as the spec writes it, e.g. "host" or "TRANSFORMS-<class>". */
  key: string;
  /** What the spec says the value is, e.g. "<string>" or "<boolean>". */
  type: string;
  /** The "* …" lines under it, joined. */
  text: string;
  /** "Default: …" when the spec states one. */
  default: string | null;
}

const ENTRY = /^([^\s=#*][^\s=]*)\s*=\s*(.*)$/;

/** Reads a .spec file into its setting entries (stanza headers, "key = <type>", then "* description" lines). */
export function parseSpec(text: string): SpecEntry[] {
  const out: SpecEntry[] = [];
  let stanza: string | null = null;
  let cur: SpecEntry | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\s+$/, "");
    if (!line) continue;
    const h = /^\[(.+)\]$/.exec(line);
    if (h) {
      stanza = h[1];
      cur = null;
      continue;
    }
    if (line.startsWith("#")) continue;
    if (/^\s*\*/.test(line)) {
      if (cur) {
        const t = line.replace(/^\s*\*\s?/, "");
        cur.text = cur.text ? `${cur.text}\n${t}` : t;
        const d = /^Default(?: value)?:\s*(.*)$/i.exec(t);
        if (d && cur.default === null) cur.default = d[1].trim().slice(0, 300);
      }
      continue;
    }
    if (/^\s/.test(line)) {
      // Indented continuation of a description.
      if (cur) cur.text += ` ${line.trim()}`;
      continue;
    }
    const m = ENTRY.exec(line);
    if (m) {
      cur = { stanza, key: m[1], type: m[2].trim().slice(0, 200), text: "", default: null };
      out.push(cur);
    } else cur = null;
  }
  return out;
}

const pattern = (key: string) =>
  new RegExp(`^${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/<[^>]*>/g, ".+").replace(/\\\*/g, ".*")}$`, "i");

/** A concrete stanza name matches a spec stanza (both may use <placeholders>, e.g. monitor://<path>). */
function stanzaMatches(spec: string | null, actual: string | null): boolean {
  if (spec === null || actual === null) return false;
  if (spec === actual) return true;
  return /<[^>]+>/.test(spec) && pattern(spec).test(actual);
}

/**
 * The spec entries for one setting: an exact key wins over a pattern (TRANSFORMS-<class>); one listed under a
 * matching stanza wins over one listed elsewhere. Returns the best matches first (at most 3).
 */
export function explain(entries: SpecEntry[], key: string, stanza: string | null): SpecEntry[] {
  const k = key.trim();
  const scored = entries
    .map((e) => {
      const exact = e.key.toLowerCase() === k.toLowerCase();
      if (!exact && !(/<[^>]+>|\*/.test(e.key) && pattern(e.key).test(k))) return null;
      const where = stanzaMatches(e.stanza, stanza) ? 2 : e.stanza === "default" || e.stanza === null ? 1 : 0;
      return { e, score: (exact ? 10 : 0) + where };
    })
    .filter((x): x is { e: SpecEntry; score: number } => !!x)
    .sort((a, b) => b.score - a.score);
  const seen = new Set<string>();
  const out: SpecEntry[] = [];
  for (const { e } of scored) {
    const id = `${e.stanza}|${e.key}|${e.text.slice(0, 80)}`;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ ...e, text: e.text.slice(0, 2000) });
    if (out.length >= 3) break;
  }
  return out;
}
