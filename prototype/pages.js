// OpsX prototype pages, part 1: Command Center, Investigations, Customers & Services.
const inScope = (scope, c) => scope === "all" || c === scope;
const AREA = { splunk: "Splunk", allowance: "Ingestion", host: "Telemetry", sourcetype: "Telemetry", volume: "Telemetry", aws_budget: "AWS cost" };
const sitArea = (s) => ({ server: "Splunk", allowance: "Ingestion", source: "Telemetry", signal: "Telemetry", aws: "AWS cost" }[s.level]);
const issuesOf = (sit) => S.issues.filter((i) => i.sit === sit);
const condRank = { broken: 0, degraded: 1, unknown: 2, healthy: 3 };

// Telemetry checks as one list, rebuilt from the captured baseline (143 checks at capture).
function telemetryChecks() {
  const out = [];
  for (const c of S.customers) {
    const brk = S.brokenAtCapture[c.id] || [];
    out.push({ c: c.id, kind: "Allowance", name: c.index, level: "—", limit: `${S.allowance[c.id].allowed} MiB/day`, cond: "broken" });
    out.push({ c: c.id, kind: "Index", name: c.index, level: "critical", limit: "10 min", cond: "healthy" });
    out.push({ c: c.id, kind: "Timeliness", name: c.index, level: "—", limit: "p95 ≤ 5 min", cond: "healthy" });
    if (c.id === "aster") out.push({ c: c.id, kind: "Volume", name: c.index, level: "—", limit: "≥ 50% of normal", cond: "unknown" });
    for (const [n, l, m] of S.hosts[c.id]) out.push({ c: c.id, kind: "Host", name: n, level: l, limit: m + " min", cond: brk.includes(n) ? "broken" : "healthy" });
    for (const [n, l, m] of S.sourcetypes[c.id]) out.push({ c: c.id, kind: "Log type", name: n, level: l, limit: m + " min", cond: brk.includes(n) ? "broken" : "healthy" });
    if (c.id === "aster") for (const [h, t] of S.matrix.pairs) out.push({ c: c.id, kind: "Host × log type", name: `${S.matrix.hosts[h]} · ${S.matrix.types[t]}`, level: /^stream|Sysmon/.test(S.matrix.types[t]) ? "critical" : /WinEvent|osquery|syslog/.test(S.matrix.types[t]) ? "high" : "standard", limit: "1200 min", cond: "healthy" });
  }
  return out;
}

// ---------------- Command Center ----------------
function Overview() {
  const { scope } = useApp();
  const sits = S.situations.filter((s) => scope === "all" ? true : s.customer === scope).sort((a, b) => condRank[a.cond] - condRank[b.cond] || new Date(a.opened) - new Date(b.opened));
  const aws = scope === "all" ? S.aws.queue.filter((q) => q[0] === "exposure" || q[0] === "backup") : [];
  const [area, setArea] = useState("all");
  const queue = [
    ...sits.map((s) => ({ tone: toneOf(s.cond), cond: s.cond, title: s.title, who: custName(s.customer), area: sitArea(s), age: age(s.opened), extra: `${s.members} alarm${s.members > 1 ? "s" : ""}`, href: "#situation-" + s.id })),
    ...aws.map((q) => ({ tone: q[2] === "bad" ? "bad" : q[2] === "warn" ? "warn" : "unknown", cond: q[2] === "bad" ? "broken" : q[2] === "warn" ? "degraded" : "unknown", title: q[1], who: "Shared (AWS lab)", area: q[0] === "exposure" ? "AWS security" : "AWS recovery", age: "—", extra: q[3], href: q[0] === "exposure" ? "#aws-security" : "#recovery" })),
  ].filter((r) => area === "all" || r.area.startsWith(area));
  const broken = sits.filter((s) => s.cond === "broken").length;
  const custs = S.customers.filter((c) => inScope(scope, c.id));
  const tel = custs.reduce((a, c) => [a[0] + c.checks.telemetry[0], a[1] + c.checks.telemetry[1]], [0, 0]);
  const over = custs.filter((c) => S.allowance[c.id].used > S.allowance[c.id].allowed).length;
  const spl = S.splunk.filter((s) => inScope(scope, s.customer));
  return html`<div className="col" style=${{ gap: "16px" }}>
    <${PageHead} eyebrow="Command Center · shift view" title=${`${broken} situation${broken === 1 ? " is" : "s are"} broken, ${sits.length - broken} more need a look`}
      sub=${`${custs.length} customer${custs.length > 1 ? "s" : ""} · ${S.issues.filter((i) => scope === "all" || i.customer === scope).length} open alarms grouped into ${sits.length} situations · last check ${when("2026-11-23T20:27:48Z")} (Bahrain)`}
      actions=${html`<a className="btn" href="#changed"><${Icon} n="clock" s=${14} />What changed</a><a className="btn primary" href="#problems">Open problems</a>`} />
    <div className="kpis">
      <${Kpi} label="Open situations" value=${sits.length} sub=${`${broken} broken · 0 acknowledged`} tone="bad" href="#situations" />
      <${Kpi} label="Telemetry checks healthy" value=${tel[0]} of=${"of " + tel[1]} sub="hosts, log types, indexes" tone=${tel[0] < tel[1] ? "warn" : "ok"} href="#telemetry" />
      <${Kpi} label="Customers over allowance today" value=${over} of=${"of " + custs.length} sub="OpsX allowance, not the Splunk licence" tone=${over ? "bad" : "ok"} href="#ingestion" />
      <${Kpi} label="Splunk environments healthy" value=${spl.filter((s) => s.status === "healthy").length} of=${"of " + spl.length} sub=${spl.map((s) => STATUS[s.status][0]).join(" · ")} tone="bad" href="#splunk" />
      ${scope === "all" && html`<${Kpi} label="AWS checks visible" value="39" of="of 46" sub="4 denied by AWS · 5 need attention" tone="unknown" href="#aws" />`}
      <${Kpi} label="Verified recoveries (Nov)" value=${fmt(S.kpis.all.verified)} sub="each confirmed by fresh healthy checks" tone="ok" href="#kpis" />
    </div>
    <div className="split">
      <${Card} title="Needs attention" desc="One row per probable cause, worst first, across Splunk and AWS. Every alarm stays linked inside its row."
        action=${html`<${Chips} label="Filter by area" on=${area} set=${setArea} items=${[["all", "All"], ["Telemetry", "Telemetry"], ["Ingestion", "Ingestion"], ["Splunk", "Splunk"], ["AWS", "AWS"]]} />`}>
        <div className="list">${queue.length ? queue.map((r, i) => html`<a key=${i} className="li" href=${r.href}>
          <span className=${"stripe s-" + r.tone}></span>
          <div className="grow"><div style=${{ fontWeight: 600 }}>${r.title}</div><div className="small muted">${r.who} · ${r.area} · ${r.extra}</div></div>
          <div className="col" style=${{ gap: "4px", alignItems: "flex-end" }}><${Status} c=${r.cond} /><span className="xs faint num">${r.age === "—" ? "AWS finding" : "open " + r.age}</span></div>
          <${Icon} n="chev" s=${14} cls="faint" /></a>`) : html`<${Empty} icon="check" title="Nothing in this area">No open situation matches this filter.<//>`}</div>
      <//>
      <div className="col">
        <${Card} title="Coverage by provider" desc="Connected only when OpsX really reads it.">
          <div className="list">
            ${[["Splunk Enterprise", "2 environments", "healthy", "Connected", "#connections"], ["AWS", "1 account · 39 of 46 checks visible", "partial", "Connected, 4 reads denied", "#aws-regions"], ["Splunk Cloud", "Adapter planned (Gate 5)", "planned"], ["Microsoft Sentinel / Azure", "Adapter planned (Gate 5)", "planned"], ["Slack", "No webhook configured", "notconnected"], ["Email (SMTP / Microsoft 365)", "Approval and issue emails", "planned"]].map(([n, d, c, l, h]) => html`<div key=${n} className="li">
              <div className="grow"><div style=${{ fontWeight: 600 }}>${h ? html`<a href=${h}>${n}</a>` : n}</div><div className="small muted">${d}</div></div><${Status} c=${c} label=${l} /></div>`)}
          </div><//>
        <${Card} title="Customers" action=${html`<a className="small" href="#customers">All customers</a>`}>
          <div className="list">${custs.map((c) => html`<a key=${c.id} className="li" href=${"#customer-" + c.id}>
            <div className="grow"><div style=${{ fontWeight: 600 }}>${c.name}</div><div className="small muted">${c.status === "live" ? "Live" : "Onboarding (no alerts sent)"} · ${c.openIssues} open alarms</div></div>
            <${Spark} values=${c.days.map((d) => d[2])} max=${100} tone=${c.id === "aster" ? "warn" : "bad"} /><${Status} c="broken" /></a>`)}</div>
          <div className="xs faint">Line: share of service checks passing per day, last 30 days.</div><//>
      </div>
    </div>
    <${Card} title="What changed in the last 24 hours" desc="Monitoring, AWS and OpsX events in one line. A change at the same time isn't proof it caused a problem." action=${html`<a className="small" href="#changed">Full timeline</a>`}>
      <${ChangeList} rows=${S.changed.filter((r) => scope === "all" || r[4] === scope).slice(0, 6)} /><//>
  </div>`;
}
function ChangeList({ rows }) {
  return html`<div className="list">${rows.map((r, i) => html`<div key=${i} className="li"><span className="mono faint num" style=${{ width: "86px" }}>${when(r[0])}</span>
    <${Badge} tone=${r[1] === "Monitoring" ? "info" : "muted"}>${r[1]}<//><div className="grow"><b>${r[2]}</b> <span className="muted">· ${r[3]}</span></div><span className="small muted">${custName(r[4])}</span></div>`)}</div>`;
}
function Changed() {
  const { scope } = useApp();
  const [src, setSrc] = useState("all");
  const rows = [...S.changed, ...S.aws.timeline.map((t) => [t[0], "AWS", t[1], t[2], null])].filter((r) => (src === "all" || r[1].startsWith(src)) && (scope === "all" || r[4] === scope)).sort((a, b) => new Date(b[0]) - new Date(a[0]));
  return html`<div className="col"><${PageHead} eyebrow="Command Center" title="What changed" sub="Monitoring, Splunk, AWS and OpsX events. A change at the same time isn't proof it caused a problem." />
    <${Chips} label="Source" on=${src} set=${setSrc} items=${[["all", "All sources"], ["Monitoring", "Monitoring"], ["AWS", "AWS"], ["OpsX", "OpsX"]]} />
    <${Card}><${ChangeList} rows=${rows} />${!rows.length && html`<${Empty} title="No events">Nothing from this source in the captured window.<//>`}<//></div>`;
}

