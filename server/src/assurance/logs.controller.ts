import {
  BadRequestException,
  Controller,
  Get,
  NotFoundException,
  Param,
  Query,
} from "@nestjs/common";
import {
  isComponent,
  isFilterText,
  isLevel,
  isSigId,
  LEVELS,
  parseRange,
  patternsSpl,
  readChart,
  readLines,
  readPatterns,
  spanFor,
} from "../connectors/splunkd-log";
import { uuid } from "../validate";
import { loadSplunkTarget } from "./discovery";
import {
  classify,
  explain,
  noiseReason,
  rankPatterns,
  worthALook,
} from "./splunkd-patterns";

// Splunk logs (splunkd.log) per Splunk server: what went wrong inside Splunk, noise removed.
// Read through Splunk's own _internal index with the connection's read-only token — no shell access.

const LINE_PAGE = 100;
const cache = new Map<string, { at: number; value: unknown }>();
async function cached<T>(key: string, ms: number, load: () => Promise<T>) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ms) return hit.value as T;
  const value = await load();
  cache.set(key, { at: Date.now(), value });
  if (cache.size > 200) cache.delete(cache.keys().next().value!);
  return value;
}

function range(raw: unknown) {
  const r = parseRange(raw ?? "1d");
  if (!r) throw new BadRequestException("Range must be 4h or 1d to 30d.");
  return r;
}

@Controller("logs/splunkd")
export class LogsController {
  // One Splunk's splunkd.log as patterns: new, rising, steady and known noise.
  @Get(":id")
  async summary(@Param("id") id: string, @Query("range") rawRange?: string) {
    const r = range(rawRange);
    const conn = await loadSplunkTarget(uuid(id));
    if (!conn) throw new NotFoundException();
    const span = spanFor(r.hours);
    const read = await cached(
      `p:${conn.id}:${rawRange}`,
      3 * 60_000,
      async () => ({
        patterns: await readPatterns(conn.target, r.earliest),
        chart: await readChart(conn.target, r.earliest, span),
        at: new Date().toISOString(),
      }),
    );
    const base = {
      connection: { id: conn.id, name: conn.name },
      range: rawRange ?? "1d",
      span,
      readAt: read.at,
      source: `${conn.name} · index=_internal sourcetype=splunkd (splunkd.log) · FATAL, CRIT, ERROR, WARN`,
      spl: patternsSpl(),
    };
    if (!read.patterns.ok)
      return {
        ...base,
        error: `${read.patterns.kind.replace("_", " ")}: ${read.patterns.detail}`,
        // the kind on its own, so the page says which of connection, sign-in, permission, slow search or
        // missing data it was, and what to do.
        errorKind: read.patterns.kind,
      };
    const now = new Date();
    const patterns = rankPatterns(
      read.patterns.value.map((p) => ({
        ...p,
        class: classify(p, r.hours, now),
      })),
    ).map((p) => ({
      ...p,
      worth: worthALook(p.level, p.class),
      noise: noiseReason(p),
      ...explain(p.component),
    }));
    const sum = (f: (p: (typeof patterns)[number]) => boolean) =>
      patterns.filter(f).reduce((n, p) => n + p.count, 0);
    return {
      ...base,
      error: null,
      totals: {
        errors: sum((p) => p.level !== "WARN"),
        warnings: sum((p) => p.level === "WARN"),
        patterns: patterns.length,
        worth: patterns.filter((p) => p.worth).length,
        fresh: patterns.filter((p) => p.class === "new" || p.class === "rising")
          .length,
        hidden: sum((p) => !p.worth),
      },
      // Patterns are capped at 300; counts beyond them are not lost but are not listed.
      capped: patterns.length >= 300,
      chart: read.chart.ok
        ? read.chart.value.map((c) => ({ start: c.start, ...c.counts }))
        : null,
      levels: LEVELS,
      patterns,
    };
  }

  // The real lines: all of them in the range, or one pattern, level, component or text.
  @Get(":id/lines")
  async lines(
    @Param("id") id: string,
    @Query("range") rawRange?: string,
    @Query("level") level?: string,
    @Query("component") component?: string,
    @Query("pattern") sigId?: string,
    @Query("q") text?: string,
    @Query("offset") rawOffset?: string,
  ) {
    const r = range(rawRange);
    if (level && !isLevel(level))
      throw new BadRequestException("Unknown level.");
    if (component && !isComponent(component))
      throw new BadRequestException("Invalid component.");
    if (sigId && !isSigId(sigId))
      throw new BadRequestException("Invalid pattern id.");
    if (text && !isFilterText(text))
      throw new BadRequestException(
        "Search text: letters, digits, space and . : / = - only (max 60).",
      );
    const offset = Math.min(
      5000,
      Math.max(0, Math.floor(Number(rawOffset) || 0)),
    );
    const conn = await loadSplunkTarget(uuid(id));
    if (!conn) throw new NotFoundException();
    const res = await readLines(conn.target, r.earliest, {
      level: level as never,
      component: component || undefined,
      sigId: sigId || undefined,
      text: text || undefined,
      offset,
      limit: LINE_PAGE,
    });
    if (!res.ok)
      return {
        error: `${res.kind.replace("_", " ")}: ${res.detail}`,
        lines: [],
        more: false,
      };
    return {
      error: null,
      lines: res.value.slice(0, LINE_PAGE),
      more: res.value.length > LINE_PAGE,
      offset,
    };
  }
}
