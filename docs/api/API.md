# OpsX API

**Status:** Working API design principles  
**Last Updated:** 2026-09-27

## Purpose

Expose canonical OpsX domain data to the frontend without leaking provider-specific schemas.

## Draft Resource Groups

```text
customers
environments
services
components
dependencies
baselines
observations
operational-events
assurance-results
integrations
integration-health
troubleshooting-guides
history
```

Exact routes are not locked yet.

## First MVP Read Use Cases

The API must support views for:

- operations overview;
- environment/service health;
- pipeline stages/components;
- source/host reporting;
- ingestion/license assurance;
- SIEM/indexer health;
- operational errors and their classifications;
- integration health;
- issue detail/explainability;
- troubleshooting/runbook context;
- recent history;
- dependency/impact queries.

## Assurance Response Concepts

Responses should be able to include:

- status;
- data confidence;
- reason;
- expected/actual state;
- pipeline stage/component;
- observed/evaluated time;
- freshness;
- source integration;
- known impact/dependencies.

## Operational Event Responses

Expose normalized fields, not raw provider payloads by default:

- event type/code;
- message;
- component/scope;
- observed time;
- classification;
- classification reason/rule.

## API Principles

- domain-oriented;
- consistent validation/errors;
- explicit timestamps;
- no credentials/secrets returned;
- provider-specific payloads avoided unless explicitly justified;
- pagination/filtering for history/events/results;
- one-organization deployment assumption initially.

## Authentication

Deployment-specific. The generic project must support organization-selected authentication later without hard-coding Beyon identity assumptions.

## OpenAPI

Use generated OpenAPI once the backend implementation starts where supported by the framework.

## Next Task

After the physical PostgreSQL schema is finalized, define the minimum request/response schemas required by the first frontend and mock pipeline scenarios.
