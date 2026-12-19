import { BadRequestException } from "@nestjs/common";

// What may be in a report document, and what a customer copy must not hold. Pure functions, so the rules are tested
// without a database. The page builds the document from what the engineer sees; this runs on the server for every
// document before it is shown as final, stored or sent, so isolation never depends on the page.
//
//  - every copy:    secrets are hidden.
//  - customer copy: parts marked internal, searches and commands are left out; a row, line or block that names another
//                   customer is left out whole; OpsX's own servers, AWS identifiers, addresses, file paths and staff
//                   names are replaced by what they are.

export type Audience = "internal" | "customer";
type Json = string | number | boolean | null | Json[] | { [k: string]: Json };
type Obj = { [k: string]: Json };

export interface CleanContext {
  audience: Audience;
  /** This report's customer. */
  customer: string | null;
  /** Every other customer's name the caller's account can see. */
  others: string[];
  /** Shared and internal server, connection and bucket names. */
  infrastructure: string[];
  /** OpsX users: [username, full name]. */
  staff: Array<[string, string]>;
}

export const MAX_BYTES = 900_000;
const KINDS = new Set(["text", "stats", "facts", "table", "list", "matrix", "bars", "lines", "lanes", "share", "finding", "image", "code"]);
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);

/** Refuse anything that isn't a report document. An image may only be an embedded PNG or SVG, never an address. */
export function checkDocument(v: unknown): Obj {
  const bad = (why: string): never => {
    throw new BadRequestException(`Not a report document: ${why}.`);
  };
  if (!isObj(v) || typeof v.title !== "string" || !v.title.trim() || !Array.isArray(v.sections)) return bad("a title and sections are required");
  if (v.title.length > 200) bad("the title is too long");
  if (v.sections.length > 80) bad("too many sections");
  for (const s of v.sections) {
    if (!isObj(s) || !Array.isArray(s.blocks)) return bad("a section has no blocks");
    for (const b of s.blocks) {
      if (!isObj(b) || typeof b.k !== "string" || !KINDS.has(b.k)) return bad("unknown content");
      if (b.k === "image" && !(typeof b.src === "string" && /^data:image\/(png|svg\+xml);base64,[A-Za-z0-9+/=]+$/.test(b.src))) return bad("an image must be embedded");
    }
  }
  return v;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// Names match as whole words: "Acme" isn't found inside "Acmeton".
const words = (list: string[]) => {
  const l = [...new Set(list.map((s) => s.trim()).filter((s) => s.length >= 3))].sort((a, b) => b.length - a.length);
  return l.length ? new RegExp(`(?<![\\p{L}\\p{N}])(?:${l.map(escape).join("|")})(?![\\p{L}\\p{N}])`, "giu") : null;
};

const SECRETS: Array<[RegExp, string]> = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g, "[hidden]"],
  [/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b|AGE-SECRET-KEY-1[0-9A-Z]+|\bxox[abpr]-[\w-]+|https:\/\/hooks\.slack\.com\/services\/\S+/g, "[hidden]"],
  [/\b(pass(?:word|wd)?|secret|token|api[_-]?key|access[_-]?key|client[_-]?secret)(["']?\s*=\s*["']?|["']\s*:\s*["'])[^\s"',;&]+/gi, "$1=[hidden]"],
  [/\b(authorization:\s*)(bearer|basic|splunk)\s+\S+/gi, "$1[hidden]"],
];
const INTERNAL: Array<[RegExp, string]> = [
  [/\barn:aws[\w-]*:[^\s,;)]+/g, "[AWS resource]"],
  [/\bs3:\/\/[^\s,;)]+/g, "[backup storage]"],
  [/\b(?:i|vol|sg|sgr|vpc|subnet|eni|snap|ami|rtb|igw|nat|eipalloc|tgw|acl|lt|mi|cmd|pl|vpce)-[0-9a-f]{8,17}\b/g, "[AWS identifier]"],
  // Twelve digits on their own; "123,456,789,012" and "0.123456789012" are measurements.
  [/(?<!\d|\d[.,])\d{12}(?!\d|[.,]\d)/g, "[AWS account]"],
  [/(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?::\d{2,5}|\/\d{1,2})?(?![\d.]*\d)/g, "[address]"],
  [/(?<![\w/])\/(?:opt|etc|var|home|usr|srv|root|tmp|mnt)\/[^\s,;)]+/g, "[path]"],
  [/\b[A-Z]:\\[^\s,;)]+/g, "[path]"],
  [/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, "[identifier]"],
];

