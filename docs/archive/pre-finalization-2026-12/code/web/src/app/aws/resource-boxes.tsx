import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import {
  Activity, Archive, BellRing, Boxes, Building2, Camera, ChevronRight, Cpu, Database, FileJson, HardDrive, KeyRound, Lock, LockOpen, Network, Server, ShieldAlert, Zap,
} from "lucide-react";
import type { R360 } from "../../pages/AwsResource360";
import { InstanceCharts } from "../../pages/AwsOperations";
import { typeLabel } from "../../pages/AwsDiscovery";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { agoText, StatusIcon, type Tone } from "../status";
import { Box, CapacityBar, Drawer, Facts, Glyph, Pill, type Accent } from "../workspace";

// Resource details, part 3 (owner review): the parts of one AWS resource's page. A strip of signals first (what is
// happening), then what needs attention in four layers (what, why it matters, what to do, the evidence), then boxes that
// stay open: storage with allocated capacity apart from measured use, health and metrics, identity, OpsX context and the
// configuration. Raw AWS records open in a drawer. Nothing here is estimated: a value OpsX didn't read is "not read".

const TONE: Record<string, Tone> = { ok: "ok", warn: "warn", bad: "bad", unk: "unk", info: "info", muted: "unk" };

export function lookOfType(type: string): { icon: typeof Cpu; accent: Accent } {
  if (type === "ec2_instance" || type === "autoscaling_group" || type === "ecs_cluster" || type === "eks_cluster") return { icon: Server, accent: "compute" };
  if (type === "lambda_function") return { icon: Zap, accent: "compute" };
  if (type === "ebs_volume" || type === "efs_file_system") return { icon: HardDrive, accent: "storage" };
  if (type === "ebs_snapshot" || type === "ami" || type === "backup_vault") return { icon: Camera, accent: "storage" };
  if (type.startsWith("s3")) return { icon: Archive, accent: "storage" };
  if (type.startsWith("rds") || type.startsWith("dynamodb")) return { icon: Database, accent: "database" };
  if (type.startsWith("iam")) return { icon: KeyRound, accent: "identity" };
  if (type.includes("finding") || type.startsWith("kms") || type.startsWith("waf")) return { icon: ShieldAlert, accent: "security" };
  if (type.startsWith("cloudwatch") || type.startsWith("cloudtrail") || type.startsWith("config")) return { icon: Activity, accent: "monitoring" };
  if (["vpc", "subnet", "route_table", "internet_gateway", "nat_gateway", "security_group", "network_acl", "network_interface", "elastic_ip", "load_balancer", "target_group", "vpc_endpoint", "transit_gateway", "vpn_connection"].includes(type))
    return { icon: Network, accent: "network" };
  return { icon: Boxes, accent: "neutral" };
}

