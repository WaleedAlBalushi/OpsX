// OpsX prototype pages, part 2: Infrastructure & Cloud, Changes & Automation, Backup & Recovery, Reports, Administration.
const INST = { s1: S.aws.instances[0], s2: S.aws.instances[1], platform: S.aws.instances[2] };
const instKey = (name) => Object.keys(INST).find((k) => INST[k].name === name);

// ---------------- Splunk ----------------
function Splunk({ tab = "environments" }) {
  const { scope } = useApp();
  const envs = S.splunk.filter((s) => inScope(scope, s.customer));
  const body = {
    environments: html`<div className="col">${scope !== "all" && html`<div className="note small">Showing ${envs.length} of ${S.splunk.length} environments: the customer filter in the top bar is on.</div>`}${envs.map((s) => html`<${SplunkCard} key=${s.id} s=${s} />`)}</div>`,
    performance: html`<${Card} title="Servers that carry customer data" desc="Measured by Splunk itself (_introspection). A dash means no fresh reading, not zero."><${Table} cols=${["Server", "Customer", "CPU", "Memory", "Disk /", "Health"]}
      rows=${envs.map((s) => [html`<b>${s.name}</b><div className="small muted">${s.hostname || s.host}</div>`, custName(s.customer), s.server ? s.server.cpu + "%" : "—", s.server ? `${s.server.memUsedGb} of ${s.server.memTotalGb} GB` : "—", s.server ? `${s.server.diskFreeGb} GB free of ${s.server.diskTotalGb}` : "—", html`<${Status} c=${s.status} />`])} />
      <div className="small muted" style=${{ marginTop: "8px" }}>Amber from 85%, red from 95%. Splunk-02's readings were not captured in this snapshot.</div><//>`,
    diagnostics: html`<${Card} title="Splunk logs (splunkd.log)" desc="What went wrong inside Splunk, grouped into patterns, noise folded away. Window 4 h to 30 d.">
      <${NotCaptured} what="splunkd.log patterns are read on demand when this page opens; the capture didn't run that search, so no patterns are shown." /><//>`,
    searches: html`<${Card} title="All 4 approved searches ran as approved" desc="Execution only: on time, not skipped, without errors. It does not prove the detection works.">
      <div className="small muted" style=${{ marginBottom: "8px" }}>Splunk 01 – Aster scheduler: ${S.splunk[0].scheduler}.</div>
      <${Table} cols=${["Search", "App", "Every", "Recent runs", ""]} rows=${S.searches.map((s) => [html`<b>${s.name}</b>`, s.app || "—", s.every, s.runs == null ? "—" : `${s.runs} · 0 skipped · 0 late · 0 errors`, html`<${Status} c="healthy" label="Ran on time" />`])} /><//>`,
    forwarders: html`<${Card} title="Forwarders"><${Empty} icon="server" title="No forwarder data from either Splunk">An empty list means none were reported, not that none exist. Splunk exposes forwarders only to a role that can read the deployment server or tcpin metrics; the next step is a read of <span className="mono">metrics.log tcpin_connections</span>.<//><//>`,
  }[tab];
  return html`<div className="col"><${PageHead} eyebrow="Infrastructure & Cloud" title=${`${envs.filter((s) => s.status !== "healthy").length} of ${envs.length} Splunk environments need attention`} sub="Each customer's dedicated Splunk, as far as OpsX can read it." />
    <${Tabs} base="splunk" on=${tab} tabs=${[["environments", "Environments"], ["performance", "Server performance"], ["diagnostics", "Diagnostics"], ["searches", "Scheduled searches"], ["forwarders", "Forwarders"]]} />${body}</div>`;
}

