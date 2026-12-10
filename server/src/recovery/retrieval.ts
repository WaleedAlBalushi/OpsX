// Retrieval of saved content (ADR-0026 amendment 1): one command for another machine that fetches any selection (an item,
// an application, a server, a customer, everything) straight from S3. It downloads the pinned Restic (SHA-256 checked),
// uses a one-hour read-only session per saved item, restores each item into its own folder (dumps checked by SHA-256,
// folders with restic's own --verify) and writes RETRIEVAL.md: what was saved, when, what is incomplete or not saved
// and why, and where each server's description (SERVER.md) is. Run again to continue an interrupted retrieval.

import { RESTIC_SHA256, RESTIC_VERSION } from "./s3";
import { BUNZIP } from "./storage-test";

export interface RetrievalFile { name: string; bytes: number; sha256: string | null; snapshot: string; kind?: string; files?: number; paths?: string[] }
export interface RetrievalItem {
  server: string; item: string; packageName: string; at: string; complete: boolean; verified: boolean | null; missing: string[];
  env: Array<[string, string]>; files: RetrievalFile[];
}
export interface NotSaved { server: string; item: string; why: string }

const sh = (s: string) => `'${s.replace(/'/g, "'\\''")}'`;
const ps = (s: string) => `'${s.replace(/'/g, "''")}'`;
const folder = (s: string) => s.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "item";

/** RETRIEVAL.md: plain facts from what OpsX recorded; nothing guessed. */
export function retrievalDoc(items: RetrievalItem[], notSaved: NotSaved[], at: string, bucket: string | null): string {
  const L = [`# Retrieved from OpsX — ${at}`, "",
    "Each saved item is in its own folder: `<server>/<item>/`. Folders and files keep their original paths under it",
    "(for example `<server>/<item>/opt/splunk/...`); database dumps and documents sit at its top.", "",
    "In every item folder: `APPLICATION.md` (what is in it, versions, completeness, compatibility) and `SERVER.md`",
    "(the server's OS, packages, services, users, network and firewall rules, as reference for rebuilding elsewhere).", "",
    "| Server | Item | Saved | State | Size |", "|---|---|---|---|---|"];
  for (const i of items)
    L.push(`| ${i.server} | ${i.item} | ${i.at} | ${i.complete ? (i.verified ? "complete, checked in S3" : "complete") : "with gaps (below)"} | ${i.files.reduce((m, f) => m + f.bytes, 0)} bytes |`);
  const gaps = items.filter((i) => !i.complete && i.missing.length);
  if (gaps.length) L.push("", "## Saved with gaps", "", ...gaps.flatMap((i) => [`- ${i.server} · ${i.item}:`, ...i.missing.map((m) => `  - ${m}`)]));
  if (notSaved.length) L.push("", "## Selected but not retrieved", "", ...notSaved.map((n) => `- ${n.server} · ${n.item}: ${n.why}`));
  L.push("", "## Without OpsX", "",
    `Everything is in the bucket${bucket ? ` \`${bucket}\`` : ""}: \`repos/<customer>/<server>/<item>/\` (Restic repositories) and`,
    "`escrow/…/<item>.age` (each repository's password, encrypted to your recovery keys: `age -d -i recovery.key <file>.age`).",
    "Then `restic -r s3:s3.<region>.amazonaws.com/<bucket>/repos/... snapshots` and `restic restore <snapshot> --target <folder>`.",
    "OpsX's own backup (database, settings) is under the installation's folder; its master key is `escrow/.../opsx-master-key.age`.", "");
  return L.join("\n");
}