const gib = (n: number) => (n >= 1024 ? `${(n / 1024).toFixed(n >= 10240 ? 0 : 1)} TiB` : `${Math.round(n)} GiB`);
const bytes = (n: number) => {
  const u = ["B", "KB", "MB", "GB", "TB"];
  let v = n, i = 0;
  while (v >= 1000 && i < u.length - 1) { v /= 1000; i++; }
  return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1)} ${u[i]}`;
};
const OPEN = (c: string) => c === "0.0.0.0/0" || c === "::/0";
const WEB = new Set([80, 443]);

// ---- What needs attention -------------------------------------------------------------------------------------------

export interface Concern { key: string; tone: Tone; what: string; why: string; todo: ReactNode; evidence: string[] }

/** Everything on this resource that needs a look, worst first. Only from what AWS (or the server) reported. */
export function concernsOf(x: R360): Concern[] {
  const out: Concern[] = [];
  const r = x.resource;
  if (x.health.tone === "bad")
    out.push({ key: "health", tone: "bad", what: x.health.word, why: "AWS reports a failed status check: the instance or its host isn't working normally.", todo: "System check failed: stop and start the instance to move it to healthy hardware. Instance check failed: look at the operating system (console output, disk, memory).", evidence: [`${x.health.source.kind === "aws" ? x.health.source.call : "AWS"} · read ${agoText(r.observedAt) ?? ""}`] });
  for (const a of x.monitoring.alarms.filter((a) => a.state === "ALARM"))
    out.push({ key: `alarm:${a.id}`, tone: "bad", what: `Alarm ${a.name} is firing`, why: a.reason ?? `${a.metric} crossed its threshold.`, todo: `Look at ${a.metric ?? "the metric"} below. The alarm clears by itself once it is back ${a.comparison?.includes("Greater") ? "under" : "over"} ${a.threshold}.`, evidence: [`cloudwatch:DescribeAlarms · ${a.namespace ?? ""} ${a.metric ?? ""} ${a.comparison ?? ""} ${a.threshold ?? ""} · since ${agoText(a.since) ?? "unknown"}`] });
  for (const i of x.security.indicators)
    out.push({ key: `ind:${i.id}`, tone: i.severity === "high" ? "bad" : "warn", what: i.title, why: i.evidence[0]?.detail ?? "An OpsX rule matched this resource's configuration.", todo: "Review the rule or setting named in the evidence; change it through Actions or in AWS.", evidence: [...i.evidence.map((e) => `${e.source}: ${e.detail}`), `Doesn't prove: ${i.limits}`] });
  for (const f of x.security.findings)
    out.push({ key: `f:${f.id}`, tone: ["HIGH", "CRITICAL"].includes(f.severity) ? "bad" : "warn", what: `${f.source} finding: ${f.name}`, why: "An AWS security service reported a finding that names this resource.", todo: <Link to="/aws/security?view=findings" className="text-primary hover:underline">Open it in AWS › Security for its guidance</Link>, evidence: [`${f.source} · severity ${f.severity} · ${f.id}`] });
  // Inbound rules open to the internet, when no indicator already said so.
  if (!x.security.indicators.length)
    for (const g of x.network?.securityGroups ?? [])
      for (const rule of g.ingress ?? [])
        if ([...rule.cidrs, ...rule.ipv6].some(OPEN) && !(rule.from != null && rule.from === rule.to && WEB.has(rule.from))) {
          const port = rule.protocol === "-1" ? "all ports" : rule.from === rule.to ? `port ${rule.from}` : `ports ${rule.from}–${rule.to}`;
          out.push({ key: `open:${g.id}:${rule.from}`, tone: rule.from === 22 || rule.from === 3389 || rule.protocol === "-1" ? "bad" : "warn", what: `${rule.from === 22 ? "SSH" : rule.from === 3389 ? "Remote desktop" : rule.protocol.toUpperCase()} on ${port} is open to the internet`, why: "Anyone on the internet can try to connect. A rule allows it; OpsX can't see whether anyone does.", todo: rule.from === 22 ? "Narrow the source to your office range, or use SSM Session Manager and remove the rule." : "Narrow the source to the networks that need it.", evidence: [`${g.name} (${g.id}) inbound ${rule.protocol} ${port} from ${[...rule.cidrs, ...rule.ipv6].join(", ")}${rule.descriptions?.length ? ` · “${rule.descriptions.join("; ")}”` : ""}`] });
        }
  for (const v of storageVolumes(x)) {
    if (v.encrypted === false) out.push({ key: `enc:${v.id}`, tone: "warn", what: `Volume ${v.name} isn't encrypted`, why: "Its data and every snapshot of it are stored unencrypted.", todo: "Encrypt by copying a snapshot with encryption on and swapping the volume (planned downtime), or enable EBS encryption by default for new volumes.", evidence: [`ec2:DescribeVolumes · Encrypted = false · ${v.id}`] });
    if (x.backup?.readable && v.snapshots === 0) out.push({ key: `snap:${v.id}`, tone: "warn", what: `Volume ${v.name} has no snapshot`, why: "If the volume is lost there is no AWS copy to restore it from.", todo: "Create a snapshot (Actions) or add it to an AWS Backup plan.", evidence: [`ec2:DescribeSnapshots · no snapshot with VolumeId ${v.id}`] });
    else if (x.backup?.readable && v.lastSnapshot && Date.now() - Date.parse(v.lastSnapshot) > 7 * 864e5) out.push({ key: `old:${v.id}`, tone: "warn", what: `Newest snapshot of ${v.name} is ${agoText(v.lastSnapshot)}`, why: "A restore would lose everything written since then.", todo: "Check the backup schedule for this volume.", evidence: [`ec2:DescribeSnapshots · newest StartTime ${v.lastSnapshot}`] });
  }
  // A full filesystem is the instance's problem; a volume's page can't prove which filesystem sits on it.
  for (const m of r.type === "ec2_instance" ? x.filesystems?.mounts ?? [] : [])
    if (m.usedBytes != null && m.usedBytes / m.sizeBytes >= 0.85)
      out.push({ key: `fs:${m.mount}`, tone: m.usedBytes / m.sizeBytes >= 0.95 ? "bad" : "warn", what: `${m.mount} is ${Math.round((m.usedBytes / m.sizeBytes) * 100)}% full`, why: "A full filesystem stops writes: indexing, logs and databases fail.", todo: "Free space or grow the EBS volume (Actions › change volume size), then extend the filesystem.", evidence: [`${x.filesystems!.server}: ${bytes(m.usedBytes)} of ${bytes(m.sizeBytes)} used · measured ${agoText(x.filesystems!.at) ?? ""}`] });
  const rank: Record<Tone, number> = { bad: 0, warn: 1, info: 2, unk: 3, ok: 4 };
  return out.sort((a, b) => rank[a.tone] - rank[b.tone]);
}

