// OpsX prototype: navigation (8 workspaces), hash router, app shell, search, role and theme.
const NAV = [
  ["Command Center", "home", [["overview", "Shift overview"], ["changed", "What changed"]]],
  ["Investigations", "alert", [["problems", "Open alarms", () => S.issues.length, true], ["situations", "Situations", () => S.situations.length], ["playbooks", "Playbooks"], ["delivery", "Delivery check"]]],
  ["Customers & Services", "users", [["customers", "Customers"], ["telemetry", "Telemetry"], ["ingestion", "Ingestion & licensing"], ["baselines", "Baselines"]]],
  ["Infrastructure & Cloud", "server", [["splunk", "Splunk"], ["aws", "AWS"], ["topology", "Topology"]]],
  ["Changes & Automation", "git", [["changes", "Change requests"], ["operations", "AWS operations"], ["workflows", "Workflows"]]],
  ["Backup & Recovery", "archive", [["recovery", "Protection & recovery"]]],
  ["Reports & Evidence", "file", [["reports", "Reports"], ["kpis", "KPIs"], ["activity", "Activity log"]]],
  ["Administration", "cog", [["connections", "Connections"], ["users", "Users & roles"], ["platform", "Platform health"], ["lab", "Lab"], ["account", "My account"], ["states", "Page states"]]],
];
const DETAIL = { problem: "problems", situation: "situations", customer: "customers", resource: "aws" };
const TABBED = ["telemetry", "ingestion", "splunk", "aws", "topology", "changes", "workflows", "recovery", "connections"];
function parse(h) {
  h = (h || "").replace(/^#/, "");
  if (!h) return { page: "overview" };
  for (const p of Object.keys(DETAIL)) if (h.startsWith(p + "-")) {
    const rest = h.slice(p.length + 1);
    if (p === "customer" || p === "resource") { const [id, ...t] = rest.split("-"); return { page: p, id, tab: t.join("-") || undefined }; }
    const [id, t] = rest.split("-"); return { page: p, id, tab: t };
  }
  const [page, ...t] = h.split("-");
  if (TABBED.includes(page)) return { page, tab: t.join("-") || undefined };
  return { page: h };
}
const navOf = (page) => { const p = DETAIL[page] || page; for (const g of NAV) for (const it of g[2]) if (it[0] === p) return [g, it]; return [NAV[0], NAV[0][2][0]]; };

function render(r) {
  switch (r.page) {
    case "overview": return html`<${Overview} />`; case "changed": return html`<${Changed} />`;
    case "problems": return html`<${Problems} />`; case "problem": return html`<${Problem} id=${r.id} />`;
    case "situations": return html`<${Situations} />`; case "situation": return html`<${Situation} id=${r.id} tab=${r.tab} />`;
    case "playbooks": return html`<${Playbooks} />`; case "delivery": return html`<${Delivery} />`;
    case "customers": return html`<${Customers} />`; case "customer": return html`<${Customer} id=${r.id} tab=${r.tab} />`;
    case "telemetry": return html`<${Telemetry} tab=${r.tab} />`; case "ingestion": return html`<${Ingestion} tab=${r.tab} />`; case "baselines": return html`<${Baselines} />`;
    case "splunk": return html`<${Splunk} tab=${r.tab} />`; case "aws": return html`<${Aws} tab=${r.tab} />`; case "resource": return html`<${Resource} id=${r.id} tab=${r.tab} />`;
    case "topology": return html`<${Topology} tab=${r.tab} />`;
    case "changes": return html`<${Changes} tab=${r.tab} />`; case "operations": return html`<${Operations} />`; case "workflows": return html`<${Workflows} tab=${r.tab} />`;
    case "recovery": return html`<${Recovery} tab=${r.tab} />`;
    case "reports": return html`<${Reports} />`; case "kpis": return html`<${Kpis} />`; case "activity": return html`<${Activity} />`;
    case "connections": return html`<${Connections} tab=${r.tab} />`; case "users": return html`<${Users} />`; case "platform": return html`<${Platform} />`;
    case "lab": return html`<${LabPage} />`; case "account": return html`<${Account} />`; case "states": return html`<${States} />`;
    default: return html`<${Card}><${Empty} icon="search" title="This page doesn't exist" action=${html`<a className="btn" href="#overview">Go to the shift overview</a>`}>The link may be from an older prototype.<//><//>`;
  }
}

function Sidebar({ route, open, close }) {
  const [g] = navOf(route.page);
  const [exp, setExp] = useState(() => new Set([g[0]]));
  useEffect(() => { setExp((s) => new Set([...s, g[0]])); }, [g[0]]);
  const active = (DETAIL[route.page] || route.page);
  return html`<aside className=${cx("side", open && "open")} aria-label="Main navigation">
    <div className="brand"><span className="logo">OX</span><div><div style=${{ font: "600 15px var(--f-head)" }}>OpsX</div><div className="xs muted">SOC engineering platform</div></div></div>
    ${NAV.map(([name, icon, items]) => { const on = exp.has(name); const here = items.some((i) => i[0] === active);
      return html`<div key=${name} className="navgroup"><button className=${cx("navhead", here && "on")} aria-expanded=${on} onClick=${() => setExp((s) => { const n = new Set(s); n.has(name) ? n.delete(name) : n.add(name); return n; })}>
        <${Icon} n=${icon} /><span className="grow">${name}</span><${Icon} n=${on ? "down" : "chev"} s=${13} cls="faint" /></button>
        ${on && html`<div className="navitems">${items.map(([k, label, count, bad]) => html`<a key=${k} href=${"#" + k} onClick=${close} className=${cx("navitem", active === k && "on")} aria-current=${active === k ? "page" : undefined}><span>${label}</span>${count && html`<span className=${cx("count", bad && "bad")}>${count()}</span>`}</a>`)}</div>`}</div>`; })}
    <div className="sidefoot"><span className="xs muted">Prototype for design review. Lab data captured ${when(S.meta.capturedAt)} (Bahrain). Nothing here is live and no button changes anything.</span></div>
  </aside>`;
}

function Palette({ close }) {
  const [q, setQ] = useState(""); const [k, setK] = useState(0); const ref = useRef();
  useEffect(() => ref.current?.focus(), []);
  const items = useMemo(() => [
    ...NAV.flatMap(([g, , its]) => its.map(([h, l]) => ["Page", l, g, "#" + h])),
    ...S.customers.map((c) => ["Customer", c.name, c.status, "#customer-" + c.id]),
    ...S.situations.map((s) => ["Situation", s.title, custName(s.customer), "#situation-" + s.id]),
    ...S.issues.map((i) => ["Alarm", i.title, custName(i.customer), "#problem-" + i.id]),
    ...S.aws.instances.map((r) => ["AWS resource", r.name, r.id, "#resource-" + instKey(r.name)]),
    ...S.customers.flatMap((c) => S.hosts[c.id].map((h) => ["Host", h[0], c.name, "#customer-" + c.id + "-telemetry"])),
  ], []);
  const res = items.filter((i) => !q || (i[1] + " " + i[2]).toLowerCase().includes(q.toLowerCase())).slice(0, 12);
  const pick = (i) => { go(i[3].slice(1)); close(); };
  return html`<${Fragment}><div className="sheet-scrim" onClick=${close}></div><div className="pal" role="dialog" aria-label="Search">
    <input ref=${ref} value=${q} placeholder="Search pages, customers, alarms, hosts, AWS resources…" aria-label="Search" onInput=${(e) => { setQ(e.target.value); setK(0); }}
      onKeyDown=${(e) => { if (e.key === "Escape") close(); if (e.key === "ArrowDown") { e.preventDefault(); setK((x) => Math.min(res.length - 1, x + 1)); } if (e.key === "ArrowUp") { e.preventDefault(); setK((x) => Math.max(0, x - 1)); } if (e.key === "Enter" && res[k]) pick(res[k]); }} />
    <div className="res">${res.length ? res.map((i, j) => html`<a key=${j} className=${cx("it", j === k && "on")} href=${i[3]} onClick=${close}><${Badge} tone="muted">${i[0]}<//><span className="grow">${i[1]}</span><span className="xs muted">${i[2]}</span></a>`) : html`<div className="small muted" style=${{ padding: "12px" }}>No match in the snapshot.</div>`}</div></div><//>`;
}

function App() {
  const [route, setRoute] = useState(() => parse(location.hash));
  const [loading, setLoading] = useState(false);
  const [scope, setScope] = useState(() => { try { return localStorage.getItem("opsx.scope") || "all"; } catch { return "all"; } });
  const [role, setRole] = useState("Admin");
  const [theme, setTheme] = useState(() => { try { return localStorage.getItem("opsx.theme") || ""; } catch { return ""; } });
  const [toastMsg, setToast] = useState(null);
  const [sheetData, setSheet] = useState(null);
  const [pal, setPal] = useState(false);
  const [menu, setMenu] = useState(false);
  const tm = useRef();
  useEffect(() => { const f = () => { setRoute(parse(location.hash)); setLoading(true); setMenu(false); window.scrollTo(0, 0); setTimeout(() => setLoading(false), 180); }; addEventListener("hashchange", f); return () => removeEventListener("hashchange", f); }, []);
  useEffect(() => { const f = (e) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setPal((p) => !p); } if (e.key === "Escape") { setSheet(null); setPal(false); } }; addEventListener("keydown", f); return () => removeEventListener("keydown", f); }, []);
  useEffect(() => { if (theme) document.documentElement.setAttribute("data-theme", theme); else document.documentElement.removeAttribute("data-theme"); try { localStorage.setItem("opsx.theme", theme); } catch {} }, [theme]);
  useEffect(() => { try { localStorage.setItem("opsx.scope", scope); } catch {} }, [scope]);
  const toast = (m) => { setToast(m); clearTimeout(tm.current); tm.current = setTimeout(() => setToast(null), 4200); };
  const [g, it] = navOf(route.page);
  const isDark = theme ? theme === "dark" : !matchMedia("(prefers-color-scheme: light)").matches;
  const ctx = { scope, role, toast, sheet: setSheet };
  return html`<${Ctx.Provider} value=${ctx}><div className="app">
    ${menu && html`<div className="scrim" onClick=${() => setMenu(false)}></div>`}
    <${Sidebar} route=${route} open=${menu} close=${() => setMenu(false)} />
    <div className="main">
      <div className="top">
        <button className="btn ghost menu-btn" aria-label="Open navigation" onClick=${() => setMenu(true)}><${Icon} n="menu" /></button>
        <div className="crumbs"><span>${g[0]}</span><${Icon} n="chev" s=${12} /><b>${it[1]}</b></div>
        <label className="row" style=${{ gap: "6px" }}><span className="xs muted">Customer</span><select className="input" aria-label="Customer filter" value=${scope} onChange=${(e) => setScope(e.target.value)}><option value="all">All customers</option>${S.customers.map((c) => html`<option key=${c.id} value=${c.id}>${c.name}</option>`)}</select></label>
        ${scope !== "all" && html`<button className="chip on" onClick=${() => setScope("all")} title="Clear the customer filter">Filtered: ${custName(scope)} <${Icon} n="x" s=${12} /></button>`}
        <button className="btn" onClick=${() => setPal(true)} aria-label="Search (Ctrl K)"><${Icon} n="search" s=${14} /><span className="small muted">Search</span><span className="mono xs faint">Ctrl K</span></button>
        <button className="badge t-muted" style=${{ cursor: "pointer", height: "30px" }} onClick=${() => setSheet({ title: "About this data", body: html`<div className="col small"><p style=${{ margin: 0 }}>Every number comes from the running OpsX in the lab (<span className="mono">main 0d33fee</span>): read-only GET responses and page reads in the owner's session, captured <b>${when(S.meta.capturedAt)} Bahrain</b>.</p><p style=${{ margin: 0 }}>Ages ("open 8 h") are measured at capture time. Nothing updates. Lab data only: BOTSv3 replay hosts, two lab customers, the lab AWS account.</p><p style=${{ margin: 0 }}>Where a view's data wasn't read, the page says "Not captured" instead of inventing a value. Plain-language titles on situations are the new design's wording over the same records.</p></div>` })}><${Icon} n="flask" s=${12} />Lab snapshot · ${when(S.meta.capturedAt)}</button>
        <select className="input" aria-label="Preview as role" value=${role} onChange=${(e) => { setRole(e.target.value); toast("Previewing as " + e.target.value + ". Pages your role can't use show a permission-denied state."); }}>${["Viewer", "Engineer", "SOC Lead", "Admin"].map((r) => html`<option key=${r}>${r}</option>`)}</select>
        <button className="btn ghost" aria-label="Switch theme" onClick=${() => setTheme(isDark ? "light" : "dark")}><${Icon} n=${isDark ? "sun" : "moon"} /></button>
      </div>
      <main className="content" key=${location.hash}>${loading ? html`<${Skeleton} />` : html`<div className="page-in col" style=${{ gap: "16px" }}>${render(route)}</div>`}</main>
    </div>
    ${sheetData && html`<${Fragment}><div className="sheet-scrim" onClick=${() => setSheet(null)}></div><aside className="sheet" role="dialog" aria-label=${sheetData.title}><div className="sheet-h"><h2>${sheetData.title}</h2><button className="btn ghost sm" aria-label="Close" onClick=${() => setSheet(null)}><${Icon} n="x" /></button></div><div className="sheet-b">${sheetData.body}</div></aside><//>`}
    ${pal && html`<${Palette} close=${() => setPal(false)} />`}
    ${toastMsg && html`<div className="toast" role="status">${toastMsg}</div>`}
  </div><//>`;
}
ReactDOM.createRoot(document.getElementById("root")).render(html`<${App} />`);
