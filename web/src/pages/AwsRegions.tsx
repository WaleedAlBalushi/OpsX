import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { feature } from "topojson-client";
import type { GeometryCollection, Topology } from "topojson-specification";
import land from "world-atlas/land-110m.json";
import { api } from "../api";
import { ErrorNote, Loading, useLoad } from "../ui";
import { sinceAgo } from "../console/ui";
import { DataTable } from "../console/ds";
import { Card, Tag } from "../console/deck";
import { typeLabel } from "./AwsDiscovery";
import { REGION_PLACE } from "./awsRegions";
import "./aws.css";

// Global Accounts & Regions: an interactive map of AWS Regions. Owner API: GET /api/aws/regions. Three facts are kept
// apart for every Region: enabled for the account (ec2:DescribeRegions), monitored by OpsX (its scope), and affected
// by an AWS Health event. The outline is Natural Earth land (world-atlas); points are each Region's city or country.

export interface RegionRow {
  region: string;
  enabled: boolean | null;
  monitored: boolean;
  excluded: boolean;
  resources: number;
  types: Array<{ type: string; n: number }>;
  instances: { total: number; ok: number; bad: number };
  alarms: Array<{ row: string; name: string | null }>;
  exposureHigh: number;
  findings: number;
  coverage: {
    complete: number;
    denied: number;
    failed: number;
    never: number;
    notEnabled: number;
    lastSuccess: string | null;
  };
  changes7d: number;
}
export interface RegionsData {
  accounts: Array<{
    id: string;
    name: string;
    awsAccount: string | null;
    regionMode: string;
    enabledKnown: boolean;
    enabledAt: string | null;
    regions: RegionRow[];
  }>;
  cost: {
    unit: string;
    byRegion: Array<{ region: string; amount: number }>;
    source: string;
    lastRefresh: string | null;
  } | null;
  health: {
    readable: boolean;
    state: string;
    note: string | null;
    events: Array<{
      row: string;
      region: string;
      service: string | null;
      code: string;
      status: string | null;
      scope: string | null;
      category: string | null;
      start: string | null;
      end: string | null;
    }>;
  };
}

// Shared with the V3 Regions page (app/pages/AwsRegions.tsx).
export const W = 1000;
const LAT_TOP = 84;
const LAT_BOTTOM = -58;
export const H = Math.round((W * (LAT_TOP - LAT_BOTTOM)) / 360);
export const px = (lon: number, lat: number): [number, number] => [
  ((lon + 180) / 360) * W,
  ((LAT_TOP - lat) / (LAT_TOP - LAT_BOTTOM)) * H,
];

// Land outline as one SVG path (equirectangular projection).
export function landPath(): string {
  const topo = land as unknown as Topology<{ land: GeometryCollection }>;
  const geo = feature(topo, topo.objects.land) as unknown as {
    features: Array<{
      geometry: { type: string; coordinates: number[][][] | number[][][][] };
    }>;
  };
  const parts: string[] = [];
  for (const f of geo.features) {
    const polys = (
      f.geometry.type === "Polygon"
        ? [f.geometry.coordinates]
        : f.geometry.coordinates
    ) as number[][][][];
    for (const poly of polys)
      for (const ring of poly) {
        const pts = ring
          .filter(([, lat]) => lat! >= LAT_BOTTOM - 5)
          .map(([lon, lat]) => px(lon!, Math.max(lat!, LAT_BOTTOM)));
        if (pts.length > 2)
          parts.push(
            `M${pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join("L")}Z`,
          );
      }
  }
  return parts.join("");
}

interface Merged {
  region: string;
  place: string | null;
  enabled: boolean | null; // any account
  monitored: boolean;
  rows: Array<RegionRow & { account: string; accountId: string }>;
  events: RegionsData["health"]["events"];
  cost: number | null;
}