export function Attention({ items }: { items: Concern[] }) {
  const [open, setOpen] = useState<string | null>(items[0]?.key ?? null);
  if (!items.length) return null;
  return (
    <Box icon={ShieldAlert} accent="security" title="Needs attention" status={<Pill tone={items.some((i) => i.tone === "bad") ? "bad" : "warn"}>{items.length}</Pill>} sub="What is happening, why it matters, what you can do, and the evidence" tone={items.some((i) => i.tone === "bad") ? "bad" : "warn"}>
      <ul className="divide-y overflow-hidden rounded-xl border bg-card">
        {items.map((c) => {
          const isOpen = open === c.key;
          return (
            <li key={c.key}>
              <button type="button" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : c.key)} className="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-accent/40">
                <StatusIcon tone={c.tone} />
                <span className="min-w-0 flex-1 truncate text-sm font-medium">{c.what}</span>
                <ChevronRight className={cn("size-4 shrink-0 text-muted-foreground transition-transform duration-(--dur-1)", isOpen && "rotate-90")} aria-hidden />
              </button>
              {isOpen && (
                <dl className="grid gap-x-4 gap-y-2 border-t bg-background/30 px-3 py-3 pl-10 text-sm sm:grid-cols-[8rem_minmax(0,1fr)]">
                  <dt className="text-muted-foreground">Why it matters</dt><dd>{c.why}</dd>
                  <dt className="text-muted-foreground">What you can do</dt><dd>{c.todo}</dd>
                  <dt className="text-muted-foreground">Evidence</dt>
                  <dd className="space-y-0.5">{c.evidence.map((e) => <p key={e} className="font-mono text-xs break-words text-muted-foreground">{e}</p>)}</dd>
                </dl>
              )}
            </li>
          );
        })}
      </ul>
    </Box>
  );
}

// ---- Signals: one line of what matters -----------------------------------------------------------------------------

