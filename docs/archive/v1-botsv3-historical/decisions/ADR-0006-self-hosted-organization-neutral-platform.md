# ADR-0006: Self-Hosted, Organization-Neutral Platform

**Status:** Accepted  
**Date:** 2026-09-27

## Context

OpsX began as an internal Beyon Cyber project. The core architecture has since become provider-neutral and suitable for reuse beyond one company. The product should not depend on Beyon-specific names, systems, thresholds or deployment assumptions.

## Decision

OpsX core will be designed as a self-hosted, organization-neutral operational-assurance platform.

The intended usage model is:

```text
GitHub repository
    -> clone
    -> configure local integrations/rules
    -> docker compose up
    -> organization runs its own OpsX instance
```

One deployment represents one organization for the initial architecture. Multi-tenant SaaS behavior is not required.

Beyon Cyber remains the first reference deployment/use case, not a hard-coded platform dependency.

## Rationale

This keeps the platform useful even when internal access is delayed, reduces vendor/company coupling, and matches the universal connector design already accepted in ADR-0005.

## Consequences

- Core domain names and code must remain company-neutral.
- Company-specific systems, service names, thresholds and workflows live in configuration/connectors.
- Docker Compose is the standard local/demo/self-hosted delivery target.
- Data stays inside the organization's chosen environment unless that organization configures otherwise.
- Full SaaS tenancy, billing and hosted multi-organization isolation are out of scope.

## Revisit When

Revisit only if OpsX is intentionally turned into a hosted multi-tenant product or a deployment model requires stronger tenancy boundaries.
