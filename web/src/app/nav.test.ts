// Run with: npm test (the server's vitest with globals, as in src/facts.test.ts). The web app has no test dependency,
// so this file declares the globals it uses instead of importing vitest: the production build type-checks it too.
import { allowed, locate, WORKSPACES } from "./nav";

declare const describe: (name: string, fn: () => void) => void;
declare const it: (name: string, fn: () => void) => void;
declare const expect: (v: unknown) => { toBe: (w: unknown) => void; toBeNull: () => void };

const at = (path: string) => {
  const l = locate(path);
  return l ? `${l.workspace.id} / ${l.item.label}` : null;
};

describe("V3 navigation: every path has one home", () => {
  it("matches the overview exactly, not every path", () => {
    expect(at("/")).toBe("command / Shift overview");
    expect(at("/nowhere")).toBeNull();
  });

  it("gives the longest prefix to the more specific item", () => {
    expect(at("/issues")).toBe("investigations / Open alarms");
    expect(at("/issues/0b9f-alarm")).toBe("investigations / Open alarms");
    expect(at("/issues/situations/42")).toBe("investigations / Situations");
    expect(at("/issues/changed")).toBe("command / What changed");
    expect(at("/telemetry/matrix")).toBe("customers / Telemetry");
    expect(at("/telemetry/delivery")).toBe("investigations / Delivery check");
    expect(at("/connections/baselines")).toBe("customers / Baselines");
    expect(at("/connections/manage")).toBe("admin / Connections");
  });

  it("splits AWS by what the engineer is doing", () => {
    expect(at("/aws")).toBe("infrastructure / AWS");
    expect(at("/aws/resource/abc")).toBe("infrastructure / AWS");
    expect(at("/aws/recovery")).toBe("recovery / Protection & recovery");
    expect(at("/aws/operations")).toBe("operations / AWS operations");
  });

  it("gives automation and operations their own workspaces", () => {
    expect(at("/workflows")).toBe("automation / Workflows");
    expect(at("/workflows/abc-123")).toBe("automation / Workflows");
    expect(at("/workflows/activity")).toBe("automation / Runs & approvals");
    expect(at("/workflows/servers")).toBe("automation / Servers & access");
    expect(at("/playbooks")).toBe("automation / Playbooks");
    expect(at("/changes/history")).toBe("operations / Change history");
    expect(at("/activity")).toBe("operations / Activity log");
  });

  it("keeps old addresses working", () => {
    expect(at("/infrastructure/abc")).toBe("infrastructure / Splunk");
    expect(at("/kpis")).toBe("reports / KPIs");
    expect(at("/changes/decide/token")).toBe("operations / Change requests");
    expect(at("/changes/123/edit")).toBe("operations / Change requests");
  });

  it("hides admin pages from roles that can't open them", () => {
    const admin = WORKSPACES.find((w) => w.id === "admin")!;
    const users = admin.items.find((i) => i.to === "/admin/users")!;
    const audit = admin.items.find((i) => i.to === "/admin/audit")!;
    expect(allowed(users, "soc_lead")).toBe(false);
    expect(allowed(users, "admin")).toBe(true);
    expect(allowed(audit, "soc_lead")).toBe(true);
    expect(allowed(audit, "engineer")).toBe(false);
  });
});