export function Signals({ x, concerns }: { x: R360; concerns: Concern[] }) {
  const r = x.resource;
  const inAlarm = x.monitoring.alarms.filter((a) => a.state === "ALARM").length;
  const vols = storageVolumes(x);
  const newest = vols.map((v) => v.lastSnapshot).filter((s): s is string => !!s).sort().at(-1) ?? null;
  const items: Array<{ label: string; value: ReactNode; tone: Tone; note?: string }> = [
    { label: "State", value: x.goneAt ? "Deleted" : r.state ?? "—", tone: x.goneAt ? "unk" : (TONE[x.health.tone] ?? "unk"), note: x.goneAt ? undefined : x.health.word },
    { label: "Needs attention", value: concerns.length || "Nothing", tone: concerns.some((c) => c.tone === "bad") ? "bad" : concerns.length ? "warn" : "ok" },
    { label: "Alarms", value: x.monitoring.alarmsSource.kind === "unknown" ? "Not read" : inAlarm ? `${inAlarm} firing` : x.monitoring.alarms.length ? `${x.monitoring.alarms.length} OK` : "None", tone: x.monitoring.alarmsSource.kind === "unknown" ? "unk" : inAlarm ? "bad" : x.monitoring.alarms.length ? "ok" : "unk", note: x.monitoring.alarms.length ? undefined : "none defined" },
    ...(x.network ? [{ label: "Exposure", value: x.network.tier.tier.replace(/^./, (c) => c.toUpperCase()), tone: (/public/i.test(x.network.tier.tier) ? "warn" : "ok") as Tone, note: x.network.publicIp !== "none" && x.network.publicIp !== "no" ? `public IP ${x.network.publicIp}` : "no public IP" }] : []),
    ...(vols.length ? [{ label: "Newest snapshot", value: !x.backup?.readable ? "Not read" : newest ? agoText(newest) ?? "—" : "None", tone: (!x.backup?.readable ? "unk" : !newest ? "warn" : Date.now() - Date.parse(newest) > 7 * 864e5 ? "warn" : "ok") as Tone }] : []),
    { label: "Open in OpsX", value: x.opsx?.issues.length ?? 0, tone: x.opsx?.issues.length ? "bad" : "ok", note: x.opsx?.issues[0]?.title ?? "no problem" },
  ];
  return (
    <dl className="grid grid-cols-2 overflow-hidden rounded-xl border bg-card sm:grid-cols-3 xl:grid-cols-6">
      {items.map((s) => (
        <div key={s.label} className="min-w-0 px-4 py-2.5 shadow-[1px_0_0_var(--border),0_1px_0_var(--border)]">
          <dt className="flex items-center gap-1.5 text-xs text-muted-foreground"><span className={cn("size-1.5 rounded-full", s.tone === "ok" ? "bg-status-ok" : s.tone === "bad" ? "bg-status-bad" : s.tone === "warn" ? "bg-status-warn" : s.tone === "info" ? "bg-status-info" : "bg-status-unknown")} />{s.label}</dt>
          <dd className={cn("mt-0.5 truncate font-heading text-lg font-medium tabular-nums", s.tone === "bad" ? "text-status-bad" : s.tone === "warn" ? "text-status-warn" : "text-foreground")}>{s.value}</dd>
          {s.note && <dd className="truncate text-xs text-muted-foreground" title={s.note}>{s.note}</dd>}
        </div>
      ))}
    </dl>
  );
}

// ---- Storage ------------------------------------------------------------------------------------------------------

interface Vol { id: string; row: string | null; name: string; device: string | null; sizeGiB: number | null; volumeType: string | null; iops: number | null; throughput: number | null; encrypted: boolean | null; state: string | null; deleteOnTermination: boolean | null; attachedTo: string | null; snapshots: number | null; lastSnapshot: string | null; missing: boolean }