// ---------------- Investigations ----------------
function Problems() {
  const { scope } = useApp();
  const [view, setView] = useState("open");
  const [cond, setCond] = useState("all");
  const open = S.issues.filter((i) => (scope === "all" || i.customer === scope) && (cond === "all" || i.cond === cond));
  return html`<div className="col"><${PageHead} eyebrow="Investigations" title=${`${open.length} open alarms in ${new Set(open.map((i) => i.sit)).size} situations`} sub="Each alarm is one failed check. Related alarms are grouped into a situation; open the situation to work on the cause." actions=${html`<a className="btn" href="#situations">Situations</a>`} />
    <div className="row between"><${Chips} label="View" on=${view} set=${setView} items=${[["open", `Open ${open.length}`], ["closed", `Recently closed ${S.closedCount}`]]} />
    ${view === "open" && html`<${Chips} label="Condition" on=${cond} set=${setCond} items=${[["all", "All"], ["broken", "Broken"], ["degraded", "Degraded"], ["unknown", "Unknown"]]} />`}</div>
    <${Card}>${view === "open" ? html`<${Table} cols=${["", "Alarm", "Customer · area", "Open for", "Recovery check", "Evidence"]}
      rows=${open.map((i) => [html`<${Status} c=${i.cond} />`, html`<a href=${"#problem-" + i.id}><b>${i.title}</b></a>`, html`<span className="muted">${custName(i.customer)} · ${AREA[i.kind]}</span>`, html`<span className="num">${age(i.opened)}</span>`,
        html`<div style=${{ minWidth: "110px" }}><div className="xs muted num">${i.streak} of ${i.need} healthy</div><${Bar} pct=${(i.streak / i.need) * 100} tone="ok" /></div>`, i.evidence === "fresh" ? html`<${Badge} tone="ok">Fresh<//>` : html`<${Badge} tone="unknown">Never observed<//>`])}
      onRow=${(k) => go("problem-" + open[k].id)} />` : html`<${Table} cols=${["Alarm", "Customer", "Recovered"]} rows=${S.closed.filter((c) => scope === "all" || c[1] === scope).map((c) => [c[0], custName(c[1]), when(c[2])])} />
      <div className="small muted" style=${{ marginTop: "8px" }}>Showing the 6 most recent of ${S.closedCount}; each closed only after 3 fresh healthy checks.</div>`}<//></div>`;
}

