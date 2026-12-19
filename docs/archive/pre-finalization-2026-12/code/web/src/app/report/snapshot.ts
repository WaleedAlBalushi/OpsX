// An element as one self-contained SVG (its computed styles written into it), in the light theme. For diagrams that have
// no data form (maps, relationship graphs) and for saving a report page as PNG. An <img> of it can't run anything.

const PROPS = [
  "align-content", "align-items", "align-self", "background-color", "background-image", "background-position", "background-repeat", "background-size",
  "border-bottom-color", "border-bottom-left-radius", "border-bottom-right-radius", "border-bottom-style", "border-bottom-width", "border-collapse", "border-left-color",
  "border-left-style", "border-left-width", "border-right-color", "border-right-style", "border-right-width", "border-spacing", "border-top-color", "border-top-left-radius",
  "border-top-right-radius", "border-top-style", "border-top-width", "bottom", "box-sizing", "clip-path", "color", "column-gap", "display", "fill", "fill-opacity", "flex-basis",
  "flex-direction", "flex-grow", "flex-shrink", "flex-wrap", "font-family", "font-size", "font-style", "font-variant-numeric", "font-weight", "gap", "grid-column-end",
  "grid-column-start", "grid-row-end", "grid-row-start", "grid-template-columns", "grid-template-rows", "height", "justify-content", "justify-items", "justify-self", "left",
  "letter-spacing", "line-height", "list-style-type", "margin-bottom", "margin-left", "margin-right", "margin-top", "max-height", "max-width", "min-height", "min-width", "opacity",
  "order", "overflow", "overflow-wrap", "padding-bottom", "padding-left", "padding-right", "padding-top", "position", "right", "rotate", "row-gap", "scale", "stroke",
  "stroke-dasharray", "stroke-linecap", "stroke-linejoin", "stroke-opacity", "stroke-width", "text-align", "text-anchor", "text-overflow", "text-transform", "top", "transform",
  "transform-origin", "translate", "vertical-align", "visibility", "white-space", "width", "word-break", "writing-mode", "z-index", "dominant-baseline", "marker-end", "marker-start",
];
// A drawn diagram needs only these; the rest would be most of its weight.
const SVG_PROPS = PROPS.filter((p) => /^(fill|stroke|font-(family|size|weight)|letter-spacing|opacity|display|visibility|text-anchor|dominant-baseline|marker|color$)/.test(p));
const MAX_NODES = 6000;

/** Writes each element's computed style as a class; elements that look alike share one, which keeps a big map small. */
function inline(from: Element, to: Element, rules: Map<string, string>, props = PROPS) {
  const cs = getComputedStyle(from);
  let css = "";
  for (const p of props) {
    const v = cs.getPropertyValue(p);
    if (v && v !== "normal" && v !== "auto" && v !== "none") css += `${p}:${v};`;
    else if (v === "none" && (p === "display" || p === "fill")) css += `${p}:none;`;
  }
  if (!rules.has(css)) rules.set(css, `s${rules.size}`);
  to.removeAttribute("style");
  to.setAttribute("class", rules.get(css)!);
  for (const a of [...to.attributes]) if (/^on|^data-|^aria-|^href$|^xlink:href$/.test(a.name) && !(a.name.endsWith("href") && a.value.startsWith("#"))) to.removeAttribute(a.name);
  const kids = [...from.children];
  const out = [...to.children];
  kids.forEach((k, i) => inline(k, out[i]!, rules, props));
}

/** Run `fn` while the page computes its styles in the light theme, without motion and without painting. */
export function inLight<T>(fn: () => T): T {
  const root = document.documentElement;
  const theme = root.getAttribute("data-theme");
  root.setAttribute("data-theme", "light");
  root.classList.add("ox-still");
  try {
    return fn();
  } finally {
    if (theme === null) root.removeAttribute("data-theme");
    else root.setAttribute("data-theme", theme);
    // The theme's colours settle before transitions come back.
    void root.offsetWidth;
    root.classList.remove("ox-still");
  }
}

