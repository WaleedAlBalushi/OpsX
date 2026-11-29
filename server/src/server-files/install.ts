import { createHash } from "node:crypto";
import { FS_HELPER, FS_INSTALLER, FS_READER } from "../operations/splunkctl-bundle";

// The one command an admin pastes on any Linux server to set up the OpsX file reader (ADR-0015). Plain text, so it can
// be read before pasting: it writes the three files to /root/opsx-fsread-setup, checks their SHA-256, and runs the
// installer, which creates the unprivileged user opsx-fsread, writes the scope and checks the reader.

export interface FsInstallOptions {
  roots?: string[];
  deny?: string[];
  groups?: string[];
  hidden?: boolean;
  sshKey?: string;
}

const PATH = /^\/[A-Za-z0-9_./@+-]{0,200}$/;
const GROUP = /^[a-z0-9_-]{1,32}$/;
const SSH_KEY = /^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp256) [A-Za-z0-9+/=]{20,1000}( [A-Za-z0-9@._-]{1,100})?$/;
const DIR = "/root/opsx-fsread-setup";
const PRIVILEGED = new Set(["root", "wheel", "sudo", "admin", "docker", "disk", "shadow"]);

export function fsInstallProblem(o: FsInstallOptions): string | null {
  for (const p of [...(o.roots ?? []), ...(o.deny ?? [])]) if (!PATH.test(p) || p.split("/").includes("..")) return `${p} isn't an absolute path (letters, digits and _ . / @ + -).`;
  if ((o.roots?.length ?? 0) > 20 || (o.deny?.length ?? 0) > 20) return "At most 20 paths each.";
  for (const g of o.groups ?? []) {
    if (!GROUP.test(g)) return `${g} isn't a group name.`;
    if (PRIVILEGED.has(g)) return `Group ${g} would give the reader root-level access; pick a narrower group (e.g. adm for /var/log).`;
  }
  if (o.sshKey && !SSH_KEY.test(o.sshKey.trim())) return "Paste one public key line (ssh-ed25519 AAAA… comment).";
  return null;
}

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

export function fsInstallCommand(o: FsInstallOptions): string {
  const problem = fsInstallProblem(o);
  if (problem) throw new Error(problem);
  const files: Array<[string, string, string]> = [
    ["opsx-fsread", FS_READER, "OPSX_FSREAD_EOF"],
    ["fsread.py", FS_HELPER, "OPSX_FSHELPER_EOF"],
    ["install.sh", FS_INSTALLER, "OPSX_FSINSTALL_EOF"],
  ];
  for (const [, body, end] of files) if (body.split("\n").some((l) => l.trim() === end)) throw new Error(`The bundled file contains ${end}.`);
  const args: string[] = [];
  for (const r of o.roots ?? []) args.push("--root", r);
  for (const d of o.deny ?? []) args.push("--deny", d);
  for (const g of o.groups ?? []) args.push("--group", g);
  if (o.hidden === false) args.push("--no-hidden");
  if (o.sshKey) args.push("--ssh-key", o.sshKey.trim());
  const q = (s: string) => `'${s}'`;
  const nl = (s: string) => (s.endsWith("\n") ? s : `${s}\n`);
  const checked = files.filter(([n]) => n !== "install.sh");
  return [
    "# OpsX file reader set-up: paste on the server (needs sudo). It reads only; it never runs as root.",
    `sudo install -d -o root -g root -m 0700 ${DIR}`,
    ...files.flatMap(([n, body, end]) => [`sudo tee ${DIR}/${n} >/dev/null <<'${end}'`, `${nl(body)}${end}`]),
    `printf '%s\\n' ${checked.map(([n, b]) => `'${sha(b)}  ${DIR}/${n}'`).join(" ")} | sudo sha256sum -c --quiet - && sudo bash ${DIR}/install.sh${args.length ? ` ${args.map(q).join(" ")}` : ""}`,
    "",
  ].join("\n");
}
