// OpsX prototype: shared primitives, helpers and context. Plain React 18 + htm (no build step).
const { useState, useEffect, useMemo, useRef, useContext, createContext, Fragment } = React;
const html = htm.bind(React.createElement);
const S = window.SNAP;
const CAP = new Date(S.meta.capturedAt).getTime();
const Ctx = createContext(null);
const useApp = () => useContext(Ctx);

// ---------- helpers ----------
const cx = (...a) => a.filter(Boolean).join(" ");
const custById = (id) => S.customers.find((c) => c.id === id);
const custName = (id) => (id ? custById(id)?.name ?? id : "Shared (AWS lab)");
const splunkById = (id) => S.splunk.find((s) => s.id === id);
// Ages are measured at capture time, never against "now": the prototype is not live.
function age(iso) {
  if (!iso) return "—";
  const m = Math.max(0, Math.round((CAP - new Date(iso).getTime()) / 60000));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h} h ${m % 60 ? (m % 60) + " min" : ""}`.trim();
  const d = Math.floor(h / 24);
  return `${d} d ${h % 24} h`;
}
function when(iso, withDate = true) {
  if (!iso) return "—";
  const d = new Date(new Date(iso).getTime() + 3 * 3600000); // Asia/Bahrain, UTC+3
  const mo = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][d.getUTCMonth()];
  const t = `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
  return withDate ? `${d.getUTCDate()} ${mo}, ${t}` : t;
}
const fmt = (n, d = 0) => (n == null ? "—" : Number(n).toLocaleString("en-GB", { minimumFractionDigits: d, maximumFractionDigits: d }));
const go = (h) => { location.hash = h; };

// One status vocabulary for every page (finding 1 of the exploration): computed once, same word everywhere.
const STATUS = {
  healthy: ["Healthy", "ok"], ok: ["Healthy", "ok"], degraded: ["Degraded", "warn"], broken: ["Broken", "bad"], unknown: ["Unknown", "unknown"],
  waiting: ["Waiting for approval", "muted"], notconnected: ["Not connected", "muted"], planned: ["Planned", "planned"], partial: ["Partly checked", "warn"],
  denied: ["Denied by AWS", "unknown"], "not enabled": ["Not enabled", "muted"], complete: ["Read", "ok"], detected: ["Detected", "ok"], missed: ["Missed", "bad"],
  verified: ["Verified", "ok"], closed: ["Closed", "muted"], fail: ["Failing", "bad"], warn: ["Needs review", "warn"],
};
const toneOf = (c) => (STATUS[c] || [c, "muted"])[1];

