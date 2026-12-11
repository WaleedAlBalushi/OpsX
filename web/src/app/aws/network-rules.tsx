import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { ArrowDownLeft, ArrowUpRight, ChevronRight, Globe } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { Src, type R360, type Rule } from "../../pages/AwsResource360";
import { StatusBadge } from "../status";

// Network placement and permitted traffic for one AWS resource (final improvements part 2). Replaces a stack of folded
// cards with: where it sits (one line, VPC → subnet → zone → addresses), every security-group rule in one table that
// reads like a sentence (direction, protocol, ports, from/to, via which group, why), then routes, the network ACL and
// its interfaces side by side. Rules are configuration, never proof of traffic. Same R360 data as before.

type Net = NonNullable<R360["network"]>;
type Ref = { id: string; name: string; row?: string | null };
const RefLink = ({ r }: { r: Ref }) => (r.row ? <Link to={`/aws/resource/${r.row}`} className="text-primary hover:underline">{r.name}</Link> : <span title="Named by AWS, but its own record wasn't read">{r.name}</span>);
const proto = (p: string | null) => (p === "all" || p === "-1" ? "All" : p === "6" ? "TCP" : p === "17" ? "UDP" : p === "1" ? "ICMP" : (p ?? "").toUpperCase());
const ports = (r: { protocol: string | null; from: number | null; to: number | null }) =>
  r.protocol === "all" || r.protocol === "-1" ? "all" : r.from === null ? "—" : r.from === r.to ? String(r.from) : r.from === 0 && r.to === 65535 ? "all" : `${r.from}–${r.to}`;
const peerList = (r: Rule) => [...(r.cidrs ?? []), ...(r.ipv6 ?? []), ...(r.prefixLists ?? []), ...(r.groups ?? []).map((g) => `${g.id ?? "group"}${g.account ? ` (${g.account})` : ""}`)];
const isOpen = (r: Rule) => (r.cidrs ?? []).includes("0.0.0.0/0") || (r.ipv6 ?? []).includes("::/0");
const WELL_KNOWN: Record<number, string> = { 22: "SSH", 80: "HTTP", 443: "HTTPS", 3389: "RDP", 8089: "Splunk management", 8000: "Splunk Web", 9997: "Splunk forwarding", 8088: "Splunk HEC", 3306: "MySQL", 5432: "PostgreSQL" };

function Box({ title, note, children, className }: { title: string; note?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn("min-w-0 rounded-xl border bg-card p-4", className)}>
      <header className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-medium text-foreground">{title}</h3>
        {note && <span className="text-xs text-muted-foreground">{note}</span>}
      </header>
      {children}
    </section>
  );
}

