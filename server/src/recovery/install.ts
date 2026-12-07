import { createHash } from "node:crypto";
import { REC_AGENT, REC_HELPER, REC_INSTALLER, REC_README } from "../operations/splunkctl-bundle";

// The one command an admin pastes on a Linux server to set up the OpsX recovery agent (ADR-0016). Plain text, so it
// can be read before pasting: it writes the three files to /root/opsx-recover-setup, checks their SHA-256 and runs the
// installer, which installs the agent, writes /etc/opsx/recovery.conf and checks that the agent refuses everything else.

export interface RecInstallOptions {
  roots?: string[];
  deny?: string[];
  sshKey?: string;
  /** OpsX's signing key (base64 SPKI): enables exports and restores. */
  signingKey?: string;
  /** Where packages may go (recovery.conf STORES). */
  stores?: string[];
}

const PATH = /^\/[A-Za-z0-9_./@+-]{0,200}$/;
const SSH_KEY = /^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp256) [A-Za-z0-9+/=]{20,1000}( [A-Za-z0-9@._-]{1,100})?$/;
const DIR = "/root/opsx-recover-setup";

export function recInstallProblem(o: RecInstallOptions): string | null {
  for (const p of [...(o.roots ?? []), ...(o.deny ?? [])]) if (!PATH.test(p) || p.split("/").includes("..")) return `${p} isn't an absolute path (letters, digits and _ . / @ + -).`;
  if ((o.roots?.length ?? 0) > 20 || (o.deny?.length ?? 0) > 20) return "At most 20 paths each.";
  if (o.sshKey && !SSH_KEY.test(o.sshKey.trim())) return "Paste one public key line (ssh-ed25519 AAAA… comment).";
  if (o.signingKey && !/^[A-Za-z0-9+/=]{40,200}$/.test(o.signingKey)) return "The signing key isn't base64.";
  for (const s of o.stores ?? []) if (!/^(folder:\/[A-Za-z0-9_./@+-]{1,200}|https?:\/\/[A-Za-z0-9.\-:[\]]{1,200})$/.test(s)) return `${s} isn't a store address.`;
  return null;
}

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

export function recInstallCommand(o: RecInstallOptions): string {
  const problem = recInstallProblem(o);
  if (problem) throw new Error(problem);
  const files: Array<[string, string, string]> = [
    ["opsx-recover", REC_AGENT, "OPSX_RECAGENT_EOF"],
    ["recover.py", REC_HELPER, "OPSX_RECHELPER_EOF"],
    ["install.sh", REC_INSTALLER, "OPSX_RECINSTALL_EOF"],
    ["README-RESTORE.md", REC_README, "OPSX_RECREADME_EOF"],
  ];
  for (const [, body, end] of files) if (body.split("\n").some((l) => l.trim() === end)) throw new Error(`The bundled file contains ${end}.`);
  const args: string[] = [];
  for (const r of o.roots ?? []) args.push("--root", r);
  for (const d of o.deny ?? []) args.push("--deny", d);
  if (o.sshKey) args.push("--ssh-key", o.sshKey.trim());
  if (o.signingKey) args.push("--signing-key", o.signingKey);
  for (const s of o.stores ?? []) args.push("--store", s);
  const q = (s: string) => `'${s}'`;
  const nl = (s: string) => (s.endsWith("\n") ? s : `${s}\n`);
  const checked = files.filter(([n]) => n !== "install.sh");
  return [
    "# OpsX recovery agent set-up: paste on the server (needs sudo). It discovers what is installed, and exports or restores only plans signed by this OpsX, sending encrypted parts only to the stores named below.",
    `sudo install -d -o root -g root -m 0700 ${DIR}`,
    ...files.flatMap(([n, body, end]) => [`sudo tee ${DIR}/${n} >/dev/null <<'${end}'`, `${nl(body)}${end}`]),
    `printf '%s\\n' ${checked.map(([n, b]) => `'${sha(b)}  ${DIR}/${n}'`).join(" ")} | sudo sha256sum -c --quiet - && sudo bash ${DIR}/install.sh${args.length ? ` ${args.map(q).join(" ")}` : ""}`,
    "",
  ].join("\n");
}
