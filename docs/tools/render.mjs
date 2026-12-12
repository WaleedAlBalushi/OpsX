// Draws the diagrams of docs/diagrams as SVG, without a browser and without a download: it reads the part of the
// Mermaid language the diagrams use (flowchart, sequenceDiagram, stateDiagram-v2, erDiagram) and lays them out with elkjs,
// which the web app already depends on. Anything it doesn't know is an error, so it is a strict syntax check as well.
import { createRequire } from "node:module";
import path from "node:path";
import { ROOT } from "./lib.mjs";

const ELK = createRequire(path.join(ROOT, "web/package.json"))("elkjs/lib/elk.bundled.js");
const FONT = "Inter, 'Segoe UI', system-ui, Arial, sans-serif";
const INK = "#131c2e", SOFT = "#55617a", LINE = "#7a869c", TEAL = "#0b7a75";
export const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const W = { i: 0.27, l: 0.27, I: 0.28, j: 0.28, t: 0.35, f: 0.34, r: 0.37, " ": 0.28, ".": 0.28, ",": 0.28, ":": 0.28, "'": 0.22, "/": 0.36, "-": 0.4, "(": 0.36, ")": 0.36, m: 0.87, w: 0.78, M: 0.88, W: 0.98, "·": 0.3, "→": 0.9 };
export const widthOf = (s, size = 13, bold = false) => [...s].reduce((n, c) => n + (W[c] ?? (/[A-Z0-9]/.test(c) ? 0.65 : 0.555)), 0) * size * (bold ? 1.05 : 1);
const linesOf = (t) => t.split(/<br\s*\/?>/).map((x) => x.trim());

