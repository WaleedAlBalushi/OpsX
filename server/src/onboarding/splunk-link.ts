import { constants, createPublicKey, generateKeyPairSync, privateDecrypt } from "node:crypto";

// Connecting a Splunk Enterprise without sending its admin password to OpsX (ADR-0018). The person runs this on the
// Splunk server. It asks for the Splunk admin sign-in there, uses it once against localhost, creates OpsX's read-only
// role, user and token, reads the certificate Splunk really presents, and prints ONE line encrypted for this
// enrollment only. Pure: the command, and reading the line back.

export const LINK_MARK = "OPSXLINK1.";

export function newLinkKey(): { privatePem: string; publicPem: string } {
  const k = generateKeyPairSync("rsa", { modulusLength: 3072, publicKeyEncoding: { type: "spki", format: "pem" }, privateKeyEncoding: { type: "pkcs8", format: "pem" } });
  return { privatePem: k.privateKey, publicPem: k.publicKey };
}
export const publicOf = (privatePem: string): string => createPublicKey(privatePem).export({ type: "spki", format: "pem" }).toString();

export interface SplunkLink {
  port: number;
  username: string;
  token: string;
  /** SHA-256 of the certificate the server reads from its own port, "AA:BB:…". */
  fingerprint: string;
  version: string;
  serverName: string;
}

const SCRIPT = `import getpass, hashlib, json, secrets, ssl, socket, subprocess, sys, urllib.error, urllib.parse, urllib.request, base64
PORT = int(sys.argv[1]); NONCE = sys.argv[2]; PUB = sys.argv[3]
tty = open("/dev/tty")  # answers come from the terminal, also when the script itself is piped in
def ask(q):
    print(q, end="", file=sys.stderr, flush=True)
    return tty.readline().strip()
ctx = ssl._create_unverified_context()  # localhost only: this reads the certificate OpsX will pin
try:
    with socket.create_connection(("127.0.0.1", PORT), 8) as s, ctx.wrap_socket(s) as t:
        fp = hashlib.sha256(t.getpeercert(True)).hexdigest().upper()
except OSError as e:
    sys.exit("Splunk's management port %d doesn't answer on this server: %s" % (PORT, e))
fp = ":".join(fp[i:i + 2] for i in range(0, 64, 2))
user = ask("Splunk admin username: "); pw = getpass.getpass("Splunk admin password (used here only, not sent to OpsX): ")
auth = "Basic " + base64.b64encode((user + ":" + pw).encode()).decode()
def call(method, path, data=None, ok404=False):
    req = urllib.request.Request("https://127.0.0.1:%d%s%soutput_mode=json" % (PORT, path, "&" if "?" in path else "?"), method=method,
                                 data=urllib.parse.urlencode(data, True).encode() if data is not None else None, headers={"Authorization": auth})
    try:
        with urllib.request.urlopen(req, timeout=30, context=ctx) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        if ok404 and e.code == 404:
            return None
        if e.code == 401:
            sys.exit("Splunk refused that sign-in. Nothing was changed.")
        sys.exit("Splunk answered %d to %s %s: %s" % (e.code, method, path, e.read(400).decode("utf-8", "replace")))
info = call("GET", "/services/server/info")["entry"][0]["content"]
print("Splunk %s on %s" % (info.get("version"), info.get("serverName")), file=sys.stderr)
print("This creates the role opsx_reader (search and health only, all indexes), the user opsx_reader and a 90-day token.", file=sys.stderr)
if ask("Continue? [y/N] ").lower() != "y":
    sys.exit("Nothing was changed.")
role = {"imported_roles": ["user"], "capabilities": ["list_health"], "srchIndexesAllowed": ["*", "_internal", "_introspection"]}
if call("GET", "/services/authorization/roles/opsx_reader", ok404=True) is None:
    call("POST", "/services/authorization/roles", dict(role, name="opsx_reader"))
else:
    call("POST", "/services/authorization/roles/opsx_reader", role)
if call("GET", "/services/authentication/users/opsx_reader", ok404=True) is None:
    call("POST", "/services/authentication/users", {"name": "opsx_reader", "password": secrets.token_urlsafe(24) + "aA1!", "roles": ["opsx_reader"], "force-change-pass": "0"})
state = call("GET", "/services/admin/token-auth/tokens_auth", ok404=True)
if state and str(state["entry"][0]["content"].get("disabled")).lower() in ("1", "true"):
    if ask("Token sign-in is off in this Splunk. Switch it on (for the whole Splunk)? [y/N] ").lower() != "y":
        sys.exit("OpsX needs a token. The role and user were created; run this again when you're ready.")
    call("POST", "/services/admin/token-auth/tokens_auth", {"disabled": "false"})
tok = call("POST", "/services/authorization/tokens", {"name": "opsx_reader", "audience": "OpsX", "expires_on": "+90d"})["entry"][0]["content"]["token"]
body = json.dumps({"n": NONCE, "port": PORT, "username": "opsx_reader", "token": tok, "fingerprint": fp, "version": str(info.get("version")), "serverName": str(info.get("serverName"))}).encode()
parts = []
for i in range(0, len(body), 300):
    r = subprocess.run(["openssl", "pkeyutl", "-encrypt", "-pubin", "-inkey", PUB, "-pkeyopt", "rsa_padding_mode:oaep", "-pkeyopt", "rsa_oaep_md:sha256"], input=body[i:i + 300], stdout=subprocess.PIPE, check=True)
    parts.append(base64.urlsafe_b64encode(r.stdout).decode().rstrip("="))
print("\\nDone. Paste this one line into OpsX (only this OpsX enrollment can read it):\\n", file=sys.stderr)
print("${LINK_MARK}" + ".".join(parts))
`;

/** The command to paste on the Splunk server. Plain text, so it can be read first. */
export function linkCommand(publicPem: string, nonce: string, port = 8089): string {
  if (!/^[0-9a-f-]{36}$/.test(nonce) || !Number.isInteger(port)) throw new Error("Bad enrollment id or port.");
  return [
    "D=$(mktemp -d) && chmod 700 \"$D\"",
    "cat > \"$D/key.pem\" <<'OPSX_KEY_EOF'", publicPem.trim(), "OPSX_KEY_EOF",
    "cat > \"$D/link.py\" <<'OPSX_LINK_EOF'", SCRIPT.trimEnd(), "OPSX_LINK_EOF",
    `python3 -I "$D/link.py" ${port} ${nonce} "$D/key.pem"; rm -rf "$D"`,
    "",
  ].join("\n");
}

/** Reads the pasted line. Throws a plain reason for anything that isn't this enrollment's answer. */
export function readLink(line: string, privatePem: string, nonce: string): SplunkLink {
  const t = line.replace(/\s+/g, "");
  if (!t.startsWith(LINK_MARK) || t.length > 20_000) throw new Error("That isn't the line the command prints (it starts with OPSXLINK1.).");
  let v: Record<string, unknown>;
  try {
    const body = Buffer.concat(t.slice(LINK_MARK.length).split(".").map((p) => privateDecrypt({ key: privatePem, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, Buffer.from(p, "base64url"))));
    v = JSON.parse(body.toString("utf8")) as Record<string, unknown>;
  } catch {
    throw new Error("This line is for another enrollment, or part of it is missing. Copy the whole line, or run the command again.");
  }
  if (v.n !== nonce) throw new Error("This line belongs to another enrollment.");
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
