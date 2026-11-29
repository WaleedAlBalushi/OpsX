import { createHash } from "node:crypto";
import { CONF_APPLY, CONF_HELPER, CONF_READER, INSTALLER, WRAPPER } from "./splunkctl-bundle";

// The one command an admin pastes on a Splunk server to set up OpsX service control (ADR-0011) and, optionally, the
// read-only configuration reader (ADR-0014). Plain text, not encoded, so whoever pastes it can read every line: it
// writes the files to /root/opsx-setup (root only), checks their SHA-256, then runs the installer, which detects how
// Splunk runs, writes the settings and checks each program. It never starts, stops or restarts Splunk.

export interface InstallOptions {
  mode?: "docker" | "systemd" | "cli";
  /** The container (docker), unit (systemd) or SPLUNK_HOME (cli) when detection can't pick one. */
  name?: string;
  /** The SSH route's public key; leave empty for AWS SSM. */
  sshKey?: string;
  /** Also install the read-only configuration reader (Configuration Explorer). */
  config?: boolean;
  /** The configuration reader's own SSH key (a separate user); leave empty for AWS SSM. */
  configSshKey?: string;
  /** Also install the apply step for approved configuration changes (P4.4; implies config). */
  apply?: boolean;
  /** The apply step's own SSH key (a third user); leave empty for AWS SSM. */
  applySshKey?: string;
}

const SAFE = /^[A-Za-z0-9_./@:-]{1,120}$/;
const SSH_KEY = /^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp256) [A-Za-z0-9+/=]{20,1000}( [A-Za-z0-9@._-]{1,100})?$/;
const DIR = "/root/opsx-setup";

/** What's wrong with the options (null = fine); each value ends up as one single-quoted argument. */
export function installProblem(o: InstallOptions): string | null {
  if (o.mode && !["docker", "systemd", "cli"].includes(o.mode)) return "How Splunk runs is docker, systemd or cli.";
  if (o.mode && !o.name) return o.mode === "docker" ? "Give the container name." : o.mode === "systemd" ? "Give the systemd unit name." : "Give SPLUNK_HOME.";
  if (o.name && !o.mode) return "Pick how Splunk runs before giving a name.";
  if (o.name && !SAFE.test(o.name)) return "The name may only use letters, digits and _ . / @ : -.";
  if (o.sshKey && !SSH_KEY.test(o.sshKey.trim())) return "Paste one public key line (ssh-ed25519 AAAA… comment).";
  if (o.configSshKey && !SSH_KEY.test(o.configSshKey.trim())) return "Paste one public key line for the configuration reader (ssh-ed25519 AAAA… comment).";
  if (o.applySshKey && !SSH_KEY.test(o.applySshKey.trim())) return "Paste one public key line for the apply step (ssh-ed25519 AAAA… comment).";
  const keys = [o.sshKey, o.configSshKey, o.applySshKey].filter(Boolean).map((k) => k!.trim());
  if (new Set(keys).size !== keys.length) return "Use a different SSH key for each route (service control, configuration reader, apply step): they are separate users.";
  return null;
}

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
export const wrapperSha256 = () => sha256(WRAPPER);

export function installCommand(o: InstallOptions): string {
  const problem = installProblem(o);
  if (problem) throw new Error(problem);
  const files: Array<[name: string, body: string, end: string]> = [
    ["opsx-splunkctl", WRAPPER, "OPSX_WRAPPER_EOF"],
    ["install.sh", INSTALLER, "OPSX_INSTALL_EOF"],
  ];
  const apply = !!(o.apply || o.applySshKey);
  const config = !!(o.config || o.configSshKey || apply);
  if (config) files.push(["opsx-splunkconf", CONF_READER, "OPSX_CONF_EOF"], ["splunkconf.py", CONF_HELPER, "OPSX_HELPER_EOF"]);
  if (apply) files.push(["opsx-splunkconf-apply", CONF_APPLY, "OPSX_APPLY_EOF"]);
  // A here-document ends at its delimiter line: no file may contain it.
  for (const [, body, end] of files) if (body.split("\n").some((l) => l.trim() === end)) throw new Error(`The bundled file contains ${end}.`);
  const args: string[] = [];
  if (o.mode) {
    args.push("--mode", o.mode);
    args.push(o.mode === "docker" ? "--container" : o.mode === "systemd" ? "--unit" : "--splunk-home", o.name!);
  }
  if (o.sshKey) args.push("--ssh-key", o.sshKey.trim());
  if (config) args.push("--config");
  if (o.configSshKey) args.push("--config-ssh-key", o.configSshKey.trim());
  if (apply) args.push("--apply");
  if (o.applySshKey) args.push("--apply-ssh-key", o.applySshKey.trim());
  const q = (s: string) => `'${s}'`; // every value was checked above: no single quotes possible
  const nl = (s: string) => (s.endsWith("\n") ? s : `${s}\n`);
  const checked = files.filter(([n]) => n !== "install.sh");
  const check =
    checked.length === 1
      ? `echo '${sha256(checked[0][1])}  ${DIR}/${checked[0][0]}'`
      : `printf '%s\\n' ${checked.map(([n, b]) => `'${sha256(b)}  ${DIR}/${n}'`).join(" ")}`;
  return [
    `# OpsX Splunk set-up: paste on the Splunk server (needs sudo). Splunk itself is not started or stopped.`,
    `sudo install -d -o root -g root -m 0700 ${DIR}`,
    ...files.flatMap(([n, body, end]) => [`sudo tee ${DIR}/${n} >/dev/null <<'${end}'`, `${nl(body)}${end}`]),
    `${check} | sudo sha256sum -c --quiet - && sudo bash ${DIR}/install.sh${args.length ? ` ${args.map(q).join(" ")}` : ""}`,
    "",
  ].join("\n");
}
