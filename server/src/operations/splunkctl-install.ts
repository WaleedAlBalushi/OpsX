import { createHash } from "node:crypto";
import { INSTALLER, WRAPPER } from "./splunkctl-bundle";

// The one command an admin pastes on a Splunk server to set up OpsX service control (ADR-0011). Plain text, not
// encoded, so whoever pastes it can read every line: it writes the wrapper and the installer to /root/opsx-setup
// (root only), then runs the installer, which detects how Splunk runs, writes the settings and checks the wrapper.
// It never starts, stops or restarts Splunk.

export interface InstallOptions {
  mode?: "docker" | "systemd" | "cli";
  /** The container (docker), unit (systemd) or SPLUNK_HOME (cli) when detection can't pick one. */
  name?: string;
  /** The SSH route's public key; leave empty for AWS SSM. */
  sshKey?: string;
}

const SAFE = /^[A-Za-z0-9_./@:-]{1,120}$/;
const SSH_KEY = /^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp256) [A-Za-z0-9+/=]{20,1000}( [A-Za-z0-9@._-]{1,100})?$/;
const WRAPPER_END = "OPSX_WRAPPER_EOF";
const INSTALL_END = "OPSX_INSTALL_EOF";

/** What's wrong with the options (null = fine); each value ends up as one single-quoted argument. */
export function installProblem(o: InstallOptions): string | null {
  if (o.mode && !["docker", "systemd", "cli"].includes(o.mode)) return "How Splunk runs is docker, systemd or cli.";
  if (o.mode && !o.name) return o.mode === "docker" ? "Give the container name." : o.mode === "systemd" ? "Give the systemd unit name." : "Give SPLUNK_HOME.";
  if (o.name && !o.mode) return "Pick how Splunk runs before giving a name.";
  if (o.name && !SAFE.test(o.name)) return "The name may only use letters, digits and _ . / @ : -.";
  if (o.sshKey && !SSH_KEY.test(o.sshKey.trim())) return "Paste one public key line (ssh-ed25519 AAAA… comment).";
  return null;
}

export const wrapperSha256 = () => createHash("sha256").update(WRAPPER).digest("hex");

export function installCommand(o: InstallOptions): string {
  const problem = installProblem(o);
  if (problem) throw new Error(problem);
  // A here-document ends at its delimiter line: neither file may contain it.
  for (const [body, end] of [[WRAPPER, WRAPPER_END], [INSTALLER, INSTALL_END]] as const)
    if (body.split("\n").some((l) => l.trim() === end)) throw new Error(`The bundled file contains ${end}.`);
  const args: string[] = [];
  if (o.mode) {
    args.push("--mode", o.mode);
    args.push(o.mode === "docker" ? "--container" : o.mode === "systemd" ? "--unit" : "--splunk-home", o.name!);
  }
  if (o.sshKey) args.push("--ssh-key", o.sshKey.trim());
  const q = (s: string) => `'${s}'`; // every value was checked above: no single quotes possible
  const nl = (s: string) => (s.endsWith("\n") ? s : `${s}\n`);
  return [
    "# OpsX Splunk control set-up: paste on the Splunk server (needs sudo). Splunk itself is not started or stopped.",
    "sudo install -d -o root -g root -m 0700 /root/opsx-setup",
    `sudo tee /root/opsx-setup/opsx-splunkctl >/dev/null <<'${WRAPPER_END}'`,
    `${nl(WRAPPER)}${WRAPPER_END}`,
    `sudo tee /root/opsx-setup/install.sh >/dev/null <<'${INSTALL_END}'`,
    `${nl(INSTALLER)}${INSTALL_END}`,
    `echo '${wrapperSha256()}  /root/opsx-setup/opsx-splunkctl' | sudo sha256sum -c --quiet - && sudo bash /root/opsx-setup/install.sh${args.length ? ` ${args.map(q).join(" ")}` : ""}`,
    "",
  ].join("\n");
}