export function retrievalScript(os: "linux" | "windows", items: RetrievalItem[], doc: string, expires: Date | null): string {
  const base = `https://github.com/restic/restic/releases/download/v${RESTIC_VERSION}/restic_${RESTIC_VERSION}_`;
  const name = "opsx-retrieval"; // the same folder every time: a new command continues an interrupted retrieval
  const docB64 = Buffer.from(doc, "utf8").toString("base64");
  if (os === "linux") {
    const L = [
      `# OpsX: retrieve ${items.length} saved item(s) straight from S3 (sessions valid until ${expires?.toISOString() ?? "one hour"}). Run it again to continue.`,
      `set -e; D=${sh(name)}; mkdir -p "$D"; cd "$D"`,
      `A=amd64; H=${RESTIC_SHA256.linux_amd64}; [ "$(uname -m)" = aarch64 ] && A=arm64 && H=${RESTIC_SHA256.linux_arm64}`,
      `[ -x ./restic ] || { curl -fsSLo restic.bz2 ${base}linux_$A.bz2 && echo "$H  restic.bz2" | sha256sum -c - && ${BUNZIP("restic.bz2", "restic")} && chmod +x restic; }`,
      `echo ${sh(docB64)} | base64 -d > RETRIEVAL.md`,
    ];
    for (const it of items) {
      const dir = `${folder(it.server)}/${folder(it.item)}`;
      const mark = sh(`${dir}/.opsx-retrieved`);
      // Finished items are marked, so a new command run here (after the sessions expire) continues where this one stopped.
      L.push(`echo ${sh(`== ${it.server} · ${it.item}`)}`, `if [ -f ${mark} ]; then echo "   already here"; else`, `mkdir -p ${sh(dir)}`, "(");
      L.push(`  export ${it.env.map(([k, v]) => `${k}=${sh(v)}`).join(" ")}`);
      for (const f of it.files) {
        if (f.sha256) {
          const file = f.name.replace(/\//g, "__");
          L.push(`  [ -f ${sh(`${dir}/${file}`)} ] && echo ${sh(`${f.sha256}  ${dir}/${file}`)} | sha256sum -c --status - 2>/dev/null || ./restic restore --no-lock --no-cache ${f.snapshot} --target ${sh(dir)}`);
        } else {
          L.push(`  ./restic restore --no-lock --no-cache ${f.snapshot} --target ${sh(dir)} --overwrite if-changed --verify`);
        }
      }
      L.push(`) || { echo ${sh(`Stopped at ${it.server} · ${it.item}. If the sessions expired (an hour), make a new command in OpsX (Retrieve, same selection) and run it in this folder: finished items are kept.`)}; exit 2; }`);
      const sums = it.files.filter((f) => f.sha256).map((f) => sh(`${f.sha256}  ${dir}/${f.name.replace(/\//g, "__")}`));
      if (sums.length) L.push(`printf '%s\\n' ${sums.join(" ")} | sha256sum -c -`);
      L.push(`date -u +%FT%TZ > ${mark}`, "fi");
    }
    L.push(`echo "Done: everything is in $PWD (read RETRIEVAL.md first)."`);
    return L.join("\n");
  }
  const L = [
    `# OpsX: retrieve ${items.length} saved item(s) straight from S3 (PowerShell; sessions valid until ${expires?.toISOString() ?? "one hour"}). Run it again to continue.`,
    `$ErrorActionPreference = "Stop"; $D = ${ps(name)}; New-Item -ItemType Directory -Force $D | Out-Null; Set-Location $D`,
    `if (-not (Test-Path restic.exe)) { Invoke-WebRequest -UseBasicParsing -Uri ${ps(`${base}windows_amd64.zip`)} -OutFile restic.zip; if ((Get-FileHash restic.zip -Algorithm SHA256).Hash.ToLower() -ne ${ps(RESTIC_SHA256.windows_amd64)}) { throw "The Restic download doesn't match its SHA-256." }; Expand-Archive restic.zip -DestinationPath rz -Force; Move-Item (Get-ChildItem rz -Filter *.exe -Recurse | Select-Object -First 1).FullName restic.exe; Remove-Item -Recurse rz, restic.zip }`,
    `[IO.File]::WriteAllBytes("$PWD\\RETRIEVAL.md", [Convert]::FromBase64String(${ps(docB64)}))`,
  ];
  for (const it of items) {
    const dir = `${folder(it.server)}\\${folder(it.item)}`;
    L.push(`Write-Host ${ps(`== ${it.server} · ${it.item}`)}`, `New-Item -ItemType Directory -Force ${ps(dir)} | Out-Null`);
    L.push(...it.env.map(([k, v]) => `$env:${k} = ${ps(v)}`));
    for (const f of it.files) {
      if (f.sha256) {
        const file = `${dir}\\${f.name.replace(/\//g, "__")}`;
        L.push(`if (-not ((Test-Path ${ps(file)}) -and (Get-FileHash ${ps(file)} -Algorithm SHA256).Hash.ToLower() -eq ${ps(f.sha256)})) { .\\restic.exe restore --no-lock --no-cache ${f.snapshot} --target ${ps(dir)} }`);
        L.push(`if ((Get-FileHash ${ps(file)} -Algorithm SHA256).Hash.ToLower() -ne ${ps(f.sha256)}) { throw ${ps(`${file} doesn't match its SHA-256`)} }`);
      } else {
        L.push(`.\\restic.exe restore --no-lock --no-cache ${f.snapshot} --target ${ps(dir)} --overwrite if-changed --verify`);
      }
    }
  }
  L.push(`Write-Host "Done: everything is in $PWD (read RETRIEVAL.md first)."`);
  return L.join("\n");
}