function whatLine(i) {
  if (i.kind === "allowance") { const a = S.allowance[i.customer]; return `Over the allowance by ${fmt(a.used - a.allowed, 1)} MiB (${fmt(a.used, 1)} of ${a.allowed} MiB today)`; }
  if (i.kind === "host" || i.kind === "sourcetype") return i.text.replace(/^No new events from /, "No events from ").replace(/ — | in opsx_customer02/g, " ");
  if (i.kind === "splunk") { const s = splunkById(i.subject); return `Splunk reports ${s.health.red.length} red and ${s.health.yellow.length} yellow of ${s.health.features} health features`; }
  if (i.kind === "aws_budget") return "AWS Budgets: 110.12 USD spent of a 100 USD monthly budget (110%)";
  return "OpsX can't judge this yet: it is still learning the normal volume";
}
const PLAY = { allowance: "Ingestion Capacity Warning", host: "Source Not Reporting", sourcetype: "Source Not Reporting", splunk: "Infrastructure Component Health", aws_budget: null, volume: "Data Pipeline Analysis" };
function Problem({ id }) {
  const app = useApp();
  const i = S.issues.find((x) => x.id === id);
  if (!i) return html`<${Card}><${Empty} icon="alert" title="This alarm isn't in the snapshot">It may have closed before the capture. <a href="#problems">Back to open alarms</a><//><//>`;
  const sit = S.situations.find((s) => s.id === i.sit);
  const a = i.kind === "allowance" ? S.allowance[i.customer] : null;
  const spl = i.kind === "splunk" ? splunkById(i.subject) : null;
  const host = (i.kind === "host" || i.kind === "sourcetype") ? i.subject.split("/").pop() : null;
  const checks = {
    allowance: [["What makes up today's usage?", `Same time yesterday vs today: ${i.customer === "aster" ? "28.76 → 60.57 MiB (+111%)" : "52.88 → 52.87 MiB (+0%)"}. Largest: osquery:results 38%, host hoth 40%.`, `index=_internal source=*license_usage.log* type=Usage idx="${a?.index}" · by sourcetype and host, today vs same time yesterday`],
      ["Is the last full hour above the even pace?", i.customer === "aster" ? "2.5 MiB in the hour from 18:00; even pace for 50 MiB/day is 2.08 MiB/h." : null, "Splunk licence usage log, last full hour"]],
    host: [["When was the last event, and how long has it been silent?", i.text, "Newest event per host and sourcetype (SIEM search, read-only)"], ["Do other sources on the same path stop too?", `${issuesOf(i.sit).length} sources on Splunk-02 – Cedar stopped within 4 minutes: grouped into one situation.`, "OpsX situations: shared Splunk and time window"]],
    splunk: [["Which health features are red or yellow?", spl ? `Red: ${spl.health.red.join(", ") || "none"}. Yellow: ${spl.health.yellow.join(", ")}.` : null, "Splunk REST /services/server/health/splunkd/details"], ["Does it stop data arriving?", "No effect on data arriving has been shown: the customer's sources are still reporting.", "Telemetry checks on the same Splunk"]],
    aws_budget: [["What does AWS report?", i.text, "AWS Budgets (budgets:ViewBudget)"], ["Do credits cover it?", "Credits −110.12 USD cover the whole amount: 0.00 USD after credits. The budget counts usage before credits.", "Cost Explorer, charge type Credit"]],
    volume: [["Can OpsX judge the volume yet?", i.text, "Hourly event count against the median of earlier days"]],
  }[i.kind === "sourcetype" ? "host" : i.kind] || [];
  const next = {
    allowance: ["Is the largest source sending duplicates or a new kind of data?", "Was a new host or input added today?", "Should the allowance change? Request a change with this evidence."],
    host: ["Check the forwarder on the host (service running, outputs reachable).", "Look for maintenance or a network change at the customer.", "If the host was retired, remove it from the baseline."],
    sourcetype: ["Check the input for this log type on the hosts that send it.", "Compare with the hosts that still send it."],
    splunk: ["Open Splunk's health report on the server for the full reason.", "Read splunkd.log around the time it turned red (Splunk › Diagnostics).", "Confirm the feature is green again after the fix."],
    aws_budget: ["Decide whether the budget limit should include credits.", "Review the cost increase by service in AWS › Cost."],
    volume: ["Nothing to do: OpsX needs 2 more days with data at this hour.", "If the customer agreed a minimum volume, enter it as a contractual threshold instead of learning it."],
  }[i.kind] || [];
  return html`<div className="col">
    <div className="small muted"><a href="#problems">Open alarms</a> › ${sit ? html`<a href=${"#situation-" + sit.id}>${sit.title}</a>` : "—"}</div>
    <${PageHead} title=${i.title} sub=${whatLine(i)} actions=${html`<${Status} c=${i.cond} /><${Badge} tone=${i.evidence === "fresh" ? "ok" : "unknown"}>${i.evidence === "fresh" ? "Evidence fresh at capture" : "Never observed"}<//>`} />
    <div className="split">
      <div className="col">
        ${a && html`<${Card} title="Expected vs observed" desc=${`MiB per customer day, ${a.index} · allowance ${a.allowed} MiB · days follow ${custById(i.customer).tz}`}>
          <${Bars} data=${a.days} limit=${a.allowed} unit="MiB" />
          <div className="row small muted" style=${{ marginTop: "6px" }}><${Src}>Splunk license_usage.log on ${custById(i.customer).name}'s Splunk<//><span>Hatched day: no reading (not zero).</span></div><//>`}
        ${spl && html`<${Card} title="What Splunk reports" desc=${spl.name + " · " + spl.host + ":8089"}>
          <div className="list">${spl.health.red.map((f) => html`<div key=${f} className="li"><${Badge} tone="bad" dot>Red<//><b>${f}</b><span className="muted small">${f.includes("IOWait") ? "System iowait reached the red threshold of 3" : ""}</span></div>`)}
          ${spl.health.yellow.map((f) => html`<div key=${f} className="li"><${Badge} tone="warn" dot>Yellow<//><b>${f}</b><span className="muted small">Disk space remaining below Splunk's yellow threshold on several paths</span></div>`)}</div>
          <${Raw} text=${spl.raw} /><//>`}
        ${host && i.customer === "cedar" && html`<${Card} title="Reporting history, last hour" desc="Each bar is one silent period seen by OpsX on Splunk-02 – Cedar. The same 4 sources keep stopping for about 5 minutes.">
          <${Episodes} /><//>`}
        ${i.kind === "aws_budget" && html`<${Card} title="Daily cost" desc="AWS Cost Explorer · unblended · USD · lighter bars are estimates (AWS's own flag)">
          <${Bars} data=${S.aws.cost.daily} unit="USD" flagLabel="estimated" /><//>`}
        <${Card} title="What OpsX checked" desc=${PLAY[i.kind] ? `Playbook "${PLAY[i.kind]}" · read-only · ran automatically when the alarm opened` : "Read from AWS; no playbook for budgets yet"} action=${html`<${Act} sm icon="refresh" what="Prototype: would re-run the read-only checks and add the results as evidence.">Re-run<//>`}>
          <div className="list">${checks.map(([q, r, src], k) => html`<div key=${k} className="li" style=${{ alignItems: "flex-start" }}><span className="badge t-info">${k + 1}</span>
            <div className="grow"><div style=${{ fontWeight: 600 }}>${q}</div><div className="small">${r || html`<span className="muted">Result not captured in this snapshot.</span>`}</div><div style=${{ marginTop: "4px" }}><${Src}>${src}<//></div></div>
            <button className="btn sm ghost" onClick=${() => app.sheet({ title: q, body: html`<div className="col"><div className="dl"><dt>Source</dt><dd>${src}</dd><dt>Result</dt><dd>${r || "Not captured"}</dd><dt>Read</dt><dd>${when("2026-11-23T20:24:11Z")} (Bahrain), before capture</dd></div><div className="note small">The evidence inspector shows exactly how a fact was read, so an engineer can repeat the query in Splunk or AWS.</div></div>` })}>Inspect</button></div>`)}</div><//>
        <${Card} title="What to check next"><ol style=${{ margin: 0, paddingLeft: "18px" }}>${next.map((n) => html`<li key=${n} style=${{ marginBottom: "4px" }}>${n}</li>`)}</ol><//>
      </div>
      <div className="col">
        <${Card} title="Work on it">
          <div className="col" style=${{ gap: "8px" }}>
            <${Act} kind="primary" what="Prototype: would record who acknowledged it, as evidence. Acknowledged is not recovered.">Acknowledge<//>
            <${Act} what="Prototype: would assign it to Hassan Waleed or Waleed Al Balushi.">Assign to someone<//>
            <${Act} what="Prototype: would open a change request pre-filled with this evidence.">Request a change<//>
            <${Act} what="Prototype: would start a maintenance window: evidence still recorded, notifications muted.">Start maintenance<//>
            <${Act} what="Prototype: would export a signed proof of this alarm and its evidence.">Export proof<//>
          </div><//>
        <${Card} title="Recovery" desc="Closed only after fresh healthy checks in a row."><div className="row between"><b className="num">${i.streak} of ${i.need} healthy</b><span className="small muted">${i.need === 12 ? "12 for Splunk health (1 hour)" : "3 by default"}</span></div><${Bar} pct=${(i.streak / i.need) * 100} /><//>
        <${Card} title="Facts"><dl className="dl">
          <dt>Customer</dt><dd>${i.customer ? html`<a href=${"#customer-" + i.customer}>${custName(i.customer)}</a>` : "Shared (AWS lab)"}</dd>
          <dt>Checks</dt><dd>${i.subject}</dd><dt>Opened</dt><dd>${when(i.opened)} · ${age(i.opened)} before capture</dd>
          <dt>Situation</dt><dd>${sit ? html`<a href=${"#situation-" + sit.id}>${sit.members} alarm${sit.members > 1 ? "s" : ""} · ${sit.title}</a>` : "—"}</dd>
          <dt>Cause</dt><dd className="muted">Suspected, not confirmed. Confirm it after recovery.</dd></dl><//>
      </div>
    </div></div>`;
}
function Episodes() {
  const eps = S.history.cedar.episodes; const t0 = new Date("2026-11-23T19:50:00Z").getTime(), t1 = CAP, W = 640;
  const hosts = [...new Set(eps.map((e) => e[0]))];
  const x = (iso) => 120 + ((new Date(iso || S.meta.capturedAt).getTime() - t0) / (t1 - t0)) * (W - 130);
  return html`<div className="tbl-wrap"><svg viewBox=${`0 0 ${W} ${hosts.length * 26 + 24}`} width="100%" style=${{ minWidth: "480px" }} role="img" aria-label="silent periods per host">
    ${hosts.map((h, k) => html`<g key=${h}><text x="0" y=${k * 26 + 16} fontSize="11.5" fill="var(--fg2)">${h.length > 18 ? h.slice(0, 17) + "…" : h}</text><line x1="120" x2=${W - 10} y1=${k * 26 + 12} y2=${k * 26 + 12} stroke="var(--border)" />
      ${eps.filter((e) => e[0] === h).map((e, j) => html`<rect key=${j} x=${x(e[1])} y=${k * 26 + 5} width=${Math.max(4, x(e[2]) - x(e[1]))} height="14" rx="3" fill="var(--bad)" opacity=${e[2] ? 0.75 : 1}><title>${`${h}: silent ${when(e[1], false)} → ${e[2] ? when(e[2], false) : "still silent at capture"}`}</title></rect>`)}</g>`)}
    ${["19:50", "20:05", "20:20", "20:35"].map((t, k) => html`<text key=${t} x=${120 + k * ((W - 130) / 3.15)} y=${hosts.length * 26 + 18} fontSize="10.5" fill="var(--faint)">${when(`2026-11-23T${t}:00Z`, false)}</text>`)}
  </svg></div>`;
}

function Situations() {
  const { scope } = useApp();
  const sits = S.situations.filter((s) => scope === "all" || s.customer === scope);
  return html`<div className="col"><${PageHead} eyebrow="Investigations" title="Situations" sub="One row per probable cause. Every alarm is kept and linked; grouping only changes what you chase." actions=${html`<${Act} icon="clock" what="Prototype: would start a maintenance window for a customer or server.">Start maintenance<//>`} />
    <div className="kpis"><${Kpi} label="Open situations" value=${sits.length} sub=${`${S.resolvedSituations} resolved recently`} /><${Kpi} label="Not acknowledged" value=${sits.length} sub="nobody has taken them yet" tone="warn" /><${Kpi} label="Alarms grouped" value=${sits.reduce((a, s) => a + s.members, 0)} sub=${`into ${sits.length} causes`} /><${Kpi} label="Maintenance windows" value="0" sub="none active" /></div>
    <${Card}><${Table} cols=${["", "Situation", "Customer", "Alarms", "Open for", "Owner"]} rows=${sits.map((s) => [html`<${Status} c=${s.cond} />`, html`<a href=${"#situation-" + s.id}><b>${s.title}</b></a>`, custName(s.customer), html`<span className="num">${s.members}</span>`, age(s.opened), html`<span className="muted">Unassigned</span>`])} onRow=${(k) => go("situation-" + sits[k].id)} /><//></div>`;
}
function Situation({ id, tab = "understand" }) {
  const s = S.situations.find((x) => x.id === id);
  if (!s) return html`<${Card}><${Empty} title="Situation not in the snapshot"><a href="#situations">Back to situations</a><//><//>`;
  const members = issuesOf(id);
  const root = S.issues.find((x) => x.id === s.root);
  return html`<div className="col"><div className="small muted"><a href="#situations">Situations</a> › ${s.id.slice(0, 4).toUpperCase()}</div>
    <${PageHead} title=${s.title} sub=${`${custName(s.customer)} · open ${age(s.opened)} · ${s.members} alarm${s.members > 1 ? "s" : ""}`} actions=${html`<${Status} c=${s.cond} /><${Act} kind="primary" what="Prototype: would acknowledge the situation and record who did it.">Acknowledge<//>`} />
    <${Tabs} base=${"situation-" + id} on=${tab} tabs=${[["understand", "Understand"], ["evidence", "Evidence"], ["impact", "Impact"], ["recovery", "Recovery"]]} />
    ${tab === "understand" && html`<div className="grid g2">
      <${Card} title="What happened">${root ? html`<p style=${{ margin: 0 }}>${whatLine(root)}.</p>` : html`<p className="muted">The ${s.members} grouped alarms share one probable cause.</p>`}
        ${s.level === "source" && html`<div className="note small" style=${{ marginTop: "10px" }}>4 sources on the same Splunk stopped within 4 minutes. OpsX grouped them because they share the data path; the cause may be the forwarder or network, not 4 separate hosts.</div>`}
        ${s.members > 10 && html`<div className="note unknown small" style=${{ marginTop: "10px" }}>${s.members} alarms of the same check were grouped here. Old OpsX listed them as one problem with 45 alarms; the cause is one learning check, not 45 failures.</div>`}<//>
      <${Card} title="Suspected causes" desc="A cause stays a suspicion until evidence or an engineer confirms it."><div className="list">${S.causes.slice(0, s.level === "source" ? 6 : 3).map(([c, side]) => html`<div key=${c} className="li"><span className="grow">${c}</span><${Badge} tone=${side === "ours" ? "info" : "muted"}>${side === "ours" ? "Our side" : "Customer side"}<//></div>`)}</div><//>
    </div>`}
    ${tab === "evidence" && html`<${Card} title="Alarms in this situation">${members.length ? html`<${Table} cols=${["", "Alarm", "Open for", "Recovery"]} rows=${members.map((m) => [html`<${Status} c=${m.cond} />`, html`<a href=${"#problem-" + m.id}>${m.title}</a>`, age(m.opened), `${m.streak} of ${m.need}`])} />` : html`<${NotCaptured} what=${`The ${s.members} member alarms were not captured individually.`} />`}<//>`}
    ${tab === "impact" && html`<${Card} title="What is affected" desc="Left to right, the way harm travels. Only links OpsX has evidence for."><${ImpactPath} s=${s} /><//>`}
    ${tab === "recovery" && html`<${Card} title="Recovery" desc="Verified only after fresh healthy checks on every member alarm.">${members.map((m) => html`<div key=${m.id} className="li"><span className="grow">${m.title}</span><span className="num small">${m.streak} of ${m.need}</span><div style=${{ width: "120px" }}><${Bar} pct=${(m.streak / m.need) * 100} /></div></div>`)}<//>`}
  </div>`;
}
function ImpactPath({ s }) {
  const spl = S.splunk.find((x) => x.customer === s.customer);
  const nodes = s.level === "aws" ? [["AWS account", "251783195338", "warn"], ["Budget", "110% used", "warn"], ["Customers", "none billed per customer", "muted"]]
    : [["Sources", s.level === "source" ? "4 hosts / log types" : "customer hosts", s.level === "source" ? "bad" : "ok"], ["Forwarder path", "not recorded", "unknown"], ["Splunk", spl?.name || "—", s.level === "server" ? toneOf(s.cond) : "ok"], ["Index", custById(s.customer)?.index || "—", s.level === "allowance" ? "bad" : "ok"], ["Customer report", custName(s.customer), "warn"]];
  return html`<div className="tbl-wrap"><svg viewBox=${`0 0 ${nodes.length * 170} 90`} width="100%" style=${{ minWidth: nodes.length * 140 + "px" }} role="img" aria-label="impact path">
    ${nodes.map(([t, d, tone], k) => html`<g key=${k}>${k > 0 && html`<line x1=${k * 170 - 20} x2=${k * 170 + 4} y1="45" y2="45" stroke="var(--border2)" strokeWidth="2" className="flow" />`}
      <rect x=${k * 170 + 6} y="14" width="146" height="62" rx="10" fill="var(--panel)" stroke=${`var(--${tone === "unknown" ? "unk" : tone === "muted" ? "border2" : tone})`} strokeWidth="1.5" strokeDasharray=${tone === "unknown" ? "4 3" : ""} />
      <text x=${k * 170 + 18} y="39" fontSize="12.5" fontWeight="600" fill="var(--fg)">${t}</text><text x=${k * 170 + 18} y="58" fontSize="11" fill="var(--muted)">${d.length > 22 ? d.slice(0, 21) + "…" : d}</text></g>`)}
  </svg></div>`;
}
function Playbooks() {
  const [sel, setSel] = useState(0);
  const p = S.playbooks[sel];
  return html`<div className="col"><${PageHead} eyebrow="Investigations" title="Playbooks" sub="Troubleshooting guides OpsX runs for you when an alarm opens. Every step is read-only and saves its evidence." />
    <div className="split"><${Card} title="Playbooks" desc="Finding → read-only steps → evidence → suspected cause → you confirm">
      <${Table} cols=${["Playbook", "Trigger", "Steps", "Runs", "Open"]} rows=${S.playbooks.map((x) => [html`<b>${x[0]}</b>`, html`<span className="mono">${x[1]}</span>`, x[2], fmt(x[3]), x[4] ? html`<${Badge} tone="warn">${x[4]}<//>` : "0"])} onRow=${setSel} />
      <div className="li" style=${{ marginTop: "6px" }}><span className="grow"><b>Restart a service</b> <span className="muted small">via AWS SSM</span></span><${Status} c="planned" label="Needs an approved change and a security design" /></div><//>
      <div className="col"><${Card} title=${p[0]} desc=${`${p[2]} automatic read-only checks · ${fmt(p[3])} runs so far`}><${Act} kind="primary" icon="play" what="Prototype: would dry-run the playbook on a test case, reading only.">Dry run on a test case<//><//>
      <${Card} title="Approved step library" desc="Read-only building blocks. No free-form scripts."><div className="row">${S.library.map((l) => html`<${Badge} key=${l} tone=${l === "Restart a service" ? "planned" : "muted"}>${l}<//>`)}</div><//></div></div></div>`;
}
function Delivery() {
  const app = useApp();
  const [cust, setCust] = useState("aster");
  return html`<div className="col"><${PageHead} eyebrow="Investigations" title="Delivery check" sub="Did we receive a source's logs in a time window? Answered from the customer's Splunk, with a signed proof to hand over." />
    <div className="split"><${Card} title="What to check" desc="Times are the customer's. A check covers at most 31 days. Read-only; every check is kept and audited.">
      <div className="grid g3"><label className="col" style=${{ gap: "4px" }}><span className="small muted">Customer</span><select className="input" value=${cust} onChange=${(e) => setCust(e.target.value)}>${S.customers.map((c) => html`<option key=${c.id} value=${c.id}>${c.name}</option>`)}</select></label>
      <label className="col" style=${{ gap: "4px" }}><span className="small muted">Host (${S.hosts[cust].length})</span><select className="input">${S.hosts[cust].map((h) => html`<option key=${h[0]}>${custById(cust).index}/${h[0]}</option>`)}</select></label>
      <label className="col" style=${{ gap: "4px" }}><span className="small muted">Window</span><select className="input"><option>Last 24 hours</option><option>Last 7 days</option><option>Custom (max 31 days)</option></select></label></div>
      <div className="row" style=${{ marginTop: "12px" }}><button className="btn primary" onClick=${() => app.toast("Prototype: no Splunk query is sent. The real check counts events per hour and signs the result with OpsX's Ed25519 key.")}>Check delivery</button></div><//>
      <${Card} title="About the proof"><p className="small" style=${{ margin: 0 }}>The result is signed with OpsX's Ed25519 key; anyone can verify it with the public key at <span className="mono">/api/delivery/public-key</span>.</p><//></div></div>`;
}

// ---------------- Customers & Services ----------------
function Customers() {
  return html`<div className="col"><${PageHead} eyebrow="Customers & Services" title="Customers" sub="Each customer's dedicated Splunk, worst first." actions=${html`<a className="btn primary" href="#connections-onboarding">Onboard customer</a>`} />
    <div className="grid g2">${S.customers.map((c) => { const a = S.allowance[c.id]; return html`<a key=${c.id} className="card" href=${"#customer-" + c.id} style=${{ color: "inherit", textDecoration: "none" }}>
      <div className="card-h"><div className="row"><span className="logo" style=${{ background: "var(--raised)", color: "var(--fg)" }}>${c.name.split(" ").map((w) => w[0]).join("")}</span><div><h2>${c.name}</h2><p>${splunkById(c.splunk).name} · ${c.status === "live" ? "Live" : "Onboarding · no alerts sent"} · day starts in ${c.tz}</p></div></div><${Status} c="broken" /></div>
      <div className="card-b"><div className="grid g3" style=${{ gap: "10px" }}>
        <div><div className="small muted">Telemetry checks</div><b className="num">${c.checks.telemetry[0]} of ${c.checks.telemetry[1]}</b></div>
        <div><div className="small muted">Ingestion today</div><b className="num" style=${{ color: "var(--bad)" }}>${fmt(a.used, 1)} of ${a.allowed} MiB</b></div>
        <div><div className="small muted">Splunk</div><${Status} c=${splunkById(c.splunk).status} /></div>
        <div><div className="small muted">Open alarms</div><b className="num">${c.openIssues}</b></div>
        <div><div className="small muted">Approved checks</div><b className="num">${c.approved}${c.waiting ? html` <span className="small" style=${{ color: "var(--warn)" }}>+${c.waiting} waiting</span>` : ""}</b></div>
        <div><div className="small muted">Service checks, 30 days</div><${Spark} values=${c.days.map((d) => d[2])} max=${100} /></div></div></div></a>`; })}</div></div>`;
}
function Customer({ id, tab = "overview" }) {
  const c = custById(id);
  if (!c) return html`<${Card}><${Empty} title="Unknown customer"><a href="#customers">All customers</a><//><//>`;
  const spl = splunkById(c.splunk), a = S.allowance[id];
  const tabs = [["overview", "Overview"], ["telemetry", "Telemetry"], ["ingestion", "Ingestion"], ["splunk", "Splunk"], ["cloud", "Cloud"], ["topology", "Data path"], ["evidence", "Evidence"], ["onboarding", "Onboarding"]];
  const issues = S.issues.filter((i) => i.customer === id);
  return html`<div className="col"><div className="small muted"><a href="#customers">Customers</a> › ${c.name}</div>
    <${PageHead} title=${c.name} sub=${`${spl.name} · ${c.status === "live" ? "live" : "onboarding since " + c.since + ", no alerts or notifications"} · day starts in ${c.tz}`} actions=${html`<${Status} c="broken" />`} />
    <${Tabs} base=${"customer-" + id} on=${tab} tabs=${tabs} />
    ${tab === "overview" && html`<div className="col">
      <div className="grid g2">
        <${Card} title="Are we watching what we promised?" desc="Expected sources that report with fresh evidence"><div className="row between"><span style=${{ font: "500 28px var(--f-head)" }} className="num">${c.checks.telemetry[0]} of ${c.checks.telemetry[1]}</span><${Status} c=${c.checks.telemetry[0] === c.checks.telemetry[1] ? "healthy" : id === "aster" ? "unknown" : "broken"} label=${id === "aster" ? "1 can't be judged yet" : "2 not reporting"} /></div><${Bar} pct=${(c.checks.telemetry[0] / c.checks.telemetry[1]) * 100} /><//>
        <${Card} title="Is the service within its agreement?" desc="Allowance, Splunk health and scheduled searches"><div className="row between"><span style=${{ font: "500 28px var(--f-head)" }} className="num">${c.checks.service[0]} of ${c.checks.service[1]}</span><${Status} c="broken" label="Over allowance" /></div><${Bar} pct=${(c.checks.service[0] / c.checks.service[1]) * 100} tone="warn" /><//>
      </div>
      <div className="split"><${Card} title="Needs attention" action=${html`<a className="small" href="#problems">All alarms</a>`}><div className="list">${issues.map((i) => html`<a key=${i.id} className="li" href=${"#problem-" + i.id}><span className=${"stripe s-" + toneOf(i.cond)}></span><span className="grow"><b>${i.title}</b><div className="small muted">${whatLine(i)}</div></span><span className="small muted num">${age(i.opened)}</span></a>`)}</div><//>
        <${Card} title="Last 30 days" desc="Share of healthy checks per day"><div className="col" style=${{ gap: "6px" }}><div className="row between small"><span>Telemetry</span><${Spark} values=${c.days.map((d) => d[1])} max=${100} w=${180} /></div><div className="row between small"><span>Service</span><${Spark} values=${c.days.map((d) => d[2])} max=${100} w=${180} tone="warn" /></div>
          <div className="xs faint">Aster's telemetry dip on 21 Nov (18.7%) is visible here; the KPI page counts it as blind time.</div></div><//></div></div>`}
    ${tab === "telemetry" && html`<${Telemetry} tab="matrix" fixed=${id} />`}
    ${tab === "ingestion" && html`<${Ingestion} tab="customer" fixed=${id} />`}
    ${tab === "splunk" && html`<${SplunkCard} s=${spl} />`}
    ${tab === "cloud" && html`<${Card} title="Cloud resources for this customer" desc="Resources are linked to a customer by a tag rule."><${Empty} icon="cloud" title="No tag rule yet" action=${html`<${Act} what="Prototype: would open the tag-rule editor (e.g. tag Customer = ${c.code || c.id}) with a live preview.">Add a tag rule<//>`}>OpsX found 0 AWS resources for ${c.name}. ${spl.ec2 && html`Its Splunk server runs on <a href=${"#resource-" + (spl.ec2 === "opsx-splunk-01" ? "s1" : "s2")}>${spl.ec2}</a> in the shared lab account.`}<//><//>`}
    ${tab === "topology" && html`<${Card} title="Where this customer's telemetry goes" desc="Sources → Splunk → searches → ingestion, with the state of each step"><${ImpactPath} s=${{ level: "allowance", customer: id }} /><//>`}
    ${tab === "evidence" && html`<div className="grid g2"><${Kpi} label="Verified recoveries, 7 days" value=${fmt(c.recoveries7d)} sub="each confirmed by fresh healthy checks" tone="ok" /><${Card} title="Reports for ${c.name}"><div className="list">${S.reports.filter((r) => r[3].startsWith("per customer")).map((r) => html`<div key=${r[1]} className="li"><span className="grow"><b>${r[1]}</b><div className="small muted">${r[2]}</div></span><a className="btn sm" href="#reports">Build</a></div>`)}</div><//></div>`}
    ${tab === "onboarding" && html`<${Card} title="How this customer is checked" desc="From connection to go-live"><${Steps} items=${[...c.steps, ...(c.status === "live" ? [["Live", "ok", "Alerts and notifications on"]] : [["Shadow observation", "now", "Evidence fresh in 100% of results, last 7 days"], ["Go live", "", "One click: alerts and notifications start"]])]} />
      ${c.status !== "live" && html`<${Act} kind="primary" what="Prototype: going live starts alerts and notifications for this customer. Needs a SOC Lead.">Go live<//>`}<//>`}
  </div>`;
}
function SplunkCard({ s }) {
  return html`<${Card} title=${s.name} desc=${`${custName(s.customer)} · ${s.host}:${s.port} · pinned certificate`} action=${html`<${Status} c=${s.status} />`}>
    <div className="grid g2"><div className="col" style=${{ gap: "8px" }}><div className="small muted">Splunk application</div>
      ${s.health.red.map((f) => html`<div key=${f}><${Badge} tone="bad" dot>Red<//> ${f}</div>`)}${s.health.yellow.map((f) => html`<div key=${f}><${Badge} tone="warn" dot>Yellow<//> ${f}</div>`)}<${Raw} text=${s.raw} /></div>
    <div className="col" style=${{ gap: "8px" }}><div className="small muted">Server under Splunk</div>${s.server ? html`<dl className="dl"><dt>Host</dt><dd>${s.hostname}</dd><dt>CPU</dt><dd>${s.server.cpu}%</dd><dt>Memory</dt><dd>${s.server.memUsedGb} GB of ${s.server.memTotalGb} GB</dd><dt>Load (1 min, per CPU)</dt><dd>${s.server.load1}</dd><dt>Disk /</dt><dd>${s.server.diskFreeGb} GB free of ${s.server.diskTotalGb} GB</dd><dt>Scheduler</dt><dd>${s.scheduler}</dd></dl><${Src}>Splunk _introspection, read 2 min before capture<//>` : html`<${NotCaptured} what="Server readings for this Splunk were not captured." />`}
      ${s.ec2 && html`<a className="small" href=${"#resource-" + (s.ec2 === "opsx-splunk-01" ? "s1" : "s2")}>Runs on AWS instance ${s.ec2} →</a>`}</div></div><//>`;
}

function Telemetry({ tab = "sources", fixed }) {
  const app = useApp();
  const scope = fixed || app.scope;
  const [kind, setKind] = useState("all");
  const [q, setQ] = useState("");
  const [cust, setCust] = useState(fixed || (app.scope === "all" ? "aster" : app.scope));
  const all = useMemo(telemetryChecks, []);
  const rows = all.filter((r) => inScope(scope, r.c) && (kind === "all" || r.kind === kind) && (!q || r.name.toLowerCase().includes(q.toLowerCase())));
  const bad = all.filter((r) => inScope(scope, r.c) && r.cond !== "healthy");
  const body = (() => {
    if (tab === "sources") return html`<div className="col">
      <div className="kpis"><${Kpi} label="Checks" value=${all.filter((r) => inScope(scope, r.c)).length} sub="one per host, log type, index or limit" /><${Kpi} label="Healthy" value=${all.filter((r) => inScope(scope, r.c) && r.cond === "healthy").length} tone="ok" /><${Kpi} label="Not reporting or over" value=${bad.filter((r) => r.cond === "broken").length} tone="bad" /><${Kpi} label="Can't be judged" value=${bad.filter((r) => r.cond === "unknown").length} tone="unknown" sub="no usable evidence yet" /></div>
      <${Card}><div className="row between" style=${{ marginBottom: "10px" }}><${Chips} label="Kind" on=${kind} set=${setKind} items=${[["all", "All"], ["Host", "Hosts"], ["Log type", "Log types"], ["Host × log type", "Host × log type"], ["Index", "Indexes"]]} />
        <input className="input" placeholder="Filter by name" aria-label="Filter by name" value=${q} onInput=${(e) => setQ(e.target.value)} /></div>
        <${Table} cols=${["", "Check", "Kind", "Customer", "Level", "Allowed silence / limit"]} rows=${rows.sort((a, b) => condRank[a.cond] - condRank[b.cond]).slice(0, 40).map((r) => [html`<${Status} c=${r.cond} />`, html`<span className="mono">${r.name}</span>`, r.kind, custName(r.c), r.level, html`<span className="num">${r.limit}</span>`])} />
        ${rows.length > 40 && html`<div className="small muted" style=${{ marginTop: "8px" }}>Showing 40 of ${rows.length}, problems first. Use the filter to narrow.</div>`}<//></div>`;
    if (tab === "matrix") { const c = fixed || cust; const waiting = c === "cedar";
      return html`<${Card} title=${waiting ? "52 host × log type checks wait for approval" : "No host lost a required log type"} desc="Rows are hosts, columns are log types. An empty square means the host doesn't send that log type, which isn't a failure."
        action=${!fixed && html`<${Chips} label="Customer" on=${cust} set=${setCust} items=${S.customers.map((x) => [x.id, x.name])} />`}>
        ${waiting && html`<div className="note warn small" style=${{ marginBottom: "10px" }}>Discovery found these 52 pairs on Cedar's Splunk. Nobody has approved them yet, so OpsX doesn't check them: they are hatched, never green. <a href="#baselines">Review in Baselines</a></div>`}
        <div className="tbl-wrap"><table className="matrix"><thead><tr><th></th>${S.matrix.types.map((t) => html`<th key=${t} className="v" title=${t}>${t.length > 22 ? t.slice(0, 21) + "…" : t}</th>`)}</tr></thead>
        <tbody>${S.matrix.hosts.map((h, hi) => html`<tr key=${h}><th title=${h}>${h.length > 24 ? h.slice(0, 23) + "…" : h}</th>${S.matrix.types.map((t, ti) => { const on = S.matrix.pairs.some((p) => p[0] === hi && p[1] === ti); return html`<td key=${ti}><span className=${"cell " + (!on ? "c-none" : waiting ? "c-wait" : "c-ok")} title=${on ? `${h} · ${t}: ${waiting ? "waiting for approval" : "reporting"}` : `${h} doesn't send ${t}`}></span></td>`; })}</tr>`)}</tbody></table></div>
        <div className="row small muted" style=${{ marginTop: "8px", gap: "14px" }}><span className="row"><span className="cell c-ok"></span>Reporting</span><span className="row"><span className="cell c-wait"></span>Waiting for approval</span><span className="row"><span className="cell c-none"></span>Not sent by this host</span></div><//>`; }
    if (tab === "history") { const c = fixed || cust; return html`<${Card} title=${c === "cedar" ? "4 hosts keep stopping for about 5 minutes" : "No reporting interruption in the last 24 hours"} desc=${`${S.history[c].sources} sources checked · each bar is a silent period`} action=${!fixed && html`<${Chips} label="Customer" on=${cust} set=${setCust} items=${S.customers.map((x) => [x.id, x.name])} />`}>
        ${c === "cedar" ? html`<${Episodes} />` : html`<${Empty} icon="check" title="Every approved source reported within its limit">69 sources checked; every hour has a check result.<//>`}<//>`; }
    if (tab === "volume") return html`<div className="grid g2">${S.volume.filter((v) => inScope(scope, v[0])).map((v) => html`<${Card} key=${v[1]} title=${v[1] + " · volume"} desc=${v[3]} action=${html`<${Status} c=${v[2]} label="Can't be judged yet" />`}><p className="small" style=${{ margin: 0 }}>${v[4]}</p><//>`)}
      ${S.quality.filter((v) => inScope(scope, v[0])).map((v) => html`<${Card} key=${"q" + v[1]} title=${v[1] + " · on time and well-formed"} action=${html`<${Status} c=${v[2]} label="On time" />`}><p className="small" style=${{ margin: 0 }}>${v[3]}</p><//>`)}</div>`;
    if (tab === "blind") return html`<div className="col"><div><h2>3 things OpsX can't verify right now</h2><p className="small muted" style=${{ margin: "4px 0 0" }}>A blind spot is something important OpsX can't verify. A source OpsX saw stop isn't a blind spot: it is an alarm.</p></div>
      <div className="grid g2">
        <${Card} title="Measurements Splunk doesn't give OpsX" desc="A permission, a failed read, or a feature this Splunk doesn't expose">${S.blind.denied.map((d) => html`<div key=${d[0]} className="li"><${Status} c="denied" label="Permission denied" /><span className="grow"><b>${d[1]}</b> on ${d[0]}<div className="small muted mono">${d[2]}</div></span></div>`)}
          <div className="note small" style=${{ marginTop: "8px" }}><b>To restore visibility:</b> give the OpsX role in Splunk the capability <span className="mono">license_read</span>, then run the Connection Doctor.</div><//>
        <${Card} title="Checks without current evidence">${S.blind.cannotEvaluate.map((d) => html`<div key=${d[1]} className="li"><${Status} c="unknown" /><span className="grow"><b>${d[1]}</b><div className="small muted">${d[2]}</div></span></div>`)}<//>
        <${Card} title="Approved, but nothing is checking it"><${Empty} icon="check" title="None">Every approved expectation has a check.<//><//>
        <${Card} title="Discovered, waiting for a decision"><div className="row between"><span><b className="num">${S.blind.waiting}</b> checks for Cedar Logistics</span><a className="btn sm" href="#baselines">Review</a></div><//>
      </div></div>`;
  })();
  if (fixed) return body;
  return html`<div className="col"><${PageHead} eyebrow="Customers & Services" title="Telemetry" sub="Are the logs we promised to watch arriving? Late means later than usual; not reporting means silent past its limit. A stopped log isn't a stopped host." />
    <${Tabs} base="telemetry" on=${tab} tabs=${[["sources", "Checks"], ["matrix", "Host × log type"], ["history", "History"], ["volume", "Volume & quality"], ["blind", "Blind spots", 3]]} />${body}</div>`;
}

function Ingestion({ tab = "all", fixed }) {
  const app = useApp();
  const [cust, setCust] = useState(fixed || (app.scope === "all" ? "aster" : app.scope));
  const list = S.customers.filter((c) => inScope(fixed || app.scope, c.id));
  const one = (id) => { const a = S.allowance[id], c = custById(id); return html`<${Card} key=${id} title=${`${c.name} · ${a.index}`} desc=${`today against the allowance · ${fmt(a.hours, 1)} h into the customer day`} action=${html`<${Status} c="broken" label="Over the allowance" />`}>
    <div className="kpis" style=${{ marginBottom: "12px" }}>
      <div><div className="small muted">Used so far</div><div style=${{ font: "500 24px var(--f-head)" }} className="num">${fmt(a.used, 1)} MiB</div><div className="small" style=${{ color: "var(--bad)" }}>${fmt(a.pct)}% of allowance</div></div>
      <div><div className="small muted">Estimate by midnight</div><div style=${{ font: "500 24px var(--f-head)" }} className="num">${a.estimate ? a.estimate + " MiB" : "—"}</div><div className="small muted">${a.confidence ? a.confidence + " confidence" : "not captured"}</div></div>
      <div><div className="small muted">Daily allowance</div><div style=${{ font: "500 24px var(--f-head)" }} className="num">${a.allowed} MiB</div><div className="small muted">approved in OpsX</div></div>
      <div><div className="small muted">Splunk licence</div><div style=${{ font: "500 24px var(--f-head)" }}>—</div><div className="small" style=${{ color: "var(--unk)" }}>not readable (403)</div></div></div>
    <${Bars} data=${a.days} limit=${a.allowed} unit="MiB" />
    <div className="row between small" style=${{ marginTop: "8px" }}><span className="muted">Top contributors today: ${a.top.map((t) => `${t[0]} ${t[1]} (${t[2]}%)`).join(" · ")}</span><${Src}>Splunk license_usage.log<//></div><//>`; };
  const body = tab === "all" ? html`<div className="col">${list.map((c) => one(c.id))}</div>`
    : tab === "customer" ? html`<div className="col">${!fixed && html`<${Chips} label="Customer" on=${cust} set=${setCust} items=${S.customers.map((x) => [x.id, x.name])} />`}${one(fixed || cust)}
      <${Card} title="How the estimate is made"><${Steps} items=${[["Today's measured pace carried to midnight", "ok", "Needs at least 4 hours of today; more hours, more confidence"], ["Median day from earlier finished days", "ok", `${fmt(S.allowance[fixed || cust].normal, 1)} MiB`], ["Compared with the allowance", "fail", "Already over"]]} /><//></div>`
    : html`<div className="grid g2"><${Card} title="Daily allowance" desc="At the current pace; needs 4 hours of today">${list.map((c) => html`<div key=${c.id} className="li"><${Status} c="broken" /><span className="grow">${c.name} will end the day over its allowance (${S.allowance[c.id].allowed} MiB).</span></div>`)}<//>
      <${Card} title="Splunk licence" desc="Warns from 80% of licensed volume"><div className="note unknown small">Licence capacity isn't readable on either Splunk: the OpsX role lacks <span className="mono">license_read</span>. <a href="#telemetry-blind">See blind spots</a></div><//>
      <${Card} title="Splunk disk" desc="Days until free space reaches Splunk's 5 GB floor. Needs 3 days, 12 points and a clear falling trend"><div className="small">Splunk 01 – Aster: 9.1 GB free of 28 GB, no clear trend yet, so no forecast.</div><//></div>`;
  if (fixed) return body;
  return html`<div className="col"><${PageHead} eyebrow="Customers & Services" title=${`${list.filter((c) => S.allowance[c.id].used > S.allowance[c.id].allowed).length} of ${list.length} customers over their allowance today`} sub="How much data arrived today, where the day will end, and what drives it. The customer allowance and the Splunk licence are separate limits." />
    <${Tabs} base="ingestion" on=${tab} tabs=${[["all", "All customers"], ["customer", "One customer"], ["capacity", "Capacity warnings"]]} />${body}</div>`;
}
function Baselines() {
  return html`<div className="col"><${PageHead} eyebrow="Customers & Services" title="Baselines" sub="Hosts, indexes, log types, levels and limits OpsX is approved to monitor. Discovery proposes; a person approves." />
    <div className="kpis">${[["Reporting with fresh evidence", 100, "ok"], ["Degraded or broken", 1, "bad"], ["Can't be evaluated now", 1, "unknown"], ["Approved, no working check", 0, "ok"], ["Discovered searches, no decision", 6, "warn"]].map(([l, v, t]) => html`<${Kpi} key=${l} label=${l} value=${v} tone=${t} />`)}</div>
    <${Card} title="By customer"><${Table} cols=${["Customer", "Checks", "Next step", ""]} rows=${[["Aster Finance", "100 of 102 healthy", "Nothing waiting", ""], ["Cedar Logistics", "44 of 48 healthy", html`<b style=${{ color: "var(--warn)" }}>Review 53 proposed checks</b>`, html`<${Act} sm what="Prototype: would open the 53 proposed checks with approve, edit level, ignore and exception actions.">Review<//>`]]} /><//></div>`;
}
