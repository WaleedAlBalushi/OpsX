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

describe("V3 navigation: ten sections, every path has one home", () => {
  it("has ten sections and no duplicate destination", () => {
    expect(WORKSPACES.length).toBe(10);
    const all = WORKSPACES.flatMap((w) => w.items.map((i) => i.to));
    expect(new Set(all).size).toBe(all.length);
  });

  it("matches the shift board exactly, not every path", () => {
    expect(at("/")).toBe("home / Shift board");
    expect(at("/nowhere")).toBeNull();
  });

  it("gives the longest prefix to the more specific item", () => {
    expect(at("/issues")).toBe("problems / Queue");
    expect(at("/issues/0b9f-alarm")).toBe("problems / Queue");
    expect(at("/issues/situations/42")).toBe("problems / Situations & maintenance");
    expect(at("/issues/changed")).toBe("changes / What changed");
    expect(at("/telemetry/matrix")).toBe("telemetry / Sources");
    expect(at("/telemetry/delivery")).toBe("problems / Delivery check");
    expect(at("/connections/baselines")).toBe("telemetry / Baselines");
    expect(at("/connections/manage")).toBe("settings / Connections");
    expect(at("/customers/abc")).toBe("customers / Customers");
    expect(at("/topology/flow")).toBe("map / Topology");
  });

  it("splits AWS by what the engineer is doing", () => {
    expect(at("/aws")).toBe("platforms / AWS");
    expect(at("/aws/resource/abc")).toBe("platforms / AWS");
    expect(at("/aws/recovery")).toBe("platforms / Backup & DR");
    expect(at("/aws/operations")).toBe("changes / AWS operations");
  });

  it("keeps automation and changes apart", () => {
    expect(at("/workflows")).toBe("automation / Workflows");
    expect(at("/workflows/abc-123")).toBe("automation / Workflows");
    expect(at("/workflows/activity")).toBe("automation / Runs & approvals");
    expect(at("/playbooks")).toBe("automation / Playbooks");
    expect(at("/changes/history")).toBe("changes / Change history");
    expect(at("/activity")).toBe("changes / Activity log");
  });

  it("keeps old addresses working", () => {
    expect(at("/infrastructure/abc")).toBe("platforms / Splunk");
    expect(at("/kpis")).toBe("reports / KPIs");
    expect(at("/changes/decide/token")).toBe("changes / Change requests");
    expect(at("/account")).toBe("settings / My account");
  });

  it("hides admin pages from roles that can't open them", () => {
    const settings = WORKSPACES.find((w) => w.id === "settings")!;
    const users = settings.items.find((i) => i.to === "/admin/users")!;
    const audit = settings.items.find((i) => i.to === "/admin/audit")!;
    expect(allowed(users, "soc_lead")).toBe(false);
    expect(allowed(users, "admin")).toBe(true);
    expect(allowed(audit, "soc_lead")).toBe(true);
    expect(allowed(audit, "engineer")).toBe(false);
  });
});
