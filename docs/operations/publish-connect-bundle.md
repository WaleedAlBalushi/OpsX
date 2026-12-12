# Publish the connection bundle

Needed after any change to `deploy/connect/connect.py` or an agent (ADR-0024). Until it is done, Add connection copies the
offline command only and says why.

1. `bash deploy/splunk-control/bundle.sh`
2. `python3 deploy/connect/publish.py ~/opsx-connect ~/.config/opsx-release/release-key.pem`
3. Review what changed in `~/opsx-connect` (`git -C ~/opsx-connect diff --stat`, then the files): no secret, key, account id,
   address, email or customer name. Commits use the GitHub no-reply address, never a real one.
4. Push `~/opsx-connect` (branch `main`), then commit and push this repository (it has the new `connect-release.ts`).
5. Check: `curl -sI https://raw.githubusercontent.com/WaleedAlBalushi/opsx-connect/main/<file from connect-release.ts>` answers 200.

Old bundles stay in the repository: OpsX servers that weren't updated yet keep downloading theirs.

## The release key

- RSA-3072 at `~/.config/opsx-release/release-key.pem`, mode 600, never in a repository or in chat. Back it up offline.
- Add a passphrase: `openssl rsa -aes256 -in release-key.pem -out release-key.pem.enc` (publish.py then asks for it).
- Lost or exposed: make a new key and publish again. Every OpsX version pins its key, so old commands stop working only for
  versions that used the old key; update those servers.
