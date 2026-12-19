import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { CONF_APPLY, CONF_HELPER, CONF_READER, INSTALLER, WRAPPER } from "./splunkctl-bundle";
import { installCommand, installProblem } from "./splunkctl-install";

// The API image only has server/; the bundled copy must stay identical to deploy/splunk-control (run bundle.sh).
const deploy = (f: string) => readFileSync(resolve(__dirname, "../../../deploy/splunk-control", f), "utf8");

describe("Splunk control install command", () => {
  it("the bundled wrapper and installer equal deploy/splunk-control (else run deploy/splunk-control/bundle.sh)", () => {
    expect(WRAPPER).toBe(deploy("opsx-splunkctl"));
    expect(INSTALLER).toBe(deploy("install.sh"));
  });
  it("writes both files, checks the wrapper's hash, then runs the installer with detection by default", () => {
    const c = installCommand({});
    expect(c).toContain("sudo tee /root/opsx-setup/opsx-splunkctl >/dev/null <<'OPSX_WRAPPER_EOF'\n#!/usr/bin/env bash\n# OpsX Splunk control wrapper");
    expect(c).toContain("<<'OPSX_INSTALL_EOF'");
    expect(c.trim().split("\n").pop()).toMatch(/^echo '[0-9a-f]{64}  \/root\/opsx-setup\/opsx-splunkctl' \| sudo sha256sum -c --quiet - && sudo bash \/root\/opsx-setup\/install.sh$/);
  });
  it("passes the mode, name and SSH key as single-quoted arguments", () => {
    const c = installCommand({ mode: "docker", name: "splunk", sshKey: "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIExample opsx" });
    expect(c.trim().split("\n").pop()).toMatch(/install\.sh '--mode' 'docker' '--container' 'splunk' '--ssh-key' 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIExample opsx'$/);
  });
  it("the bundled configuration reader equals deploy/splunk-config", () => {
    const cfg = (f: string) => readFileSync(resolve(__dirname, "../../../deploy/splunk-config", f), "utf8");
    expect(CONF_READER).toBe(cfg("opsx-splunkconf"));
    expect(CONF_HELPER).toBe(cfg("splunkconf.py"));
    expect(CONF_APPLY).toBe(cfg("opsx-splunkconf-apply"));
  });
  it("with the apply step: writes its file too, checks four hashes and passes --apply only when asked", () => {
    const c = installCommand({ apply: true });
    expect(c).toContain("<<'OPSX_APPLY_EOF'\n#!/usr/bin/env bash\n# OpsX Splunk configuration apply");
    const last = c.trim().split("\n").pop()!;
    expect(last.match(/[0-9a-f]{64} {2}\/root\/opsx-setup\//g)).toHaveLength(4);
    expect(last).toMatch(/install\.sh '--config' '--apply'$/);
    expect(installCommand({ config: true })).not.toContain("OPSX_APPLY_EOF");
    expect(installProblem({ configSshKey: "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAISame x", applySshKey: "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAISame x" })).toMatch(/different SSH key/);
  });
  it("with the configuration reader: writes its two files, checks three hashes, passes --config and its own key", () => {
    const c = installCommand({ config: true, configSshKey: "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIConfKey conf" });
    expect(c).toContain("<<'OPSX_CONF_EOF'\n#!/usr/bin/env bash\n# OpsX Splunk configuration reader");
    expect(c).toContain("<<'OPSX_HELPER_EOF'");
    const last = c.trim().split("\n").pop()!;
    expect(last.match(/[0-9a-f]{64} {2}\/root\/opsx-setup\//g)).toHaveLength(3);
    expect(last).toMatch(/install\.sh '--config' '--config-ssh-key' 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIConfKey conf'$/);
    expect(installCommand({})).not.toContain("OPSX_CONF_EOF");
    expect(installProblem({ sshKey: "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAISame x", configSshKey: "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAISame x" })).toMatch(/different SSH key/);
  });
  it("refuses anything that could break out of the quotes or isn't a key", () => {
    expect(installProblem({ mode: "docker", name: "x'; rm -rf / #" })).toMatch(/only use/);
    expect(installProblem({ sshKey: "ssh-ed25519 AAAA'x" })).toMatch(/public key/);
    expect(installProblem({ sshKey: "not a key" })).toMatch(/public key/);
    expect(installProblem({ mode: "systemd" })).toMatch(/unit name/);
    expect(installProblem({ name: "x" })).toMatch(/how Splunk runs/);
    expect(() => installCommand({ mode: "cli", name: "/opt/splunk$(id)" })).toThrow();
  });
});
