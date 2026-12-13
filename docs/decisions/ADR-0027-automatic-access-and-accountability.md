# ADR-0027: Commands and AWS management set up by the connection, and a history the database writes

- Status: accepted
- Date: 2026-12-14

## Context

Both connected servers showed *Commands: Not set up*. Add connection installed a file reader, a recovery agent and the Splunk tools, and never anything for commands: that was a manual guide with five steps and a hand-written SSM document.

The connected AWS account was read-only. Adding a change role meant copying two JSON documents, creating a role, and pasting its ARN. One of the documents was wrong: when the account was read with OpsX's own role, the trust policy named a sentence instead of a role, and AWS refused it.

Change history depended on each route and job writing an entry. Background jobs that changed configuration wrote none, refused requests left no trace, and an entry didn't say in which role someone acted.

## Decision

**Commands.** A fifth agent, `opsx-diag`, with the list of read-only commands **on the server**. The connection script asks for it separately; OpsX installs it, creates the binding, runs `uname -s` through it and proposes eight starter rules. Nothing runs until a SOC lead approves a rule. The list on the server is checked after OpsX's rule, so neither a wrong rule nor a wrong OpsX can do more than read. There is no setting that adds a command to the list: it is part of the agent's code.

**AWS management.** The command creates roles whose names OpsX knows, in a stack of their own (`OpsX-Manage-<id>`). OpsX finds the role, proves it with `DryRun`, registers it and adds one policy that needs another person's approval. OpsX names the role AWS says it runs as; without one it shows no policy at all. The *build* tier stays a set-up by hand, because it needs a deploy role.

**History.** PostgreSQL triggers write every change of a configuration row, with who and what caused it taken from the session (`opsx.ctx`). The worker joins them to the audit entry of the same request; a row nobody claimed becomes an entry of its own that names nobody.

## Alternatives

| Alternative | Why not |
|---|---|
| `AWS-RunShellScript`, or a shell for `opsx-diag` | Every approved command would be one mistake away from any command |
| A configuration file on the server that adds commands | Someone would add `cat` or `bash`; a fixed list can be read and tested |
| Let OpsX create its own change role | It would need `iam:CreateRole`, which is the right to give itself anything |
| An entry written by hand in every job | That is what was forgotten before |
| A second audit page | One history answers one question |

## Consequences

- Servers connected before need the command once more. It keeps everything and asks only about commands.
- `ps` shows program names without their arguments, because arguments can hold passwords.
- A configuration table that gets no trigger and no reason stops the documentation check.
- The database writes one more row per configuration change. Measurements have no trigger.
- A Splunk change is seen only where `_configtracker` can be searched, and never says who.
