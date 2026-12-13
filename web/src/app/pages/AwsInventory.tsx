import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api } from "../../api";
import { useLoad } from "../../ui";
import { ReadGaps, typeLabel, type AccountLite, type Gap, type InvRow } from "../../pages/AwsDiscovery";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { EmptyNote, ErrorBlock, FilterChips, LoadingBlock, Section } from "../page";
import { agoText, StatusBadge } from "../status";
import { Pager, SortHead, useTable } from "../table";
import { Explain } from "../explain";

// AWS · Explore · Inventory (V3): "What did OpsX find in AWS, and where is it?" Read only: GET /api/aws/inventory
// (same filters as before: account, category, search, deleted). Replaces the old ResourceExplorerView inside V3;
// a row opens the resource's Resource 360°. Unread Regions or services are shown above the list, never as an empty list.

const CATS = [
  { key: "network", label: "Networking" },
  { key: "compute", label: "Compute" },
  { key: "storage", label: "Storage" },
  { key: "database", label: "Databases" },
  { key: "identity", label: "Identity" },
  { key: "security", label: "Security" },
  { key: "monitoring", label: "Monitoring" },
  { key: "other", label: "Other services" },
];

interface Inv {
  rows: InvRow[];
  facets: Array<{ category: string; type: string; region: string; n: number }>;
  limit: number;
  gaps: Gap[];
}

const nameOf = (r: InvRow) => r.name ?? r.resource_id;
const typeOf = (r: InvRow) => (r.source === "resource_explorer" ? (r.resource_type ?? "Other") : typeLabel(r.type));

