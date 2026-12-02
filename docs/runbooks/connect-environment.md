# Connect environment

Home: **Settings › Connect environment** (`/connect`). Admins start; engineers and SOC leads can follow.

## 1. An AWS account (once per account)

1. Choose **AWS account**. Enter the 12-digit ID, the Regions, the customer, and what OpsX may do.
2. Download `opsx-connect.sh`. In **AWS CloudShell** of that account: *Actions › Upload file*, then:

   ```bash
   bash opsx-connect.sh --review   # optional: writes everything it would create to ./opsx-review, changes nothing
   bash opsx-connect.sh            # shows the list and asks first
   ```

3. It asks, server by server, where OpsX may install its agents (it sets the tag `opsx-enroll=allowed`). `--yes` skips the
   other questions, never this one.
4. Go back to OpsX. Within a minute it notices, connects, checks every read and starts reading.

**If OpsX has no AWS role yet,** the script asks which EC2 instance OpsX runs on. It attaches a role with no rights of its
own, and lets containers reach the instance metadata (IMDSv2, hop limit 2).

**OpsX in another account:** the script prints one more permission to add there.

**Undo:** `bash opsx-connect.sh --remove`. Agents on servers stay; each has its own `--uninstall`.

## 2. Servers of that account

Choose **Linux server in AWS**, tick servers, *Enroll*. No command on the server. OpsX reaches it through SSM, installs the
agents you ticked, finds what runs there and checks each part. Splunk service control asks for your password; if the server or
its AWS account is production, a second person approves too.

| "Needs you" | What to do |
|---|---|
| The server isn't in SSM | Give the instance a role with `AmazonSSMManagedInstanceCore` |
| AWS doesn't let OpsX reach it | Run the shown `create-tags` command |
| Create OpsX's read-only Splunk user | §3 |
| The Splunk port is blocked | Allow TCP 8089 from the OpsX server's security group only |

## 3. A Splunk found on a server

Copy the command and paste it in a terminal **on the Splunk server**. It asks for the Splunk admin sign-in there, says what it
creates (role and user `opsx_reader`, a 90-day token) and prints one line. Paste that line into OpsX. If token sign-in is off in
Splunk, it asks before switching it on.

Then approve the proposed baseline under the customer. OpsX never does that by itself.

**The token ends after 90 days.** Open the enrollment and click *Check everything again*: when Splunk refuses the old token, the
same command card comes back. It reuses the role and user and makes a new token. OpsX doesn't warn before the end yet.

## 4. States

| State | Meaning |
|---|---|
| Working | A step is running, or will be tried again |
| Needs you | A person is needed. Checked every 30 seconds |
| Connected | Every chosen part was verified |
| Connected, 4 of 5 | One part isn't possible here; the step says why |
| Stopped | Five tries failed. Fix the reason, then *Retry* |

Restarting OpsX in the middle is safe. Pausing operations (the kill switch) also pauses enrollments.

## 5. Not available yet

Servers outside AWS, Splunk Cloud, Microsoft Sentinel, Azure, Google Cloud. Connections made by hand keep working.