export function AwsRegionsView() {
  const d = useLoad(() => api.get<RegionsData>("/aws/regions"), []);
  const [sel, setSel] = useState<string | null>(null);
  const path = useMemo(landPath, []);
  const x = d.data;
  const merged: Merged[] = useMemo(() => {
    if (!x) return [];
    const codes = new Set<string>([
      ...Object.keys(REGION_PLACE).filter(
        (r) => !r.startsWith("cn-") && !r.startsWith("us-gov-"),
      ),
      ...x.accounts.flatMap((a) => a.regions.map((r) => r.region)),
    ]);
    return [...codes].sort().map((region) => {
      const rows = x.accounts.flatMap((a) =>
        a.regions
          .filter((r) => r.region === region)
          .map((r) => ({ ...r, account: a.name, accountId: a.id })),
      );
      const known = x.accounts.filter((a) => a.enabledKnown);
      return {
        region,
        place: REGION_PLACE[region]?.place ?? null,
        enabled: rows.some((r) => r.enabled)
          ? true
          : known.length === x.accounts.length && x.accounts.length > 0
            ? false
            : null,
        monitored: rows.some((r) => r.monitored),
        rows,
        events: x.health.events.filter(
          (e) => e.region === region && e.status !== "closed",
        ),
        cost: x.cost?.byRegion.find((c) => c.region === region)?.amount ?? null,
      };
    });
  }, [x]);
  if (d.error) return <ErrorNote error={d.error} />;
  if (!x) return <Loading />;
  const pick =
    merged.find((m) => m.region === sel) ??
    merged.find((m) => m.monitored) ??
    null;
  const maxRes = Math.max(
    1,
    ...merged.map((m) => m.rows.reduce((s, r) => s + r.resources, 0)),
  );
  const globalEvents = x.health.events.filter(
    (e) => e.region === "global" && e.status !== "closed",
  );
  return (
    <div className="dk-page">
      <p className="aws-topo-fresh">
        <Tag
          tone={
            x.health.readable
              ? "ok"
              : x.health.state === "not_enabled"
                ? "unk"
                : "warn"
          }
        >
          {x.health.readable
            ? "AWS Health read"
            : x.health.state === "not_enabled"
              ? "AWS Health not available"
              : "AWS Health not read"}
        </Tag>
        <span>
          {x.health.readable
            ? `${x.health.events.filter((e) => e.status !== "closed").length} open or upcoming AWS Health event(s) in the last 14 days${globalEvents.length ? `, ${globalEvents.length} global` : ""}.`
            : (x.health.note ??
              "AWS service events come from the AWS Health API (health:DescribeEvents).")}{" "}
          A Region without an event marker isn't proven healthy when Health
          isn't read.
        </span>
      </p>
      <div className="dk-row">
        <Card
          title="AWS Regions"
          tag={<span className="dk-note">click a Region</span>}
        >
          <svg
            className="aws-map"
            viewBox={`0 0 ${W} ${H}`}
            role="group"
            aria-label="World map of AWS Regions"
          >
            <path d={path} className="aws-map-land" />
            {merged
              .filter((m) => REGION_PLACE[m.region])
              .sort((a, b) => Number(a.monitored) - Number(b.monitored))
              .map((m) => {
                const p = REGION_PLACE[m.region]!;
                const [cx, cy] = px(p.lon, p.lat);
                const res = m.rows.reduce((s, r) => s + r.resources, 0);
                const r = m.monitored
                  ? 6 + 8 * Math.sqrt(res / maxRes)
                  : m.enabled
                    ? 5
                    : 3;
                const bad = m.rows.some(
                  (x) => x.instances.bad || x.alarms.length,
                );
                const cls = m.monitored
                  ? "mon"
                  : m.enabled === true
                    ? "en"
                    : m.enabled === false
                      ? "off"
                      : "unk";
                return (
                  <g
                    key={m.region}
                    className={`aws-map-pt ${cls}${pick?.region === m.region ? " on" : ""}`}
                    transform={`translate(${cx},${cy})`}
                    role="button"
                    tabIndex={0}
                    aria-label={`${m.region} ${m.place ?? ""}: ${m.monitored ? "monitored by OpsX" : m.enabled ? "enabled, not monitored" : m.enabled === false ? "not enabled" : "enabled status unknown"}${m.events.length ? `, ${m.events.length} AWS Health event(s)` : ""}`}
                    onClick={() => setSel(m.region)}
                    onKeyDown={(e) =>
                      (e.key === "Enter" || e.key === " ") &&
                      (e.preventDefault(), setSel(m.region))
                    }
                  >
                    {m.events.length > 0 && (
                      <circle r={r + 6} className="aws-map-event" />
                    )}
                    <circle
                      r={r}
                      className={bad ? "aws-map-dot bad" : "aws-map-dot"}
                    />
                    {m.monitored && <text y={-r - 4}>{m.region}</text>}
                    <title>{`${m.region} · ${m.place ?? ""}`}</title>
                  </g>
                );
              })}
          </svg>
          <div className="aws-legend">
            <span>
              <i className="aws-map-key mon" /> Monitored by OpsX (size:
              resources read)
            </span>
            <span>
              <i className="aws-map-key en" /> Enabled in the account, not
              monitored
            </span>
            <span>
              <i className="aws-map-key off" /> Not enabled
            </span>
            <span>
              <i className="aws-map-key unk" /> Enabled or not: unknown
            </span>
            <span>
              <i className="aws-map-key ev" /> Open AWS Health event
            </span>
            <span>
              <i className="aws-map-key bad" /> Failing status check or alarm
            </span>
            <span className="dk-note">
              Map: Natural Earth land outline; Region points at their city or
              country (approximate).
            </span>
          </div>
        </Card>
        {pick && <RegionPanel m={pick} x={x} />}
      </div>
      <Card title="Every Region" wide>
        <DataTable
          rows={merged}
          rowKey={(m) => m.region}
          onRow={(m) => setSel(m.region)}
          selected={pick?.region ?? null}
          pageSize={40}
          columns={[
            {
              key: "r",
              head: "Region",
              cell: (m) => (
                <>
                  <span className="mono">{m.region}</span>{" "}
                  <span className="dk-note">
                    {m.place ?? "location not in OpsX's list"}
                  </span>
                </>
              ),
              sort: (m) => m.region,
            },
            {
              key: "e",
              head: "Enabled (AWS)",
              cell: (m) =>
                m.enabled === null ? (
                  <Tag tone="unk">Unknown</Tag>
                ) : m.enabled ? (
                  "Enabled"
                ) : (
                  <span className="dk-note">Not enabled</span>
                ),
            },
            {
              key: "m",
              head: "Monitored (OpsX)",
              cell: (m) =>
                m.monitored ? (
                  <Tag tone="info">Monitored</Tag>
                ) : (
                  <span className="dk-note">No</span>
                ),
            },
            {
              key: "n",
              head: "Resources read",
              cell: (m) =>
                m.monitored ? m.rows.reduce((s, r) => s + r.resources, 0) : "—",
              sort: (m) => m.rows.reduce((s, r) => s + r.resources, 0),
            },
            {
              key: "h",
              head: "AWS Health",
              cell: (m) =>
                m.events.length ? (
                  <Tag tone="warn">{m.events.length} event(s)</Tag>
                ) : x.health.readable ? (
                  "none open"
                ) : (
                  "not read"
                ),
            },
            {
              key: "c",
              head: "Cost this month",
              cell: (m) =>
                m.cost === null
                  ? "—"
                  : `${m.cost.toFixed(2)} ${x.cost?.unit ?? ""}`,
              sort: (m) => m.cost ?? -1,
            },
          ]}
        />
      </Card>
    </div>
  );
}

