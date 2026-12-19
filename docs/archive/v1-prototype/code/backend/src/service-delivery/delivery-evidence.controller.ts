import {
  Controller, Get, Param, ParseUUIDPipe, NotFoundException,
} from '@nestjs/common';
import { database } from '../persistence/database';

@Controller('service-evidence')
export class DeliveryEvidenceController {
  @Get(':environmentId/:serviceId')
  async findEvidence(
    @Param('environmentId', new ParseUUIDPipe()) environmentId: string,
    @Param('serviceId', new ParseUUIDPipe()) serviceId: string,
  ) {
    const scope = await database.query(`
      SELECT 1 FROM service_baselines
      WHERE environment_id = $1
        AND service_id = $2
        AND status = 'ACTIVE'
        AND (effective_from IS NULL OR effective_from <= NOW())
        AND (effective_to IS NULL OR effective_to > NOW())
      LIMIT 1
    `, [environmentId, serviceId]);

    if (!scope.rows.length) {
      throw new NotFoundException('Service baseline not found');
    }

    // Only expected customer sources and their mapped integrations.
    const result = await database.query(`
      SELECT DISTINCT ON (mc.id, erm.integration_id)
        mc.id AS "componentId",
        mc.name,
        erm.integration_id AS "integrationId",
        bi.config->>'max_age_minutes' AS "maxAgeMinutes",
        o.value_timestamp AS "lastEventAt",
        o.observed_at AS "lastCheckedAt"
      FROM service_baselines b
      JOIN baseline_items bi ON bi.baseline_id = b.id
      JOIN managed_components mc ON mc.id = bi.component_id
      LEFT JOIN external_resource_mappings erm
        ON erm.managed_component_id = mc.id
      LEFT JOIN LATERAL (
        SELECT value_timestamp, observed_at
        FROM observations
        WHERE managed_component_id = mc.id
          AND integration_id = erm.integration_id
          AND metric_key = 'last_event_at'
          AND value_type = 'TIMESTAMP'
        ORDER BY observed_at DESC, id DESC
        LIMIT 1
      ) o ON TRUE
      WHERE b.environment_id = $1
        AND b.service_id = $2
        AND b.status = 'ACTIVE'
        AND bi.item_type = 'SOURCE_FRESHNESS'
        AND bi.required = TRUE
        AND (b.effective_from IS NULL OR b.effective_from <= NOW())
        AND (b.effective_to IS NULL OR b.effective_to > NOW())
      ORDER BY mc.id, erm.integration_id, b.version DESC
    `, [environmentId, serviceId]);

    const now = Date.now();

    const sources = result.rows.map(row => {
      const checkedAt = row.lastCheckedAt
        ? new Date(row.lastCheckedAt).getTime() : NaN;
      const lastEventAt = row.lastEventAt
        ? new Date(row.lastEventAt).getTime() : NaN;

      const threshold = Number(row.maxAgeMinutes);
      const thresholdMs = Number.isFinite(threshold) && threshold > 0
        ? threshold * 60000 : 15 * 60000;

      const checkedRecently = Number.isFinite(checkedAt) &&
        checkedAt <= now + 60000 &&
        now - checkedAt <= 300000;

      const arriving = checkedRecently &&
        Number.isFinite(lastEventAt) &&
        lastEventAt <= now + 60000 &&
        now - lastEventAt <= thresholdMs;

      return {
        componentId: row.componentId as string,
        name: row.name as string,
        integrationId: row.integrationId as string | null,
        lastEventAt: row.lastEventAt,
        lastCheckedAt: row.lastCheckedAt,
        deliveryEvidence: arriving
          ? 'RECENT_EVENTS_AT_SIEM'
          : checkedRecently
            ? 'NO_RECENT_EVENTS'
            : 'UNKNOWN',
      };
    });

    const integrationIds = [
      ...new Set(
        sources.map(s => s.integrationId)
          .filter((id): id is string => Boolean(id))
      ),
    ];

    const diagnostics = integrationIds.length
      ? await database.query(`
          SELECT
            id::text,
            integration_id AS "integrationId",
            classification,
            message,
            metadata->>'component' AS component,
            observed_at AS "observedAt"
          FROM operational_events
          WHERE integration_id = ANY($1::uuid[])
            AND event_type = 'SPLUNK_DIAGNOSTIC'
            AND classification IN ('WARNING', 'CRITICAL')
            AND observed_at >= NOW() - INTERVAL '24 hours'
          ORDER BY observed_at DESC, id DESC
          LIMIT 250
        `, [integrationIds])
      : { rows: [] };

    const customerDiagnostics: any[] = [];
    const sharedPlatformDiagnostics: any[] = [];

    for (const event of diagnostics.rows) {
      // Only data_host identifies an affected customer log source.
      // The regular Splunk platform "host" field is NOT customer identity.
      const match = /(?:^|[\s,])data_host=([^\s,]+)/i
        .exec(event.message);

      const sourceName = match?.[1] ?? null;

      const source = sourceName
        ? sources.find(
            item => item.name === sourceName &&
              item.integrationId === event.integrationId
          )
        : null;

      const recordedAt = new Date(event.observedAt).getTime();
      const current = Number.isFinite(recordedAt) &&
        recordedAt <= now + 60000 &&
        now - recordedAt <= 900000;

      const detail = {
        id: event.id,
        classification: event.classification,
        component: event.component,
        message: String(event.message).slice(0, 1000),
        observedAt: event.observedAt,
        current,
        affectedSource: source?.name ?? null,
      };

      if (source) {
        customerDiagnostics.push(detail);
      } else if (!sourceName) {
        // Unattributed platform warnings remain shared evidence.
        sharedPlatformDiagnostics.push(detail);
      }
      // A warning explicitly naming another customer's host is
      // deliberately excluded from this customer's view.
    }

    const tickets = await database.query(`
      SELECT
        ci.id::text,
        ci.check_type AS "checkType",
        ci.severity,
        ci.reason,
        mc.name AS component
      FROM customer_issues ci
      LEFT JOIN managed_components mc ON mc.id = ci.component_id
      WHERE ci.environment_id = $1
        AND ci.service_id = $2
        AND ci.state = 'OPEN'
      ORDER BY
        CASE ci.severity WHEN 'CRITICAL' THEN 0 ELSE 1 END,
        ci.last_seen_at DESC
      LIMIT 15
    `, [environmentId, serviceId]);

    return {
      scope: 'CUSTOMER_SERVICE',
      sourceDelivery: {
        expected: new Set(sources.map(s => s.componentId)).size,
        recent: new Set(
          sources.filter(s =>
            s.deliveryEvidence === 'RECENT_EVENTS_AT_SIEM'
          ).map(s => s.componentId)
        ).size,
        sources,
      },
      customerDiagnostics: customerDiagnostics.slice(0, 15),
      sharedPlatformDiagnostics: sharedPlatformDiagnostics.slice(0, 8),
      openTickets: tickets.rows,
      checks: {
        collector: 'DIRECT_HEALTH_NOT_CONNECTED',
        transport: 'DIRECT_HEALTH_NOT_CONNECTED',
        siem: 'SOURCE_ARRIVAL_AND_CONNECTOR_EVIDENCE_ONLY',
        processing: customerDiagnostics.some(e =>
          e.current &&
          /Truncating line|LineBreakingProcessor/i.test(e.message)
        )
          ? 'RECENT_SOURCE_PROCESSING_WARNING'
          : 'DIRECT_PROCESSING_HEALTH_NOT_VERIFIED',
      },
      note:
        'Recent indexed events do not prove collector or VPN availability. ' +
        'Customer diagnostics require exact source attribution. ' +
        'Shared diagnostics are not assigned as customer incidents.',
    };
  }
}