// ---------- icons (24px stroke icons drawn for this prototype) ----------
const IC = {
  home: "M3 11 12 4l9 7M5 10v10h5v-6h4v6h5V10",
  alert: "M12 3 2 20h20L12 3zM12 10v4M12 17v.5",
  users: "M16 20v-1a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v1M9.5 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM21 20v-1a4 4 0 0 0-3-3.8M16 4.2a3.5 3.5 0 0 1 0 6.6",
  server: "M4 4h16v6H4zM4 14h16v6H4zM8 7h.01M8 17h.01",
  cloud: "M7 18h10a4 4 0 0 0 .5-8A6 6 0 0 0 6 9a4.5 4.5 0 0 0 1 9z",
  shield: "M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6z",
  git: "M6 3v12M18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM18 9a9 9 0 0 1-9 9",
  flow: "M4 6h6v4H4zM14 14h6v4h-6zM7 10v2a2 2 0 0 0 2 2h5",
  archive: "M3 4h18v4H3zM5 8v12h14V8M10 12h4",
  file: "M14 3H6v18h12V7zM14 3v4h4M9 13h6M9 17h6",
  cog: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19 12l2-1-2-4-2 .5-1.5-1L15 4h-6l-.5 2.5-1.5 1L5 7l-2 4 2 1v0l-2 1 2 4 2-.5 1.5 1L9 20h6l.5-2.5 1.5-1 2 .5 2-4z",
  pulse: "M3 12h4l3-8 4 16 3-8h4",
  search: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM21 21l-5-5",
  x: "M6 6l12 12M18 6 6 18", menu: "M4 7h16M4 12h16M4 17h16", chev: "M9 6l6 6-6 6", down: "M6 9l6 6 6-6",
  sun: "M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM12 1v2M12 21v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M1 12h2M21 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4",
  moon: "M21 13A9 9 0 1 1 11 3a7 7 0 0 0 10 10z",
  db: "M12 8c4.4 0 8-1.3 8-3s-3.6-3-8-3-8 1.3-8 3 3.6 3 8 3zM4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3",
  net: "M12 3v6M5 21v-4h14v4M12 9v8M5 9h14",
  dollar: "M12 2v20M17 6H9.5a3 3 0 0 0 0 6h5a3 3 0 0 1 0 6H6",
  lock: "M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4",
  check: "M5 12l5 5L20 7", clock: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2",
  eye: "M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  play: "M7 4v16l13-8z", refresh: "M20 11a8 8 0 0 0-14.9-3M4 4v4h4M4 13a8 8 0 0 0 14.9 3M20 20v-4h-4",
  info: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v6M12 7.5v.5",
  plug: "M9 2v6M15 2v6M6 8h12v4a6 6 0 0 1-12 0zM12 18v4",
  layers: "M12 3 2 8l10 5 10-5zM2 13l10 5 10-5M2 17l10 5 10-5",
  box: "M21 8 12 3 3 8v8l9 5 9-5zM3 8l9 5 9-5M12 13v8",
  inbox: "M3 13h5l2 3h4l2-3h5M5 5h14l2 8v6H3v-6z",
  ban: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM5.6 5.6l12.8 12.8",
  key: "M15 9a4 4 0 1 1-3.9 5H8v3H5v-3H3v-3h8.1A4 4 0 0 1 15 9zM16 12.5v.01",
  flask: "M9 3h6M10 3v6l-5 9a2 2 0 0 0 1.8 3h10.4a2 2 0 0 0 1.8-3l-5-9V3",
};
function Icon({ n, s = 16, cls }) {
  return html`<svg width=${s} height=${s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className=${cls} aria-hidden="true"><path d=${IC[n] || IC.info} /></svg>`;
}

