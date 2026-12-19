-- SOURCE NOT REPORTING
INSERT INTO troubleshooting_guides (
  finding_key,
  version,
  title,
  description,
  enabled
)
VALUES (
  'SOURCE_NOT_REPORTING',
  1,
  'Source Not Reporting',
  'Guided investigation for a source that is no longer reporting within its expected freshness window.',
  TRUE
)
ON CONFLICT (finding_key, version) DO NOTHING;

INSERT INTO troubleshooting_steps (
  guide_id,
  step_order,
  instruction,
  reference
)
SELECT
  g.id,
  step_order,
  instruction,
  reference
FROM troubleshooting_guides g
CROSS JOIN (
  VALUES
    (
      1,
      'Confirm the last event time and verify how long the source has been silent.',
      'Check the latest source observation in OpsX.'
    ),
    (
      2,
      'Verify that the source system is powered on and reachable.',
      'Use the organization approved reachability checks.'
    ),
    (
      3,
      'Check the collector responsible for receiving events from this source.',
      'Review collector health and recent errors.'
    ),
    (
      4,
      'Check the transport or VPN path between the source and the logging platform.',
      'Review transport health and connectivity.'
    ),
    (
      5,
      'Review recent infrastructure or configuration changes that may explain the interruption.',
      'Use the approved change-management system if available.'
    )
) AS steps(step_order, instruction, reference)
WHERE g.finding_key = 'SOURCE_NOT_REPORTING'
  AND g.version = 1
ON CONFLICT (guide_id, step_order) DO NOTHING;


-- INGESTION LIMIT
INSERT INTO troubleshooting_guides (
  finding_key,
  version,
  title,
  description,
  enabled
)
VALUES (
  'INGESTION_LIMIT',
  1,
  'Ingestion Capacity Warning',
  'Guided investigation when current ingestion approaches or exceeds the expected package or capacity limit.',
  TRUE
)
ON CONFLICT (finding_key, version) DO NOTHING;

INSERT INTO troubleshooting_steps (
  guide_id,
  step_order,
  instruction,
  reference
)
SELECT
  g.id,
  step_order,
  instruction,
  reference
FROM troubleshooting_guides g
CROSS JOIN (
  VALUES
    (
      1,
      'Confirm the current ingestion usage and configured package limit.',
      'Compare actual usage with the active service baseline.'
    ),
    (
      2,
      'Identify which sources or services are contributing most to the ingestion increase.',
      'Use the connected SIEM or telemetry platform.'
    ),
    (
      3,
      'Check whether the increase is expected, temporary, or abnormal.',
      'Compare with recent usage patterns and approved changes.'
    ),
    (
      4,
      'Review noisy sources, duplicate events, or unexpected logging changes.',
      'Do not disable logging automatically.'
    ),
    (
      5,
      'Escalate package or capacity concerns according to the organization process.',
      'Use the approved service or capacity-management process.'
    )
) AS steps(step_order, instruction, reference)
WHERE g.finding_key = 'INGESTION_LIMIT'
  AND g.version = 1
ON CONFLICT (guide_id, step_order) DO NOTHING;


-- COMPONENT HEALTH
INSERT INTO troubleshooting_guides (
  finding_key,
  version,
  title,
  description,
  enabled
)
VALUES (
  'COMPONENT_OPERATIONAL_HEALTH',
  1,
  'Infrastructure Component Health',
  'Guided investigation for a collector, VPN, transport component, or other managed infrastructure component reporting a degraded or down state.',
  TRUE
)
ON CONFLICT (finding_key, version) DO NOTHING;

INSERT INTO troubleshooting_steps (
  guide_id,
  step_order,
  instruction,
  reference
)
SELECT
  g.id,
  step_order,
  instruction,
  reference
FROM troubleshooting_guides g
CROSS JOIN (
  VALUES
    (
      1,
      'Confirm the current operational state of the affected component.',
      'Review the latest OpsX component health observation.'
    ),
    (
      2,
      'Check the monitoring or integration source that reported the component state.',
      'Confirm integration health before concluding the component itself failed.'
    ),
    (
      3,
      'Review recent errors or operational events related to the component.',
      'Check OpsX operational events.'
    ),
    (
      4,
      'Review components and services that depend on the affected component.',
      'Use OpsX impact analysis.'
    ),
    (
      5,
      'Follow the organization approved operational procedure before making configuration changes.',
      'OpsX does not automatically remediate.'
    )
) AS steps(step_order, instruction, reference)
WHERE g.finding_key = 'COMPONENT_OPERATIONAL_HEALTH'
  AND g.version = 1
ON CONFLICT (guide_id, step_order) DO NOTHING;