export function Inventory({ accounts, initialCategory }: { accounts: AccountLite[]; initialCategory?: string }) {
  const nav = useNavigate();
  const [account, setAccount] = useState("");
  const [category, setCategory] = useState(initialCategory ?? "");
  const [text, setText] = useState("");
  const [query, setQuery] = useState("");
  const [gone, setGone] = useState(false);
  const [type, setType] = useState("");
  const [region, setRegion] = useState("");
  const inv = useLoad(
    () =>
      api.get<Inv>(
        `/aws/inventory?${new URLSearchParams(Object.entries({ accountId: account, category, type, region, q: query, gone: gone ? "1" : "" }).filter(([, v]) => v))}`,
      ),
    [account, category, type, region, query, gone],
  );
  const shown = inv.data?.rows ?? [];
  // Counts share one scope (account, search, deleted): a category's count is what choosing it lists, All is their sum, and
  // a type or Region offers only what the other choices leave. The server counts every category whatever is chosen.
  const counted = useMemo(() => {
    const facets = inv.data?.facets ?? [];
    const sum = (key: "category" | "type" | "region", keep: (f: Inv["facets"][number]) => boolean) => {
      const m = new Map<string, number>();
      for (const f of facets) if (keep(f)) m.set(f[key], (m.get(f[key]) ?? 0) + f.n);
      return m;
    };
    const inCat = (f: Inv["facets"][number]) => !category || f.category === category;
    const inRegion = (f: Inv["facets"][number]) => !region || f.region === region;
    return { cats: sum("category", inRegion), types: sum("type", (f) => inCat(f) && inRegion(f)), regions: sum("region", (f) => inCat(f) && (!type || f.type === type)) };
  }, [inv.data, category, type, region]);
  // A service OpsX couldn't read isn't "none": its category says so instead of showing a bare zero.
  const unread = useMemo(() => {
    const m = new Map<string, Gap[]>();
    for (const g of inv.data?.gaps ?? []) m.set(g.category ?? "other", [...(m.get(g.category ?? "other") ?? []), g]);
    return m;
  }, [inv.data]);
  const gaps = category ? (unread.get(category) ?? []) : (inv.data?.gaps ?? []);
  const pickCategory = (c: string) => {
    setCategory(c);
    if (c && type && !(inv.data?.facets ?? []).some((f) => f.type === type && f.category === c)) setType("");
  };
  const byName = (a: [string, number], b: [string, number]) => a[0].localeCompare(b[0]);
  const table = useTable(
    shown,
    (r, k) => (k === "name" ? nameOf(r).toLowerCase() : k === "type" ? typeOf(r) : k === "region" ? r.region : k === "account" ? r.account : r.observed_at),
    { initial: { key: "type", dir: "asc" }, resetOn: [account, category, query, gone, type, region] },
  );

  if (!accounts.length)
    return (
      <EmptyNote title="No AWS account connected" action={<Button asChild size="sm" variant="outline"><Link to="/aws/accounts?view=accounts">Accounts & access</Link></Button>}>
        Connect an account. OpsX lists only what it read.
      </EmptyNote>
    );
  const total = [...counted.cats.values()].reduce((a, n) => a + n, 0);
  // What the rows could be at most: the server sends the first 1,000 of them.
  const matching = type ? (counted.types.get(type) ?? 0) : category ? (counted.cats.get(category) ?? 0) : total;
  const select = "h-8 rounded-md border bg-transparent px-2 text-sm";
  return (
    <div className="flex flex-col gap-4">
      {inv.data && (
        <FilterChips
          label="Category"
          value={category}
          onChange={pickCategory}
          options={[{ key: "", label: "All", count: total }, ...CATS.map((c) => {
            const n = counted.cats.get(c.key) ?? 0;
            const missing = unread.get(c.key)?.length ?? 0;
            return { key: c.key, label: c.label, count: n, ...(missing ? { note: n ? "partly read" : "not read", title: `${missing} read${missing === 1 ? "" : "s"} of this category didn't complete, so there may be more than ${n}.` } : {}) };
          })]}
        />
      )}
      {inv.data && !category && !query && !gone && !region && !type && (() => {
        // The account's total (header, Accounts) counts everything AWS listed; this list counts what OpsX models.
        const inScope = accounts.filter((a) => !account || a.id === account).reduce((m, a) => m + (a.resources ?? 0), 0);
        const other = inScope - total;
        return other > 0 ? (
          <p className="text-sm text-muted-foreground"><Explain>{`${total} resources OpsX models are listed here. The account total of ${inScope} also counts ${other} that AWS lists but OpsX doesn't model yet (no health, links or actions for them).`}</Explain></p>
        ) : null;
      })()}
      {inv.data && gaps.length > 0 && (
        <div className="legacy">
          <ReadGaps gaps={gaps} what={category ? `The ${CATS.find((x) => x.key === category)?.label.toLowerCase() ?? category} list` : "The list"} />
        </div>
      )}
      <ErrorBlock error={inv.error} what="the AWS inventory" />
      {!inv.data && !inv.error ? (
        <LoadingBlock rows={8} />
      ) : inv.data ? (
        <Section
          title="Resources"
          description={`${matching.toLocaleString("en-US")} ${matching === 1 ? "resource matches" : "resources match"}${shown.length < matching ? ` · the first ${shown.length.toLocaleString("en-US")} are listed: narrow with a category, type, Region or search` : ""} · select a row for its Resource 360°`}
          flush
        >
          <form
            className="flex flex-wrap items-center gap-2 px-5 pb-3"
            onSubmit={(e) => {
              e.preventDefault();
              setQuery(text.trim());
            }}
          >
            <Input type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder="Name, ID, tag or type" aria-label="Search AWS resources" className="h-8 min-w-56 flex-1" />
            <Button size="sm" variant="outline" type="submit">Search</Button>
            {accounts.length > 1 && (
              <select aria-label="Account" value={account} onChange={(e) => setAccount(e.target.value)} className={select}>
                <option value="">All accounts</option>
                {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            )}
            <select aria-label="Type" value={type} onChange={(e) => setType(e.target.value)} className={select}>
              <option value="">Any type</option>
              {[...counted.types].sort(byName).map(([t, n]) => <option key={t} value={t}>{typeLabel(t)} ({n})</option>)}
              {type && !counted.types.has(type) && <option value={type}>{typeLabel(type)} (0)</option>}
            </select>
            <select aria-label="Region" value={region} onChange={(e) => setRegion(e.target.value)} className={select}>
              <option value="">Any Region</option>
              {[...counted.regions].sort(byName).map(([r, n]) => <option key={r} value={r}>{r} ({n})</option>)}
              {region && !counted.regions.has(region) && <option value={region}>{region} (0)</option>}
            </select>
            <label className="flex items-center gap-1.5 text-sm text-muted-foreground">
              <input type="checkbox" checked={gone} onChange={(e) => setGone(e.target.checked)} /> include deleted
            </label>
          </form>
          {shown.length === 0 ? (
            <div className="px-5 pb-4">
              <EmptyNote title="Nothing found">
                No resource matches. If the account is new, discovery may still be running. A Region or service without permission is named above, never shown as an empty list.
              </EmptyNote>
            </div>
          ) : (
            <>
              <Table>
                <TableHeader>
                  <TableRow>
                    <SortHead table={table} k="name" className="pl-5">Resource</SortHead>
                    <SortHead table={table} k="type">Type</SortHead>
                    <SortHead table={table} k="region">Region</SortHead>
                    <TableHead>State</TableHead>
                    {accounts.length > 1 && <SortHead table={table} k="account">Account</SortHead>}
                    <SortHead table={table} k="seen" first="desc" className="pr-5">Read</SortHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {table.rows.map((r) => (
                    <TableRow key={r.id} className="cursor-pointer" onClick={() => nav(`/aws/resource/${r.id}`)}>
                      <TableCell className="max-w-[22rem] pl-5">
                        <Link to={`/aws/resource/${r.id}`} onClick={(e) => e.stopPropagation()} className="block truncate font-medium hover:underline" title={nameOf(r)}>{nameOf(r)}</Link>
                        {r.name && r.name !== r.resource_id && <span className="block truncate font-mono text-xs text-muted-foreground" title={r.resource_id}>{r.resource_id}</span>}
                      </TableCell>
                      <TableCell className="text-sm">{typeOf(r)}</TableCell>
                      <TableCell className="text-sm">{r.region}</TableCell>
                      <TableCell className="text-sm">{r.gone_at ? <StatusBadge tone="unk" label={`Deleted ${agoText(r.gone_at)}`} /> : (r.state ?? "—")}</TableCell>
                      {accounts.length > 1 && <TableCell className="text-sm">{r.account}</TableCell>}
                      <TableCell className="pr-5 text-sm text-muted-foreground" title={r.observed_at}>{agoText(r.observed_at)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              <Pager table={table} noun="resources" className="px-5 py-3" />
            </>
          )}
        </Section>
      ) : null}
    </div>
  );
}