function RegionPanel({ m, x }: { m: Merged; x: RegionsData }) {
  const res = m.rows.reduce((s, r) => s + r.resources, 0);
  return (
    <Card title={`${m.region}${m.place ? ` · ${m.place}` : ""}`}>
      <ul className="dk-lines aws-timeline">
        <li>
          <Tag tone={m.enabled === null ? "unk" : m.enabled ? "ok" : "unk"}>
            {m.enabled === null
              ? "Unknown"
              : m.enabled
                ? "Enabled"
                : "Not enabled"}
          </Tag>
          <span>
            in the account{" "}
            <span className="aws-src aws-src-aws">
              AWS · ec2:DescribeRegions
            </span>
          </span>
        </li>
        <li>
          <Tag tone={m.monitored ? "info" : "unk"}>
            {m.monitored ? "Monitored" : "Not monitored"}
          </Tag>
          <span>by OpsX (the account's Region scope)</span>
        </li>
        <li>
          <Tag
            tone={m.events.length ? "warn" : x.health.readable ? "ok" : "unk"}
          >
            {m.events.length
              ? `${m.events.length} AWS event(s)`
              : x.health.readable
                ? "No open event"
                : "Health not read"}
          </Tag>
          <span>
            AWS Health{" "}
            <span className="aws-src aws-src-aws">
              AWS · health:DescribeEvents
            </span>
          </span>
        </li>
      </ul>
      {m.events.map((e) => (
        <p key={e.row} className="dk-note">
          <b>{e.service}</b> · {e.code} · {e.status} ·{" "}
          {e.scope === "ACCOUNT_SPECIFIC"
            ? "about this account's resources"
            : "AWS service event in the Region"}
          {e.start ? ` · from ${new Date(e.start).toLocaleString()}` : ""}
        </p>
      ))}
      {m.rows.length === 0 ? (
        <p className="dk-note">No account has resources or a scope here.</p>
      ) : (
        m.rows.map((r) => (
          <div key={r.accountId} className="aws-region-acct">
            <p>
              <b>{r.account}</b>
              {r.monitored ? "" : " · not monitored"}
            </p>
            {r.monitored && (
              <div className="dk-tiles">
                <span className="dk-tile">
                  Resources<b>{r.resources}</b>
                  <span>
                    {r.types
                      .slice(0, 3)
                      .map((t) => `${t.n} ${typeLabel(t.type).toLowerCase()}`)
                      .join(" · ") || "none read"}
                  </span>
                </span>
                <span className="dk-tile">
                  Instances
                  <b className={r.instances.bad ? "t-bad" : undefined}>
                    {r.instances.total}
                  </b>
                  <span>
                    {r.instances.ok} checks passed · {r.instances.bad} failing
                  </span>
                </span>
                <span className="dk-tile">
                  Security
                  <b className={r.exposureHigh ? "t-warn" : undefined}>
                    {r.exposureHigh} high
                  </b>
                  <span>{r.findings} AWS finding(s)</span>
                </span>
                <span className="dk-tile">
                  Coverage
                  <b
                    className={
                      r.coverage.denied || r.coverage.failed
                        ? "t-warn"
                        : undefined
                    }
                  >
                    {r.coverage.complete} read
                  </b>
                  <span>
                    {r.coverage.denied} refused · {r.coverage.never} not read
                    yet
                    {r.coverage.lastSuccess
                      ? ` · ${sinceAgo(r.coverage.lastSuccess)}`
                      : ""}
                  </span>
                </span>
                <span className="dk-tile">
                  Changes<b>{r.changes7d}</b>
                  <span>in 7 days</span>
                </span>
              </div>
            )}
            {r.alarms.map((a) => (
              <p key={a.row}>
                <Tag tone="bad">Alarm</Tag>{" "}
                <Link to={`/aws/resource/${a.row}`}>{a.name}</Link>
              </p>
            ))}
          </div>
        ))
      )}
      <p className="dk-note">
        Cost this month:{" "}
        {m.cost === null
          ? x.cost
            ? "none reported"
            : "no billing connection"
          : `${m.cost.toFixed(2)} ${x.cost?.unit ?? ""}`}
        {x.cost ? ` · ${x.cost.source}` : ""} · {res} resource(s) read.{" "}
        {m.monitored && (
          <Link to={`/aws/topology?region=${m.region}`}>
            Open its architecture
          </Link>
        )}
      </p>
    </Card>
  );
}
