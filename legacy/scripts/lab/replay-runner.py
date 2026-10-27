#!/usr/bin/env python3
"""Interactive-once, background BOTSv3 replay launcher (local lab only).

Credentials are sent to the child through an inherited anonymous pipe rather
than process arguments, environment variables, tmux input, or disk storage.
The unmodified ~/splunk-lab/simulator/full_replay.py runs in the child process.
"""

import argparse
import builtins
import getpass
import json
import os
from pathlib import Path
import runpy
import subprocess
import sys
import time


def launch(lab: Path, pid_file: Path, log_file: Path) -> int:
    if not sys.stdin.isatty():
        print("Replay needs an interactive terminal for Splunk login.", file=sys.stderr)
        return 1

    print("\nSplunk lab login (not saved):")
    username = input("  Username [admin]: ").strip() or "admin"
    password = getpass.getpass("  Password: ")
    if not password:
        print("Empty password; replay was not started.", file=sys.stderr)
        return 1

    pid_file.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    os.chmod(pid_file.parent, 0o700)
    log_file.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    read_fd, write_fd = os.pipe()
    try:
        with log_file.open("ab") as log:
            proc = subprocess.Popen(
                [sys.executable, str(Path(__file__).resolve()), "child",
                 "--fd", str(read_fd), "--lab", str(lab)],
                cwd=str(lab),
                stdin=subprocess.DEVNULL,
                stdout=log,
                stderr=subprocess.STDOUT,
                close_fds=True,
                pass_fds=(read_fd,),
                start_new_session=True,
            )
        os.close(read_fd)
        read_fd = -1
        with os.fdopen(write_fd, "w") as out:
            write_fd = -1
            json.dump({"username": username, "password": password}, out)
    finally:
        if read_fd >= 0:
            os.close(read_fd)
        if write_fd >= 0:
            os.close(write_fd)

    pid_file.write_text(f"{proc.pid}\n")
    os.chmod(pid_file, 0o600)
    # Exit fast if startup fails immediately (e.g. permission or import issue).
    time.sleep(1)
    if proc.poll() is not None:
        print(f"Replay exited during startup (code {proc.returncode}). See {log_file}.",
              file=sys.stderr)
        return 1
    print(f"Replay running in background (PID {proc.pid}).")
    return 0


def child(fd: int, lab: Path) -> int:
    with os.fdopen(fd, "r") as stream:
        credentials = json.load(stream)
    original_input = builtins.input
    original_getpass = getpass.getpass
    # The legacy script prompts once at module startup. Provide the credentials
    # in-process without modifying that external lab script or storing secrets.
    builtins.input = lambda prompt="": credentials["username"]
    getpass.getpass = lambda prompt="": credentials["password"]
    sys.path.insert(0, str(lab))
    sys.argv = [str(lab / "full_replay.py"), "--limit", "0", "--batch", "20", "--delay", "2"]
    try:
        runpy.run_path(str(lab / "full_replay.py"), run_name="__main__")
        return 0
    finally:
        builtins.input = original_input
        getpass.getpass = original_getpass


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("mode", choices=("launch", "child"))
    parser.add_argument("--lab", type=Path, required=True)
    parser.add_argument("--pid-file", type=Path)
    parser.add_argument("--log-file", type=Path)
    parser.add_argument("--fd", type=int)
    args = parser.parse_args()
    if args.mode == "launch":
        if not args.pid_file or not args.log_file:
            parser.error("launch requires --pid-file and --log-file")
        return launch(args.lab, args.pid_file, args.log_file)
    if args.fd is None:
        parser.error("child requires --fd")
    return child(args.fd, args.lab)


if __name__ == "__main__":
    os.umask(0o077)
    sys.exit(main())