// ------------------------------------------------------------------ flowchart
const SHAPES = [[/^\(\["([^"]*)"\]\)/, "pill"], [/^\[\("([^"]*)"\)\]/, "db"], [/^\{\{"([^"]*)"\}\}/, "hex"], [/^\{"([^"]*)"\}/, "diamond"], [/^\("([^"]*)"\)/, "round"], [/^\["([^"]*)"\]/, "box"]];
function parseFlow(lines) {
  const g = { dir: /^flowchart (LR|TB|TD|RL|BT)$/.exec(lines[0])?.[1], nodes: new Map(), groups: new Map(), edges: [], classes: {}, of: new Map() };
  if (!g.dir) throw new Error(`first line: ${lines[0]}`);
  const stack = [];
  const node = (s) => {
    const m = /^([A-Za-z]\w*)/.exec(s);
    if (!m) throw new Error(`node expected at: ${s}`);
    let rest = s.slice(m[0].length);
    for (const [rx, shape] of SHAPES) {
      const k = rx.exec(rest);
      if (k) {
        g.nodes.set(m[1], { ...(g.nodes.get(m[1]) ?? {}), id: m[1], text: k[1], shape, group: stack.at(-1) ?? null });
        rest = rest.slice(k[0].length);
        break;
      }
    }
    if (!g.nodes.has(m[1]) && !g.groups.has(m[1])) g.nodes.set(m[1], { id: m[1], text: m[1], shape: "box", group: stack.at(-1) ?? null, implicit: true });
    const c = /^:::(\w+)/.exec(rest);
    if (c) {
      g.of.set(m[1], c[1]);
      rest = rest.slice(c[0].length);
    }
    return [m[1], rest.trim()];
  };
  const list = (s) => {
    const out = [];
    for (;;) {
      const [id, rest] = node(s);
      out.push(id);
      if (!rest.startsWith("&")) return [out, rest];
      s = rest.slice(1).trim();
    }
  };
  for (const raw of lines.slice(1)) {
    const l = raw.trim();
    if (!l || l.startsWith("%%") || /^direction (LR|TB|RL|BT)$/.test(l)) continue;
    let m;
    if ((m = /^subgraph (\w+)\["([^"]*)"\]$/.exec(l))) {
      g.groups.set(m[1], { id: m[1], text: m[2], parent: stack.at(-1) ?? null });
      stack.push(m[1]);
    } else if (l === "end") {
      if (!stack.length) throw new Error("end without subgraph");
      stack.pop();
    } else if ((m = /^classDef (\w+) (.+)$/.exec(l))) g.classes[m[1]] = Object.fromEntries(m[2].replace(/;$/, "").split(",").map((x) => x.split(":").map((y) => y.trim())));
    else if ((m = /^class ([\w,]+) (\w+);?$/.exec(l))) m[1].split(",").forEach((x) => g.of.set(x, m[2]));
    else {
      let [from, rest] = list(l);
      while (rest) {
        const e = /^(<?)(-->|---|-\.->|-\.-|==>|===)\s*(?:\|"([^"]*)"\|)?\s*/.exec(rest);
        if (!e) throw new Error(`can't read: ${l}`);
        const [to, r2] = list(rest.slice(e[0].length));
        for (const a of from) for (const b of to) g.edges.push({ from: a, to: b, text: e[3] ?? "", kind: e[2].includes(".") ? "dash" : e[2].includes("=") ? "bold" : "line", end: e[2].endsWith(">"), start: !!e[1] });
        from = to;
        rest = r2;
      }
    }
  }
  if (stack.length) throw new Error(`subgraph ${stack.at(-1)} isn't closed`);
  for (const n of g.nodes.values()) if (n.implicit) throw new Error(`node ${n.id} has no text`);
  for (const [k, c] of g.of) {
    if (!g.classes[c]) throw new Error(`no classDef ${c}`);
    if (!g.nodes.has(k) && !g.groups.has(k)) throw new Error(`class on unknown ${k}`);
  }
  return g;
}
const boxSize = (n) => {
  const ls = linesOf(n.text);
  const w = Math.max(...ls.map((x, i) => widthOf(x, i ? 11.5 : 13, !i && ls.length > 1)));
  const h = 18 + ls.length * 16;
  if (n.shape === "diamond") return { w: w * 1.5 + 34, h: h * 1.5 + 14 };
  if (n.shape === "hex") return { w: w + 48, h: h + 4 };
  if (n.shape === "db") return { w: w + 30, h: h + 16 };
  if (n.shape === "dot" || n.shape === "ring") return { w: 18, h: 18 };
  return { w: Math.max(w + 26, 54), h };
};
async function drawFlow(g) {
  const kids = (parent) => [
    ...[...g.groups.values()].filter((x) => x.parent === parent).map((x) => {
      const children = kids(x.id);
      // A title wider than anything in the group: the missing width goes to both sides.
      const side = Math.max(16, Math.ceil((widthOf(x.text, 13, true) + 34 - Math.max(0, ...children.map((c) => c.width ?? 120))) / 2));
      return { id: x.id, children, layoutOptions: { "elk.padding": `[top=36,left=${side},bottom=16,right=${side}]` } };
    }),
    ...[...g.nodes.values()].filter((x) => x.group === parent).map((x) => ({ id: x.id, width: x.w ?? boxSize(x).w, height: x.h ?? boxSize(x).h })),
  ];
  const dir = { LR: "RIGHT", RL: "LEFT", TB: "DOWN", TD: "DOWN", BT: "UP" }[g.dir];
  const out = await new ELK().layout({
    id: "root", children: kids(null),
    edges: g.edges.map((e, i) => ({ id: `e${i}`, sources: [e.from], targets: [e.to], labels: e.text ? [{ text: e.text, width: Math.max(...linesOf(e.text).map((x) => widthOf(x, 11))) + 10, height: linesOf(e.text).length * 14 + 2 }] : [] })),
    layoutOptions: { "elk.algorithm": "layered", "elk.direction": dir, "elk.hierarchyHandling": "INCLUDE_CHILDREN", "elk.edgeRouting": "ORTHOGONAL", "elk.layered.spacing.nodeNodeBetweenLayers": "48", "elk.spacing.nodeNode": "26", "elk.spacing.edgeNode": "18", "elk.spacing.edgeEdge": "12", "elk.layered.spacing.edgeNodeBetweenLayers": "18", "elk.spacing.edgeLabel": "4", "elk.padding": "[top=16,left=16,bottom=16,right=16]", "elk.layered.nodePlacement.strategy": "NETWORK_SIMPLEX", "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES", "elk.separateConnectedComponents": "true", "elk.spacing.componentComponent": "30", "elk.aspectRatio": "1.6" },
  });
  const pos = new Map([["root", { x: 0, y: 0 }]]);
  const back = [], front = [], wires = [], words = [];
  const walk = (n, ox, oy, depth) => {
    for (const c of n.children ?? []) {
      const x = ox + c.x, y = oy + c.y;
      pos.set(c.id, { x, y });
      const cl = g.classes[g.of.get(c.id)] ?? {};
      if (g.groups.has(c.id)) {
        back.push(`<rect x="${r(x)}" y="${r(y)}" width="${r(c.width)}" height="${r(c.height)}" rx="10" fill="${cl.fill ?? (depth % 2 ? "#ffffff" : "#f5f7fb")}" stroke="${cl.stroke ?? "#c3cbdb"}" stroke-width="${cl["stroke-width"]?.replace("px", "") ?? 1.2}"${cl["stroke-dasharray"] ? ` stroke-dasharray="${cl["stroke-dasharray"]}"` : ""}/><text x="${r(x + 14)}" y="${r(y + 22)}" font-size="13" font-weight="600" fill="${cl.color ?? SOFT}">${esc(g.groups.get(c.id).text)}</text>`);
        walk(c, x, y, depth + 1);
      } else front.push(shapeOf(g.nodes.get(c.id), x, y, c.width, c.height, cl));
    }
  };
  walk(out, 0, 0, 0);
  // ELK ends a line at the node's box; a decision is a diamond inside that box, so the line goes on to its edge.
  const touch = (p, i, id) => {
    const n = g.nodes.get(id), q = pos.get(id);
    if (n?.shape !== "diamond") return;
    const { w, h } = boxSize(n), dx = p[i][0] - (q.x + w / 2), dy = p[i][1] - (q.y + h / 2);
    if (Math.abs(Math.abs(dy) - h / 2) < 1) p[i] = [p[i][0], q.y + h / 2 + Math.sign(dy) * (h / 2) * (1 - Math.abs(dx) / (w / 2))];
    else p[i] = [q.x + w / 2 + Math.sign(dx) * (w / 2) * (1 - Math.abs(dy) / (h / 2)), p[i][1]];
  };
  for (const [i, e] of g.edges.entries()) {
    const o = out.edges.find((x) => x.id === `e${i}`) ?? findEdge(out, `e${i}`);
    const at = pos.get(o.container ?? "root");
    for (const s of o.sections ?? []) {
      const p = [s.startPoint, ...(s.bendPoints ?? []), s.endPoint].map((q) => [q.x + at.x, q.y + at.y]);
      touch(p, 0, e.from);
      touch(p, p.length - 1, e.to);
      wires.push(`<path d="${rounded(p)}" fill="none" stroke="${LINE}" stroke-width="${e.kind === "bold" ? 2.4 : 1.4}"${e.kind === "dash" ? ' stroke-dasharray="5 4"' : ""}${e.end ? ' marker-end="url(#a)"' : ""}${e.start ? ' marker-start="url(#b)"' : ""}/>`);
    }
    for (const l of o.labels ?? []) {
      const x = l.x + at.x, y = l.y + at.y;
      words.push(`<rect x="${r(x)}" y="${r(y)}" width="${r(l.width)}" height="${r(l.height)}" rx="3" fill="#fff" fill-opacity=".92"/>${textOf(linesOf(e.text), x + l.width / 2, y + 11.5, 11, 14, SOFT)}`);
    }
  }
  return page(out.width, out.height, [...back, ...wires, ...front, ...words].join(""));
}
const findEdge = (n, id) => (n.edges ?? []).find((e) => e.id === id) ?? (n.children ?? []).map((c) => findEdge(c, id)).find(Boolean);
const r = (n) => Math.round(n * 10) / 10;
const rounded = (p, q = 6) => {
  let d = `M${r(p[0][0])} ${r(p[0][1])}`;
  for (let i = 1; i < p.length - 1; i++) {
    const [a, b, c] = [p[i - 1], p[i], p[i + 1]];
    const u = Math.min(q, Math.hypot(b[0] - a[0], b[1] - a[1]) / 2, Math.hypot(c[0] - b[0], c[1] - b[1]) / 2);
    const t = (m, n) => { const k = Math.hypot(n[0] - m[0], n[1] - m[1]) || 1; return [m[0] + ((n[0] - m[0]) / k) * u, m[1] + ((n[1] - m[1]) / k) * u]; };
    const s = t(b, a), e = t(b, c);
    d += `L${r(s[0])} ${r(s[1])}Q${r(b[0])} ${r(b[1])} ${r(e[0])} ${r(e[1])}`;
  }
  return d + `L${r(p.at(-1)[0])} ${r(p.at(-1)[1])}`;
};
const textOf = (ls, x, y, size, step, fill, weight = "") => ls.map((l, i) => `<text x="${r(x)}" y="${r(y + i * step)}" text-anchor="middle" font-size="${size}" fill="${fill}"${weight ? ` font-weight="${weight}"` : ""}>${esc(l)}</text>`).join("");
function shapeOf(n, x, y, w, h, c) {
  const a = `fill="${c.fill ?? "#ffffff"}" stroke="${c.stroke ?? "#8f9bb3"}" stroke-width="${c["stroke-width"]?.replace("px", "") ?? 1.3}"${c["stroke-dasharray"] ? ` stroke-dasharray="${c["stroke-dasharray"]}"` : ""}`;
  if (n.shape === "dot") return `<circle cx="${r(x + w / 2)}" cy="${r(y + h / 2)}" r="8" fill="${INK}"/>`;
  if (n.shape === "ring") return `<circle cx="${r(x + w / 2)}" cy="${r(y + h / 2)}" r="8" fill="#fff" stroke="${INK}" stroke-width="1.5"/><circle cx="${r(x + w / 2)}" cy="${r(y + h / 2)}" r="4.5" fill="${INK}"/>`;
  if (n.rows) return entity(n, x, y, w, h);
  const ls = linesOf(n.text);
  let s;
  if (n.shape === "diamond") s = `<path d="M${r(x + w / 2)} ${r(y)}L${r(x + w)} ${r(y + h / 2)}L${r(x + w / 2)} ${r(y + h)}L${r(x)} ${r(y + h / 2)}Z" ${a}/>`;
  else if (n.shape === "hex") s = `<path d="M${r(x + 14)} ${r(y)}H${r(x + w - 14)}L${r(x + w)} ${r(y + h / 2)}L${r(x + w - 14)} ${r(y + h)}H${r(x + 14)}L${r(x)} ${r(y + h / 2)}Z" ${a}/>`;
  else if (n.shape === "db") s = `<path d="M${r(x)} ${r(y + 8)}V${r(y + h - 8)}A${r(w / 2)} 8 0 0 0 ${r(x + w)} ${r(y + h - 8)}V${r(y + 8)}" ${a}/><ellipse cx="${r(x + w / 2)}" cy="${r(y + 8)}" rx="${r(w / 2)}" ry="8" ${a}/>`;
  else s = `<rect x="${r(x)}" y="${r(y)}" width="${r(w)}" height="${r(h)}" rx="${n.shape === "pill" ? r(h / 2) : n.shape === "round" ? 12 : 6}" ${a}/>`;
  const cy = y + h / 2 + (n.shape === "db" ? 5 : 0) - ((ls.length - 1) * 16) / 2 + 4.5;
  return s + ls.map((l, i) => `<text x="${r(x + w / 2)}" y="${r(cy + i * 16)}" text-anchor="middle" font-size="${i ? 11.5 : 13}" fill="${i ? (c.color ? c.color : SOFT) : (c.color ?? INK)}"${!i && ls.length > 1 ? ' font-weight="600"' : ""}>${esc(l)}</text>`).join("");
}
const page = (w, h, body) => `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.ceil(w)}" height="${Math.ceil(h)}" viewBox="0 0 ${Math.ceil(w)} ${Math.ceil(h)}" font-family="${FONT}"><defs><marker id="a" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto"><path d="M0 1L9 5L0 9Z" fill="${LINE}"/></marker><marker id="b" viewBox="0 0 10 10" refX="1" refY="5" markerWidth="8" markerHeight="8" orient="auto"><path d="M10 1L1 5L10 9Z" fill="${LINE}"/></marker></defs><rect width="100%" height="100%" fill="#fff"/>${body}</svg>\n`;

