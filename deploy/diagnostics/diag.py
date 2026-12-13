#!/usr/bin/env python3
"""OpsX diagnostic commands (ADR-0027). Install as /usr/local/lib/opsx/diag.py (root, 0644); started only by opsx-diag.

Runs one read-only command from the list below, without a shell, as the unprivileged user opsx-diag. The list is on the
server on purpose: OpsX's own approved rules decide first, and this decides again, so a wrong rule (or a wrong OpsX) still
can't change anything here. Started by root (SSM) it drops to opsx-diag before anything else and checks it can't go back.
Exit: the command's own code; 2 refused, 3 not set up, 124 took too long.
"""
import os
import pwd
import re
import subprocess
import sys

VERSION = "1.0"
TIMEOUT = 100
LIMIT = 1_000_000  # characters sent back
DIRS = ("/usr/bin", "/bin", "/usr/sbin", "/sbin")

WORD = re.compile(r"^[A-Za-z0-9_.@:=,+-]{1,128}$")
UNIT = re.compile(r"^[A-Za-z0-9_.@:-]{1,128}$")
PATH = re.compile(r"^/[A-Za-z0-9_./@:+-]{0,255}$")
NUM = re.compile(r"^\d{1,4}$")
# Never the command line of a process: people put passwords there.
PS_FIELD = re.compile(r"^(pid|ppid|user|uid|group|stat|state|pcpu|pmem|rss|vsz|etime|lstart|start|time|comm|nlwp|ni|pri|tty|psr|%cpu|%mem)$")
LOGS = "/var/log/"


class Refused(Exception):
    pass


def flags(*allowed):
    """Only these exact options, in any number and order."""
    def check(args):
        for a in args:
            if a not in allowed:
                raise Refused("%s isn't allowed here" % a)
    return check


def letters(allowed, paths=False):
    """Single-letter options out of `allowed`, also grouped (-lh), and absolute paths when `paths`."""
    def check(args):
        for a in args:
            if a.startswith("-") and a[1:] and set(a[1:]) <= set(allowed):
                continue
            if paths and PATH.match(a) and ".." not in a.split("/"):
                continue
            raise Refused("%s isn't allowed here" % a)
    return check


def ps(args):
    it = iter(args)
    for a in it:
        if a in ("-e", "-A", "--no-headers"):
            continue
        if a in ("-o", "-eo"):
            fields = next(it, "")
            if not fields or not all(PS_FIELD.match(f) for f in fields.split(",")):
                raise Refused("ps shows only these fields: pid, ppid, user, stat, pcpu, pmem, rss, etime, comm and the like")
            continue
        if re.match(r"^--sort=-?[a-z%]{1,12}$", a):
            continue
        raise Refused("use ps -eo <fields>; full command lines aren't shown, they may hold passwords")
    if not any(a in ("-o", "-eo") for a in args):
        raise Refused("use ps -eo <fields>")


def systemctl(args):
    verbs = ("status", "is-active", "is-enabled", "is-failed", "list-units", "list-timers", "list-unit-files", "list-sockets", "list-dependencies")
    rest = [a for a in args if a not in ("--no-pager", "--failed", "--all", "-l", "--plain", "--no-legend") and not re.match(r"^--(type|state)=[a-z,-]{1,60}$", a) and not re.match(r"^--lines=\d{1,4}$", a)]
    if not rest and "--failed" in args:
        return
    if not rest or rest[0] not in verbs or not all(UNIT.match(u) and not u.startswith("-") for u in rest[1:]):
        raise Refused("systemctl only with %s" % ", ".join(verbs))


def journalctl(args):
    it = iter(args)
    for a in it:
        if a in ("--no-pager", "-b", "-k", "--disk-usage", "-r", "-x") or re.match(r"^--(since|until)=[A-Za-z0-9:_-]{1,32}$", a):
            continue
        v = next(it, "") if a in ("-u", "-n", "-p", "-t") else None
        if (a in ("-u", "-t") and UNIT.match(v or "") and not v.startswith("-")) or (a == "-n" and NUM.match(v or "")) or (a == "-p" and re.match(r"^[a-z0-7]{1,7}$", v or "")):
            continue
        raise Refused("journalctl only with -u, -n, -p, -t, -b, -k, -r, --since=, --until=, --no-pager")


def log_file(args):
    it = iter(args)
    files = 0
    for a in it:
        if a == "-n" and NUM.match(next(it, "")):
            continue
        if not PATH.match(a) or ".." in a.split("/") or not os.path.realpath(a).startswith(LOGS):
            raise Refused("only files under /var/log")
        files += 1
    if files != 1:
        raise Refused("exactly one file under /var/log")


