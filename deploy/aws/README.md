# AWS files

| File | Does |
|---|---|
| `backup-storage.yaml` | CloudFormation stack `OpsX-Backup-Storage`: the writer, reader and maintainer roles and the bucket's policy. Applied by the connection command |
| `OpsX-EC2-Role-policy.json` | The read-only policy for OpsX's own role in its account, generated from the collectors. A test fails when it is out of date |

Roles and trust: [docs/integrations/aws.md](../../docs/integrations/aws.md#3-sign-in-roles-and-trust).