// ------------------------------------------------------------------ state diagram: a flowchart of rounded states
function stateToFlow(lines) {
  const g = { dir: "TB", nodes: new Map(), groups: new Map(), edges: [], classes: {}, of: new Map() };
  const names = new Map(), notes = [];
  const add = (id, text, shape = "round") => g.nodes.has(id) || g.nodes.set(id, { id, text, shape, group: null });
  let n = 0;
  for (const raw of lines.slice(1)) {
    const l = raw.trim();
    let m;
    if (!l || l.startsWith("%%")) continue;
    if ((m = /^direction (LR|TB)$/.exec(l))) g.dir = m[1];
    else if ((m = /^state "([^"]*)" as (\w+)$/.exec(l))) names.set(m[2], m[1]);
    else if ((m = /^note (?:right|left) of (\w+) ?: ?(.+)$/.exec(l))) notes.push([m[1], m[2]]);
    else if ((m = /^(\[\*\]|\w+) --> (\[\*\]|\w+)(?: ?: ?(.+))?$/.exec(l))) {
      const id = (x, end) => {
        if (x !== "[*]") return add(x, names.get(x) ?? x), x;
        const k = end ? "end0" : "start0";
        add(k, "", end ? "ring" : "dot");
        return k;
      };
      g.edges.push({ from: id(m[1], false), to: id(m[2], true), text: m[3] ?? "", kind: "line", end: true });
    } else throw new Error(`can't read: ${l}`);
  }
  for (const [of, t] of notes) {
    const k = `note${n++}`;
    g.nodes.set(k, { id: k, text: t, shape: "box", group: null });
    g.of.set(k, "note");
    g.edges.push({ from: of, to: k, text: "", kind: "dash", end: false });
  }
  g.classes.note = { fill: "#fff8e6", stroke: "#e0b54a" };
  return g;
}

