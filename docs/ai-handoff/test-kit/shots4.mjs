// Usage: node shots4.mjs name=/path[@WIDTH][:light] ...  (customer id replaces CUST)
import { chromium } from "playwright-core"; import { readFileSync } from "node:fs";
const BASE="http://127.0.0.1:5191",CUST=readFileSync("../.cust","utf8").trim();
const f=readFileSync("../.jar","utf8").split("\n").find(l=>l.includes("127.0.0.1")&&!l.startsWith("# ")).replace(/^#HttpOnly_/,"").split("\t");
const b=await chromium.launch({executablePath:"/ms-playwright/chromium-1140/chrome-linux/chrome"});
for (const arg of process.argv.slice(2)) {
  const i0 = arg.indexOf("="); const name = arg.slice(0, i0), rest = arg.slice(i0 + 1); let [url, w] = rest.split("@"); const light = (w ?? "").endsWith(":light"); w = parseInt(w ?? "1440") || 1440;
  url = url.replaceAll("CUST", CUST);
  const c=await b.newContext({viewport:{width:w,height:w<600?844:900}});await c.addCookies([{name:f[5],value:f[6],url:BASE}]);
  await c.addInitScript(t=>{localStorage.setItem("opsx-theme",t)},light?"light":"dark");
  const p=await c.newPage();const errs=[];p.on("pageerror",e=>errs.push(String(e)));p.on("console",m=>{if(m.type()==="error")errs.push(m.text())});
  await p.goto(BASE+url);await p.waitForTimeout(6000);await p.screenshot({path:`shots/${name}.png`,fullPage:true});
  console.log(name,JSON.stringify(errs.slice(0,3)),"hscroll="+await p.evaluate(()=>document.documentElement.scrollWidth>document.documentElement.clientWidth));await c.close();
}
await b.close();
