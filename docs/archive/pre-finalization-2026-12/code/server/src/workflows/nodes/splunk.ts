import { query } from "../../db";
import {
  loadSplunkTarget,
  type ConnectionTarget,
} from "../../assurance/discovery";
import { readHealth } from "../../connectors/splunk-reads";
import { search } from "../../connectors/splunk";
import { checkSpl, normalizeSpl, windowHours, withSlot } from "../spl";
import type { NodeContext, NodeType } from "../types";

// Splunk nodes (class 1, diagnostic). They reuse the customer's existing Splunk connection (read-only token, pinned
// certificate). Custom searches go through the layered checks in spl.ts before anything runs.

// Which connection: the one chosen in the node, else the target's own (a Splunk environment), else the target
// customer's first working connection.
async function connectionFor(c: NodeContext): Promise<ConnectionTarget> {
  const chosen = String(c.config.connection ?? "");
  let id = chosen && chosen !== "auto" ? chosen : null;
  if (!id && c.target?.type === "splunk_environment") id = c.target.key;
  if (!id && c.target?.customerId) {
    const k = await query<{ id: string }>(
      "SELECT id FROM connections WHERE kind = 'splunk' AND customer_id = $1 AND status IN ('ok', 'partial') ORDER BY name LIMIT 1",
      [c.target.customerId],
    );
    id = k[0]?.id ?? null;
  }
  if (!id)
    throw new Error(
      "No working Splunk connection for this target. Choose one, or run the Connection Doctor.",
    );
  const t = await loadSplunkTarget(id);
  if (!t) throw new Error("That Splunk connection no longer exists.");
  return t;
}

const rowsOf = (v: unknown): Array<Record<string, unknown>> => {
  const r = (v as { results?: unknown })?.results;
  return Array.isArray(r) ? (r as Array<Record<string, unknown>>) : [];
};

export const searchNode: NodeType = {
  type: "splunk.search",
  version: 1,
  title: "Splunk search",
  category: "Splunk",
  class: "diagnostic",
  description:
    "Runs your own SPL on the target's Splunk, read-only. Splunk parses it first; only read commands are allowed, at every subsearch level, within time, result and runtime limits.",
  fields: [
    {
      key: "spl",
      label: "Search (SPL)",
      kind: "spl",
      required: true,
      expressions: true,
      help: "e.g. index=main host={{ target.name }} | stats count by sourcetype",
    },
    {
      key: "earliest",
      label: "From",
      kind: "text",
      default: "-1h",
      help: "Relative, e.g. -15m, -24h, -1d@d",
    },
    { key: "latest", label: "To", kind: "text", default: "now" },
    {
      key: "maxResults",
      label: "Max rows",
      kind: "number",
      default: 1000,
      min: 1,
      max: 10000,
    },
    {
      key: "connection",
      label: "Splunk",
      kind: "connection",
      connectionKind: "splunk",
      default: "auto",
      help: "Auto = the target's own Splunk.",
    },
  ],
  targets: ["splunk_environment", "customer", "host", "index"],
  retrySafe: true,
  validate: (c) =>
    windowHours(String(c.earliest ?? "-1h"), String(c.latest ?? "now")) ===
      null && !String(c.earliest ?? "").includes("{{")
      ? ["From / To must be relative times like -1h and now."]
      : [],
  // A dry run asks Splunk to parse and checks it, without running the search.
  dryRun: async (c) => {
    const k = await connectionFor(c);
    const check = await checkSpl(k.target, String(c.config.spl ?? ""));
    if (!check.ok) throw new Error(`Refused (${check.layer}): ${check.reason}`);
    return {
      output: {
        wouldRun: normalizeSpl(String(c.config.spl)),
        on: k.name,
        commands: check.commands,
      },
      evidence: {
        checked: "Splunk parser + allow-list",
        commands: check.commands,
      },
    };
  },
  execute: async (c) => {
    const k = await connectionFor(c);
    const spl = normalizeSpl(String(c.config.spl ?? ""));
    const earliest = String(c.config.earliest || "-1h");
    const latest = String(c.config.latest || "now");
    const hours = windowHours(earliest, latest);
    if (hours === null)
      throw new Error("From / To must be relative times like -1h and now.");
    if (hours > c.limits.splunkMaxWindowHours)
      throw new Error(
        `The time range is ${hours} h; the limit is ${c.limits.splunkMaxWindowHours} h.`,
      );
    const check = await checkSpl(k.target, spl);
    if (!check.ok) throw new Error(`Refused (${check.layer}): ${check.reason}`);
    const max = Math.min(
      Number(c.config.maxResults) || 1000,
      c.limits.splunkMaxResults,
    );
    const started = Date.now();
    const r = await withSlot(
      `splunk:${k.id}`,
      c.limits.splunkConcurrency,
      c.signal,
      () =>
        search(
          k.target,
          spl,
          earliest,
          latest,
          {
            connectMs: 5000,
            readMs: (c.limits.splunkMaxSeconds + 15) * 1000,
            retries: 0,
          },
          {
            max_count: String(max),
            max_time: String(c.limits.splunkMaxSeconds),
            count: String(max),
          },
        ),
    );
    if (!r.ok)
      throw new Error(`Splunk: ${r.kind.replace("_", " ")} — ${r.detail}`);
    const rows = rowsOf(r.value).slice(0, max);
    const fields = [
      ...new Set(
        rows
          .flatMap((x) => Object.keys(x))
          .filter((f) => !f.startsWith("_") || f === "_time"),
      ),
    ].slice(0, 50);
    return {
      output: { rows, count: rows.length, fields, first: rows[0] ?? null },
      evidence: {
        spl,
        earliest,
        latest,
        connection: k.name,
        commands: check.commands,
        durationMs: Date.now() - started,
        rows: rows.length,
        capped: rows.length >= max,
      },
    };
  },
};

export const healthNode: NodeType = {
  type: "splunk.health",
  version: 1,
  title: "Splunk health",
  category: "Splunk",
  class: "diagnostic",
  description:
    "Reads Splunk's own health report (splunkd features: green, yellow, red) from the target's Splunk.",
  fields: [
    {
      key: "connection",
      label: "Splunk",
      kind: "connection",
      connectionKind: "splunk",
      default: "auto",
      help: "Auto = the target's own Splunk.",
    },
  ],
  targets: ["splunk_environment", "customer", "host", "index"],
  retrySafe: true,
  dryRun: async (c) => {
    const k = await connectionFor(c);
    return {
      output: {
        wouldRead: "/services/server/health/splunkd/details",
        on: k.name,
      },
    };
  },
  execute: async (c) => {
    const k = await connectionFor(c);
    const r = await readHealth(k.target);
    if (!r.ok)
      throw new Error(`Splunk: ${r.kind.replace("_", " ")} — ${r.detail}`);
    const notGreen = r.value.features.filter((f) => f.health !== "green");
    return {
      output: {
        health: r.value.health,
        features: r.value.features.length,
        red: notGreen.filter((f) => f.health === "red").length,
        yellow: notGreen.filter((f) => f.health === "yellow").length,
        notGreen,
      },
      evidence: { source: `${k.name} · server/health/splunkd/details` },
    };
  },
};

export const SPLUNK_NODES = [searchNode, healthNode];