// ------------------------------------------------------------------ entity diagram
function erToFlow(lines) {
  const g = { dir: "LR", nodes: new Map(), groups: new Map(), edges: [], classes: {}, of: new Map() };
  let cur = null;
  const add = (id) => g.nodes.get(id) ?? g.nodes.set(id, { id, text: id, shape: "box", group: null, rows: [] }).get(id);
  for (const raw of lines.slice(1)) {
    const l = raw.trim();
    let m;
    if (!l || l.startsWith("%%")) continue;
    if (cur) {
      if (l === "}") cur = null;
      else if ((m = /^(\w+) (\w+)(?: (PK, FK|PK|FK))?$/.exec(l))) cur.rows.push([m[2], m[1], m[3] ?? ""]);
      else throw new Error(`can't read: ${l}`);
    } else if ((m = /^(\w+) \{$/.exec(l))) cur = add(m[1]);
    else if ((m = /^(\w+) (\|\||\|o)--(o\{|o\||\|\{|\|\|) (\w+) : "([^"]*)"$/.exec(l))) {
      add(m[1]);
      add(m[4]);
      g.edges.push({ from: m[1], to: m[4], text: "", kind: m[2] === "|o" ? "dash" : "line", end: true, er: m[5] });
    } else throw new Error(`can't read: ${l}`);
  }
  for (const n of g.nodes.values()) n.h = 26 + n.rows.length * 16 + (n.rows.length ? 8 : 0);
  // Several keys between the same two tables are one line.
  const seen = new Map();
  for (const e of g.edges) { const k = `${e.from}>${e.to}`; if (seen.has(k)) { if (e.kind === "line") seen.get(k).kind = "line"; } else seen.set(k, e); }
  g.edges = [...seen.values()];
  return g;
}
const entitySize = (n) => ({ w: Math.max(widthOf(n.id, 13, true) + 24, ...n.rows.map((x) => widthOf(x[0], 11.5) + widthOf(x[1], 10.5) + widthOf(x[2], 9.5) + 44)), h: n.h });
function entity(n, x, y, w, h) {
  const own = n.rows.length > 0;
  return `<rect x="${r(x)}" y="${r(y)}" width="${r(w)}" height="${r(h)}" rx="6" fill="#fff" stroke="${own ? TEAL : "#b8c1d2"}" stroke-width="1.3"${own ? "" : ' stroke-dasharray="4 3"'}/>${own ? `<path d="M${r(x)} ${r(y + 26)}V${r(y + 6)}a6 6 0 0 1 6 -6H${r(x + w - 6)}a6 6 0 0 1 6 6V${r(y + 26)}Z" fill="#e6f3f2"/>` : ""}<text x="${r(x + w / 2)}" y="${r(y + 18)}" text-anchor="middle" font-size="13" font-weight="600" fill="${own ? INK : SOFT}">${esc(n.id)}</text>${n.rows.map((q, i) => `<text x="${r(x + 10)}" y="${r(y + 42 + i * 16)}" font-size="11.5" fill="${INK}">${esc(q[0])}</text><text x="${r(x + w - 34)}" y="${r(y + 42 + i * 16)}" text-anchor="end" font-size="10.5" fill="${SOFT}">${esc(q[1])}</text><text x="${r(x + w - 8)}" y="${r(y + 42 + i * 16)}" text-anchor="end" font-size="9.5" font-weight="600" fill="${TEAL}">${q[2].replace("PK, FK", "P/F")}</text>`).join("")}`;
}

// ------------------------------------------------------------------ sequence diagram
function drawSequence(lines) {
  const who = [], ev = [];
  let auto = false, m;
  const idx = (id) => { const i = who.findIndex((p) => p.id === id); if (i < 0) throw new Error(`unknown participant ${id}`); return i; };
  for (const raw of lines.slice(1)) {
    const l = raw.trim();
    if (!l || l.startsWith("%%")) continue;
    if (l.includes(";")) throw new Error(`Mermaid ends a step at a semicolon: ${l}`);
    if (l === "autonumber") auto = true;
    else if ((m = /^(participant|actor) (\w+) as (.+)$/.exec(l))) who.push({ id: m[2], text: m[3], actor: m[1] === "actor" });
    else if ((m = /^(\w+)(-->>|->>|--x|-x)(\w+): (.+)$/.exec(l))) ev.push({ k: "msg", a: idx(m[1]), b: idx(m[3]), dash: m[2].startsWith("--"), x: m[2].endsWith("x"), text: m[4] });
    else if ((m = /^Note over (\w+)(?:,(\w+))?: (.+)$/.exec(l))) ev.push({ k: "note", a: idx(m[1]), b: idx(m[2] ?? m[1]), text: m[3] });
    else if ((m = /^(alt|opt|loop|par|else|and)(?: (.+))?$/.exec(l))) ev.push({ k: ["else", "and"].includes(m[1]) ? "else" : "open", tag: m[1], text: m[2] ?? "" });
    else if (l === "end") ev.push({ k: "close" });
    else throw new Error(`can't read: ${l}`);
  }
  const wrap = (t, w, size) => {
    const out = [];
    for (const part of linesOf(t)) {
      let cur = "";
      for (const x of part.split(" ")) { if (cur && widthOf(`${cur} ${x}`, size) > w) { out.push(cur); cur = x; } else cur = cur ? `${cur} ${x}` : x; }
      out.push(cur);
    }
    return out;
  };
  const half = who.map((p) => Math.max(...linesOf(p.text).map((t) => widthOf(t, 13, true))) / 2 + 14);
  const gap = who.map(() => 0);
  for (const e of ev) if (e.k === "msg" && Math.abs(e.a - e.b) === 1) gap[Math.min(e.a, e.b)] = Math.max(gap[Math.min(e.a, e.b)], Math.min(250, widthOf(e.text, 12) + 46));
  const xs = [];
  who.forEach((p, i) => xs.push(i ? Math.max(xs[i - 1] + half[i - 1] + half[i] + 24, xs[i - 1] + Math.max(gap[i - 1], 110)) : half[0] + 24));
  const right = xs.at(-1) + half.at(-1) + 24 + (ev.some((e) => e.k === "msg" && e.a === e.b && e.a === who.length - 1) ? 150 : 0);
  const top = 20, head = 18 + Math.max(...who.map((p) => linesOf(p.text).length)) * 16;
  let y = top + head + 18, n = 0;
  const body = [], frames = [], open = [];
  for (const e of ev) {
    if (e.k === "msg") {
      const a = xs[e.a], b = xs[e.b], self = a === b, w = self ? 190 : Math.abs(b - a) - 26;
      const t = wrap(`${auto ? `${++n}. ` : ""}${e.text}`, w, 12);
      y += t.length * 15 + 8;
      const mid = self ? a + 34 : (a + b) / 2;
      body.push(t.map((s, i) => { const ty = y - 7 - (t.length - 1 - i) * 15; return `<text x="${r(self ? a + 34 : mid)}" y="${r(ty)}"${self ? "" : ' text-anchor="middle"'} font-size="12" fill="${INK}" stroke="#fff" stroke-width="4" paint-order="stroke">${esc(s)}</text>`; }).join(""));
      const st = `fill="none" stroke="${SOFT}" stroke-width="1.4"${e.dash ? ' stroke-dasharray="5 4"' : ""}`;
      if (self) { body.push(`<path d="M${r(a)} ${r(y - 12)}h22v14h-20" ${st} marker-end="url(#a)"/>`); y += 10; }
      else if (e.x) { const q = b - Math.sign(b - a) * 8; body.push(`<path d="M${r(a)} ${r(y)}H${r(q)}" ${st}/><path d="M${r(q - 5)} ${r(y - 5)}l10 10m0 -10l-10 10" stroke="#b42318" stroke-width="2"/>`); }
      else body.push(`<path d="M${r(a)} ${r(y)}H${r(b - Math.sign(b - a) * 1.5)}" ${st} marker-end="url(#a)"/>`);
      y += 14;
    } else if (e.k === "note") {
      const a = Math.min(xs[e.a], xs[e.b]), b = Math.max(xs[e.a], xs[e.b]);
      const w = Math.max(b - a + 60, Math.min(300, widthOf(e.text, 11.5) + 24)), t = wrap(e.text, w - 20, 11.5), x = Math.max(4, Math.min((a + b) / 2 - w / 2, right - w - 4));
      body.push(`<rect x="${r(x)}" y="${r(y)}" width="${r(w)}" height="${t.length * 15 + 12}" rx="4" fill="#fff8e6" stroke="#e0b54a"/>${textOf(t, x + w / 2, y + 17, 11.5, 15, INK)}`);
      y += t.length * 15 + 26;
    } else if (e.k === "open") { open.push({ y, tag: e.tag, text: e.text, splits: [] }); y += 28; }
    else if (e.k === "else") { open.at(-1).splits.push([y, e.text]); y += 26; }
    else { const f = open.pop(); if (!f) throw new Error("end without a block"); frames.push({ ...f, end: y, depth: open.length }); y += 14; }
  }
  if (open.length) throw new Error(`${open.at(-1).tag} isn't closed`);
  y += 8;
  const pic = [];
  for (const f of frames.sort((a, b) => a.depth - b.depth)) {
    const x = 8 + f.depth * 8, w = right - 16 - f.depth * 16;
    pic.push(`<rect x="${x}" y="${r(f.y)}" width="${r(w)}" height="${r(f.end - f.y)}" rx="6" fill="${f.depth % 2 ? "#fff" : "#f5f7fb"}" stroke="#c3cbdb"/><path d="M${x} ${r(f.y + 20)}V${r(f.y + 6)}a6 6 0 0 1 6 -6h${r(widthOf(f.tag, 11, true) + 12)}v14l-6 6Z" fill="#dfe5ef"/><text x="${x + 8}" y="${r(f.y + 14)}" font-size="11" font-weight="600" fill="${INK}">${f.tag}</text><text x="${r(x + widthOf(f.tag, 11, true) + 26)}" y="${r(f.y + 15)}" font-size="11.5" fill="${SOFT}">${esc(f.text)}</text>`);
    for (const [sy, t] of f.splits) pic.push(`<path d="M${x} ${r(sy)}h${r(w)}" stroke="#c3cbdb" stroke-dasharray="4 3"/><text x="${x + 12}" y="${r(sy + 16)}" font-size="11.5" fill="${SOFT}">${esc(t)}</text>`);
  }
  who.forEach((p, i) => { pic.push(`<path d="M${r(xs[i])} ${top + head}V${r(y)}" stroke="#b8c1d2" stroke-width="1.2"/>`); });
  const heads = who.map((p, i) => `<rect x="${r(xs[i] - half[i])}" y="${top}" width="${r(half[i] * 2)}" height="${head}" rx="${p.actor ? head / 2 : 6}" fill="${p.actor ? "#e6f3f2" : "#fff"}" stroke="${p.actor ? TEAL : "#8f9bb3"}" stroke-width="1.3"/>${textOf(linesOf(p.text), xs[i], top + head / 2 + 4.5 - ((linesOf(p.text).length - 1) * 16) / 2, 13, 16, INK, 600)}`);
  return page(right, y + 14, [...pic, ...body, ...heads].join(""));
}

/** The SVG of one diagram. Throws with the line it can't read. */
export async function render(text) {
  const lines = text.split("\n").filter((l) => l.trim() && !l.trim().startsWith("%%"));
  const kind = lines[0]?.trim();
  lines[0] = kind;
  if (kind.startsWith("flowchart")) return drawFlow(parseFlow(lines));
  if (kind === "stateDiagram-v2") return drawFlow(stateToFlow(lines));
  if (kind === "sequenceDiagram") return drawSequence(lines);
  if (kind === "erDiagram") {
    const g = erToFlow(lines);
    for (const n of g.nodes.values()) Object.assign(n, { w: entitySize(n).w });
    return drawFlow(g);
  }
  throw new Error(`unknown diagram: ${kind}`);
}