// ---------------- AWS ----------------
function ExposureMap() {
  const sgs = S.aws.exposure.sgs, W = 860;
  const col = [20, 190, 360, 540, 710];
  return html`<div className="tbl-wrap"><svg viewBox=${`0 0 ${W} 210`} width="100%" style=${{ minWidth: "700px" }} role="img" aria-label="Exposure path from the internet to three instances">
    ${[["Internet", "0.0.0.0/0", 90, "bad"], ["Internet gateway", "igw-0532…6f132", 90, "muted"]].map(([t, d, y, tone], k) => html`<g key=${t}><rect x=${col[k]} y=${y - 24} width="140" height="48" rx="9" fill="var(--panel)" stroke=${tone === "bad" ? "var(--bad)" : "var(--border2)"} /><text x=${col[k] + 12} y=${y - 4} fontSize="12.5" fontWeight="600" fill="var(--fg)">${t}</text><text x=${col[k] + 12} y=${y + 13} fontSize="11" fill="var(--muted)">${d}</text></g>`)}
    <line x1="160" x2="190" y1="90" y2="90" stroke="var(--bad)" strokeWidth="2" className="flow" />
    ${S.aws.exposure.subnets.map((s, k) => html`<g key=${s}><line x1="330" x2="360" y1="90" y2=${55 + k * 70} stroke="var(--bad)" strokeWidth="1.5" className="flow" /><rect x=${col[2]} y=${33 + k * 70} width="150" height="44" rx="9" fill="var(--panel)" stroke="var(--border2)" /><text x=${col[2] + 12} y=${52 + k * 70} fontSize="12.5" fontWeight="600" fill="var(--fg)">Subnet ${s}</text><text x=${col[2] + 12} y=${68 + k * 70} fontSize="11" fill="var(--muted)">routed to the internet</text></g>`)}
    ${sgs.map(([sg, inst], k) => { const y = 20 + k * 62, sub = inst === "opsx-platform" ? 1 : 0; return html`<g key=${sg}><line x1="510" x2="540" y1=${55 + sub * 70} y2=${y + 22} stroke="var(--bad)" strokeWidth="1.5" className="flow" />
      <rect x=${col[3]} y=${y} width="150" height="44" rx="9" fill="var(--bad-soft)" stroke="var(--bad)" /><text x=${col[3] + 12} y=${y + 19} fontSize="12" fontWeight="600" fill="var(--fg)">${sg.length > 19 ? sg.slice(0, 18) + "…" : sg}</text><text x=${col[3] + 12} y=${y + 35} fontSize="11" fill="var(--bad)">SSH 22 from anywhere</text>
      <line x1="690" x2="710" y1=${y + 22} y2=${y + 22} stroke="var(--bad)" strokeWidth="1.5" /><rect x=${col[4]} y=${y} width="140" height="44" rx="9" fill="var(--panel)" stroke="var(--border2)" /><text x=${col[4] + 12} y=${y + 19} fontSize="12" fontWeight="600" fill="var(--fg)">${inst}</text><text x=${col[4] + 12} y=${y + 35} fontSize="11" fill="var(--muted)">public address</text></g>`; })}
  </svg></div>`;
}
function Aws({ tab = "command" }) {
  const app = useApp();
  const [cat, setCat] = useState("All");
  const [q, setQ] = useState("");
  const A = S.aws;
  const body = (() => {
    if (tab === "command") return html`<div className="col">
      <p style=${{ margin: 0, fontSize: "15px" }}>${A.summary}</p>
      <div className="kpis">${A.figures.map(([l, v, of, sub, t]) => html`<${Kpi} key=${l} label=${l} value=${v} of=${of} sub=${sub} tone=${t} />`)}</div>
      <${Card} title="1 · SSH (22) open to the internet on 3 instances" desc="Configured exposure · source: OpsX rule over AWS configuration" action=${html`<${Status} c="broken" label="Most urgent" />`}>
        <${ExposureMap} />
        <div className="note unknown small" style=${{ margin: "10px 0" }}><b>What OpsX can't confirm:</b> a rule permits traffic. It doesn't prove a service listens on that port or can be exploited; network ACLs may still block it.</div>
        <div className="list">${A.exposure.sgs.map(([sg, inst], k) => html`<div key=${sg} className="li"><span className="badge t-info">${k + 1}</span><span className="grow">Remove SSH (22) from anywhere on <b>${sg}</b><div className="small muted">Affects ${inst} · keep another way in (SSM, VPN) before removing SSH</div></span><${Act} sm what="Prototype: opens the operation preview: OpsX reads the rule, shows the change, asks for approval by another engineer, sends it once and reads it back.">Preview change<//></div>`)}</div><//>
      <${Card} title="Then" desc="Worst first; each item names its AWS evidence"><div className="list">${A.queue.slice(1).map(([k, t, tone, src], i) => html`<div key=${i} className="li"><span className=${"stripe s-" + (tone === "bad" ? "bad" : tone === "warn" ? "warn" : "unknown")}></span><span className="grow"><b>${t}</b><div className="small muted">${src}</div></span><${Badge} tone="muted">${k}<//></div>`)}</div><//></div>`;
    if (tab === "explore") { const cats = ["All", "Compute", "Databases", "Identity", "Networking", "Storage"];
      const rows = A.inventory.filter((r) => (cat === "All" || r[3] === cat) && (!q || r[0].toLowerCase().includes(q.toLowerCase())));
      return html`<div className="col"><div className="note unknown small"><b>Incomplete picture.</b> 4 reads were denied (${A.gaps.denied.join(", ")}) and 3 services aren't enabled (${A.gaps.notEnabled.join(", ")}). What exists there is unknown, not empty. <a href="#connections">See the permissions to add</a></div>
        <${Card} title=${`${A.inventory.length + A.otherCount} resources discovered`} desc=${`Account ${A.account.id} · ${A.account.region} and global · read ${age(A.account.lastRead)} before capture`}>
          <div className="row between" style=${{ marginBottom: "10px" }}><${Chips} label="Category" on=${cat} set=${setCat} items=${cats.map((c) => [c, c])} /><input className="input" aria-label="Search resources" placeholder="Search" value=${q} onInput=${(e) => setQ(e.target.value)} /></div>
          <${Table} cols=${["Resource", "Type", "State", "Category"]} rows=${rows.map((r) => [instKey(r[0]) ? html`<a href=${"#resource-" + instKey(r[0])}><b>${r[0]}</b></a>` : html`<span className="mono">${r[0]}</span>`, r[1], r[2] || "—", r[3]])} />
          <div className="small muted" style=${{ marginTop: "8px" }}>Plus ${A.otherCount} "Other (Resource Explorer)" rows (security-group rules, parameter groups and defaults), folded away.</div><//></div>`; }
    if (tab === "security") return html`<div className="col">
      <${Card} title="What OpsX can read" desc="Per AWS security service"><div className="row">${A.security.coverage.map(([n, st]) => html`<span key=${n} className="row" style=${{ gap: "6px", marginRight: "10px" }}><${Status} c=${st} /> <span className="small">${n}</span></span>`)}</div><//>
      <div className="kpis"><${Kpi} label="Exposure indicators" value=${A.security.counts.high} of="high" sub=${`${A.security.counts.medium} medium · ${A.security.counts.low} low`} tone="bad" /><${Kpi} label="AWS security findings" value="?" sub="4 services not readable" tone="unknown" /><${Kpi} label="Identities" value=${`${A.security.identity.users} users · ${A.security.identity.roles} roles`} sub="root MFA off" tone="warn" /><${Kpi} label="Audit logging" value="No trail" sub="AWS Config not recording" tone="warn" /></div>
      <${Card} title="Exposure and hygiene" desc="OpsX rules over AWS configuration. Each names its evidence."><${Table} cols=${["", "Indicator"]} rows=${A.security.indicators.map(([t, sev]) => [html`<${Badge} tone=${sev === "high" ? "bad" : sev === "medium" ? "warn" : "muted"}>${sev}<//>`, t])} /><//></div>`;
    if (tab === "cost") { const c = A.cost; return html`<div className="col"><div className="note small">AWS updates cost data at least once a day, so today and yesterday are estimates (AWS's own flag). OpsX reads every 12 h. Cost Explorer requests today: ${c.ceToday[0]} of ${c.ceToday[1]}. Read ${c.readAgo} before capture.</div>
      <div className="kpis"><${Kpi} label="Used this month" value=${"$" + fmt(c.mtd, 2)} sub=${`before credits · same days last month $${fmt(c.prevSame, 2)}`} /><${Kpi} label="Credits" value=${"−$" + fmt(-c.credits, 2)} sub="Cost Explorer · charge type Credit" tone="ok" /><${Kpi} label="After credits" value="$0.00" sub="sum of the two lines above" /><${Kpi} label="Budget" value="110%" sub=${`${c.budget.name}: $${fmt(c.budget.actual, 2)} of $${c.budget.limit} · counts usage before credits`} tone="bad" /><${Kpi} label="Last month" value=${"$" + fmt(c.prevMonth, 2)} sub="final" /></div>
      <${Card} title="Daily cost" desc="AWS Cost Explorer · unblended · USD · lighter bars are estimates"><${Bars} data=${c.daily} unit="USD" flagLabel="estimated" /><//>
      <${Card} title="Where the money goes"><div className="li"><span className="grow">EC2 compute</span><b className="num">$${fmt(c.ec2Month, 2)}</b></div><div className="small muted">AWS bills EC2 per service; a per-resource figure needs resource-level data (a paid Cost Explorer setting), so OpsX doesn't estimate one.</div><//></div>`; }
    if (tab === "regions") { const r = A.region; return html`<div className="grid g2"><${Card} title=${`${r.name} · ${r.city}`} desc="Monitored by OpsX (the account's Region scope)"><dl className="dl"><dt>Resources</dt><dd>${r.resources}</dd><dt>Instances</dt><dd>${r.instances}, all status checks passing</dd><dt>Exposure (high)</dt><dd>${r.exposureHigh}</dd><dt>Reads</dt><dd>${r.coverage.complete} complete · ${r.coverage.denied} denied · ${r.coverage.notEnabled} not enabled</dd><dt>Changes, 7 days</dt><dd>${r.changes7d}</dd><dt>Enabled in account</dt><dd><${Status} c="unknown" label="Unknown (ec2:DescribeRegions not read)" /></dd></dl><//>
      <${Card} title="AWS Health"><div className="note unknown small">${r.health} A Region without an event marker isn't proven healthy when Health isn't read.</div><//>
      <${Card} title="Accounts & access"><dl className="dl"><dt>Account</dt><dd>${A.account.name} · ${A.account.id}</dd><dt>Read as</dt><dd>${A.account.identity} (instance role, no stored key)</dd><dt>Change access</dt><dd>OpsX-Operator-Routine (routine tier)</dd></dl><//></div>`; }
  })();
  return html`<div className="col"><${PageHead} eyebrow="Infrastructure & Cloud" title=${A.account.name} sub=${`${A.account.id} · ${A.account.region} · 39 of 46 checks visible · read ${age(A.account.lastRead)} before capture`} />
    <${Tabs} base="aws" on=${tab} tabs=${[["command", "Command center"], ["explore", "Explore", A.inventory.length + A.otherCount], ["security", "Security"], ["cost", "Cost"], ["regions", "Regions & access"]]} />${body}</div>`;
}