export function storageVolumes(x: R360): Vol[] {
  const snap = (id: string) => x.backup?.volumes.find((b) => b.volume === id);
  const r = x.resource;
  if (r.type === "ebs_volume") {
    const c = r.config as Record<string, never>;
    const att = ((c.attachments ?? []) as Array<{ instanceId: string; device: string; deleteOnTermination?: boolean }>)[0];
    const s = snap(r.id);
    return [{ id: r.id, row: r.row, name: r.name, device: att?.device ?? null, sizeGiB: c.sizeGiB ?? null, volumeType: c.volumeType ?? null, iops: c.iops ?? null, throughput: c.throughput ?? null, encrypted: c.encrypted ?? null,
      state: r.state, deleteOnTermination: att?.deleteOnTermination ?? null, attachedTo: att?.instanceId ?? null, snapshots: s ? s.snapshots : null, lastSnapshot: s?.last ?? null, missing: false }];
  }
  return (x.storage?.volumes ?? []).map((v) => {
    const s = snap(v.id);
    const w = v as typeof v & { deleteOnTermination?: boolean | null };
    return { id: v.id, row: v.row, name: v.name, device: v.device, sizeGiB: v.sizeGiB ?? null, volumeType: v.volumeType ?? null, iops: v.iops ?? null, throughput: v.throughput ?? null, encrypted: v.encrypted ?? null,
      state: v.state, deleteOnTermination: w.deleteOnTermination ?? null, attachedTo: null, snapshots: s ? s.snapshots : null, lastSnapshot: s?.last ?? null, missing: !!v.missing };
  });
}