export function toSvg(el: Element, background = "#ffffff"): { src: string; w: number; h: number } | null {
  if (el.querySelectorAll("*").length > MAX_NODES) return null;
  const r = el.getBoundingClientRect();
  const w = Math.ceil(Math.max(r.width, el instanceof HTMLElement ? el.scrollWidth : 0));
  const h = Math.ceil(Math.max(r.height, el instanceof HTMLElement ? el.scrollHeight : 0));
  if (w < 8 || h < 8) return null;
  const copy = el.cloneNode(true) as HTMLElement | SVGElement;
  const rules = new Map<string, string>();
  inline(el, copy, rules);
  copy.querySelectorAll("script, iframe, object, embed, link, style, canvas, video, audio, input, select, textarea").forEach((x) => x.remove());
  const style = `margin:0;position:static;width:${w}px;height:${h}px;max-width:none;max-height:none;overflow:visible;transform:none;`;
  // Through .style, not the attribute: the page's content policy refuses inline style attributes.
  copy.style.cssText = style;
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("xmlns", NS);
  svg.setAttribute("width", String(w));
  svg.setAttribute("height", String(h));
  svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
  const box = document.createElementNS(NS, "foreignObject");
  box.setAttribute("width", "100%");
  box.setAttribute("height", "100%");
  const body = document.createElement("div");
  body.setAttribute("xmlns", "http://www.w3.org/1999/xhtml");
  body.style.cssText = `background:${background};width:${w}px;height:${h}px;overflow:hidden`;
  const sheet = document.createElement("style");
  sheet.textContent = [...rules].map(([css, name]) => `.${name}{${css}}`).join("\n");
  body.append(sheet, copy);
  box.append(body);
  svg.append(box);
  const text = new XMLSerializer().serializeToString(svg);
  return { src: `data:image/svg+xml;base64,${toBase64(text)}`, w, h };
}

/**
 * A pan-and-zoom diagram drawn whole, whatever part of it is on the screen: `view` is the group the zoom moves. One
 * picture per page height, so a long fleet stays readable instead of shrinking to a stripe.
 */
export function diagram(svg: SVGSVGElement, view: SVGGraphicsElement): Array<{ src: string; w: number; h: number }> {
  const b = view.getBBox();
  if (b.width < 4 || b.height < 4 || svg.querySelectorAll("*").length > MAX_NODES) return [];
  const pad = 14;
  const box = { x: b.x - pad, y: b.y - pad, w: Math.ceil(b.width + 2 * pad), h: Math.ceil(b.height + 2 * pad) };
  const copy = svg.cloneNode(true) as SVGSVGElement;
  const rules = new Map<string, string>();
  inline(svg, copy, rules, SVG_PROPS);
  copy.querySelectorAll("title").forEach((t) => t.remove());
  const at = [...svg.querySelectorAll("g")].indexOf(view as SVGGElement);
  const inner = copy.querySelectorAll("g")[at]!;
  inner.style.transform = "none";
  // Where each box and line is, in the diagram's own units: a part holds only what crosses it.
  const on = view.getBoundingClientRect();
  const k = on.height / b.height || 1;
  const spans = [...view.children].map((c) => {
    const r = c.getBoundingClientRect();
    return [(r.top - on.top) / k + b.y, (r.bottom - on.top) / k + b.y] as const;
  });
  const kids = [...inner.children];
  const style = document.createElementNS("http://www.w3.org/2000/svg", "style");
  style.textContent = [...rules].map(([css, name]) => `.${name}{${css}}`).join("\n");
  copy.prepend(style);
  copy.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  copy.style.cssText = "background:#fff;display:block";
  // A narrow diagram goes on upright pages (model.ts isWide), which are taller.
  const part = box.w > 900 ? Math.round(580 / Math.min(1, 1000 / box.w)) : Math.round(860 / Math.min(1, 694 / box.w));
  const n = Math.min(12, Math.ceil(box.h / part));
  return Array.from({ length: n }, (_, i) => {
    const h = Math.ceil(box.h / n);
    inner.replaceChildren(...kids.filter((_, j) => spans[j]![1] >= box.y + i * h && spans[j]![0] <= box.y + (i + 1) * h));
    copy.setAttribute("width", String(box.w));
    copy.setAttribute("height", String(h));
    copy.setAttribute("viewBox", `${box.x} ${box.y + i * h} ${box.w} ${h}`);
    return { src: `data:image/svg+xml;base64,${toBase64(new XMLSerializer().serializeToString(copy))}`, w: box.w, h };
  });
}

const toBase64 = (s: string) => {
  const bytes = new TextEncoder().encode(s);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
};

export const asDataUrl = (b: Blob): Promise<string> =>
  new Promise((ok, fail) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result));
    r.onerror = () => fail(new Error("The image couldn't be read."));
    r.readAsDataURL(b);
  });

/** A self-contained SVG as a PNG at twice its size (sharp on a slide or in a ticket). */
export async function toPng(src: string, w: number, h: number, scale = 2): Promise<Blob> {
  const img = new Image();
  img.src = src;
  await img.decode();
  const c = document.createElement("canvas");
  c.width = w * scale;
  c.height = h * scale;
  const g = c.getContext("2d")!;
  g.fillStyle = "#fff";
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(img, 0, 0, c.width, c.height);
  return new Promise((ok, fail) => c.toBlob((b) => (b ? ok(b) : fail(new Error("The image couldn't be made."))), "image/png"));
}