// ---------- primitives ----------
function Badge({ tone = "muted", children, dot }) {
  return html`<span className=${"badge t-" + tone}>${dot && html`<span className="dot"></span>`}${children}</span>`;
}
function Status({ c, label }) {
  const [word, tone] = STATUS[c] || [c, "muted"];
  return html`<${Badge} tone=${tone} dot>${label || word}<//>`;
}
function Card({ title, desc, action, children, cls, flat, id }) {
  return html`<section id=${id} className=${cx("card", flat && "flat", cls)}>
    ${(title || action) && html`<div className="card-h"><div className="grow"><h2>${title}</h2>${desc && html`<p>${desc}</p>`}</div>${action}</div>`}
    <div className="card-b">${children}</div></section>`;
}
function Kpi({ label, value, of, sub, tone, href, icon }) {
  const T = href ? "a" : "div";
  return html`<${T} className="card kpi" href=${href}>
    <span className="row between"><span className="l">${label}</span>${tone && html`<span className=${"stripe s-" + tone} style=${{ width: "8px", height: "8px", borderRadius: "50%", alignSelf: "center" }}></span>`}</span>
    <span className="v">${value}${of && html`<small>${of}</small>`}</span>
    ${sub && html`<span className="s">${sub}</span>`}<//>`;
}
function Tabs({ base, tabs, on }) {
  return html`<nav className="tabs" aria-label="Sections">${tabs.map(([k, label, n]) => html`<a key=${k} className=${cx("tab", on === k && "on")} href=${"#" + base + (k ? "-" + k : "")} aria-current=${on === k ? "page" : undefined}>${label}${n != null && html` <span className="count">${n}</span>`}</a>`)}</nav>`;
}
function PageHead({ title, sub, actions, eyebrow }) {
  return html`<header className="row between" style=${{ alignItems: "flex-end" }}>
    <div className="grow" style=${{ minWidth: "260px" }}>${eyebrow && html`<div className="small muted" style=${{ marginBottom: "4px" }}>${eyebrow}</div>`}<h1>${title}</h1>${sub && html`<p className="muted" style=${{ margin: "4px 0 0", maxWidth: "780px" }}>${sub}</p>`}</div>
    ${actions && html`<div className="row">${actions}</div>`}</header>`;
}
function Src({ children }) { return html`<span className="src"><${Icon} n="db" s=${12} />${children}</span>`; }
function Raw({ text, label = "Show what Splunk reported" }) {
  return html`<details><summary>${label}</summary><div className="raw" style=${{ marginTop: "8px" }}>${text}</div></details>`;
}
function Bar({ pct, tone = "ok" }) {
  return html`<div className="bar" role="img" aria-label=${fmt(pct) + "%"}><i style=${{ width: Math.min(100, pct) + "%", background: `var(--${tone === "unknown" ? "unk" : tone})` }}></i></div>`;
}
function Empty({ icon = "inbox", title, children, action }) {
  return html`<div className="state"><div className="ic"><${Icon} n=${icon} s=${20} /></div><h3>${title}</h3>${children && html`<p>${children}</p>`}${action}</div>`;
}
function NotCaptured({ what }) {
  return html`<div className="note unknown small"><b>Not captured in this snapshot.</b> ${what || "OpsX has this view; its data wasn't read during the capture, so nothing is shown rather than an invented value."}</div>`;
}
function Denied({ need }) {
  return html`<div className="card"><${Empty} icon="lock" title="You can't open this page">Your role can't ${need}. Ask an Admin if you need access. The API enforces this on every request; hiding the button is not the protection.<//></div>`;
}
function Steps({ items }) {
  return html`<div className="steps">${items.map(([t, st, d], i) => html`<div key=${i} className=${"step " + (st || "")}><span className="n">${st === "ok" ? "✓" : i + 1}</span><div><div style=${{ fontWeight: 600 }}>${t}</div>${d && html`<div className="small muted">${d}</div>`}</div></div>`)}</div>`;
}
function Spark({ values, w = 120, h = 28, tone = "accent", max }) {
  const v = values.filter((x) => x != null);
  if (!v.length) return null;
  const hi = max ?? Math.max(...v), lo = Math.min(0, ...v);
  const pts = values.map((x, i) => (x == null ? null : [(i / Math.max(1, values.length - 1)) * (w - 4) + 2, h - 3 - ((x - lo) / (hi - lo || 1)) * (h - 6)]));
  const d = pts.filter(Boolean).map((p, i) => (i ? "L" : "M") + p[0].toFixed(1) + " " + p[1].toFixed(1)).join(" ");
  const last = pts.filter(Boolean).pop();
  const col = `var(--${tone === "unknown" ? "unk" : tone})`;
  return html`<svg width=${w} height=${h} viewBox=${`0 0 ${w} ${h}`} role="img" aria-label="trend"><path d=${d + ` L${last[0]} ${h} L2 ${h} Z`} fill=${col} opacity=".12" /><path d=${d} fill="none" stroke=${col} strokeWidth="1.6" /><circle cx=${last[0]} cy=${last[1]} r="2.6" fill=${col} /></svg>`;
}
// Daily bars against a limit line. data: [[label, value|null, flag]]; null = no reading (hatched), never zero.
function Bars({ data, limit, unit = "", h = 170, tone = "accent", overTone = "bad", flagLabel }) {
  const W = 720, pad = 34, top = 12, bottom = 22;
  const vals = data.map((d) => d[1]).filter((x) => x != null);
  const max = Math.max(limit || 0, ...vals) * 1.12 || 1;
  const bw = (W - pad - 8) / data.length;
  const y = (v) => top + (1 - v / max) * (h - top - bottom);
  const ticks = [0, max / 2, max].map((t) => Math.round(t));
  return html`<div className="tbl-wrap"><svg viewBox=${`0 0 ${W} ${h}`} width="100%" style=${{ minWidth: "520px", display: "block" }} role="img" aria-label="daily chart">
    <defs><pattern id="hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="3" height="6" fill="var(--hatch)" /></pattern></defs>
    ${ticks.map((t, i) => html`<g key=${i}><line x1=${pad} x2=${W - 4} y1=${y(t)} y2=${y(t)} stroke="var(--border)" /><text x=${pad - 6} y=${y(t) + 4} textAnchor="end" fontSize="10.5" fill="var(--faint)">${t}</text></g>`)}
    ${data.map((d, i) => {
      const x = pad + 4 + i * bw;
      if (d[1] == null) return html`<rect key=${i} x=${x} y=${top} width=${bw - 2} height=${h - top - bottom} fill="url(#hatch)" />`;
      const over = limit != null && d[1] > limit;
      return html`<rect key=${i} x=${x} y=${y(d[1])} width=${Math.max(1, bw - 2)} height=${h - bottom - y(d[1])} rx="2" fill=${`var(--${over ? overTone : tone})`} opacity=${d[2] ? 0.45 : 0.9}><title>${`${d[0]}: ${d[1]} ${unit}${d[2] ? " (" + (flagLabel || "flag") + ")" : ""}`}</title></rect>`;
    })}
    ${limit != null && html`<g><line x1=${pad} x2=${W - 4} y1=${y(limit)} y2=${y(limit)} stroke="var(--fg2)" strokeDasharray="4 4" /><text x=${W - 6} y=${y(limit) - 5} textAnchor="end" fontSize="11" fill="var(--fg2)">limit ${limit} ${unit}</text></g>`}
    ${data.map((d, i) => (i % Math.ceil(data.length / 8) === 0 || i === data.length - 1) && html`<text key=${"l" + i} x=${pad + 4 + i * bw + bw / 2} y=${h - 6} textAnchor="middle" fontSize="10.5" fill="var(--faint)">${d[0]}</text>`)}
  </svg></div>`;
}
function Table({ cols, rows, onRow, empty }) {
  if (!rows.length) return empty || html`<${Empty} title="Nothing here">No rows match.<//>`;
  return html`<div className="tbl-wrap"><table className="tbl"><thead><tr>${cols.map((c, i) => html`<th key=${i}>${c}</th>`)}</tr></thead>
    <tbody>${rows.map((r, i) => html`<tr key=${i} className=${onRow ? "click" : ""} onClick=${onRow ? () => onRow(i) : undefined}>${r.map((c, j) => html`<td key=${j}>${c}</td>`)}</tr>`)}</tbody></table></div>`;
}
function Chips({ items, on, set, label }) {
  return html`<div className="row" role="group" aria-label=${label}>${items.map(([k, t]) => html`<button key=${k} className=${cx("chip", on === k && "on")} aria-pressed=${on === k} onClick=${() => set(k)}>${t}</button>`)}</div>`;
}
// A button that, in the prototype, never changes anything: it explains what the real product would do.
function Act({ children, what, kind = "", icon, sm }) {
  const app = useApp();
  return html`<button className=${cx("btn", kind, sm && "sm")} onClick=${() => app.toast(what || "Prototype: nothing is sent or changed.")}>${icon && html`<${Icon} n=${icon} s=${14} />`}${children}</button>`;
}
function Skeleton() {
  return html`<div className="col"><div className="skel" style=${{ height: "34px", width: "40%" }}></div><div className="kpis">${[1, 2, 3, 4].map((i) => html`<div key=${i} className="skel" style=${{ height: "92px" }}></div>`)}</div><div className="skel" style=${{ height: "260px" }}></div></div>`;
}
function Lab({ children }) { return html`<span className="badge t-muted" title="Lab data captured from the running OpsX"><${Icon} n="flask" s=${11} />${children || "Lab snapshot"}</span>`; }
