import { useMemo, useState } from "react";
import { api } from "../api";
import { ErrorNote, Loading, useLoad } from "../ui";
import { sinceAgo } from "../console/ui";
import { Disclosure, EmptyState } from "../console/ds";
import { Card, Tag } from "../console/deck";
import { ResourceDrawer, typeLabel, type AccountLite } from "./AwsDiscovery";

// Changes & History (A3): what changed in AWS, when, and who called which API. Two kinds of evidence side by side:
// configuration differences OpsX saw between two reads (what changed), and CloudTrail write events (who called what).
// A change near a problem is shown as a change near that time, never as its cause.

interface Change {
  id: string;
  account: string;
  region: string;
  type: string;
  resource_id: string;
  name: string | null;
  kind: "created" | "changed" | "deleted";
  at: string;
  fields: string[];
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  row_id: string | null;
  trail: Array<{
    eventId: string;
    eventName: string;
    actor: string | null;
    at: string;
  }>;
}
interface TrailEvent {
  event_id: string;
  account: string;
  region: string;
  event_time: string;
  event_name: string;
  event_source: string;
  actor: string | null;
  actor_type: string | null;
  source_ip: string | null;
  ipHidden: boolean;
  outcome: "success" | "failed";
  error_code: string | null;
  resources: Array<{ type: string | null; name: string }>;
  refreshed: string[];
  matched: Array<{ row: string; type: string; name: string }>;
}
interface Data {
  hours: number;
  changes: Change[];
  events: TrailEvent[];
  trail: Array<{
    region: string;
    state: string;
    last_success: string | null;
    missing_action: string | null;
  }>;
  limit: number;
}

const WINDOWS = [
  { h: 24, label: "24 hours" },
  { h: 168, label: "7 days" },
  { h: 720, label: "30 days" },
  { h: 2160, label: "90 days" },
];
const day = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
const time = (iso: string) =>
  new Date(iso).toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
  });
const who = (a: string | null) =>
  a
    ? (a
        .match(/assumed-role\/([^/]+)\/(.+)$/)
        ?.slice(1)
        .join(" / ") ??
      a.split(":").pop() ??
      a)
    : "unknown caller";

export function AwsChangesView({ accounts }: { accounts: AccountLite[] }) {
  const [account, setAccount] = useState("");
  const [hours, setHours] = useState(168);
  const [source, setSource] = useState<"all" | "opsx" | "cloudtrail">("all");
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const d = useLoad(
    () =>
      api.get<Data>(
        `/aws/changes?${new URLSearchParams({ hours: String(hours), source, ...(account ? { accountId: account } : {}), ...(query ? { q: query } : {}) })}`,
      ),
    [account, hours, source, query],
  );
  const days = useMemo(() => {
    const items = [
      ...(d.data?.changes ?? []).map((c) => ({
        at: c.at,
        c,
        e: null as TrailEvent | null,
      })),
      ...(d.data?.events ?? []).map((e) => ({
        at: e.event_time,
        c: null as Change | null,
        e,
      })),
    ].sort((a, b) => b.at.localeCompare(a.at));
    const m = new Map<string, typeof items>();
    for (const i of items) m.set(day(i.at), [...(m.get(day(i.at)) ?? []), i]);
    return [...m];
  }, [d.data]);
  if (!accounts.length)
    return (
      <EmptyState title="No AWS account connected">
        Connect an account in Accounts & Regions.
      </EmptyState>
    );
  const trail = d.data?.trail ?? [];
  const trailOk = trail.filter(
    (t) => t.state === "complete" || t.state === "partial",
  );
  const trailDenied = trail.filter((t) => t.state === "denied");
  return (
    <>
      <form
        className="aws-filters"
        onSubmit={(e) => {
          e.preventDefault();
          setQuery(q.trim());
        }}
      >
        <select
          value={account}
          onChange={(e) => setAccount(e.target.value)}
          aria-label="Account"
        >
          <option value="">All accounts</option>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
        <select
          value={hours}
          onChange={(e) => setHours(Number(e.target.value))}
          aria-label="Time window"
        >
          {WINDOWS.map((w) => (
            <option key={w.h} value={w.h}>
              Last {w.label}
            </option>
          ))}
        </select>
        <select
          value={source}
          onChange={(e) => setSource(e.target.value as typeof source)}
          aria-label="Evidence"
        >
          <option value="all">Changes and CloudTrail events</option>
          <option value="opsx">Configuration changes only</option>
          <option value="cloudtrail">CloudTrail events only</option>
        </select>
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Resource, action or caller"
          aria-label="Search changes"
        />
        <button className="btn btn-sm">Search</button>
      </form>
      <ErrorNote error={d.error} />
      {!d.data && !d.error && <Loading />}
      {d.data && (
        <>
          <div className="dk-tiles">
            <span className="dk-tile">
              Configuration changes<b>{d.data.changes.length}</b>
              <span>seen by OpsX between two reads</span>
            </span>
            <span className="dk-tile">
              CloudTrail write events<b>{d.data.events.length}</b>
              <span>
                {d.data.events.filter((e) => e.outcome === "failed").length}{" "}
                refused by AWS
              </span>
            </span>
            <span className="dk-tile">
              CloudTrail reading
              <b>
                <Tag
                  tone={
                    trailDenied.length ? "bad" : trailOk.length ? "ok" : "unk"
                  }
                >
                  {trailDenied.length
                    ? "No permission"
                    : trailOk.length
                      ? "Every 5 min"
                      : "Not read yet"}
                </Tag>
              </b>
              <span>
                {trailOk.length
                  ? `last read ${sinceAgo(
                      trailOk
                        .map((t) => t.last_success)
                        .filter(Boolean)
                        .sort()
                        .at(-1) ?? null,
                    )}`
                  : trailDenied.length
                    ? `add ${trailDenied[0]!.missing_action ?? "cloudtrail:LookupEvents"}`
                    : "changes still found by scheduled re-reads"}
              </span>
            </span>
          </div>
          <p className="dk-note">
            OpsX re-reads network and compute every 15 minutes and compares each
            read with the last one, so a change is found even without
            CloudTrail. CloudTrail events (every 5 minutes, delivered by AWS
            with a delay) make OpsX re-read the touched resources sooner and say
            who called the API. Matching a change to an event is by resource and
            time; it shows who changed it, not that it caused a problem.
          </p>
          {(d.data.changes.length >= d.data.limit ||
            d.data.events.length >= d.data.limit) && (
            <p className="dk-note">
              Showing the newest {d.data.limit} of each. Narrow the window or
              search.
            </p>
          )}
          {!days.length ? (
            <EmptyState title="No change in this window">
              No configuration difference between reads and no CloudTrail write
              event. If the account was just connected, the first read is the
              baseline: changes appear from the second read on.
            </EmptyState>
          ) : (
            days.map(([label, items]) => (
              <Card
                key={label}
                title={label}
                tag={<span className="dk-note">{items.length}</span>}
              >
                <ul className="dk-lines aws-timeline">
                  {items.map((i) =>
                    i.c ? (
                      <ChangeRow key={`c${i.c.id}`} c={i.c} onOpen={setOpen} />
                    ) : (
                      <EventRow
                        key={`e${i.e!.event_id}`}
                        e={i.e!}
                        onOpen={setOpen}
                      />
                    ),
                  )}
                </ul>
              </Card>
            ))
          )}
        </>
      )}
      {open && (
        <ResourceDrawer
          id={open}
          onClose={() => setOpen(null)}
          onOpen={setOpen}
        />
      )}
    </>
  );
}

