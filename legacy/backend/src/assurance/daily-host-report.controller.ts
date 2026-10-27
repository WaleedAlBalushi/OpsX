import { Controller, Get } from '@nestjs/common';
import { database } from '../persistence/database';

@Controller('daily-host-report')
export class DailyHostReportController {
  @Get('current')
  async current() {
    const result = await database.query(`
      SELECT DISTINCT
        c.id::text AS "customerId",
        c.name AS customer,
        e.name AS environment,
        mc.id::text AS "componentId",
        mc.name AS host,
        i.name AS "integrationName",
        i.config->>'index' AS "splunkIndex",
        bi.config->>'max_age_minutes' AS "thresholdMinutes",
        h.status AS "integrationStatus",
        h.attempted_at AS "integrationCheckedAt",
        o.value_timestamp AS "lastEventAt",
        o.observed_at AS "lastObservedAt",
        issue.id::text AS "issueId"
      FROM service_baselines b
      JOIN environments e ON e.id = b.environment_id
      JOIN customers c ON c.id = e.customer_id
      JOIN baseline_items bi ON bi.baseline_id = b.id
      JOIN managed_components mc ON mc.id = bi.component_id
      JOIN external_resource_mappings erm
        ON erm.managed_component_id = mc.id
      JOIN integrations i ON i.id = erm.integration_id
      LEFT JOIN LATERAL (
        SELECT ih.status, ih.attempted_at
        FROM integration_health ih
        WHERE ih.integration_id = i.id
          AND ih.capability_key = 'COLLECT_OBSERVATIONS'
        ORDER BY ih.attempted_at DESC, ih.id DESC
        LIMIT 1
      ) h ON TRUE
      LEFT JOIN LATERAL (
        SELECT obs.value_timestamp, obs.observed_at
        FROM observations obs
        WHERE obs.integration_id = i.id
          AND obs.managed_component_id = mc.id
          AND obs.metric_key = 'last_event_at'
          AND obs.value_type = 'TIMESTAMP'
        ORDER BY obs.observed_at DESC, obs.id DESC
        LIMIT 1
      ) o ON TRUE
      LEFT JOIN LATERAL (
        SELECT ci.id
        FROM customer_issues ci
        WHERE ci.customer_id = c.id
          AND ci.component_id = mc.id
          AND ci.check_type = 'SOURCE_FRESHNESS'
          AND ci.state = 'OPEN'
        ORDER BY ci.last_seen_at DESC
        LIMIT 1
      ) issue ON TRUE
      WHERE b.status = 'ACTIVE'
        AND b.source_reference = 'BOTSV3_CUSTOMER_SPLUNK_V1'
        AND (b.effective_from IS NULL OR b.effective_from <= NOW())
        AND (b.effective_to IS NULL OR b.effective_to > NOW())
        AND bi.item_type = 'SOURCE_FRESHNESS'
        AND bi.required = TRUE
        AND mc.status = 'ACTIVE'
        AND i.enabled = TRUE
      ORDER BY c.name, mc.name
    `);

    const now = Date.now();
    const evidenceFreshMs = 5 * 60 * 1000;

    const sources = result.rows.map(row => {
      const threshold = Number(row.thresholdMinutes);
      const integrationTime = row.integrationCheckedAt
        ? new Date(row.integrationCheckedAt).getTime() : NaN;
      const observationTime = row.lastObservedAt
        ? new Date(row.lastObservedAt).getTime() : NaN;
      const lastEventTime = row.lastEventAt
        ? new Date(row.lastEventAt).getTime() : NaN;

      const validAge = (t: number) =>
        Number.isFinite(t) &&
        t <= now + 60_000 &&
        now - t >= 0 &&
        now - t <= evidenceFreshMs;

      const trusted =
        row.integrationStatus === 'HEALTHY' &&
        validAge(integrationTime) &&
        validAge(observationTime) &&
        Number.isFinite(lastEventTime) &&
        lastEventTime <= now + 60_000 &&
        Number.isFinite(threshold) &&
        threshold > 0;

      const ageMinutes = Number.isFinite(lastEventTime)
        ? Math.max(0, (now - lastEventTime) / 60000)
        : null;

      const reportingStatus = !trusted
        ? 'UNKNOWN'
        : ageMinutes! > threshold
          ? 'NOT_REPORTING'
          : 'REPORTING';

      return {
        customerId: row.customerId,
        customer: row.customer,
        environment: row.environment,
        componentId: row.componentId,
        host: row.host,
        splunkIndex: row.splunkIndex,
        integrationName: row.integrationName,
        reportingStatus,
        thresholdMinutes: threshold,
        ageMinutes: ageMinutes === null
          ? null : Number(ageMinutes.toFixed(1)),
        lastEventAt: row.lastEventAt,
        lastObservedAt: row.lastObservedAt,
        integrationStatus: row.integrationStatus ?? 'UNKNOWN',
        integrationCheckedAt: row.integrationCheckedAt,
        issueId: row.issueId,
        evidenceTrusted: trusted,
      };
    });

    return {
      reportType: 'LIVE_HOST_REPORT',
      generatedAt: new Date(now).toISOString(),
      source: 'SPLUNK_ON_PREM_BOTSV3_LAB',
      note: 'Expected sources are based on active customer baselines. ' +
        'NOT_REPORTING means log events are overdue, not that a host is down. ' +
        'Stale or unavailable collection evidence produces UNKNOWN.',
      summary: {
        expected: sources.length,
        reporting: sources.filter(
          x => x.reportingStatus === 'REPORTING'
        ).length,
        notReporting: sources.filter(
          x => x.reportingStatus === 'NOT_REPORTING'
        ).length,
        unknown: sources.filter(
          x => x.reportingStatus === 'UNKNOWN'
        ).length,
      },
      sources,
    };
  }
}
