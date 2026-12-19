# ADR-0024: A short command and a signed bundle

Status: accepted (4 Dec 2026, owner's approval of the proposal). Changes ADR-0021 §2 (delivery) and §3 (who may report).
Use: `docs/runbooks/connect-environment.md`, releases: `docs/runbooks/publish-connect-bundle.md`.

## Context

The command carried the script and all agents: about 64,000 characters, close to CloudShell's 65,412 and slow to paste. The
main repository is private, OpsX isn't reachable from the internet, and nothing may cost money in AWS.

## Decision

1. **The bundle is public**, in its own repository `WaleedAlBalushi/opsx-connect`: the same files the offline command carries,
   packed (xz), at `bundles/<version>/` with a readable copy under `src/`. The version is the start of the SHA-256 of the
   files. No secret, key, account, address or customer is in it; every release is reviewed before it is pushed.
2. **Signed:** RSA-3072, PKCS#1 v1.5 with SHA-256. The private key lives outside every repository
   (`~/.config/opsx-release/release-key.pem` on the publishing machine). `deploy/connect/publish.py` signs, checks the signature
   exactly as the command will, and writes `server/src/onboarding/connect-release.ts`.
3. **The short command** (about 2,200 characters) carries a starter and this connection's data. Before anything of the
   download runs it checks: the code hasn't expired, the bundle's SHA-256, the signing key's SHA-256, the signature. Python's
   standard library only (CloudShell lists no openssl or xz). It downloads from `raw.githubusercontent.com` without signing in.
4. **A one-hour enrollment code** in each copied command: derived from the master key, the session and the time of the copy,
   so OpsX stores only the time. Progress reports (SSM parameter) and the pasted line carry its HMAC; OpsX takes nothing
   without it. The script must start within the hour; afterwards the session's lifetime counts. The last five copies stay valid.
5. **The offline command stays** for places without internet: the bundle inside, copied but never drawn on the page.
6. OpsX offers the short command only when the published bundle is exactly its own (`releaseReady`); otherwise the offline one.

## Consequences

- Changing an agent or the script needs a release before the short command comes back: run `publish.py`, push opsx-connect,
  then this repository. Until then OpsX says so and copies the offline command.
- The command is now a short-lived secret (one hour); it was public data before.
- The agents' source is public. Their security never depended on it being secret.
- GitHub must be reachable from where the command runs; else the offline command.
- Not built: a private download straight from OpsX for servers that reach it on a private network.