function Resource({ id, tab = "overview" }) {
  const r = INST[id];
  if (!r) return html`<${Card}><${Empty} title="Resource not in the snapshot"><a href="#aws-explore">Back to Explore</a><//><//>`;
  const spl = r.splunk && splunkById(r.splunk);
  return html`<div className="col"><div className="small muted"><a href="#aws-explore">AWS · Explore</a> › ${r.name}</div>
    <${PageHead} title=${r.name} sub=${`EC2 instance · ${r.type} · ${r.zone} · ${S.aws.account.name} · ${r.id}`} actions=${html`<${Status} c="healthy" label="Running · checks passed" />${spl && html`<${Status} c=${spl.status} label=${"Splunk: " + STATUS[spl.status][0]} />`}`} />
    ${r.customer && html`<div className="small">Customer <a href=${"#customer-" + r.customer}>${custName(r.customer)}</a> · monitored by OpsX as <a href=${"#splunk"}>${spl.name}</a></div>`}
    <${Tabs} base=${"resource-" + id} on=${tab} tabs=${[["overview", "Overview"], ["health", "Health"], ["changes", "Changes"], ["operate", "Operate"]]} />
    ${tab === "overview" && html`<div className="split"><${Card} title="How it fits" desc="From AWS relationships · dashed: OpsX's own links"><${Relations} r=${r} /><//>
      <div className="col"><${Card} title="Exposure"><div className="li"><${Badge} tone="bad">high<//><span>SSH (22) open to the internet via <b>${r.sg}</b></span></div><//>
        <${Card} title="Backup"><div className="li"><${Status} c=${r.volume[2] ? "unknown" : "broken"} label=${r.volume[2] ? "Backed up, never restore-tested" : "No snapshot"} /><span className="mono small">${r.volume[0]}</span></div><//>
        <${Card} title="Cost"><div className="small">$${fmt(S.aws.cost.ec2Month, 2)} EC2 compute this month for the whole account. OpsX doesn't estimate a per-instance figure.</div><//></div></div>`}
    ${tab === "health" && html`<div className="grid g2"><${Card} title="CPU utilisation" desc="CloudWatch, sampled points over the last 24 h"><${Spark} values=${r.cpu} w=${420} h=${90} max=${Math.max(10, ...r.cpu)} /><div className="small muted num">${fmt(Math.min(...r.cpu), 1)}–${fmt(Math.max(...r.cpu), 1)}%</div><//>
      <${Card} title="Memory and disk" desc="EC2 doesn't report these; Splunk's own report does">${r.mem != null ? html`<dl className="dl"><dt>Memory</dt><dd>${r.mem}% used</dd><dt>Disk /</dt><dd>${r.disk}% full</dd></dl><${Src}>Splunk _introspection<//>` : html`<${Status} c="unknown" label="Not collected" /><div className="small muted" style=${{ marginTop: "6px" }}>No agent or Splunk report for this instance. Shown as not collected, never as zero.</div>`}<//></div>`}
    ${tab === "changes" && html`<${Card} title="Changes and operations">${r.ops.length ? html`<${Table} cols=${["Operation", "Action", "Result", "When", "Requested by", "Approvals"]} rows=${r.ops.map((o) => [o[0], html`<span className="mono">${o[1]}</span>`, html`<${Status} c="healthy" label=${o[2]} />`, when(o[3]), o[4], html`<${Badge} tone="warn">${o[5]}<//>`])} />
      <div className="note warn small" style=${{ marginTop: "10px" }}>This reboot of a production Splunk server ran with 0 approvals in old OpsX. In the new design a medium-risk production action needs approval by a second engineer (requester ≠ approver).</div>` : html`<${Empty} title="No operations yet">OpsX has made no change to this instance.<//>`}<//>`}
    ${tab === "operate" && html`<${Card} title="Operate" desc="Moved out of the page header: every action shows its risk, who must approve it, and how OpsX checks the result.">
      <${Table} cols=${["Action", "Risk", "Approval", ""]} rows=${[["Create machine image (AMI)", "low", "Recorded only"], ["Add or change tags", "low", "Recorded only"], ["Reboot instance", "medium", "1 other engineer (production)"], ["Stop instance", "medium", "1 other engineer (production)"]].map(([a, risk, ap]) => [html`<b>${a}</b>`, html`<${Badge} tone=${risk === "low" ? "ok" : "warn"}>${risk}<//>`, ap, html`<${Act} sm what=${"Prototype: preview → policy and approval → precheck (kill switch, lock, state) → sent once → read back → evidence. Nothing is sent to AWS here."}>Preview<//>`])} />
      <div className="small muted" style=${{ marginTop: "8px" }}>Not for a running instance: start (needs it stopped), change type (needs it stopped).</div><//>`}
  </div>`;
}
function Relations({ r }) {
  const nodes = [["Internet gateway", S.aws.exposure.igw.slice(0, 12) + "…", "muted"], ["Subnet", r.zone + " · public", "muted"], ["Security group", r.sg + " · SSH open", "bad"], ["Volume", `${r.volume[0].slice(0, 12)}… · ${r.volume[2] ? "1 snapshot" : "no snapshot"}`, r.volume[2] ? "unknown" : "bad"], ["IAM role", r.role || "none attached", "muted"], ...(r.splunk ? [["OpsX connection", splunkById(r.splunk).name, "accent"]] : [])];
  const W = 560, cxm = W / 2, cy = 150, R = 118;
  return html`<div className="tbl-wrap"><svg viewBox=${`0 0 ${W} 300`} width="100%" style=${{ minWidth: "460px" }} role="img" aria-label="Resource relationships">
    ${nodes.map((n, k) => { const ang = (k / nodes.length) * Math.PI * 2 - Math.PI / 2, x = cxm + Math.cos(ang) * R * 1.65, y = cy + Math.sin(ang) * R; const col = n[2] === "bad" ? "var(--bad)" : n[2] === "unknown" ? "var(--unk)" : n[2] === "accent" ? "var(--accent)" : "var(--border2)";
      return html`<g key=${k}><line x1=${cxm} y1=${cy} x2=${x} y2=${y} stroke=${col} strokeDasharray=${n[2] === "accent" ? "5 4" : ""} /><rect x=${x - 78} y=${y - 21} width="156" height="42" rx="9" fill="var(--panel)" stroke=${col} /><text x=${x} y=${y - 3} textAnchor="middle" fontSize="11.5" fontWeight="600" fill="var(--fg)">${n[0]}</text><text x=${x} y=${y + 13} textAnchor="middle" fontSize="10.5" fill="var(--muted)">${n[1].length > 26 ? n[1].slice(0, 25) + "…" : n[1]}</text></g>`; })}
    <rect x=${cxm - 70} y=${cy - 24} width="140" height="48" rx="10" fill="var(--accent-soft)" stroke="var(--accent)" /><text x=${cxm} y=${cy - 3} textAnchor="middle" fontSize="12.5" fontWeight="700" fill="var(--fg)">${r.name}</text><text x=${cxm} y=${cy + 14} textAnchor="middle" fontSize="10.5" fill="var(--muted)">${r.type}</text>
  </svg></div>`;
}

// ---------------- Topology ----------------
function Topology({ tab = "fleet" }) {
  const [prob, setProb] = useState(S.situations[0].id);
  const W = 860;
  const body = tab === "fleet" ? html`<${Card} title="Every monitored environment" desc="OpsX → customers → Splunk → indexes, with each node's state. Drag-to-arrange and shared components are kept from old OpsX."><div className="tbl-wrap"><svg viewBox=${`0 0 ${W} 250`} width="100%" style=${{ minWidth: "680px" }} role="img" aria-label="Fleet topology">
      <rect x="20" y="100" width="130" height="50" rx="10" fill="var(--accent-soft)" stroke="var(--accent)" /><text x="85" y="122" textAnchor="middle" fontSize="13" fontWeight="700" fill="var(--fg)">OpsX</text><text x="85" y="139" textAnchor="middle" fontSize="10.5" fill="var(--muted)">observer · reads only</text>
      ${S.customers.map((c, k) => { const y = 40 + k * 130, s = splunkById(c.splunk); const lvl = [["Customer", c.name, c.status === "live" ? "live" : "onboarding", "bad"], ["Splunk", s.name, s.host, s.status === "broken" ? "bad" : "warn"], ["Index", c.index, "over allowance", "bad"]];
        return html`<g key=${c.id}><line x1="150" y1="125" x2="230" y2=${y + 25} stroke="var(--border2)" />${lvl.map(([t, n, d, tone], j) => html`<g key=${j}>${j > 0 && html`<line x1=${230 + j * 210 - 50} x2=${230 + j * 210} y1=${y + 25} y2=${y + 25} stroke="var(--border2)" className="flow" />`}<rect x=${230 + j * 210} y=${y} width="160" height="50" rx="10" fill="var(--panel)" stroke=${`var(--${tone})`} /><text x=${242 + j * 210} y=${y + 18} fontSize="10" fill="var(--muted)">${t.toUpperCase()}</text><text x=${242 + j * 210} y=${y + 33} fontSize="12.5" fontWeight="600" fill="var(--fg)">${n.length > 20 ? n.slice(0, 19) + "…" : n}</text><text x=${242 + j * 210} y=${y + 45} fontSize="10" fill="var(--muted)">${d}</text></g>`)}</g>`; })}
    </svg></div><//>`
    : tab === "flow" ? html`<${Card} title="Which sources' logs are stored where?" desc="A logical view from Splunk's own data, not a network path."><div className="grid g2">${S.customers.map((c) => html`<div key=${c.id} className="col" style=${{ gap: "6px" }}><b>${c.name}</b><div className="small muted">${S.hosts[c.id].length} hosts → index ${c.index} → ${splunkById(c.splunk).name}</div><div className="row">${S.hosts[c.id].map((h) => html`<${Badge} key=${h[0]} tone=${(S.brokenAtCapture[c.id] || []).includes(h[0]) ? "bad" : "muted"}>${h[0].length > 16 ? h[0].slice(0, 15) + "…" : h[0]}<//>`)}</div></div>`)}</div><//>`
    : html`<${Card} title="Impact view" desc="Start from an open situation. A suspected dependency failure is never shown as the root cause." action=${html`<select className="input" aria-label="Situation" value=${prob} onChange=${(e) => setProb(e.target.value)}>${S.situations.map((s) => html`<option key=${s.id} value=${s.id}>${s.title}</option>`)}</select>`}><${ImpactPath} s=${S.situations.find((s) => s.id === prob)} /><//>`;
  return html`<div className="col"><${PageHead} eyebrow="Infrastructure & Cloud" title="Topology & dependencies" sub="How customer data moves, and what a failure can reach." />
    <${Tabs} base="topology" on=${tab} tabs=${[["fleet", "Fleet"], ["flow", "Data flow"], ["impact", "Impact"]]} />${body}</div>`;
}

// ---------------- Changes & Automation ----------------
function Changes({ tab = "pending" }) {
  const app = useApp();
  const body = tab === "history" ? html`<${Card} title="Change history" desc="Kept 365 days after a change ends; execution logs 90 days." action=${html`<${Act} sm what="Prototype: would download the history as CSV.">Download CSV<//>`}>
      <${Table} cols=${["Change", "Status", "Type · risk", "Requested by", "Decided by", "Result"]} rows=${S.changes.map((c) => [html`<b>${c.ref}</b> ${c.title}<div className="small muted">${custName(c.customer)}${c.issue ? " · linked to " + c.issue : ""}</div>`, html`<${Status} c=${c.verified ? "verified" : "closed"} label=${c.status} />`, `${c.type} · ${c.risk}`, `${c.requested[0]} · ${when(c.requested[1])}`, `${c.decided[0]} · ${when(c.decided[1])}`, c.verified ? "Verified by 3 healthy checks" : c.result || "—"])} /><//>`
    : tab === "new" ? html`<${Card} title="New change request" desc="An engineer describes it; a SOC Lead or Admin who didn't write it decides. Approval never runs anything on a customer system by itself.">
      <form className="grid g2" onSubmit=${(e) => { e.preventDefault(); app.toast("Prototype: the request isn't saved."); }}>
        ${[["chg-title", "What changes", "e.g. Raise opsx_aster allowance to 65 MiB/day"], ["chg-cust", "Customer", "Aster Finance"], ["chg-asset", "Affected asset", "Splunk 01 – Aster"], ["chg-window", "Window", "Start and duration"], ["chg-verify", "How we verify", "3 healthy checks on the allowance"], ["chg-rollback", "Rollback", "Restore the previous allowance"]].map(([id, l, p]) => html`<label key=${id} className="col" style=${{ gap: "4px" }} htmlFor=${id}><span className="small muted">${l}</span><input id=${id} className="input" placeholder=${p} /></label>`)}
        <div className="row"><button className="btn primary" type="submit">Submit for approval</button><span className="small muted">Linked evidence from an alarm is attached automatically.</span></div></form><//>`
    : html`<div className="kpis"><${Kpi} label="Waiting for your decision" value="0" /><${Kpi} label="Your drafts" value="0" /><${Kpi} label="Approved, not yet done" value="0" /><${Kpi} label="Waiting for verification" value="0" /></div>
      <${Card}><${Empty} icon="check" title="Nothing waits for a decision" action=${html`<a className="btn" href="#changes-new">New change request</a>`}>Submitted requests appear here until a SOC Lead or Admin decides. AWS operations that need approval appear here too, in the same queue.<//><//>`;
  return html`<div className="col"><${PageHead} eyebrow="Changes & Automation" title="Change requests" sub="One queue for every change: customer Splunk changes, AWS operations and workflow steps that need a decision." />
    <${Tabs} base="changes" on=${tab} tabs=${[["pending", "Waiting for a decision"], ["history", "History", S.changes.length], ["new", "New request"]]} />${body}</div>`;
}
function Operations() {
  return html`<div className="col"><${PageHead} eyebrow="Changes & Automation" title="AWS operations" sub="Every change OpsX makes in AWS: preview → policy and approval → precheck → sent once → read back → evidence." actions=${html`<${Act} kind="danger" what="Prototype: the global pause stops every AWS write at once. Needs an Admin.">Pause all AWS changes<//>`} />
    <div className="kpis"><${Kpi} label="Waiting or running" value="0" /><${Kpi} label="Done, last 30 days" value="1" sub="ec2.reboot on opsx-splunk-01" /><${Kpi} label="Change access" value="Routine tier" sub="OpsX-Operator-Routine" /><${Kpi} label="Approvals on production" value="0" sub="old OpsX; new floor: 1 other engineer" tone="warn" /></div>
    <${Card} title="Recent operations"><${Table} cols=${["#", "Action", "Resource", "Result", "Requested", "Approvals"]} rows=${[["#1", html`<span className="mono">ec2.reboot</span>`, html`<a href="#resource-s1">opsx-splunk-01</a>`, html`<${Status} c="healthy" label="Succeeded, read back" />`, "Waleed Al Balushi · 16 Nov", html`<${Badge} tone="warn">0<//>`]]} /><//>
    <${Card} title="What OpsX can do in AWS" desc="Start an operation from a resource's Operate tab."><div className="grid g3">${[["Routine", "start, stop, reboot, tags, snapshot, image", "ok"], ["Modify", "EBS modify, attach, detach; security-group rules (internet = critical)", "warn"], ["Recovery", "restore test, copies, AMI share", "warn"], ["Stacks", "CloudFormation change set + execute", "bad"]].map(([t, d, tone]) => html`<div key=${t} className="card" style=${{ padding: "12px" }}><${Badge} tone=${tone}>${t}<//><div className="small" style=${{ marginTop: "6px" }}>${d}</div></div>`)}</div><//></div>`;
}
function Workflows({ tab = "list" }) {
  const W = S.workflows;
  const empty = (t, b) => html`<${Card}><${Empty} title=${t}>${b}<//><//>`;
  const body = { list: html`<div className="split"><${Card} title="Workflows" desc="Build checks from nodes: read Splunk, AWS and OpsX evidence, decide with conditions, record results.">
      <${Empty} icon="flow" title="No published workflow" action=${html`<${Act} kind="primary" what="Prototype: would open the editor with a blank workflow.">Create workflow<//>`}>${W.drafts} empty drafts named "Untitled workflow" are folded away. <a href="#workflows-list">Show drafts</a><//><//>
      <${Card} title="Node palette"><div className="list">${W.palette.map(([n, c]) => html`<div key=${n} className="li"><span className="grow">${n}</span><span className="count">${c}</span></div>`)}</div><div className="note small" style=${{ marginTop: "8px" }}>Changing customer systems from a workflow is switched off (ADR-0009).</div><//></div>`,
    servers: empty("No servers yet", "Add the servers workflows may run commands on, from the AWS instances and Splunk hosts OpsX already knows. A server is reached through SSH or AWS SSM, never through a monitoring connection."),
    commands: empty("No rule yet", "Nothing can run on a server until a rule is approved. Commands run without a shell: pipes, redirects and wildcards are always refused. Start with read-only commands such as uptime or df -h."),
    integrations: empty("No integration package yet", "An admin imports a package (JSON) describing a system's API. Only reads are accepted."),
    activity: empty("Nothing waits for a decision", "Runs that need a person show up here. No command or API call in the last 7 days."),
  }[tab];
  return html`<div className="col"><${PageHead} eyebrow="Changes & Automation" title="Workflows" sub="Automations that read evidence and record results, with approval where a step needs a person." />
    <${Tabs} base="workflows" on=${tab} tabs=${[["list", "Workflows"], ["servers", "Servers & access"], ["commands", "Allowed commands"], ["integrations", "API integrations"], ["activity", "Runs & approvals"]]} />${body}</div>`;
}

// ---------------- Backup & Recovery ----------------
function Recovery({ tab = "protection" }) {
  const vols = S.aws.instances.map((i) => [i.volume[0], i.name, i.volume[2]]);
  const body = tab === "protection" ? html`<div className="col"><div className="kpis"><${Kpi} label="Volumes without a backup" value="2" of="of 3" tone="bad" /><${Kpi} label="Recovery verified" value="0" sub="no restore test has passed" tone="warn" /><${Kpi} label="AWS Backup" value="0" sub="plans and vaults discovered" /><${Kpi} label="Splunk backups" value="—" sub="app-consistent backup: planned (Gate 6)" tone="unknown" /></div>
      <${Card} title="Volumes" desc="A completed snapshot is a backup; only a passed restore test shows it can be recovered."><${Table} cols=${["Volume", "Attached to", "State", ""]} rows=${vols.map(([v, n, s]) => [html`<span className="mono">${v}</span>`, html`<a href=${"#resource-" + instKey(n)}>${n}</a>`, html`<${Status} c=${s ? "unknown" : "broken"} label=${s ? "Backed up 5 d ago, never restore-tested" : "No backup"} />`, html`<${Act} sm what=${s ? "Prototype: would preview a restore test into an isolated volume." : "Prototype: would preview a snapshot (low risk, recorded only)."}>${s ? "Test restore" : "Back up"}<//>`])} /><//></div>`
    : tab === "tests" ? html`<${Card}><${Empty} icon="refresh" title="No restore test yet">Backed up is not recoverable. A restore test creates a volume from the newest snapshot in isolation, checks it, and deletes it.<//><//>`
    : tab === "plans" ? html`<${Card}><${Empty} icon="archive" title="No recovery plan yet">A plan lists what to restore, in which order, with a target RPO and RTO. A drill measures the real values.<//><//>`
    : html`<${Card} title="Templates & migration" desc="Templates from a discovered VPC, diff, clone plans and a portability check."><${NotCaptured} what="Templates and clone plans were not read during the capture (the lab has none recorded on the pages visited)." /><//>`;
  return html`<div className="col"><${PageHead} eyebrow="Backup & Recovery" title="What is protected, and what can actually be recovered" sub="Backed up and recovery verified are separate answers." />
    <${Tabs} base="recovery" on=${tab} tabs=${[["protection", "Protection"], ["tests", "Restore tests"], ["plans", "Recovery plans"], ["templates", "Templates & migration"]]} />${body}</div>`;
}

// ---------------- Reports & Evidence ----------------
function Reports() {
  return html`<div className="col"><${PageHead} eyebrow="Reports & Evidence" title="Reports" sub="Choose a report, then its customer and period. Every report says what was measured and what wasn't available." />
    <div className="grid g3">${S.reports.map(([k, t, d, s]) => html`<div key=${t} className="card" style=${{ padding: "14px 16px", display: "flex", flexDirection: "column", gap: "6px" }}><span className="xs faint" style=${{ letterSpacing: ".6px", textTransform: "uppercase" }}>${k}</span><b>${t}</b><span className="small muted grow">${d}</span><div className="row between"><span className="xs muted">${s}</span><${Act} sm what="Prototype: would build the report from OpsX's records, with a section listing what wasn't available.">Build<//></div></div>`)}</div></div>`;
}
function Kpis() {
  const K = S.kpis;
  return html`<div className="col"><${PageHead} eyebrow="Reports & Evidence" title="How fast we detect, take and fix problems" sub=${K.scope + " · from OpsX's own records, no estimates"} />
    <div className="kpis"><${Kpi} label="Time to detect" value=${K.mttd[0]} sub=${K.mttd[1]} tone="warn" /><${Kpi} label="Time to acknowledge" value=${K.mtta[0]} sub=${K.mtta[1]} tone="warn" /><${Kpi} label="Time to recover" value=${K.mttr[0]} sub=${K.mttr[1]} /><${Kpi} label="Visibility" value=${K.visibility[0]} sub=${K.visibility[1]} tone="warn" /></div>
    <div className="grid g2"><${Card} title="All customers, November" desc="Alarms opened and how they ended"><dl className="dl"><dt>Opened</dt><dd className="num">${fmt(K.all.opened)}</dd><dt>Verified recovered</dt><dd className="num">${fmt(K.all.verified)}</dd><dt>Closed, not verified</dt><dd className="num">${K.all.notVerified}</dd><dt>Still open</dt><dd className="num">${K.all.stillOpen}</dd><dt>With a confirmed cause</dt><dd className="num">${K.all.withCause}</dd><dt>Repeats</dt><dd className="num">${K.all.repeats}</dd></dl>
      <div className="note warn small" style=${{ marginTop: "10px" }}>Only 4 of 1,491 recoveries have a confirmed cause, and 1,499 alarms were never acknowledged. Most are lab replay noise; the new case model asks for a cause when a situation closes.</div><//>
      <${Card} title="Most blind time" desc="Minutes without usable evidence, per source"><${Table} cols=${["Source", "Blind", "Lost (no data even now)"]} rows=${K.worst.map((w) => [html`<span className="mono">${w[0]}</span>`, html`<span className="num">${fmt(w[1] / 60, 1)} h</span>`, html`<span className="num">${fmt(w[2] / 60, 1)} h</span>`])} /><//></div></div>`;
}
function Activity() {
  return html`<div className="col"><${PageHead} eyebrow="Reports & Evidence" title="Activity log" sub="Every action through OpsX, AWS API calls from CloudTrail, configuration changes, workflow runs and change checks, in one hash-chained timeline." actions=${html`<${Act} what="Prototype: would recompute the hash chain and report the first broken link, if any.">Verify chain<//><${Act} what="Prototype: would export CSV or JSON.">Export<//>`} />
    <div className="kpis"><${Kpi} label="OpsX actions" value="Recorded" sub=${"since " + S.cloudtrail.since} tone="ok" /><${Kpi} label="AWS CloudTrail" value=${S.cloudtrail.regions} of="Regions" sub=${`write events, every ${S.cloudtrail.every} · ${S.cloudtrail.copied}`} tone="ok" /><${Kpi} label="Kept" value=${S.cloudtrail.kept} /></div>
    <${Card}><${Table} cols=${["When", "Source", "What", "Who", "Resource", "Result"]} rows=${S.activity.map((a) => [html`<span className="num">${when(a[0])}</span>`, html`<${Badge} tone=${a[1] === "OpsX" ? "info" : "muted"}>${a[1]}<//>`, a[2], a[3], a[4] || "—", html`<${Status} c="healthy" label=${a[5]} />`])} /><//></div>`;
}

// ---------------- Administration ----------------
function Connections({ tab = "list" }) {
  const app = useApp();
  if (app.role === "Viewer" && tab === "list") return html`<div className="col"><${PageHead} eyebrow="Administration" title="Connections" /><${Denied} need="manage connections" /></div>`;
  const body = tab === "list" ? html`<div className="col"><div className="note small">Connection Doctor checks DNS, network and TLS for real. OpsX only sends credentials to a trusted or pinned certificate. Secrets are sealed and never shown again.</div>
      ${S.connections.map((c) => html`<${Card} key=${c.name} title=${c.name} desc=${`${c.kind} · ${c.endpoint} · ${c.tls} · ${c.customer ? custName(c.customer) : "shared"}`} action=${html`<${Status} c=${c.state} label=${c.state === "ok" ? "Doctor passed" : "Partly checked"} />`}>
        <div className="row between"><span className="small muted">Read as ${c.user} · secret ${c.secret ? "stored (sealed)" : "none: instance role"} · last tested ${when(c.tested)}</span><div className="row"><${Act} sm what="Prototype: would run the Connection Doctor step by step (DNS → TCP → TLS → sign-in → permissions → test query).">Run Connection Doctor<//></div></div><//>`)}</div>`
    : tab === "onboarding" ? html`<div className="grid g2">${S.customers.map((c) => html`<${Card} key=${c.id} title=${c.name} desc=${c.status === "live" ? "Live" : "Shadow mode since " + c.since + ": no alerts or notifications"}><${Steps} items=${[...c.steps.slice(0, 4), c.status === "live" ? ["Live", "ok", "Alerts on"] : ["Go live", "now", "One click, needs a SOC Lead"]]} /><//>`)}</div>`
    : tab === "notifications" ? html`<div className="grid g2"><${Card} title="Channels"><div className="li"><${Status} c="notconnected" /><span className="grow">Slack<div className="small muted">No webhook configured. Add a Slack connection with the webhook URL as its secret.</div></span></div><div className="li"><${Status} c="planned" /><span className="grow">Email (Microsoft 365 / SMTP)<div className="small muted">Approval and issue emails</div></span></div><//>
      <${Card} title="Who gets what"><${Table} cols=${["Event", "Where", "Rule"]} rows=${[["New situation (Broken, Degraded, Unknown)", "Slack", "live customers, once per cause"], ["Situation gets worse", "Slack", "same rules"], ["Recovery verified", "Slack", "only if the situation was sent"], ["Maintenance window", "muted", "evidence still recorded"], ["Onboarding customers", "never", "until go-live"], ["Change waiting for approval", "OpsX badge", "Slack/email approval planned"]]} /><//></div>`
    : html`<div className="grid g3">${[["Splunk Enterprise", "2 instances · read-only role, REST 8089", "healthy", "Connected"], ["AWS", "1 account · instance role", "partial", "Connected, 4 reads denied"], ["Splunk Cloud", "ACS + REST, Gate 5", "planned"], ["Microsoft Sentinel / Azure", "Log Analytics + Graph, Gate 5", "planned"], ["Slack", "incoming webhook", "notconnected"], ["Email", "SMTP / Microsoft 365", "planned"]].map(([n, d, c, l]) => html`<div key=${n} className="card" style=${{ padding: "14px 16px" }}><div className="row between"><b>${n}</b><${Status} c=${c} label=${l} /></div><div className="small muted" style=${{ marginTop: "6px" }}>${d}</div></div>`)}</div>`;
  return html`<div className="col"><${PageHead} eyebrow="Administration" title="Connections" sub="Where OpsX reads evidence from, and how each customer is onboarded. Read-only accounts only." actions=${html`<${Act} kind="primary" what="Prototype: would open the add-connection form with the Connection Doctor.">Add connection<//>`} />
    <${Tabs} base="connections" on=${tab} tabs=${[["list", "Connections", S.connections.length], ["onboarding", "Onboarding"], ["notifications", "Notifications"], ["integrations", "Providers"]]} />${body}</div>`;
}
function Users() {
  const app = useApp();
  if (app.role !== "Admin") return html`<div className="col"><${PageHead} eyebrow="Administration" title="Users & roles" /><${Denied} need="manage users (Admin only)" /></div>`;
  return html`<div className="col"><${PageHead} eyebrow="Administration" title="Users & roles" sub="Who can see and do what. Enforced by the API on every request. Every change is written to the audit log." actions=${html`<${Act} kind="primary" what="Prototype: OpsX creates a temporary password; the user changes it and sets up MFA at first sign-in.">Invite user<//>`} />
    <${Card}><${Table} cols=${["Name", "Role", "Sign-in", ""]} rows=${S.people.map((p) => [html`<b>${p.name}</b><div className="small muted">email hidden in the prototype</div>`, html`<${Badge} tone="info">${p.role}<//>`, html`<${Status} c="healthy" label="MFA on" />`, html`<${Act} sm what="Prototype: reset password, reset MFA or disable.">Manage<//>`])} /><//>
    <${Card} title="What each role can do"><${Table} cols=${["", "Viewer", "Engineer", "SOC Lead", "Admin"]} rows=${[["View dashboards, alarms, reports", "✓", "✓", "✓", "✓"], ["Acknowledge, assign, run read-only checks", "", "✓", "✓", "✓"], ["Request changes and operations", "", "✓", "✓", "✓"], ["Approve (never your own request)", "", "", "✓", "✓"], ["Connections, users, platform", "", "", "", "✓"]]} /><//></div>`;
}
function Platform() {
  const P = S.platform;
  return html`<div className="col"><${PageHead} eyebrow="Administration" title="Platform health" sub="Is OpsX itself working? If OpsX is blind, it says so." />
    <div className="kpis"><${Kpi} label="Version" value=${P.version} /><${Kpi} label="Worker" value="OK" sub=${`heartbeat ${P.heartbeatAge} s before capture · every ${P.intervalSec} s`} tone="ok" /><${Kpi} label="Checks per cycle" value=${P.expectations} sub=${`${P.splunk} Splunk · ${P.connectorErrors} connector errors`} /><${Kpi} label="Database" value=${P.db[1]} sub=${`${P.db[0]} · ${P.migrations} migrations`} /></div>
    <${Card} title="Worker cycle time, last 24 h" desc="Slowest cycle per 40-minute period, seconds. Target under 60 s. A missing bar would mean no cycle ran."><${Bars} data=${P.cycles.map((c) => [c[0], c[2]])} unit="s" h=${150} /><div className="small muted">Slowest cycle ${fmt(Math.max(...P.cycles.map((c) => c[2])), 2)} s; average around ${fmt(P.cycles.reduce((a, c) => a + c[1], 0) / P.cycles.length, 2)} s.</div><//>
    <div className="note small">Watchdog: a check result older than 15 min counts as Unknown. Never left showing Healthy.</div></div>`;
}
function LabPage() {
  const L = S.lab;
  return html`<div className="col"><${PageHead} eyebrow="Administration" title="Lab & scenarios" sub="Break things on purpose and check OpsX reacts correctly. Lab only; never on a customer." />
    <div className="note warn small">Only 1 of the last 9 runs was detected (one source silent, 5 Nov, in 22 min). The others are judged missed, several were never finished, and none ran in the last 19 days. Rerun the set before relying on it as a regression test.</div>
    <div className="split"><${Card} title="Recent runs"><${Table} cols=${["Scenario", "Started", "Finished", "Result"]} rows=${L.runs.map((r) => [L.scenarios.find((s) => s[0] === r[0])?.[1] || r[0], when(r[1]), r[2] ? when(r[2]) : html`<span className="muted">never finished</span>`, html`<${Status} c=${r[3]} label=${r[3] === "detected" ? `Detected in ${r[4]} min` : "Missed"} />`])} /><//>
      <${Card} title=${`${L.scenarios.length} scenarios`}><div className="list">${L.scenarios.map(([k, t]) => html`<div key=${k} className="li"><span className="grow small">${t}</span><${Act} sm icon="play" what="Prototype: would start the scenario on the lab Splunk and judge OpsX's reaction.">Run<//></div>`)}</div><//></div></div>`;
}
function Account() {
  const app = useApp();
  return html`<div className="col"><${PageHead} eyebrow="Administration" title="My account" />
    <div className="grid g2"><${Card} title="Profile"><dl className="dl"><dt>Name</dt><dd>Waleed Al Balushi</dd><dt>Role</dt><dd>${app.role} (switch in the top bar to preview other roles)</dd><dt>Sign-in</dt><dd>Password + MFA (TOTP)</dd></dl><//>
    <${Card} title="Mail accounts for sending approvals"><${NotCaptured} what="Personal mailboxes (Microsoft 365 / Google sign-in) weren't read during the capture." /><//></div></div>`;
}
function States() {
  return html`<div className="col"><${PageHead} eyebrow="Design system" title="Page states" sub="Every page uses the same five states. These are the real components the prototype uses." />
    <div className="grid g2"><${Card} title="Loading"><${Skeleton} /><//><${Card} title="Empty"><${Empty} title="No forwarder data">An empty list means none were reported, not that none exist.<//><//>
      <${Card} title="Error"><${Empty} icon="alert" title="Splunk 01 – Aster didn't answer" action=${html`<button className="btn">Try again</button>`}>The read timed out after 20 s. Results older than 15 min now show as Unknown, not Healthy.<//><//>
      <${Card} title="Permission denied"><${Empty} icon="lock" title="You can't open this page">Your role can't manage users. Ask an Admin.<//><//>
      <${Card} title="Not captured / not connected"><${NotCaptured} /><div style=${{ marginTop: "8px" }}><${Status} c="notconnected" /> <${Status} c="planned" /> <${Status} c="denied" /> <${Status} c="unknown" /></div><//>
      <${Card} title="Status vocabulary" desc="One word per state on every page"><div className="row">${["healthy", "degraded", "broken", "unknown", "waiting", "notconnected", "planned"].map((k) => html`<${Status} key=${k} c=${k} />`)}</div><//></div></div>`;
}
