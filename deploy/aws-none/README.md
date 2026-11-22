Empty on purpose: mounted as the discovery worker's AWS directory when `OPSX_AWS_DIR` isn't set, so it starts
without credentials (its doctor then says "no base identity") instead of Docker creating a root-owned folder.
See docs/runbooks/aws-connect.md.
