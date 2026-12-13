# Add connection

One button, one command (ADR-0021). Admins start; engineers and SOC leads can follow at **Settings › Add connection**.

1. Click **Add connection** (top of every page). Pick the customer at the top first, if it belongs to one.
2. Click **Copy the command**. Paste it where the environment is, and press Enter:

| To connect | Run it in |
|---|---|
| **Anything in AWS**: the account, its servers and their Splunk | AWS **CloudShell** of that account, as an administrator. Once, not on each server |
| A Linux server elsewhere (and its Splunk) | A terminal on that server; it asks for sudo |

3. It shows what it found and everything it will change, and asks first. Watch the OpsX page: it follows by itself and opens
   the new workspace.

The command is short: it downloads OpsX's signed connection files from GitHub and checks them before anything runs. Start it
within an hour of copying: it holds a one-time code for this connection, so don't share it. Copy it again for a new hour. It
is safe to run again: it goes on where it was. **No internet there?** *Copy the offline command* carries the files itself,
in **two pastes** (each within CloudShell's limit): part 1 saves the larger part of the files, part 2 adds the rest and starts.

## What OpsX asks on its page

**Who it belongs to**, once per server: an existing customer, a new one, or shared. What is known is filled in. With Splunk on it, one
tick says whether engineers may *request* start, stop and restart of that Splunk. After **Confirm** it goes on by itself.

## What it asks in AWS

| Question | Advice |
|---|---|
| Which servers may OpsX use? | Numbers or `all`. OpsX installs read-only agents there. Enter = none |
| Environment | `lab`, `test`, `staging`; Enter = production (the strictest approvals) |
| Read costs too? | About $0.01 per Cost Explorer request, at most 20 a day |
| Read the Splunk service's status and logs, and start, stop or restart it? | Enter = yes. Each start, stop or restart still needs approval in OpsX |
| Run read-only diagnostic commands? | Enter = yes. A fixed list on the server; each command also needs an approved rule in OpsX. [Guide](remote-commands.md) |
| Manage EC2 here: start, stop, reboot, tags, snapshots? | Enter = no. A separate role; every action needs another person's approval. You can enable it later: *Cloud › Accounts › Enable management* |
| Change Splunk's configuration files later? | Only a permission in AWS; see "Splunk changes" |
| Where should OpsX keep application backups? | A bucket of this account, by number; Enter = none for now. Asked only while OpsX has no backup bucket. OpsX's roles and bucket policy go there, plus two lifecycle rules next to the bucket's own. A bucket policy OpsX didn't make is never replaced. See runbooks/recovery.md "Backup storage on S3" |
| Continue? | Before this, nothing is changed |
| Splunk admin sign-in, per Splunk server | Typed on that server through Session Manager; never sent to OpsX |
| Allow TCP 8089 from the OpsX server? | Only when needed, and only from OpsX's security group |

**Read everything first:** answer `n` to *Continue?*, then:

```bash
python3 ~/opsx-connect/connect.py --review
```

It writes the IAM template and every document to `./opsx-review` and changes nothing. The script and the agents are readable in
`~/opsx-connect`.

**Undo in AWS:** `python3 ~/opsx-connect/connect.py --remove` in CloudShell. Agents on servers stay; each has its own `--uninstall`.
The backup storage roles are removed only if you answer yes to that separate question. The bucket and its backups always
stay.

## When the page says "Needs you"

| It says | Do |
|---|---|
| Link Splunk with a read-only user | Run the short command it shows on that server; OpsX notices by itself |
| The server isn't in Systems Manager | Give it a few minutes, or restart the server |
| The Splunk port is blocked | AWS: run the command again in CloudShell and say yes to the port. Over SSH no port is needed: run the command again on the server, it renews the key's rights |
| This server belongs to another customer | Change the server's customer, or choose that customer at the top and start again |
| Can't reach this server over SSH | Allow the SSH port only from the OpsX server |
| The script stopped | Fix the reason and run the same command again |

**A line starting with `OPSXHOST1`:** outside AWS (or when OpsX runs in another AWS account) OpsX can't look by itself. Press
Ctrl+V on the page, or click *Paste the line*. Many terminals have it on the clipboard already.

## Run it again: update and repair

The same command updates and repairs what is connected; there is no second command. Click **Add connection**, copy the
command and run it where you ran it first (CloudShell, or the server's terminal). OpsX puts in the command what it knows: each
connected server's environment, whether service control is on, whether its Splunk connection works, and which SSH key OpsX
signs in with (fingerprints only, no names, addresses or secrets).

The script then:

1. recognises the server (by its EC2 instance or SSH host key) or the account (by OpsX's roles there);
2. compares what is installed with this OpsX version: every agent file, the backup agent's signing key and stores, OpsX's SSH
   key on the server, the Splunk sign-in; in AWS also the roles, OpsX's right to use them, the SSM documents, Systems
   Manager, each server's agents and Splunk's port;
3. lists what is **up to date** in one line and **only what needs changing**, each with the reason;
4. asks **once**: *Apply these changes?* (nothing to change: no question at all);
5. applies it, and checks again;
6. on a server, prints the line for OpsX; in AWS, OpsX reads the progress itself. Either way OpsX then checks the whole
   connection again (every step), keeping the customer, baselines, allowances, history and rules.

What stays unless it doesn't work:

| Kept | Replaced only when |
|---|---|
| OpsX's SSH key on the server | it isn't there any more, or a new Splunk sign-in is needed (OpsX switches to the new command's key) |
| The Splunk read-only user and token | OpsX's Splunk connection fails, or there is none |
| Environment, service control, cost and change answers, the chosen servers | you run `python3 ~/opsx-connect/connect.py --change` (all questions again, more servers) |
| IAM roles, documents, port rules, tags | they differ from this OpsX version (then updated in place, never duplicated) |

A server in AWS that you update from its own terminal gets its agents updated there; AWS's documents (what OpsX itself
installs from) are updated by running the command in CloudShell.

## Cancel and repeat

Cancelling only stops the connection; nothing is removed. Running a new command on the same server reuses everything:

| On the server or in Splunk | After cancel | When repeated |
|---|---|---|
| Agents, users `opsx-recover`, `opsx-fsread`, `opsx-splunkconf` | Stay | Updated in place; the old file is kept as `.bak-<time>` |
| The SSH key of each user | Stays, still works | Replaced: always one line per user |
| Splunk role and user `opsx_reader` | Stay | Reused |
| Splunk tokens | Stay | A new one; the script offers to disable the older ones (Splunk keeps disabled ones in its list) |

| In OpsX | After cancel | When repeated |
|---|---|---|
| The server, its connections, Splunk connection and set-ups | Stay | The same records, also when you switch from SSH to CloudShell |
| The customer | Stays | Filled in when it was empty; a different customer asks you |

After switching a server from SSH to CloudShell, its old `opsx-… · <server>` SSH connections are no longer used by its set-ups.
They can be deleted in Settings › Connections; OpsX refuses while something still needs one.

## Manage what is connected

Settings › Connections › **Manage**: one card per server or AWS account, with its customer, identity, status and capabilities.

| You want to | Do |
|---|---|
| Know if a part works now | *Check* next to it (engineers and up) |
| Stop OpsX from using a part | *Switch off* (admins). Nothing is uninstalled; *Switch on* brings it back |
| Move a server to another customer | *Change* next to the customer. Its Splunk moves too; baselines and history stay |
| Let start and stop be requested | *Allow requests* at Splunk service control |
| See or edit the technical connections | Open *Technical connections* on the card |
| Remove all of it | *Disconnect environment* (below) |

*Connections used by nothing* on top are leftovers. Delete them there.

## Disconnect environment

Removes a connection from OpsX completely: also a failed or cancelled one. Settings › Add connection › the connection ›
**Disconnect environment** (admins, with their password).

1. It lists what goes, what stays and why. Nothing is removed yet.
2. If something has to be settled first (an open operation, a recovery plan), it says so.
3. Enter your password and click **Disconnect**. All of it is removed, or nothing.

It changes nothing on the servers, in Splunk or in AWS. The result shows optional clean-up commands for those, for when you won't
connect again. On an AWS account it disconnects the account and its servers; on one server only that server.

| It says | Do |
|---|---|
| Something changed since you opened this list | Look at the new list, then try again |
| Its last step is still finishing | Wait a minute and press Disconnect again; nothing was removed yet |
| This server was connected with Add connection | You were in Servers & Access: use Disconnect environment instead |

**Connect again:** Add connection makes a new command. When it says a server was linked before, Enter picks the right answer.

## After connecting

- **Baselines** are proposed, never approved, by OpsX. Approve them under the customer.
- **Service control** is ready: Splunk › its Control view. Status and logs at once; start, stop and restart as requests another person
  approves. If requests weren't allowed while connecting: Connections › Manage › *Allow requests*.
- **Splunk configuration changes:** open the server's connection (Settings › Add connection) and *Switch it on* with your password. In
  production another SOC lead or admin approves. Every change still needs its own approval.
- **The Splunk token ends after 90 days.** Then *Check everything again* on the server's connection brings the sign-in back. OpsX
  doesn't warn before the end yet.
- Connections made by hand keep working: Settings › Connections.

## States

| State | Meaning |
|---|---|
| Working | A step is running, or will be tried again |
| Needs you | A person is needed. Checked every 30 seconds |
| Connected | Every part was verified |
| Connected, 4 of 5 | One part isn't possible there; the step says why |
| Stopped | Five tries failed. Fix the reason, then *Retry* |

Restarting OpsX in the middle is safe. Pausing operations (the kill switch) also pauses connections.

## Not available yet

Azure, Google Cloud, Splunk Cloud, Microsoft Sentinel, Windows servers. The command says so there and changes nothing.
