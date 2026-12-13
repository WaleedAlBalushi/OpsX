import { constants, createPublicKey, generateKeyPairSync, privateDecrypt } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { utils } from "ssh2";
import { verified } from "./aws-kit";

// A session's keys, and reading what the connection script leaves for OpsX (ADR-0018, ADR-0021). Splunk's admin password
// never reaches OpsX: deploy/splunk-control/splunklink.py uses it on the Splunk server and keeps the read-only user's
// token there, encrypted for this session's key only. Pure.

export const LINK_MARK = "OPSXLINK1.";
export const HOST_MARK = "OPSXHOST1.";

/** Both private keys of a session, kept sealed as one secret. */
export interface SessionKeys {
  pem: string;
  ssh: string;
}
/** Whether the SSH library can read this private key back and use it. */
export function sshKeyOk(privateKey: string): boolean {
  const k = utils.parseKey(privateKey);
  if (k instanceof Error || Array.isArray(k)) return false;
  const probe = Buffer.from("opsx");
  const sig = k.sign(probe);
  return Buffer.isBuffer(sig) && k.verify(probe, sig) === true;
}
/**
 * ssh2 1.17.0 drops leading zero bytes of the ed25519 public key when it writes the key, so about 1 in 256 can't be read
 * back ("Malformed OpenSSH private key"). Only a key that was read back and signed with is used.
 */
export function newSshKey(make: () => string = () => utils.generateKeyPairSync("ed25519").private): string {
  for (let n = 0; n < 50; n++) {
    const key = make();
    if (sshKeyOk(key)) return key;
  }
  throw new Error("OpsX couldn't make a usable SSH key. Try again.");
}
export function newSessionKeys(): SessionKeys {
  const k = generateKeyPairSync("rsa", { modulusLength: 3072, publicKeyEncoding: { type: "spki", format: "pem" }, privateKeyEncoding: { type: "pkcs8", format: "pem" } });
  return { pem: k.privateKey, ssh: newSshKey() };
}
export const publicOf = (privatePem: string): string => createPublicKey(privatePem).export({ type: "spki", format: "pem" }).toString();
export function sshPublicOf(privateKey: string): string {
  const k = utils.parseKey(privateKey);
  if (k instanceof Error || Array.isArray(k)) throw new Error("The session's SSH key can't be read.");
  return `${k.type} ${k.getPublicSSH().toString("base64")} opsx`;
}

export interface SplunkLink {
  port: number;
  username: string;
  token: string;
  /** SHA-256 of the certificate the server reads from its own port, "AA:BB:…". */
  fingerprint: string;
  version: string;
  serverName: string;
}

/** The command for the Splunk sign-in, on a server that has OpsX's Splunk tools. */
export const linkCommand = (publicPem: string, session: string): string => `sudo python3 -I /usr/local/lib/opsx/splunklink.py ${session} ${Buffer.from(publicPem).toString("base64")}`;