def ip(args):
    rest = [a for a in args if a not in ("-br", "-brief", "-4", "-6", "-s")]
    if not rest or rest[0] not in ("addr", "address", "route", "link", "neigh", "rule") or rest[1:] not in ([], ["show"]):
        raise Refused("ip only shows addr, route, link, neigh or rule")


def numbers(args):
    if len(args) > 2 or not all(NUM.match(a) and int(a) <= 30 for a in args) or (len(args) == 2 and int(args[0]) * int(args[1]) > 60) or len(args) == 1:
        raise Refused("vmstat <seconds> <times>, at most a minute in all")


PROGRAMS = {
    "uname": letters("asrmnvpio"), "uptime": flags("-p", "-s"), "hostname": flags("-f", "-I", "-s"), "date": flags("-u", "-R", "-Is"),
    "id": flags(), "whoami": flags(), "nproc": flags("--all"), "lscpu": flags(), "who": flags("-b", "-r"),
    "df": letters("hikTPl", True), "free": letters("hmgkw"), "du": letters("shx", True), "ls": letters("lahtrS1d", True), "stat": letters("L", True),
    "lsblk": letters("fpab"), "findmnt": letters("lD"), "ps": ps, "ss": letters("tuanlsx46"), "ip": ip, "vmstat": numbers,
    "systemctl": systemctl, "journalctl": journalctl, "tail": log_file, "head": log_file,
}
SECRET = re.compile(r"(?i)((?:pass(?:word|wd|phrase)?|pwd|secret|token|api[_-]?key|access[_-]?key|credential|authorization)[\w-]*[\"']?\s*[=:]\s*[\"']?)(?:bearer\s+|basic\s+)?[^\s\"',;&]+")
KEY = re.compile(r"AKIA[0-9A-Z]{16}|ASIA[0-9A-Z]{16}|AGE-SECRET-KEY-1\w+|-----BEGIN [A-Z ]*PRIVATE KEY-----")


def hide(text):
    """Lines of a log may hold a secret: the value never leaves the server."""
    return KEY.sub("[hidden]", SECRET.sub(r"\1[hidden]", text))


def check(argv):
    if not argv:
        raise Refused("no command")
    name, args = argv[0], argv[1:]
    if name not in PROGRAMS:
        raise Refused("%s isn't one of the diagnostic commands this server allows: %s" % (name[:40], ", ".join(sorted(PROGRAMS))))
    if len(args) > 20 or not all(WORD.match(a) or PATH.match(a) for a in args):
        raise Refused("only plain words are accepted")
    PROGRAMS[name](args)
    path = next((d + "/" + name for d in DIRS if os.access(d + "/" + name, os.X_OK)), None)
    if not path:
        raise Refused("%s isn't installed on this server" % name)
    return [path] + args


def drop(user):
    p = pwd.getpwnam(user)
    if p.pw_uid == 0:
        raise Refused("%s must not be root" % user)
    os.initgroups(user, p.pw_gid)
    os.setgid(p.pw_gid)
    os.setuid(p.pw_uid)
    try:
        os.setuid(0)
    except OSError:
        return
    raise Refused("could not give up root")


def main():
    argv = sys.argv[1:]
    try:
        if os.environ.get("OPSX_DIAG_RUN_AS"):
            drop(os.environ["OPSX_DIAG_RUN_AS"])
        if os.getuid() == 0:
            raise Refused("never runs as root")
        cmd = check(argv)
    except Refused as e:
        sys.stderr.write("refused: %s\n" % e)
        return 2
    env = {"PATH": ":".join(DIRS), "LC_ALL": "C", "SYSTEMD_PAGER": "cat", "PAGER": "cat", "SYSTEMD_COLORS": "0", "HOME": "/"}
    try:
        r = subprocess.run(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=env, cwd="/", timeout=TIMEOUT)
    except subprocess.TimeoutExpired:
        sys.stderr.write("stopped: it took longer than %d seconds\n" % TIMEOUT)
        return 124
    for out, data in ((sys.stdout, r.stdout), (sys.stderr, r.stderr)):
        text = hide(data.decode("utf-8", "replace"))
        out.write(text[:LIMIT] + ("\n[cut after %d characters]\n" % LIMIT if len(text) > LIMIT else ""))
    return r.returncode if 0 <= r.returncode < 126 else 1


if __name__ == "__main__":
    sys.exit(main())
