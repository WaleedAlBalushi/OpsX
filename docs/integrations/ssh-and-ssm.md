# Reaching servers: SSH and SSM

How OpsX runs something on a server without ever having a shell there.

## 1. One program per purpose

<!-- diagram: integrations/agent-communication -->
```mermaid
%% Purpose: the five programs OpsX may have on a server, and that none of them can do another's job.
flowchart LR
  subgraph ch["One channel each"]
    c1["OpsX-Commands<br/>user opsx-diag"]
    c2["OpsX-SplunkControl<br/>user opsx-splunkctl"]
    c3["OpsX-SplunkConfig<br/>user opsx-splunkconf"]
    c4["OpsX-FileRead<br/>user opsx-fsread"]
    c5["OpsX-RecoveryExport<br/>user opsx-recover"]
  end
  p1["opsx-diag: a fixed list of read-only<br/>commands, each also an approved rule"]
  p2["opsx-splunkctl: status, logs,<br/>start, stop, restart"]
  p3["opsx-splunkconf: list, read, find,<br/>btool; secrets hidden"]
  p4["opsx-fsread: list, read, find;<br/>unprivileged, secrets hidden"]
  p5["opsx-recover: discover, back up to S3;<br/>accepts only plans OpsX signed"]
  c1 --> p1
  c2 --> p2
  c3 --> p3
  c4 --> p4
  c5 --> p5
```

<sub>Source: [agent-communication.mmd](../diagrams/integrations/agent-communication.mmd) · [SVG](../diagrams/integrations/agent-communication.svg)</sub>
<!-- /diagram -->

| Purpose | Program | Runs as | Reads or does | Installed from |
|---|---|---|---|---|
| Diagnostic commands | `opsx-diag` | `opsx-diag`, never root | one command of a fixed read-only list, if a rule is approved | [deploy/diagnostics](../../deploy/diagnostics/README.md) |
| Splunk service control | `opsx-splunkctl` | root, fixed words | status, logs, start, stop, restart | [deploy/splunk-control](../../deploy/splunk-control/README.md) |
| Splunk configuration | `opsx-splunkconf` | the Splunk user | list, read, find, btool | [deploy/splunk-config](../../deploy/splunk-config/README.md) |
| Server files | `opsx-fsread` | `opsx-fsread`, never root | list, read, find | [deploy/server-files](../../deploy/server-files/README.md) |
| Recovery | `opsx-recover` | root, only signed plans | discover, back up | [deploy/recovery](../../deploy/recovery/README.md) |

A credential for one can't start another: each has its own SSH key with a forced command, or its own SSM document.

## 2. The two channels

<!-- diagram: integrations/ssh-ssm-execution -->
```mermaid
%% Purpose: the same request over two channels, ending at the same fixed program.
flowchart TB
  req["Request: one verb, one argument<br/>base64url JSON"]
  rule{"Channel of this server<br/>for this purpose"}
  subgraph ssh["SSH"]
    k["Private key of this purpose<br/>host key pinned"]
    fc["authorized_keys: command=…<br/>no pty, no forwarding"]
  end
  subgraph ssmb["AWS SSM"]
    sc["SendCommand on document OpsX-*<br/>allowedPattern checks the argument"]
    ag["SSM agent, root<br/>starts the fixed program"]
  end
  prog["Fixed program on the server<br/>drops to its own user"]
  ans["Answer: one line<br/>marker + base64(zlib(JSON))"]
  err["Exit 2 refused · 3 not set up · 4 failed"]
  req --> rule
  rule --> k --> fc --> prog
  rule --> sc --> ag --> prog
  prog --> ans
  prog --> err
```

<sub>Source: [ssh-ssm-execution.mmd](../diagrams/integrations/ssh-ssm-execution.mmd) · [SVG](../diagrams/integrations/ssh-ssm-execution.svg)</sub>
<!-- /diagram -->

| | SSH | SSM |
|---|---|---|
| For | Servers anywhere | EC2 instances and hybrid nodes |
| Open port | 22, from the OpsX server only | None |
| Sign-in | A key per purpose, sealed | IAM role |
| Identity of the server | Host key pinned by an admin | Instance id |
| What limits it | `command="…"` in `authorized_keys`, no pty, no forwarding | Document content and `allowedPattern` |
| Output limit | 24,000 characters per answer in both, compressed and read in windows |  |

OpsX never uses `AWS-RunShellScript`. The Connection Doctor reads the document and checks that it starts the right program and that its pattern refuses everything else.

## 3. What travels

One verb and one base64url JSON argument go out; one line comes back: a marker (`OPSXCONF1`, `OPSXFS1`, `OPSXRC1`) and compressed JSON. Exit codes: 2 refused, 3 not set up, 4 failed. Backup data never uses this channel.

## 4. Allowed commands

A workflow can run a command only if **every** condition holds, in this order ([run.ts](../../server/src/execution/run.ts)): remote commands are on; the target is a registered server; a connection reaches it and its last check passed; the command matches an approved pattern; nothing else runs there now.

OpsX splits the line into arguments itself. Characters with a meaning for a shell (`; & | $ < > ( ) * ?`, quotes, backslash, newline) are refused, not escaped. A pattern is written with placeholders, such as `journalctl -u <word> -n <number>`. The author of a pattern can't approve it.

The server decides again: `opsx-diag` runs only programs from its own list, each with reading options only, whatever OpsX asks for. `ps` never shows command lines, `tail` reads only under `/var/log`, and values that look like a secret are hidden before the answer leaves the server. Set up by *Add connection*: [guide](../operations/remote-commands.md).

## 5. Server discovery

<!-- diagram: integrations/server-discovery -->
```mermaid
%% Purpose: what the recovery agent finds on a server, and how unknown things are shown.
flowchart LR
  ag["opsx-recover discover<br/>lists and measures, changes nothing"]
  subgraph f["Found"]
    sys["System, disks, users, packages"]
    app["Applications: Splunk, PostgreSQL,<br/>MySQL, Wazuh, nginx, Redis…"]
    ct["Docker projects, containers, volumes"]
    dirs["Folders and services"]
  end
  sig["Signatures: built-in<br/>and added by an admin"]
  page["Inventory in pages,<br/>SHA-256 checked"]
  tree["Environment tree:<br/>customer → server → item"]
  unk["Not recognised: listed,<br/>with what is missing"]
  ag --> f --> sig --> page --> tree
  sig -.-> unk --> tree
```

<sub>Source: [server-discovery.mmd](../diagrams/integrations/server-discovery.mmd) · [SVG](../diagrams/integrations/server-discovery.svg)</sub>
<!-- /diagram -->

## 6. Problems

| Message | Meaning |
|---|---|
| No trusted host key | Run *Check access* and compare the fingerprint before trusting it |
| The server isn't managed by SSM | The SSM agent isn't running, or the instance has no role |
| Refused | The program on the server said no: path, verb or scope |
| Not set up | The program isn't installed: run the connection command again |
