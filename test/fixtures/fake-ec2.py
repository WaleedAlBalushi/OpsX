"""A stand-in for AWS (EC2 and STS) for deploy/test-ec2-operations.sh. Test only: no AWS account is used.

It behaves where it matters: instances pass through pending and stopping, only a session of the change role may write,
the role needs its external ID, and every write is noted in /calls.log as "<action> <role> <session>".
"""
import datetime
import http.server
import pathlib
import secrets
import threading
import time
import urllib.parse

ACCOUNT = "111122223333"
STEP = 6  # seconds an instance takes to start or stop
SELF = "i-0f9e0000000005"
now = time.time
inst = {i: {"state": s, "at": 0.0} for i, s in [("i-0a51000000a5e7", "running"), ("i-0c3d000000ced0", "running"), (SELF, "running"), ("i-0b77000000f0d2", "stopped")]}
sessions: dict[str, tuple[str, str]] = {}
lock = threading.Lock()
CODE = {"pending": 0, "running": 16, "stopping": 64, "stopped": 80}


def state(i: str) -> str:
    x = inst[i]
    if x["state"] in ("pending", "stopping") and now() - x["at"] > STEP:
        x["state"] = "running" if x["state"] == "pending" else "stopped"
    return x["state"]


def change(i: str, to: str) -> str:
    before = state(i)
    inst[i] = {"state": to, "at": now()}
    return f"<item><instanceId>{i}</instanceId><currentState><code>{CODE[to]}</code><name>{to}</name></currentState><previousState><code>{CODE[before]}</code><name>{before}</name></previousState></item>"


class H(http.server.BaseHTTPRequestHandler):
    def out(self, body: str, code: int = 200) -> None:
        b = body.encode()
        self.send_response(code)
        self.send_header("Content-Type", "text/xml")
        self.send_header("Content-Length", str(len(b)))
        self.end_headers()
        self.wfile.write(b)

    def refuse(self, code: str, text: str) -> None:
        self.out(f"<Response><Errors><Error><Code>{code}</Code><Message>{text}</Message></Error></Errors><RequestID>1</RequestID></Response>", 403)

    def do_GET(self) -> None:  # /set?id=…&state=…: someone else changed it, outside OpsX
        q = dict(urllib.parse.parse_qsl(urllib.parse.urlparse(self.path).query))
        with lock:
            inst[q["id"]] = {"state": q["state"], "at": now()}
        self.out("ok")

    def do_POST(self) -> None:
        raw = self.rfile.read(int(self.headers.get("Content-Length") or 0)).decode()
        q = dict(urllib.parse.parse_qsl(raw))
        key = self.headers.get("Authorization", "").partition("Credential=")[2].split("/")[0]
        role, session = sessions.get(key, ("", ""))
        act = q.get("Action", "")
        ids = [v for k, v in sorted(q.items()) if k.startswith("InstanceId.")]
        sts = 'xmlns="https://sts.amazonaws.com/doc/2011-06-15/"'
        ec2 = 'xmlns="http://ec2.amazonaws.com/doc/2016-11-15/"'
        with lock:
            if act == "GetCallerIdentity":
                who = f"{role}/{session}" if role else f"OpsXReadOnly/{SELF}"
                return self.out(f"<GetCallerIdentityResponse {sts}><GetCallerIdentityResult><Arn>arn:aws:sts::{ACCOUNT}:assumed-role/{who}</Arn><UserId>AROATEST:x</UserId><Account>{ACCOUNT}</Account></GetCallerIdentityResult><ResponseMetadata><RequestId>1</RequestId></ResponseMetadata></GetCallerIdentityResponse>")
            if act == "AssumeRole":
                want = pathlib.Path("/external-id")
                if not want.exists() or q.get("ExternalId") != want.read_text().strip() or "-Modify-" in q["RoleArn"]:  # only the routine role was made
                    return self.out("<ErrorResponse><Error><Type>Sender</Type><Code>AccessDenied</Code><Message>not authorized to perform: sts:AssumeRole</Message></Error></ErrorResponse>", 403)
                k = f"ASIATEST{len(sessions)}"
                sessions[k] = (q["RoleArn"].split("/")[-1], q["RoleSessionName"])
                end = (datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(hours=1)).strftime("%Y-%m-%dT%H:%M:%SZ")
                return self.out(f"<AssumeRoleResponse {sts}><AssumeRoleResult><Credentials><AccessKeyId>{k}</AccessKeyId><SecretAccessKey>{secrets.token_hex(8)}</SecretAccessKey><SessionToken>{secrets.token_hex(8)}</SessionToken><Expiration>{end}</Expiration></Credentials></AssumeRoleResult><ResponseMetadata><RequestId>1</RequestId></ResponseMetadata></AssumeRoleResponse>")
            if act == "DescribeInstances":
                items = "".join(f"<item><instanceId>{i}</instanceId><instanceState><code>{CODE.get(state(i), 48)}</code><name>{state(i)}</name></instanceState><instanceType>t3.large</instanceType><placement><availabilityZone>eu-north-1a</availabilityZone></placement><tagSet/></item>" for i in ids if i in inst)
                return self.out(f"<DescribeInstancesResponse {ec2}><requestId>1</requestId><reservationSet><item><reservationId>r-1</reservationId><instancesSet>{items}</instancesSet></item></reservationSet></DescribeInstancesResponse>")
            if act == "DescribeInstanceStatus":
                items = "".join(f"<item><instanceId>{i}</instanceId><systemStatus><status>ok</status></systemStatus><instanceStatus><status>ok</status></instanceStatus></item>" for i in ids if i in inst and state(i) == "running")
                return self.out(f"<DescribeInstanceStatusResponse {ec2}><requestId>1</requestId><instanceStatusSet>{items}</instanceStatusSet></DescribeInstanceStatusResponse>")
            if q.get("DryRun") == "true" and act in ("StartInstances", "StopInstances", "RebootInstances", "CreateTags", "CreateSnapshot"):
                return self.refuse("DryRunOperation" if role.startswith("OpsX-Operator") else "UnauthorizedOperation", "Request would have succeeded, but DryRun flag is set.")
            if act in ("StartInstances", "StopInstances", "RebootInstances"):
                if not role.startswith("OpsX-Operator"):
                    return self.refuse("UnauthorizedOperation", "You are not authorized to perform this operation.")
                with open("/calls.log", "a") as f:
                    f.write(f"{act} {role} {session}\n")
                if act == "RebootInstances":
                    return self.out(f"<RebootInstancesResponse {ec2}><requestId>1</requestId><return>true</return></RebootInstancesResponse>")
                items = "".join(change(i, "pending" if act == "StartInstances" else "stopping") for i in ids)
                return self.out(f"<{act}Response {ec2}><requestId>1</requestId><instancesSet>{items}</instancesSet></{act}Response>")
        self.refuse("UnauthorizedOperation", f"The stand-in doesn't know {act or self.path}.")

    def log_message(self, *a: object) -> None:
        pass


http.server.ThreadingHTTPServer(("0.0.0.0", 8000), H).serve_forever()