/** Reads the encrypted answer. Throws a plain reason for anything that isn't this session's. */
export function readLink(line: string, privatePem: string, session: string): SplunkLink {
  const t = line.replace(/\s+/g, "");
  if (!t.startsWith(LINK_MARK) || t.length > 20_000) throw new Error("That isn't an OpsX Splunk link (it starts with OPSXLINK1.).");
  let v: Record<string, unknown>;
  try {
    const body = Buffer.concat(t.slice(LINK_MARK.length).split(".").map((p) => privateDecrypt({ key: privatePem, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, Buffer.from(p, "base64url"))));
    v = JSON.parse(body.toString("utf8")) as Record<string, unknown>;
  } catch {
    throw new Error("This Splunk link is for another connection, or part of it is missing.");
  }
  if (v.n !== session) throw new Error("This Splunk link belongs to another connection.");
  const s = (k: string, re: RegExp) => {
    if (typeof v[k] !== "string" || !re.test(v[k] as string)) throw new Error(`The answer has no valid ${k}.`);
    return v[k] as string;
  };
  if (!Number.isInteger(v.port) || (v.port as number) < 1 || (v.port as number) > 65535) throw new Error("The answer has no valid port.");
  return {
    port: v.port as number,
    username: s("username", /^[\w.-]{1,100}$/),
    token: s("token", /^[\x21-\x7e]{20,4000}$/),
    fingerprint: s("fingerprint", /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/),
    version: s("version", /^[\w.-]{1,40}$/),
    serverName: s("serverName", /^.{1,200}$/),
  };
}

// ---- The one line a person pastes back, where OpsX can't look by itself ---------------------------------------------------

export interface HostAnswer {
  kind: "server";
  name: string;
  os: string;
  ips: string[];
  port: number;
  /** The server's own SSH host key fingerprints, read on the server: OpsX trusts only these. */
  keys: string[];
  ec2: { instance: string; region: string; account: string } | null;
  splunk: string | null;
  hasSplunk: boolean;
  /** Service control was allowed in the script and its SSH user is set up. */
  control: boolean;
  /** Read-only diagnostic commands were allowed, and their SSH user is set up. */
  commands: boolean;
  environment: "production" | "staging" | "test" | "lab";
  /** A run on a server OpsX connected before (update and repair). */
  update: boolean;
  /** That run left OpsX's SSH key on the server as it was: OpsX keeps using its key. */
  sshKept: boolean;
}
export type Answer = HostAnswer | { kind: "aws"; account: string; region: string };

const REGION = /^[a-z]{2}(-[a-z]+)+-\d$/;
export function readAnswer(line: string, session: string, tokens: string[]): Answer {
  const t = line.replace(/\s+/g, "");
  if (!t.startsWith(HOST_MARK) || t.length > 30_000) throw new Error("That isn't the line the script prints at the end (it starts with OPSXHOST1.).");
  const [body = "", mac = ""] = t.slice(HOST_MARK.length).split(".");
  if (!mac) throw new Error("Part of the line is missing. Copy the whole line.");
  if (verified(body, mac, tokens) === null) throw new Error("This line isn't from a command copied here in the last hour, or it was changed. Copy the command again and run it.");
  let v: Record<string, any>;
  try {
    v = JSON.parse(gunzipSync(Buffer.from(body, "base64url"), { maxOutputLength: 200_000 }).toString("utf8")) as Record<string, any>;
  } catch {
    throw new Error("Part of the line is missing. Copy the whole line.");
  }
  if (v?.s !== session) throw new Error("This line belongs to another connection. Use the command this page shows.");
  if (v.kind === "aws" && /^\d{12}$/.test(v.account) && REGION.test(v.region)) return { kind: "aws", account: v.account, region: v.region };
  const list = (x: unknown, re: RegExp, n: number): string[] => (Array.isArray(x) ? x.filter((y): y is string => typeof y === "string" && re.test(y)).slice(0, n) : []);
  const ips = list(v.ips, /^[0-9a-fA-F.:]{2,45}$/, 6);
  if (v.kind !== "server" || typeof v.name !== "string" || !/^[\w.-]{1,100}$/.test(v.name) || !ips.length) throw new Error("The line has no valid server in it.");
  const e = v.ec2;
  return {
    kind: "server", name: v.name, os: String(v.os ?? "Linux").slice(0, 80), ips, port: Number.isInteger(v.port) && v.port > 0 && v.port < 65536 ? v.port : 22,
    keys: list(v.keys, /^SHA256:[A-Za-z0-9+/]{43}$/, 8),
    ec2: e && /^i-[0-9a-f]{8,17}$/.test(e.instance) && REGION.test(e.region) && /^\d{12}$/.test(e.account) ? { instance: e.instance, region: e.region, account: e.account } : null,
    splunk: typeof v.splunk === "string" && v.splunk.startsWith(LINK_MARK) ? v.splunk : null, hasSplunk: v.hasSplunk === true, control: v.control === true, commands: v.commands === true,
    environment: (["production", "staging", "test", "lab"] as const).find((x) => x === v.env) ?? "production",
    update: v.update === true, sshKept: v.sshKept === true,
  };
}
