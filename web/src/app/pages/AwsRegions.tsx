import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../../api";
import { useLoad } from "../../ui";
import { typeLabel } from "../../pages/AwsDiscovery";
import { H, landPath, px, W, type RegionRow, type RegionsData } from "../../pages/AwsRegions";
import { REGION_PLACE } from "../../pages/awsRegions";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { ErrorBlock, FilterChips, LoadingBlock, Section, StatStrip } from "../page";
import { agoText, StatusBadge, StatusIcon, type Tone } from "../status";
import { Pager, SortHead, useTable } from "../table";

// AWS · Accounts & access · Regions map (V3): "Where do our AWS accounts run, and which Regions does OpsX read?"
// Read only: GET /api/aws/regions. Three facts stay apart for every Region: enabled in the account
// (ec2:DescribeRegions), monitored by OpsX (its Region scope) and affected by an AWS Health event. Health not read
// means a Region without a marker is not proven healthy. Replaces the old AwsRegionsView inside V3; the map geometry
// (Natural Earth land, equirectangular) is shared with it.

interface Merged {
  region: string;
  place: string | null;
  enabled: boolean | null;
  monitored: boolean;
  rows: Array<RegionRow & { account: string; accountId: string }>;
  events: RegionsData["health"]["events"];
  cost: number | null;
  resources: number;
  bad: boolean;
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
const enabledWord = (m: Merged) => (m.enabled === null ? "Unknown" : m.enabled ? "Enabled" : "Not enabled");

function merge(x: RegionsData): Merged[] {
  const codes = new Set<string>([
    ...Object.keys(REGION_PLACE).filter((r) => !r.startsWith("cn-") && !r.startsWith("us-gov-")),
    ...x.accounts.flatMap((a) => a.regions.map((r) => r.region)),
  ]);
  const allKnown = x.accounts.length > 0 && x.accounts.every((a) => a.enabledKnown);
  return [...codes].sort().map((region) => {
    const rows = x.accounts.flatMap((a) => a.regions.filter((r) => r.region === region).map((r) => ({ ...r, account: a.name, accountId: a.id })));
    return {
      region,
      place: REGION_PLACE[region]?.place ?? null,
      enabled: rows.some((r) => r.enabled) ? true : allKnown ? false : null,
      monitored: rows.some((r) => r.monitored),
      rows,
      events: x.health.events.filter((e) => e.region === region && e.status !== "closed"),
      cost: x.cost?.byRegion.find((c) => c.region === region)?.amount ?? null,
      resources: rows.reduce((s, r) => s + r.resources, 0),
      bad: rows.some((r) => r.instances.bad || r.alarms.length),
    };
  });
}

export function RegionsMap() {
  const d = useLoad(() => api.get<RegionsData>("/aws/regions"), []);
  const [sel, setSel] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const path = useMemo(landPath, []);
  const x = d.data;
  const merged = useMemo(() => (x ? merge(x) : []), [x]);
  const shown = merged.filter((m) => (filter === "monitored" ? m.monitored : filter === "enabled" ? m.enabled === true : filter === "events" ? m.events.length > 0 : true));
  const table = useTable(shown, (m, k) => (k === "region" ? m.region : k === "resources" ? m.resources : m.cost ?? -1), {
    size: 40,
    initial: { key: "resources", dir: "desc" },
    resetOn: [filter],
  });
  if (d.error) return <ErrorBlock error={d.error} what="AWS Regions" />;
  if (!x) return <LoadingBlock rows={8} />;
  const pick = merged.find((m) => m.region === sel) ?? merged.find((m) => m.monitored) ?? null;
  const maxRes = Math.max(1, ...merged.map((m) => m.resources));
  const openEvents = x.health.events.filter((e) => e.status !== "closed");
  const global = openEvents.filter((e) => e.region === "global").length;
  const healthTone: Tone = x.health.readable ? (openEvents.length ? "warn" : "ok") : "unk";
  return (
    <div className="flex flex-col gap-4">
      {/* AWS Health first: without it, a Region with no marker is not proven healthy. */}
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
        <StatusBadge tone={healthTone} label={x.health.readable ? "AWS Health read" : x.health.state === "not_enabled" ? "AWS Health not available" : "AWS Health not read"} />
        <span className="text-muted-foreground">
          {x.health.readable
            ? `${plural(openEvents.length, "open or upcoming event")} in the last 14 days${global ? `, ${global} global` : ""}.`
            : "No marker on a Region proves nothing until AWS Health is read."}
          {!x.health.readable && x.health.note ? ` ${x.health.note}` : ""}
        </span>
      </p>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <Section title="AWS Regions" description="Select a Region on the map or in the list" flush>
          <div className="px-4 pb-4">
            <svg className="aws-map" viewBox={`0 0 ${W} ${H}`} role="group" aria-label="World map of AWS Regions">
              <path d={path} className="aws-map-land" />
              {merged
                .filter((m) => REGION_PLACE[m.region])
                .sort((a, b) => Number(a.monitored) - Number(b.monitored))
                .map((m) => {
                  const p = REGION_PLACE[m.region]!;
                  const [cx, cy] = px(p.lon, p.lat);
                  const r = m.monitored ? 6 + 8 * Math.sqrt(m.resources / maxRes) : m.enabled ? 5 : 3;
                  const cls = m.monitored ? "mon" : m.enabled === true ? "en" : m.enabled === false ? "off" : "unk";
                  return (
                    <g
                      key={m.region}
                      className={`aws-map-pt ${cls}${pick?.region === m.region ? " on" : ""}`}
                      transform={`translate(${cx},${cy})`}
                      role="button"
                      tabIndex={0}
                      aria-pressed={pick?.region === m.region}
                      aria-label={`${m.region} ${m.place ?? ""}: ${m.monitored ? "monitored by OpsX" : m.enabled ? "enabled, not monitored" : m.enabled === false ? "not enabled" : "enabled status unknown"}${m.events.length ? `, ${plural(m.events.length, "AWS Health event")}` : ""}`}
                      onClick={() => setSel(m.region)}
                      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), setSel(m.region))}
                    >
                      {m.events.length > 0 && <circle r={r + 6} className="aws-map-event" />}
                      <circle r={r} className={m.bad ? "aws-map-dot bad" : "aws-map-dot"} />
                      {m.monitored && <text y={-r - 4}>{m.region}</text>}
                      <title>{`${m.region} · ${m.place ?? ""}`}</title>
                    </g>
                  );
                })}
            </svg>
            <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-muted-foreground">
              <li><i className="aws-map-key mon" /> Monitored by OpsX (size: resources read)</li>
              <li><i className="aws-map-key en" /> Enabled, not monitored</li>
              <li><i className="aws-map-key off" /> Not enabled</li>
              <li><i className="aws-map-key unk" /> Enabled or not: unknown</li>
              <li><i className="aws-map-key ev" /> Open AWS Health event</li>
              <li><i className="aws-map-key bad" /> Failing status check or alarm</li>
            </ul>
            <p className="mt-1.5 text-xs text-muted-foreground">Natural Earth land outline; Region points at their city or country (approximate).</p>
          </div>
        </Section>
        {pick && <RegionPanel key={pick.region} m={pick} x={x} />}
      </div>

      <Section
        title="Every Region"
        description={`${shown.length} of ${merged.length}`}
        action={
          <FilterChips
            label="Regions shown"
            value={filter}
            onChange={setFilter}
            options={[
              { key: "", label: "All", count: merged.length },
              { key: "monitored", label: "Monitored", count: merged.filter((m) => m.monitored).length },
              { key: "enabled", label: "Enabled", count: merged.filter((m) => m.enabled === true).length },
              ...(x.health.readable ? [{ key: "events", label: "Health events", count: merged.filter((m) => m.events.length).length, tone: "warn" as Tone }] : []),
            ]}
          />
        }
        flush
      >
        <Table>
          <TableHeader>
            <TableRow>
              <SortHead table={table} k="region" className="pl-5">Region</SortHead>
              <TableHead>Enabled (AWS)</TableHead>
              <TableHead>Monitored (OpsX)</TableHead>
              <SortHead table={table} k="resources" first="desc" className="text-right">Resources read</SortHead>
              <TableHead>AWS Health</TableHead>
              <SortHead table={table} k="cost" first="desc" className="pr-5 text-right">Cost this month</SortHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {table.rows.map((m) => (
              <TableRow key={m.region} data-state={pick?.region === m.region ? "selected" : undefined} className="cursor-pointer" onClick={() => setSel(m.region)}>
                <TableCell className="pl-5">
                  <button type="button" onClick={() => setSel(m.region)} className="text-left font-mono text-sm hover:underline">{m.region}</button>
                  <span className="block text-xs text-muted-foreground">{m.place ?? "location not in OpsX's list"}</span>
                </TableCell>
                <TableCell className="text-sm">{m.enabled === null ? <StatusBadge tone="unk" label="Unknown" /> : m.enabled ? "Enabled" : <span className="text-muted-foreground">Not enabled</span>}</TableCell>
                <TableCell className="text-sm">{m.monitored ? <StatusBadge tone="info" label="Monitored" /> : <span className="text-muted-foreground">No</span>}</TableCell>
                <TableCell className="text-right tabular-nums">{m.monitored ? m.resources : "—"}</TableCell>
                <TableCell className="text-sm">{m.events.length ? <StatusBadge tone="warn" label={plural(m.events.length, "event")} /> : <span className="text-muted-foreground">{x.health.readable ? "none open" : "not read"}</span>}</TableCell>
                <TableCell className="pr-5 text-right tabular-nums">{m.cost === null ? "—" : `${m.cost.toFixed(2)} ${x.cost?.unit ?? ""}`}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <Pager table={table} noun="Regions" className="px-5 py-3" />
      </Section>
    </div>
  );
}

// The selected Region: the three facts apart, then what each account has there.
function RegionPanel({ m, x }: { m: Merged; x: RegionsData }) {
  return (
    <Section className="v3-fade self-start" title={m.region} description={m.place ?? undefined}>
      <div className="flex flex-col gap-4 text-sm">
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-2">
          <dt><StatusBadge tone={m.enabled ? "ok" : "unk"} label={enabledWord(m)} /></dt>
          <dd className="text-muted-foreground">in the account · <span className="font-mono text-xs">ec2:DescribeRegions</span></dd>
          <dt><StatusBadge tone={m.monitored ? "info" : "unk"} label={m.monitored ? "Monitored" : "Not monitored"} /></dt>
          <dd className="text-muted-foreground">by OpsX (the account's Region scope)</dd>
          <dt><StatusBadge tone={m.events.length ? "warn" : x.health.readable ? "ok" : "unk"} label={m.events.length ? plural(m.events.length, "AWS event") : x.health.readable ? "No open event" : "Health not read"} /></dt>
          <dd className="text-muted-foreground">AWS Health · <span className="font-mono text-xs">health:DescribeEvents</span></dd>
        </dl>
        {m.events.length > 0 && (
          <ul className="space-y-1.5">
            {m.events.map((e) => (
              <li key={e.row} className="flex items-start gap-2">
                <StatusIcon tone="warn" className="mt-0.5" />
                <span>
                  <span className="font-medium">{e.service}</span> · {e.code} · {e.status}
                  <span className="block text-xs text-muted-foreground">
                    {e.scope === "ACCOUNT_SPECIFIC" ? "about this account's resources" : "AWS service event in the Region"}
                    {e.start ? ` · from ${new Date(e.start).toLocaleString()}` : ""}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        )}
        {m.rows.length === 0 ? (
          <p className="text-muted-foreground">No account has resources or a scope here.</p>
        ) : (
          m.rows.map((r) => (
            <div key={r.accountId} className="space-y-2 border-t pt-3">
              <p className="font-medium">{r.account}{r.monitored ? "" : <span className="font-normal text-muted-foreground"> · not monitored</span>}</p>
              {r.monitored && (
                <StatStrip
                  className="lg:grid-cols-2"
                  items={[
                    { label: "Resources", value: r.resources, note: r.types.slice(0, 3).map((t) => `${t.n} ${typeLabel(t.type).toLowerCase()}`).join(" · ") || "none read" },
                    { label: "Instances", value: r.instances.total, tone: r.instances.bad ? "bad" : undefined, note: `${r.instances.ok} checks passed · ${r.instances.bad} failing` },
                    { label: "High exposure", value: r.exposureHigh, tone: r.exposureHigh ? "warn" : undefined, note: plural(r.findings, "AWS finding"), to: "/aws/security" },
                    { label: "Reads complete", value: r.coverage.complete, tone: r.coverage.denied || r.coverage.failed ? "warn" : undefined, note: `${r.coverage.denied} refused · ${r.coverage.never} not read yet${r.coverage.lastSuccess ? ` · ${agoText(r.coverage.lastSuccess)}` : ""}` },
                    { label: "Changes", value: r.changes7d, note: "in 7 days", to: "/aws/explore?view=changes" },
                  ]}
                />
              )}
              {r.alarms.length > 0 && (
                <ul className="space-y-1">
                  {r.alarms.map((a) => (
                    <li key={a.row} className="flex items-center gap-2">
                      <StatusIcon tone="bad" />
                      <Link to={`/aws/resource/${a.row}`} className="hover:underline">{a.name ?? a.row}</Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))
        )}
        <p className={cn("border-t pt-3 text-xs text-muted-foreground")}>
          Cost this month: {m.cost === null ? (x.cost ? "none reported" : "no billing connection") : `${m.cost.toFixed(2)} ${x.cost?.unit ?? ""}`}
          {x.cost ? ` · ${x.cost.source}` : ""} · {plural(m.resources, "resource")} read.
          {m.monitored && (
            <>
              {" "}
              <Link to={`/aws/explore?view=map&region=${m.region}`} className="text-primary hover:underline">Open its map</Link>
            </>
          )}
        </p>
      </div>
    </Section>
  );
}