function ChangeRow({
  c,
  onOpen,
}: {
  c: Change;
  onOpen: (row: string) => void;
}) {
  return (
    <li>
      <span className="mono dk-note">{time(c.at)}</span>
      <Tag
        tone={
          c.kind === "deleted" ? "bad" : c.kind === "created" ? "ok" : "warn"
        }
      >
        {c.kind === "created"
          ? "Created"
          : c.kind === "deleted"
            ? "Deleted"
            : "Changed"}
      </Tag>
      <span>
        {typeLabel(c.type)}{" "}
        {c.row_id && c.kind !== "deleted" ? (
          <button
            type="button"
            className="aws-link"
            onClick={() => onOpen(c.row_id!)}
          >
            {c.name ?? c.resource_id}
          </button>
        ) : (
          <b>{c.name ?? c.resource_id}</b>
        )}
        <span className="dk-note">
          {" "}
          · {c.region} · {c.account}
          {c.fields.length
            ? ` · ${c.fields.map((f) => f.replace(/^config\./, "")).join(", ")}`
            : ""}
        </span>
        {c.trail.length > 0 ? (
          <span className="dk-note" style={{ display: "block" }}>
            CloudTrail:{" "}
            {c.trail
              .map(
                (t) => `${who(t.actor)} called ${t.eventName} at ${time(t.at)}`,
              )
              .join("; ")}
          </span>
        ) : (
          <span className="dk-note" style={{ display: "block" }}>
            Seen by OpsX comparing two reads. No CloudTrail event on this
            resource in the 2 hours before.
          </span>
        )}
        {c.kind === "changed" && (
          <Disclosure title="Before and after">
            <span className="aws-diff">
              <pre className="aws-pre">{JSON.stringify(c.before, null, 1)}</pre>
              <pre className="aws-pre">{JSON.stringify(c.after, null, 1)}</pre>
            </span>
          </Disclosure>
        )}
      </span>
    </li>
  );
}

function EventRow({
  e,
  onOpen,
}: {
  e: TrailEvent;
  onOpen: (row: string) => void;
}) {
  return (
    <li>
      <span className="mono dk-note">{time(e.event_time)}</span>
      <Tag tone={e.outcome === "failed" ? "unk" : "info"}>
        {e.outcome === "failed" ? "Refused" : "API call"}
      </Tag>
      <span>
        <b>{e.event_name}</b>{" "}
        <span className="dk-note">
          ({e.event_source.replace(".amazonaws.com", "")})
        </span>{" "}
        by {who(e.actor)}
        <span className="dk-note">
          {" "}
          · {e.region} · {e.account}
          {e.outcome === "failed" && e.error_code
            ? ` · ${e.error_code}: nothing changed`
            : ""}
        </span>
        <span className="dk-note" style={{ display: "block" }}>
          {e.matched.length ? (
            <>
              On{" "}
              {e.matched.map((m, i) => (
                <span key={m.row}>
                  {i ? ", " : ""}
                  <button
                    type="button"
                    className="aws-link"
                    onClick={() => onOpen(m.row)}
                  >
                    {typeLabel(m.type)} {m.name}
                  </button>
                </span>
              ))}
            </>
          ) : e.resources.length ? (
            <>
              On{" "}
              {e.resources
                .map((r) => r.name)
                .slice(0, 4)
                .join(", ")}
            </>
          ) : (
            <>No resource named in the event</>
          )}
          {" · "}
          {e.source_ip
            ? `from ${e.source_ip}`
            : e.ipHidden
              ? "source IP visible to admins and SOC leads"
              : "no source IP"}
          {e.refreshed.length
            ? ` · OpsX re-read: ${e.refreshed.join(", ")}`
            : e.outcome === "success"
              ? " · not a service OpsX models yet"
              : ""}
        </span>
      </span>
    </li>
  );
}

