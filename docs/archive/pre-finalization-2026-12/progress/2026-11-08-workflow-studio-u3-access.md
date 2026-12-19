# 2026-11-08 · Workflow Studio U3: servers & access

Third step of `docs/WORKFLOW_STUDIO_UNIVERSAL_ACTIONS.md` (details in its §8). Nothing runs commands yet; U4 adds
the SSH and SSM adapters, their check, the allow-list and the Remote command node.

## What changed
- Migrations `202611151000_execution_kinds.sql` (kinds `ssh`, `aws_ssm`) and `202611151100_servers_bindings.sql`
  (host optional for those kinds, `connections.settings`, `servers`, `execution_bindings`).
- `server/src/execution/` (access rules, inventory, Servers and Bindings API); connection kinds in
  `setup/connections.controller.ts`; `server` target type and "Run commands" in Select targets.
- Pages: Workflow Studio › Servers & access (`/workflows/servers`), Workflows / Servers & access tabs; SSH and SSM
  forms in Setup › Connections. Fixed: the Welcome panel no longer runs off a phone screen.

## Verified (throwaway stack, test data only)
- SSH connection (throwaway key made for the check) and SSM connection created; bad Region and an SSM secret refused;
  their check reports "comes with U4" (partial).
- Servers added by hand and from Splunk hosts; a server without address or EC2 link refused; duplicate name refused.
- Binding a **Splunk** connection refused ("Only an SSH or AWS SSM connection can reach servers"); empty rule refused.
- With the real (partial) status: every server "Not reachable", each with the reason.
- **Simulated** on the throwaway database only (status set to ok, then set back): `ssm-only-box` reached through SSM
  (SSH can't: no address), `lab-db01` / `lab-web01` through SSH (SSM can't: no EC2 link); a workflow with Select
  targets (servers, lab, "Run commands") returned the 3 servers and their routes.
- Server 335 tests, web 13, builds clean; Servers & access, Connections and Workflow Studio pages without errors or
  sideways scrolling at 390 and 1440 px.