export function StorageBox({ x }: { x: R360 }) {
  const vols = storageVolumes(x);
  const fs = x.filesystems;
  const sp = x.opsx?.splunkHost;
  const mounts = fs?.mounts.length ? fs.mounts.map((m) => ({ mount: m.mount, size: m.sizeBytes, used: m.usedBytes, device: m.device }))
    : (sp?.partitions ?? []).filter((p) => p.capacityMb).map((p) => ({ mount: p.mount, size: p.capacityMb! * 1e6, used: p.availableMb != null ? (p.capacityMb! - p.availableMb) * 1e6 : null, device: null }));
  const usedFrom = fs?.mounts.length ? `Measured by the OpsX recovery agent on ${fs.server}${fs.at ? `, ${agoText(fs.at)}` : ""}` : sp ? `Reported by Splunk on ${sp.host}` : null;
  const total = vols.reduce((m, v) => m + (v.sizeGiB ?? 0), 0);
  const enc = vols.filter((v) => v.encrypted === true).length;
  const maxGiB = Math.max(1, ...vols.map((v) => v.sizeGiB ?? 0));
  const isVolume = x.resource.type === "ebs_volume";
  if (!vols.length && !mounts.length) return null;
  return (
    <Box icon={HardDrive} accent="storage" title="Storage" sub={vols.length ? `${vols.length} EBS volume${vols.length === 1 ? "" : "s"} · ${gib(total)} allocated · ${enc}/${vols.length} encrypted` : "Filesystems inside the server"}>
      <div className="grid gap-5 @container lg:grid-cols-2">
        <section className="min-w-0 space-y-2">
          <h3 className="text-xs font-medium text-muted-foreground">Allocated by AWS (EBS)</h3>
          {vols.length === 0 && <p className="text-sm text-muted-foreground">No EBS volume attached.</p>}
          <ul className="space-y-2">
            {vols.map((v) => (
              <li key={v.id} className="rounded-xl border bg-card p-3">
                <div className="flex items-start gap-2.5">
                  <span className="min-w-0 flex-1">
                    {v.row && !isVolume ? <Link to={`/aws/resource/${v.row}`} className="block truncate text-sm font-medium hover:underline">{v.name}</Link> : <span className="block truncate text-sm font-medium">{v.name}</span>}
                    <span className="block truncate font-mono text-[11px] text-muted-foreground">{[v.device, v.id].filter(Boolean).join(" · ")}</span>
                  </span>
                  {v.encrypted === true ? <Pill tone="ok"><Lock className="size-3" />Encrypted</Pill> : v.encrypted === false ? <Pill tone="warn"><LockOpen className="size-3" />Not encrypted</Pill> : null}
                </div>
                {v.missing ? <p className="mt-2 text-xs text-muted-foreground">Volume details weren't read.</p> : (
                  <>
                    <div className="mt-2.5 flex items-center gap-2">
                      <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-violet-500/80" style={{ width: `${((v.sizeGiB ?? 0) / maxGiB) * 100}%` }} /></div>
                      <span className="w-16 shrink-0 text-right text-sm font-medium tabular-nums">{v.sizeGiB != null ? gib(v.sizeGiB) : "—"}</span>
                    </div>
                    <p className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
                      <span className="font-medium text-foreground">{v.volumeType ?? "type not read"}</span>
                      {v.iops != null && <span>{v.iops.toLocaleString("en-US")} IOPS</span>}
                      {v.throughput != null && <span>{v.throughput} MiB/s</span>}
                      <span>{v.state ?? "state not read"}</span>
                      {v.deleteOnTermination != null && <span>{v.deleteOnTermination ? "deleted with the instance" : "kept if the instance is deleted"}</span>}
                    </p>
                    <p className={cn("mt-1.5 flex items-center gap-1.5 text-xs", !x.backup?.readable ? "text-muted-foreground" : !v.snapshots ? "text-status-warn" : v.lastSnapshot && Date.now() - Date.parse(v.lastSnapshot) > 7 * 864e5 ? "text-status-warn" : "text-muted-foreground")}>
                      <Camera className="size-3.5" />
                      {!x.backup?.readable ? "Snapshots not read" : v.snapshots ? `${v.snapshots} snapshot${v.snapshots === 1 ? "" : "s"} · newest ${agoText(v.lastSnapshot) ?? "in progress"}` : "No snapshot"}
                    </p>
                  </>
                )}
              </li>
            ))}
          </ul>
        </section>
        <section className="min-w-0 space-y-2">
          <h3 className="text-xs font-medium text-muted-foreground">{isVolume && fs ? `Used inside ${fs.server}, the instance it's attached to (all its filesystems)` : "Used inside the server (filesystems)"}</h3>
          {mounts.length ? (
            <>
              <div className="space-y-3 rounded-xl border bg-card p-3">
                {mounts.map((m) => <CapacityBar key={m.mount} label={<span className="font-mono">{m.mount}</span>} total={m.size} used={m.used} format={bytes} warnAt={80} badAt={90} />)}
              </div>
              <p className="text-xs text-muted-foreground">{usedFrom}. Sizes are the filesystems', so they differ from the volume sizes; OpsX doesn't map a filesystem to a volume it can't prove.</p>
            </>
          ) : (
            <p className="rounded-xl border border-dashed px-3 py-4 text-sm text-muted-foreground">Not measured. EBS reports only what is allocated. Used space needs the OpsX recovery agent or the CloudWatch agent on the server; OpsX never estimates it.</p>
          )}
        </section>
      </div>
    </Box>
  );
}

// ---- Health and metrics, identity, OpsX, configuration -------------------------------------------------------------

