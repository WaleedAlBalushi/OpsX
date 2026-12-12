import { feature } from "topojson-client";
import type { GeometryCollection, Topology } from "topojson-specification";
import land from "world-atlas/land-110m.json";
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