export function NetworkPanel({ n }: { n: Net }) {
  const [dir, setDir] = useState<"" | "in" | "out">("");
  const [term, setTerm] = useState("");
  const rules = n.securityGroups.flatMap((g) => [
    ...(g.ingress ?? []).map((r) => ({ r, g, dir: "in" as const })),
    ...(g.egress ?? []).map((r) => ({ r, g, dir: "out" as const })),
  ]);
  const unread = n.securityGroups.filter((g) => g.ingress === null);
  const q = term.trim().toLowerCase();
  const shown = rules
    .filter((x) => (!dir || x.dir === dir) && (!q || `${peerList(x.r).join(" ")} ${ports(x.r)} ${proto(x.r.protocol)} ${x.g.name} ${(x.r.descriptions ?? []).join(" ")}`.toLowerCase().includes(q)))
    // Open to the internet first, then inbound before outbound.
    .sort((a, b) => Number(isOpen(b.r) && b.dir === "in") - Number(isOpen(a.r) && a.dir === "in") || (a.dir === b.dir ? 0 : a.dir === "in" ? -1 : 1));
  const openIn = rules.filter((x) => x.dir === "in" && isOpen(x.r)).length;
  return (
    // Laid out by its own width (part 3): it sits in a column of the resource page, not the full window.
    <div className="@container flex flex-col gap-4">
      <Box title="Where it sits" note={<Src s={n.tier.source} />}>
        <ol className="flex flex-wrap items-center gap-x-1.5 gap-y-2 text-sm">
          {[
            ["VPC", n.vpc ? <><RefLink r={n.vpc} /> <span className="font-mono text-xs text-muted-foreground">{n.vpc.cidr ?? ""}</span></> : "not read"],
            ["Subnet", n.subnet ? <><RefLink r={n.subnet} /> <span className="font-mono text-xs text-muted-foreground">{n.subnet.cidr ?? ""}</span></> : "not read"],
            ["Zone", n.zone ?? "—"],
          ].map(([k, v], i) => (
            <li key={String(k)} className="flex items-center gap-1.5">
              {i > 0 && <ChevronRight className="size-3.5 text-muted-foreground" aria-hidden />}
              <span className="rounded-md border bg-background px-2 py-1"><span className="mr-1.5 text-xs text-muted-foreground">{k}</span>{v}</span>
            </li>
          ))}
        </ol>
        <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm @xl:grid-cols-4">
          <div><dt className="text-xs text-muted-foreground">Exposure</dt><dd className="capitalize">{n.tier.tier}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Private IP</dt><dd className="font-mono text-xs">{n.privateIp ?? "—"}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Public IP</dt><dd className="font-mono text-xs">{n.publicIp}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Elastic IP</dt><dd>{n.elasticIp ? <RefLink r={n.elasticIp} /> : "none read"}</dd></div>
        </dl>
        <p className="mt-2 text-xs text-muted-foreground">{n.tier.why}</p>
      </Box>

      <Box title="Permitted traffic" note="security group rules as configured; a rule is not proof of traffic">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <div role="group" aria-label="Direction" className="inline-flex h-8 rounded-md border p-0.5">
            {([["", `All ${rules.length}`], ["in", `Inbound ${rules.filter((x) => x.dir === "in").length}`], ["out", `Outbound ${rules.filter((x) => x.dir === "out").length}`]] as const).map(([k, l]) => (
              <button key={k} type="button" aria-pressed={dir === k} onClick={() => setDir(k)} className={cn("rounded px-3 text-xs text-muted-foreground hover:text-foreground", dir === k && "bg-accent font-medium text-foreground")}>{l}</button>
            ))}
          </div>
          {openIn > 0 && <StatusBadge tone="warn" label={`${openIn} inbound rule${openIn > 1 ? "s" : ""} open to the internet`} />}
          <Input type="search" aria-label="Search rules" placeholder="Search address, port, group" className="ml-auto h-8 w-56" value={term} onChange={(e) => setTerm(e.target.value)} />
        </div>
        {n.securityGroups.length === 0 ? (
          <p className="text-sm text-muted-foreground">No security group named in the AWS read.</p>
        ) : (
          <div className="overflow-x-auto rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-3">Direction</TableHead>
                  <TableHead>Protocol</TableHead>
                  <TableHead>Ports</TableHead>
                  <TableHead>From / to</TableHead>
                  <TableHead>Security group</TableHead>
                  <TableHead className="pr-3">Description</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {shown.map(({ r, g, dir: d }, i) => {
                  const peers = peerList(r);
                  const wide = isOpen(r);
                  const known = r.from !== null && r.from === r.to ? WELL_KNOWN[r.from] : undefined;
                  return (
                    <TableRow key={`${g.id}${d}${i}`} className={cn(wide && d === "in" && "bg-status-warn/5")}>
                      <TableCell className="pl-3">
                        <span className="inline-flex items-center gap-1.5 text-sm">
                          {d === "in" ? <ArrowDownLeft className="size-3.5 text-status-info" aria-hidden /> : <ArrowUpRight className="size-3.5 text-muted-foreground" aria-hidden />}
                          {d === "in" ? "Inbound" : "Outbound"}
                        </span>
                      </TableCell>
                      <TableCell className="text-sm">{proto(r.protocol)}</TableCell>
                      <TableCell className="font-mono text-xs">{ports(r)}{known && <span className="ml-1.5 font-sans text-muted-foreground">{known}</span>}</TableCell>
                      <TableCell className="max-w-72 whitespace-normal">
                        <span className="flex flex-wrap items-center gap-1">
                          {wide && <Globe className="size-3.5 text-status-warn" aria-label="Open to the internet" />}
                          {peers.slice(0, 4).map((p) => <span key={p} className={cn("rounded border px-1.5 font-mono text-[11px]", wide && (p === "0.0.0.0/0" || p === "::/0") && "border-status-warn/50 text-status-warn")} title={p}>{p}</span>)}
                          {peers.length > 4 && <span className="text-xs text-muted-foreground" title={peers.slice(4).join(", ")}>+{peers.length - 4}</span>}
                          {!peers.length && "—"}
                        </span>
                      </TableCell>
                      <TableCell className="max-w-48"><span className="block truncate text-sm" title={`${g.name} · ${g.id}`}><RefLink r={g} /></span></TableCell>
                      <TableCell className="max-w-64 pr-3"><span className="block truncate text-xs text-muted-foreground" title={(r.descriptions ?? []).join("; ")}>{(r.descriptions ?? []).join("; ") || "—"}</span></TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
            {shown.length === 0 && <p className="px-3 py-2 text-sm text-muted-foreground">{rules.length ? "No rule matches." : "No rule read."}</p>}
          </div>
        )}
        {unread.length > 0 && <p className="mt-2 text-xs text-muted-foreground">Rules not read for {unread.map((g) => g.name).join(", ")}: unknown, not empty.</p>}
      </Box>

      <div className="grid gap-4 @xl:grid-cols-2 @4xl:grid-cols-3">
        <Box title="Routes" note={n.routes ? <Src s={n.routes.source} /> : undefined}>
          {n.routes ? (
            <>
              <p className="mb-2 text-xs text-muted-foreground">Route table <RefLink r={n.routes.table} /></p>
              <ul className="space-y-1 text-sm">
                {n.routes.routes.map((rt, i) => (
                  <li key={i} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
                    <span className="truncate font-mono text-xs" title={`${rt.destination} → ${rt.target}`}>{rt.destination} → {rt.target}</span>
                    <span className={cn("text-xs", rt.state === "blackhole" ? "text-status-bad" : rt.targetType === "internet_gateway" ? "text-status-warn" : "text-muted-foreground")}>
                      {rt.state === "blackhole" ? "blackhole" : (rt.targetType ?? "route").replace(/_/g, " ")}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">The route table wasn't read: how this resource reaches other networks is unknown.</p>
          )}
        </Box>
        <Box title="Network ACL" note={n.nacl && "entries" in n.nacl ? <Src s={n.nacl.source} /> : undefined}>
          {n.nacl && "entries" in n.nacl ? (
            <>
              <p className="mb-2 text-xs text-muted-foreground"><RefLink r={n.nacl} /> · evaluated in rule order, first match wins</p>
              <ul className="space-y-1 text-sm">
                {[...n.nacl.entries].sort((a, b) => Number(a.egress) - Number(b.egress) || (a.rule ?? 0) - (b.rule ?? 0)).map((e, i) => (
                  <li key={i} className="grid grid-cols-[auto_auto_minmax(0,1fr)] items-center gap-2">
                    <span className="w-14 text-xs text-muted-foreground">{e.egress ? "Out" : "In"} #{e.rule}</span>
                    <span className={cn("w-12 text-xs font-medium", e.action === "allow" ? "text-status-ok" : "text-status-bad")}>{e.action}</span>
                    <span className="truncate font-mono text-xs">{e.cidr} · {proto(e.protocol)} {ports(e)}</span>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <Src s={n.nacl && "missing" in n.nacl ? n.nacl.missing : { kind: "unknown", why: "the subnet wasn't read, so its network ACL can't be matched", needs: "ec2:DescribeSubnets, ec2:DescribeNetworkAcls" }} />
          )}
        </Box>
        <Box title="Network interfaces" note={<Src s={n.interfacesSource} />}>
          {n.interfaces.length ? (
            <ul className="space-y-1.5 text-sm">
              {n.interfaces.map((e) => (
                <li key={e.id} className="min-w-0">
                  <RefLink r={e} />
                  <span className="block text-xs text-muted-foreground">{e.privateIp ?? "no private IP read"}{e.publicIp ? " · public address" : ""}{e.sourceDestCheck === false ? " · source/destination check off" : ""}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">No interface read.</p>
          )}
        </Box>
      </div>
    </div>
  );
}
