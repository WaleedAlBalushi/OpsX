import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import {
  AlertTriangle,
  CheckSquare,
  CornerDownLeft,
  FileText,
  Network,
  Radio,
  Search,
  Server,
  Users,
} from "lucide-react";
import { api } from "./api";
import { openOf, usePortfolio, worstFirst } from "./portfolio";
import { toneOf } from "./kit";

// Global search (Ctrl+K or "/"): customers, Splunk servers, open issues, changes, watched sources and pages.
// Owner API: GET /api/search?q= ; with an empty box it lists customers worst first, so going through
// customers is one key away from anywhere.

export interface PageLink {
  label: string;
  to: string;
  group: string;
}
interface Hit {
  type:
    | "page"
    | "customer"
    | "server"
    | "issue"
    | "change"
    | "source"
    | "resource";
  id: string;
  title: string;
  sub: string;
  to: string;
  condition: string | null;
}

const ICON: Record<Hit["type"], ReactNode> = {
  page: <FileText size={15} />,
  customer: <Users size={15} />,
  server: <Server size={15} />,
  issue: <AlertTriangle size={15} />,
  change: <CheckSquare size={15} />,
  source: <Radio size={15} />,
  resource: <Network size={15} />,
};
const HEAD: Record<Hit["type"], string> = {
  customer: "Customers",
  issue: "Open issues",
  server: "Splunk servers",
  source: "Watched sources",
  resource: "Resources",
  change: "Changes",
  page: "Pages",
};

export function Palette({
  pages,
  onClose,
}: {
  pages: PageLink[];
  onClose: () => void;
}) {
  const navigate = useNavigate();
  const { rows } = usePortfolio();
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Hit[]>([]);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [sel, setSel] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const term = q.trim().toLowerCase();

  useEffect(() => input.current?.focus(), []);
  // Search after a short pause; an older answer never replaces a newer one.
  useEffect(() => {
    if (!term) {
      setHits([]);
      setFailed(false);
      return;
    }
    let live = true;
    setBusy(true);
    const t = setTimeout(() => {
      api
        .get<{ hits: Hit[] }>(`/search?q=${encodeURIComponent(term)}`)
        .then((r) => {
          if (!live) return;
          setHits(r.hits);
          setFailed(false);
        })
        .catch(() => live && setFailed(true))
        .finally(() => live && setBusy(false));
    }, 150);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [term]);

  const items: Hit[] = useMemo(() => {
    if (!term)
      return [...(rows ?? [])].sort(worstFirst).map((r) => ({
        type: "customer" as const,
        id: r.id,
        title: r.name,
        sub: openOf(r).open
          ? `${openOf(r).open} open ${openOf(r).word}${openOf(r).open > 1 ? "s" : ""}${r.issues.worst ? ` · ${r.issues.worst.title}` : ""}`
          : r.next
            ? `setup: ${r.next.text}`
            : r.overall
              ? "all checks healthy"
              : "nothing checked yet",
        to: `/customers/${r.id}`,
        condition: r.overall,
      }));
    const pageHits = pages
      .filter(
        (p) =>
          p.label.toLowerCase().includes(term) ||
          p.group.toLowerCase().includes(term),
      )
      .slice(0, 5)
      .map((p) => ({
        type: "page" as const,
        id: p.to,
        title: p.label,
        sub: p.group,
        to: p.to,
        condition: null,
      }));
    // Server order (customers, servers, issues, changes, sources), then pages.
    const order: Hit["type"][] = [
      "customer",
      "issue",
      "server",
      "source",
      "change",
    ];
    return [
      ...order.flatMap((t) => hits.filter((h) => h.type === t)),
      ...pageHits,
    ];
  }, [term, hits, rows, pages]);

  useEffect(() => setSel(0), [term, hits]);
  useEffect(() => {
    list.current
      ?.querySelector<HTMLElement>(`[data-i="${sel}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [sel]);

  const go = (h: Hit | undefined) => {
    if (!h) return;
    onClose();
    navigate(h.to);
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setSel((s) => Math.min(items.length - 1, s + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSel((s) => Math.max(0, s - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      go(items[sel]);
    } else if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    }
  };

  let lastType = "";
  return (
    <div
      className="palette-back"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        className="palette"
        role="dialog"
        aria-modal="true"
        aria-label="Search OpsX"
      >
        <label className="palette-input">
          <Search size={16} aria-hidden="true" />
          <input
            ref={input}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={onKey}
            placeholder="Customer, server, host, index, issue, change or page…"
            aria-label="Search"
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-list"
            aria-activedescendant={items[sel] ? `pal-${sel}` : undefined}
          />
          <kbd>Esc</kbd>
        </label>
        <div
          className="palette-list"
          id="palette-list"
          role="listbox"
          ref={list}
        >
          {items.map((h, i) => {
            const head =
              !term && i === 0
                ? "Customers · worst first"
                : term && h.type !== lastType
                  ? HEAD[h.type]
                  : null;
            lastType = h.type;
            return (
              <div key={`${h.type}:${h.id}`}>
                {head && <div className="palette-head">{head}</div>}
                <div
                  id={`pal-${i}`}
                  data-i={i}
                  role="option"
                  aria-selected={i === sel}
                  className={`palette-item${i === sel ? " on" : ""}`}
                  onMouseMove={() => setSel(i)}
                  onClick={() => go(h)}
                >
                  <span
                    className={`ico ${h.condition ? `tone-${toneOf(h.condition)}` : "muted"}`}
                  >
                    {ICON[h.type]}
                  </span>
                  <span className="what">
                    <span className="t">{h.title}</span>
                    <span className="muted small">{h.sub}</span>
                  </span>
                  {h.condition && (
                    <span className={`pill tone-${toneOf(h.condition)}`}>
                      {h.condition.charAt(0).toUpperCase() +
                        h.condition.slice(1)}
                    </span>
                  )}
                  {i === sel && (
                    <CornerDownLeft
                      size={14}
                      className="muted"
                      aria-hidden="true"
                    />
                  )}
                </div>
              </div>
            );
          })}
          {term && !busy && !failed && items.length === 0 && (
            <p className="muted small palette-note">
              Nothing matches “{q.trim()}”.
            </p>
          )}
          {failed && (
            <p className="tone-bad small palette-note">
              Search failed — the API did not answer.
            </p>
          )}
          {!term && rows?.length === 0 && (
            <p className="muted small palette-note">No customers yet.</p>
          )}
        </div>
        <div className="palette-foot muted small">
          <span>
            <kbd>↑</kbd> <kbd>↓</kbd> move
          </span>
          <span>
            <kbd>Enter</kbd> open
          </span>
          <span>
            <kbd>[</kbd> <kbd>]</kbd> previous / next customer
          </span>
        </div>
      </div>
    </div>
  );
}