const LISTS = ["rows", "items", "points"] as const;

export function cleanDocument(input: Obj, ctx: CleanContext): { doc: Obj; removed: number; masked: number } {
  let removed = 0;
  let masked = 0;
  const forCustomer = ctx.audience === "customer";
  const own = ctx.customer ? words([ctx.customer]) : null;
  // "Acme Bank" must not hide "Acme"'s rows from Acme Bank's own report, so its own name is taken out first.
  const others = forCustomer ? words(ctx.others) : null;
  const names = (v: Json): boolean => {
    if (!others) return false;
    others.lastIndex = 0;
    const s = typeof v === "string" ? v : JSON.stringify(v);
    return others.test(own ? s.replace(own, " ") : s);
  };
  const infra = forCustomer ? words(ctx.infrastructure.filter((n) => n.toLowerCase() !== ctx.customer?.toLowerCase())) : null;
  const people = forCustomer ? words(ctx.staff.map(([, n]) => n)) : null;
  const users = forCustomer ? ctx.staff.map(([u]) => u).filter((u) => u.length >= 2) : [];
  const byUser = users.length ? new RegExp(`(\\bby\\s+|·\\s+|^)(?:${users.map(escape).join("|")})(?=\\s*(?:·|,|$))`, "g") : null;
  const swap = (s: string, re: RegExp, to: string) =>
    s.replace(re, (...m: unknown[]) => {
      masked++;
      return to.replace(/\$(\d)/g, (_x, i: string) => String(m[Number(i)] ?? ""));
    });
  const text = (s: string): string => {
    let out = s;
    for (const [re, to] of SECRETS) out = swap(out, re, to);
    if (!forCustomer) return out;
    for (const [re, to] of INTERNAL) out = swap(out, re, to);
    if (infra) out = swap(out, infra, "[SOC infrastructure]");
    if (people) out = swap(out, people, "SOC engineer");
    if (byUser) out = swap(out, byUser, "$1SOC engineer");
    return out;
  };
  const walk = (v: Json): Json => (typeof v === "string" ? text(v) : Array.isArray(v) ? v.map(walk) : isObj(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)])) : v);

  const block = (b: Obj): Obj | null => {
    if (b.k === "image") {
      // Nobody can clean a picture: a customer gets it only when the text inside it needs no cleaning.
      if (!forCustomer) return b;
      const src = String(b.src);
      const inside = src.startsWith("data:image/svg") ? Buffer.from(src.slice(src.indexOf(",") + 1), "base64").toString("utf8").replace(/<style[\s\S]*?<\/style>|<[^>]*>/g, "\n") : null;
      const before = masked;
      const dirty = inside === null || names(inside) || text(inside) !== inside;
      masked = before;
      if (dirty || b.internal) {
        removed++;
        return { k: "text", text: "A diagram was left out of this copy because it shows internal details." };
      }
      return { ...(walk({ ...b, src: "" }) as Obj), src };
    }
    if (forCustomer && (b.internal === true || b.k === "code")) {
      removed++;
      return null;
    }
    let out = b;
    if (forCustomer)
      for (const key of LISTS) {
        const list = out[key];
        if (!Array.isArray(list)) continue;
        const kept = list.filter((r) => !(isObj(r) && r.internal === true) && !names(r));
        removed += list.length - kept.length;
        out = { ...out, [key]: kept };
      }
    if (names(out)) {
      removed++;
      return null;
    }
    return walk(out) as Obj;
  };

  const sections = (input.sections as Obj[]).flatMap((s) => {
    if (forCustomer && (s.internal === true || names(String(s.title ?? "")))) {
      removed++;
      return [];
    }
    const blocks = (s.blocks as Obj[]).map(block).filter((b): b is Obj => !!b);
    const { blocks: _b, ...head } = s;
    return blocks.length ? [{ ...(walk(head) as Obj), blocks }] : [];
  });
  const { sections: _s, ...rest } = input;
  const head: Obj = {};
  for (const [k, v] of Object.entries(rest)) {
    if (forCustomer && Array.isArray(v)) {
      const kept = v.filter((x) => !names(x));
      removed += v.length - kept.length;
      head[k] = walk(kept);
    } else if (forCustomer && names(v)) {
      removed++;
      head[k] = k === "title" ? `Report for ${ctx.customer}` : isObj(v) ? null : "";
    } else head[k] = walk(v);
  }
  if (forCustomer) head.page = null;
  return { doc: { ...head, audience: ctx.audience, sections }, removed, masked };
}
