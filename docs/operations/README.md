# Operating OpsX

Practical guides for the people who run OpsX and connect systems to it. Installing and updating: [deployment](../deployment/README.md).

| You want to | Guide | For |
|---|---|---|
| Start, stop, update, back up | [run-opsx.md](run-opsx.md) | Admin |
| Run on a small server | [small-server.md](small-server.md) | Admin |
| Connect an AWS account, servers and their Splunk | [connect-environment.md](connect-environment.md) | Admin |
| Publish a new connection bundle | [publish-connect-bundle.md](publish-connect-bundle.md) | Maintainer |
| Connect a Splunk by hand | [splunk-setup.md](splunk-setup.md) | Admin |
| Check OpsX against a lab Splunk step by step | [lab-validation.md](../testing/lab-validation.md) | Engineer |
| Control a Splunk service | [splunk-control.md](splunk-control.md) | Admin, engineer |
| Read or change Splunk configuration | [splunk-config.md](splunk-config.md) | Engineer |
| Search many Splunks | [search-studio.md](search-studio.md) | Engineer |
| Read files on a server | [server-files.md](server-files.md) | Engineer |
| Run allowed commands | [remote-commands.md](remote-commands.md) | Engineer, SOC lead |
| Read AWS: permissions, Regions, cost | [aws-account-intelligence.md](aws-account-intelligence.md) | Admin |
| Change AWS | [aws-control-center.md](aws-control-center.md) | SOC lead, admin |
| Approve changes by email | [change-approval-email.md](change-approval-email.md) | Admin |
| Back up and recover | [recovery.md](recovery.md) | Everyone |
| Make and check reports | [reports.md](reports.md) | Everyone |

## A day with OpsX

| When | Page | What you look for |
|---|---|---|
| Start of the shift | Home | What is open, what is new, what OpsX can't see |
| A problem | Problems › Queue | The probable cause, what was ruled out, the next check |
| "Did you receive our logs?" | Customer › Telemetry › Delivery check | A signed answer |
| Before a change | Customer › Map, Impact | What it could reach |
| After a change | Change history | Before, after, verified |
| Weekly | Blind spots, Baselines, Recovery | What nobody decided yet, what isn't backed up |
| Monthly | Reports | Proof for the customer |

## When something is wrong

| You see | Likely | Do |
|---|---|---|
| Everything Unknown | The worker stopped | `cli/opsxctl doctor`, `logs worker` |
| One customer Unknown | OpsX can't read that Splunk | *Connections*, run the doctor: it names the step |
| "Certificate changed" | Splunk got a new certificate | Compare the fingerprint on the server, then trust it again |
| "Permission denied" for licence or health | The role lacks a capability | The doctor shows the command |
| AWS "collector isn't running" | That container stopped | `cli/opsxctl logs aws-collector` |
| An operation waits for ever | Nobody approved, or operations are paused | *Operations queue* |
| An operation is *unknown* | OpsX couldn't see the result | Look at the target, then decide |
| A customer is Broken, its Splunk is healthy | One of its other checks is broken | The customer's page names it, with the reason |
| *Commands: Not set up* | The server was connected before 3.2.0, or the answer was no | Run the *Add connection* command again: [guide](remote-commands.md) |
| *OpsX can only read this account* | No management role | *Cloud › Accounts › Enable management*: [guide](aws-control-center.md#set-up-admin-once-per-account) |
| A server is *Unreachable* but *Running* | The agent or SSH doesn't answer; the machine is on | The status on its page says which; *Connections* › check |
| Hours missing in *Volume & quality* | OpsX was off, or Splunk didn't answer | Nothing: they are filled in, up to 8 days back |
| "No trusted host key" | First use of an SSH channel, or a new key | *Automation access*, *Check access*, compare, trust |
| A backup "with gaps" | Something couldn't be read | Open the item: every gap is named |
| A page is refused | Role, or an account limited to some customers | An admin, *Users & roles* |
