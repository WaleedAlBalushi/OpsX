# Integrations

What OpsX connects to, what each one can do, and what isn't built.

| Integration | Status | Used for | Guide |
|---|---|---|---|
| Splunk Enterprise | **Supported** | Monitoring, search, diagnostics, configuration, service control | [splunk.md](splunk.md) |
| AWS | **Supported** | Inventory, security, cost, topology, operations | [aws.md](aws.md) |
| AWS Systems Manager (SSM) | **Supported** | Reaching servers without SSH | [ssh-and-ssm.md](ssh-and-ssm.md) |
| SSH | **Supported** | Reaching Linux servers elsewhere | [ssh-and-ssm.md](ssh-and-ssm.md) |
| Amazon S3 with Restic | **Supported** | Backups | [recovery](../recovery/README.md) |
| Email: SMTP, Microsoft 365, Gmail | **Supported** | Notices, approvals, sending to a manager | [email.md](email.md) |
| HTTP APIs | **Supported, read-only** | Workflow steps through approved packages | [http-apis.md](http-apis.md) |
| Splunk Cloud | **Partly:** REST reads only | No service control, files or configuration: the provider runs the servers | [splunk.md](splunk.md#8-limits) |
| Slack | **Removed** in December 2026 | Old connections stay listed, unused | — |
| Microsoft Sentinel, Azure, Google Cloud | **Not built** | The adapter registries ([siem/adapters.ts](../../server/src/siem/adapters.ts), [cloud.controller.ts](../../server/src/cloud/cloud.controller.ts)) name them; nothing reads them | — |
| Windows servers as targets | **Not built** | Windows hosts are monitored through Splunk only | — |

## How an integration is added

<!-- diagram: integrations/universal-connection -->
```mermaid
%% Purpose: Add connection: one button, one command, then everything is found and verified.
sequenceDiagram
  autonumber
  actor A as Admin
  participant O as OpsX
  participant G as GitHub release
  participant E as CloudShell or the server
  participant X as AWS, server, Splunk
  A->>O: Add connection, copy the command
  O->>O: session with its own keys, code valid 1 hour
  A->>E: paste the command
  E->>G: download the signed files
  E->>E: check SHA-256 and RSA signature before running anything
  E->>X: look only: account, servers, Splunk, bucket
  E-->>A: what was found, and everything it would change
  A->>E: continue? yes
  E->>X: roles, documents, agents, read-only Splunk user
  E-->>O: what was made: SSM parameter, or one line the person pastes
  loop steps: identify, configure, connect, verify
    O->>X: checks each part itself
  end
  O-->>A: Connected, 5 of 5, or what needs a person
```

<sub>Source: [universal-connection.mmd](../diagrams/integrations/universal-connection.mmd) · [SVG](../diagrams/integrations/universal-connection.svg)</sub>
<!-- /diagram -->

One button and one command connect an AWS account with its servers and their Splunk, or one server elsewhere ([ADR-0021](../decisions/ADR-0021-one-connection-command.md)). Steps for a person: [connect an environment](../operations/connect-environment.md). Single connections can also be entered by hand under *Settings › Connections › Manage*.

**How the command is protected** ([ADR-0024](../decisions/ADR-0024-short-signed-command.md)): it downloads a published bundle, checks its SHA-256 and RSA signature, and only then unpacks it. It carries a code derived from the master key and the session, valid for an hour. It shows everything it would change and asks first. Administrator rights stay with the person who runs it; OpsX never receives them.

## The Connection Doctor

Every connection has a test that names the step that fails and the fix: DNS, network, TLS, sign-in, permission, and one real request. A connection isn't used before its test has passed.

## Adding another vendor

Write a connector and a mapping to OpsX's own facts; don't add vendor tables or pages. The recipe is in [CODE_MAP.md](../CODE_MAP.md#recipes).
