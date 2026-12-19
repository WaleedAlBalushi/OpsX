// "Why?" for ingestion: which sources make up today's usage and what changed since yesterday. Pure — no I/O.

import type { UsageRow } from "../connectors/splunk-reads";

const MIB = 1024 * 1024;
const round = (n: number) => Math.round(n * 100) / 100;

export interface Contributor {
  name: string;
  todayMib: number;
  yesterdayMib: number;
  sharePercent: number;
}

export interface UsageWhy {
  // Same window both days: local midnight → now, and the same hours yesterday.
  todayMib: number;
  yesterdayMib: number;
  sourcetypes: Contributor[];
  hosts: Contributor[];
  hours: Array<{ start: string; mib: number }>;
  summary: string;
}

function top(
  rows: UsageRow[],
  key: "sourcetype" | "host",
  total: number,
): Contributor[] {
  const by = new Map<string, { today: number; yesterday: number }>();
  for (const r of rows) {
    const name = r[key] || "(not recorded by Splunk)";
    const e = by.get(name) ?? { today: 0, yesterday: 0 };
    e[r.day === "today" ? "today" : "yesterday"] += r.bytes;
    by.set(name, e);
  }
  return [...by.entries()]
    .map(([name, e]) => ({
      name,
      todayMib: round(e.today / MIB),
      yesterdayMib: round(e.yesterday / MIB),
      sharePercent: total ? Math.round((e.today / total) * 100) : 0,
    }))
    .sort((a, b) => b.todayMib - a.todayMib)
    .slice(0, 5);
}

export function explainUsage(
  rows: UsageRow[],
  hours: Array<{ start: Date; bytes: number }>,
): UsageWhy {
  const sum = (day: string) =>
    rows.filter((r) => r.day === day).reduce((n, r) => n + r.bytes, 0);
  const today = sum("today");
  const yesterday = sum("yesterday");
  const sourcetypes = top(rows, "sourcetype", today);
  const hosts = top(rows, "host", today);
  const growth = [...sourcetypes].sort(
    (a, b) => b.todayMib - b.yesterdayMib - (a.todayMib - a.yesterdayMib),
  )[0];

  const parts: string[] = [];
  if (yesterday > 0) {
    const change = Math.round(((today - yesterday) / yesterday) * 100);
    parts.push(
      `Same time yesterday: ${round(yesterday / MIB)} MiB, today ${round(today / MIB)} MiB (${change >= 0 ? "+" : ""}${change}%).`,
    );
  } else parts.push("Nothing was counted at the same time yesterday.");
  if (sourcetypes[0])
    parts.push(
      `Largest: sourcetype ${sourcetypes[0].name} (${sourcetypes[0].sharePercent}%)` +
        (hosts[0]
          ? `, host ${hosts[0].name} (${hosts[0].sharePercent}%).`
          : "."),
    );
  if (growth && growth.todayMib - growth.yesterdayMib > 0.5 && yesterday > 0)
    parts.push(
      `Biggest increase: ${growth.name} ${growth.yesterdayMib} → ${growth.todayMib} MiB.`,
    );

  return {
    todayMib: round(today / MIB),
    yesterdayMib: round(yesterday / MIB),
    sourcetypes,
    hosts,
    hours: hours
      .sort((a, b) => a.start.getTime() - b.start.getTime())
      .map((h) => ({
        start: h.start.toISOString(),
        mib: round(h.bytes / MIB),
      })),
    summary: parts.join(" "),
  };
}
