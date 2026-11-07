// Builds a workflow through the Workflow Studio UI on the throwaway stack, then runs it. Screenshots each stage.
import { chromium } from "playwright-core"; import { readFileSync } from "node:fs";
const BASE="http://127.0.0.1:5191";
const f=readFileSync("../.jar","utf8").split("\n").find(l=>l.includes("127.0.0.1")&&!l.startsWith("# ")).replace(/^#HttpOnly_/,"").split("\t");
const b=await chromium.launch({executablePath:"/ms-playwright/chromium-1140/chrome-linux/chrome"});
const c=await b.newContext({viewport:{width:1440,height:900}}); await c.addCookies([{name:f[5],value:f[6],url:BASE}]);
await c.addInitScript(()=>{localStorage.setItem("opsx-theme","dark")});
const p=await c.newPage(); const errs=[]; p.on("pageerror",e=>errs.push(String(e))); p.on("console",m=>{if(m.type()==="error")errs.push(m.text())});
const shot=async n=>{await p.screenshot({path:`shots/${n}.png`});console.log("shot",n)};
await p.goto(BASE+"/workflows"); await p.waitForTimeout(2500);
await p.getByRole("button",{name:"Create"}).click(); await p.waitForURL(/\/workflows\/[0-9a-f-]{36}/); await p.waitForTimeout(2000);
// name it
await p.getByLabel("Name").first().fill("Splunk health check (built in the UI)");
// add Splunk health from the palette
await p.getByRole("button",{name:"Add node"}).click(); await p.waitForTimeout(400);
await shot("ui-1-palette");
await p.locator(".wf-pal",{hasText:"Splunk health"}).click(); await p.waitForTimeout(500);
await p.getByRole("button",{name:"Add node"}).click(); await p.waitForTimeout(300);
await p.locator(".wf-pal",{hasText:"Set result"}).click(); await p.waitForTimeout(500);
await p.getByRole("button",{name:"Tidy layout"}).click(); await p.waitForTimeout(800);
// connect trigger -> health -> result by dragging between handles
const drag=async(fromId,toId)=>{
  const src=p.locator(`.react-flow__node[data-id="${fromId}"] .react-flow__handle.source`).first();
  const dst=p.locator(`.react-flow__node[data-id="${toId}"] .react-flow__handle.target`).first();
  const a=await src.boundingBox(), z=await dst.boundingBox();
  await p.mouse.move(a.x+a.width/2,a.y+a.height/2); await p.mouse.down();
  await p.mouse.move((a.x+z.x)/2,(a.y+z.y)/2,{steps:8}); await p.mouse.move(z.x+z.width/2,z.y+z.height/2,{steps:8}); await p.mouse.up(); await p.waitForTimeout(300);
};
await drag("trigger","health"); await drag("health","result");
// configure the result node
await p.locator('.react-flow__node[data-id="result"]').click(); await p.waitForTimeout(400);
await p.getByLabel("Message").fill("Splunk health is {{ nodes.health.output.health }} ({{ nodes.health.output.yellow }} yellow, {{ nodes.health.output.red }} red)");
await shot("ui-2-node-inspector");
// targets: one Splunk environment
await p.locator(".react-flow__pane").click({position:{x:600,y:500}}); await p.waitForTimeout(400);
await p.locator(".wf-insp .wf-targets select").first().selectOption("one"); await p.waitForTimeout(300);
await p.locator(".wf-insp .wf-targets select").nth(1).selectOption("splunk_environment"); await p.waitForTimeout(1200);
await p.locator(".wf-pick input[type=radio]").first().check(); await p.waitForTimeout(300);
await p.getByRole("button",{name:"Show matching targets"}).click(); await p.waitForTimeout(1200);
await shot("ui-3-targets");
await p.getByRole("button",{name:"Save"}).click(); await p.waitForTimeout(1500);
// test run
await p.locator(".wf-bar-act button",{hasText:"Test run"}).click(); await p.waitForTimeout(800);
await p.getByRole("button",{name:/Start test run/}).click(); await p.waitForTimeout(9000);
await shot("ui-4-test-result");
console.log("errors", JSON.stringify(errs.slice(0,5)));
await b.close();