export function HealthBox({ x }: { x: R360 }) {
  const r = x.resource;
  const m = x.monitoring;
  const st = (r.status ?? {}) as Record<string, unknown>;
  const checks = (["instanceStatus", "systemStatus", "ebsStatus"] as const).filter((k) => typeof st[k] === "string");
  const word: Record<string, string> = { instanceStatus: "Instance check", systemStatus: "System check", ebsStatus: "EBS check" };
  return (
    <Box icon={Activity} accent="monitoring" title="Health and metrics" status={<Pill tone={x.goneAt ? "unk" : (TONE[x.health.tone] ?? "unk")}>{x.goneAt ? "Deleted" : x.health.word}</Pill>} sub={x.health.source.kind === "aws" ? `As AWS reports it · ${x.health.source.call}` : x.health.source.kind === "unknown" ? x.health.source.why : "OpsX analysis"}>
      {checks.length > 0 && (
        <div className="mb-3 flex flex-wrap gap-1.5">
          {checks.map((k) => <Pill key={k} tone={st[k] === "ok" ? "ok" : st[k] === "impaired" ? "bad" : "info"}>{word[k]}: {String(st[k])}</Pill>)}
        </div>
      )}
      <p className="mb-1.5 text-xs font-medium text-muted-foreground">CloudWatch alarms</p>
      {m.alarmsSource.kind === "unknown" ? <p className="text-sm text-muted-foreground">Alarms weren't read, so there may be alarms OpsX can't see.</p>
        : m.alarms.length === 0 ? <p className="text-sm text-muted-foreground">No alarm watches this resource.</p> : (
          <ul className="divide-y overflow-hidden rounded-xl border bg-card">
            {m.alarms.map((a) => (
              <li key={a.id} className="flex items-center gap-2.5 px-3 py-2 text-sm">
                <BellRing className={cn("size-4 shrink-0", a.state === "ALARM" ? "text-status-bad" : "text-muted-foreground")} />
                <span className="min-w-0 flex-1"><span className="block truncate font-medium">{a.name}</span><span className="block truncate text-xs text-muted-foreground">{a.metric} {a.comparison?.replace(/([A-Z])/g, " $1").toLowerCase().replace(" than threshold", "")} {a.threshold}{a.since ? ` · since ${agoText(a.since)}` : ""}</span></span>
                <Pill tone={a.state === "ALARM" ? "bad" : a.state === "OK" ? "ok" : "unk"}>{a.state ?? "?"}</Pill>
              </li>
            ))}
          </ul>
        )}
      {m.metrics && (
        <div className="legacy mt-4">
          <InstanceCharts r={{ id: r.row ?? r.id, account_id: x.account.id, region: r.region, resource_id: r.id }} />
          {!x.filesystems && !x.opsx?.splunkHost && <p className="mt-2 text-xs text-muted-foreground">Memory and disk use aren't published by EC2: they need an agent on the server.</p>}
        </div>
      )}
    </Box>
  );
}

export function IdentityBox({ x }: { x: R360 }) {
  const iam = x.iam;
  if (!iam) return null;
  const role = iam.role && "attached" in iam.role ? iam.role : null;
  return (
    <Box icon={KeyRound} accent="identity" title="Identity" sub={!iam.profile ? "No instance role: this instance has no AWS identity" : role ? `Role ${role.name}${role.lastUsed ? ` · used ${agoText(role.lastUsed)}` : ""}` : "Instance profile set; its role wasn't read"}>
      {role ? (
        <div className="space-y-3 text-sm">
          <div>
            <p className="mb-1 text-xs text-muted-foreground">Policies ({role.attached.length + role.inline.length})</p>
            <ul className="flex flex-wrap gap-1.5">
              {role.attached.map((p) => <li key={p.arn} title={p.arn} className="max-w-full truncate rounded-md border bg-card px-2 py-0.5 text-xs">{p.name}</li>)}
              {role.inline.map((p) => <li key={p} className="max-w-full truncate rounded-md border border-dashed bg-card px-2 py-0.5 text-xs">{p} <span className="text-muted-foreground">inline</span></li>)}
            </ul>
          </div>
          <Facts cols={2} items={[{ label: "Trusted by", value: role.trusted.join(", ") || "—" }, { label: "Permissions boundary", value: role.boundary ?? "none" }]} />
          <p className="text-xs text-muted-foreground">Policies as attached. Effective access isn't computed (SCPs, boundaries, session policies).</p>
        </div>
      ) : iam.profile ? <p className="truncate font-mono text-xs" title={iam.profile}>{iam.profile}</p> : null}
    </Box>
  );
}

export function OpsxBox({ x }: { x: R360 }) {
  const how = x.customer.how === "tag_rule" ? `by tag rule ${x.customer.rules[0] ?? ""}` : x.customer.how === "account" ? "the account's default owner" : x.customer.how === "conflict" ? `rules disagree: ${x.customer.rules.join(", ")}` : "no rule claims it";
  return (
    <Box icon={Building2} accent="customer" title="In OpsX" sub={x.customer.name ? `Customer ${x.customer.name} · ${how}` : `No customer · ${how}`}>
      <ul className="space-y-1.5 text-sm">
        {x.customer.id && <li><Link to={`/customers/${x.customer.id}`} className="text-primary hover:underline">Open {x.customer.name}</Link></li>}
        {(x.opsx?.connections ?? []).map((c) => (
          <li key={c.connection.id + (c.through ?? "")} className="flex items-center gap-2"><span className={cn("size-1.5 rounded-full", c.connection.status === "ok" ? "bg-status-ok" : "bg-status-warn")} /><span className="min-w-0 truncate"><span className="font-medium">{c.connection.name}</span> <span className="text-muted-foreground">· {c.connection.kind}{c.through ? ` · through ${c.through}` : ""}</span></span></li>
        ))}
        {(x.opsx?.issues ?? []).map((i) => <li key={i.id}><Link to={`/issues/${i.id}`} className="text-status-bad hover:underline">{i.title}</Link> <span className="text-xs text-muted-foreground">{agoText(i.opened_at)}</span></li>)}
        {!x.opsx?.connections.length && <li className="text-muted-foreground">No OpsX connection points at this resource.</li>}
      </ul>
    </Box>
  );
}

export function ConfigBox({ x }: { x: R360 }) {
  const [open, setOpen] = useState(false);
  const r = x.resource;
  const scalars = Object.entries(r.config).filter(([, v]) => v !== null && v !== "" && typeof v !== "object");
  const tags = Object.entries(r.tags);
  return (
    <Box icon={FileJson} accent="neutral" title="Configuration" sub={[typeLabel(r.type), x.categoryLabel, r.region].filter(Boolean).join(" · ")} action={<Button size="sm" variant="ghost" onClick={() => setOpen(true)}>AWS record</Button>}>
      <Facts cols={2} items={[
        ...scalars.slice(0, 8).map(([k, v]) => ({ label: k.replace(/([A-Z])/g, " $1").replace(/^./, (c) => c.toUpperCase()), value: String(v), mono: /id$|ip$|arn/i.test(k) })),
        { label: "First seen", value: agoText(x.firstSeen) ?? "—" },
        { label: "Read", value: agoText(r.observedAt) ?? "—" },
      ]} />
      {tags.length > 0 && (
        <ul className="mt-3 flex flex-wrap gap-1.5">{tags.slice(0, 12).map(([k, v]) => <li key={k} className="max-w-full truncate rounded-md border bg-card px-2 py-0.5 font-mono text-[11px]" title={`${k}=${v}`}>{k}={v}</li>)}</ul>
      )}
      <Drawer open={open} onOpenChange={setOpen} title={`${r.name}: AWS record`} description={`${x.collector.title} · read ${agoText(r.observedAt)} · every field as AWS returned it`} size="xl">
        <div className="space-y-4 text-sm">
          <Facts cols={2} items={[{ label: "ID", value: r.id, mono: true }, ...(x.arn ? [{ label: "ARN", value: x.arn, mono: true }] : []), { label: "Account", value: `${x.account.name}${x.account.awsAccount ? ` · ${x.account.awsAccount}` : ""}` }, { label: "Collector", value: x.collector.title }]} />
          <table className="w-full text-xs">
            <tbody className="divide-y">{scalars.map(([k, v]) => <tr key={k}><td className="w-1/3 py-1 pr-3 text-muted-foreground">{k}</td><td className="py-1 font-mono break-all">{String(v)}</td></tr>)}</tbody>
          </table>
          <pre className="overflow-auto rounded-lg border bg-background p-3 font-mono text-xs">{JSON.stringify({ config: r.config, status: r.status, tags: r.tags }, null, 2)}</pre>
        </div>
      </Drawer>
    </Box>
  );
}
