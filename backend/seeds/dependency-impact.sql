-- COLLECTOR-01 depends on VPN-01
INSERT INTO component_dependencies (
  dependent_component_id,
  dependency_component_id,
  relationship_type,
  source_type
)
SELECT
  collector.id,
  vpn.id,
  'DEPENDS_ON',
  'MOCK'
FROM managed_components collector
JOIN managed_components vpn
  ON vpn.name = 'VPN-01'
WHERE collector.name = 'COLLECTOR-01'
  AND NOT EXISTS (
    SELECT 1
    FROM component_dependencies cd
    WHERE cd.dependent_component_id = collector.id
      AND cd.dependency_component_id = vpn.id
      AND cd.effective_to IS NULL
  );

-- SERVER-04 depends on COLLECTOR-01
INSERT INTO component_dependencies (
  dependent_component_id,
  dependency_component_id,
  relationship_type,
  source_type
)
SELECT
  server.id,
  collector.id,
  'DEPENDS_ON',
  'MOCK'
FROM managed_components server
JOIN managed_components collector
  ON collector.name = 'COLLECTOR-01'
WHERE server.name = 'SERVER-04'
  AND NOT EXISTS (
    SELECT 1
    FROM component_dependencies cd
    WHERE cd.dependent_component_id = server.id
      AND cd.dependency_component_id = collector.id
      AND cd.effective_to IS NULL
  );
