import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { INSTALLER, WRAPPER } from "./splunkctl-bundle";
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
  it("refuses anything that could break out of the quotes or isn't a key", () => {
    expect(installProblem({ mode: "docker", name: "x'; rm -rf / #" })).toMatch(/only use/);
    expect(installProblem({ sshKey: "ssh-ed25519 AAAA'x" })).toMatch(/public key/);
    expect(installProblem({ sshKey: "not a key" })).toMatch(/public key/);
    expect(installProblem({ mode: "systemd" })).toMatch(/unit name/);
    expect(installProblem({ name: "x" })).toMatch(/how Splunk runs/);
    expect(() => installCommand({ mode: "cli", name: "/opt/splunk$(id)" })).toThrow();
  });
});
