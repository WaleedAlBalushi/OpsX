import { database } from '../persistence/database';

export async function syncCustomerIssues() {
  const client = await database.connect();

  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(87002, 2026)');

    const findings = await client.query(`
      SELECT DISTINCT ON (
        ar.environment_id,
        ar.service_id,
        ar.managed_component_id,
        ar.check_type
      )
        c.id AS customer_id,
        ar.environment_id,
        ar.service_id,
        ar.managed_component_id AS component_id,
        ar.check_type,
        ar.status,
        ar.data_confidence AS confidence,
        ar.reason
      FROM assurance_results ar
      JOIN environments e ON e.id = ar.environment_id
      JOIN customers c ON c.id = e.customer_id
      WHERE c.status = 'ACTIVE'
        AND ar.service_id IS NOT NULL
        AND ar.check_type IN (
          'SOURCE_FRESHNESS',
          'SPLUNK_INDEX_INGESTION',
          'INGESTION_ESTIMATE',
          'COMPONENT_HEALTH',
          'PIPELINE_MONITORING',
          'PROCESSING_DIAGNOSTIC',
          'CPU_UTILIZATION',
          'MEMORY_UTILIZATION',
          'DISK_UTILIZATION',
          'EC2_STATUS',
          'LB_TARGET_HEALTH'
        )
        AND ar.evaluated_at >= NOW() - INTERVAL '5 minutes'
        AND EXISTS (
          SELECT 1
          FROM service_baselines b
          JOIN baseline_items bi ON bi.baseline_id = b.id
          WHERE b.environment_id = ar.environment_id
            AND b.service_id = ar.service_id
            AND b.status = 'ACTIVE'
            AND bi.required = TRUE
            AND bi.item_type = ar.check_type
            AND bi.component_id IS NOT DISTINCT FROM ar.managed_component_id
            AND (b.effective_from IS NULL OR b.effective_from <= NOW())
            AND (b.effective_to IS NULL OR b.effective_to > NOW())
        )
      ORDER BY
        ar.environment_id,
        ar.service_id,
        ar.managed_component_id,
        ar.check_type,
        ar.evaluated_at DESC,
        ar.id DESC
    `);


    // Customer-level licensing assurance, independent of services.
    const licenseFindings = await client.query(`
      SELECT DISTINCT ON (ar.customer_id)
        ar.customer_id,
        NULL::uuid AS environment_id,
        NULL::uuid AS service_id,
        NULL::uuid AS component_id,
        ar.check_type,
        ar.status,
        ar.data_confidence AS confidence,
        ar.reason
      FROM assurance_results ar
      JOIN customers c ON c.id = ar.customer_id
      WHERE c.status = 'ACTIVE'
        AND ar.check_type = 'CUSTOMER_LICENSE_USAGE'
        AND ar.evaluated_at >= NOW() - INTERVAL '5 minutes'
      ORDER BY ar.customer_id, ar.evaluated_at DESC, ar.id DESC
    `);

    let transitions = 0;

    for (const finding of [...findings.rows, ...licenseFindings.rows]) {
      const status = finding.status;

      // Missing evidence cannot open or resolve an incident.
      if (status === 'UNKNOWN') continue;

      const failing = status === 'WARNING' || status === 'CRITICAL';

      if (!failing && status !== 'HEALTHY') continue;

      const scopeKey = finding.check_type === 'CUSTOMER_LICENSE_USAGE'
        ? `CUSTOMER:${finding.customer_id}:CUSTOMER_LICENSE_USAGE`
        : [
            finding.environment_id,
            finding.service_id,
            finding.component_id ?? 'SERVICE',
            finding.check_type,
          ].join(':');

      const existing = await client.query(`
        SELECT *
        FROM customer_issues
        WHERE scope_key = $1
        FOR UPDATE
      `, [scopeKey]);

      const previous = existing.rows[0];

      let issueId: string;
      let episode = previous?.episode ?? 1;
      let eventType: string | null = null;
      let nextState = 'OPEN';
      let nextSeverity = status;

      if (!previous) {
        if (!failing) continue;

        const inserted = await client.query(`
          INSERT INTO customer_issues (
            scope_key,
            customer_id,
            environment_id,
            service_id,
            component_id,
            check_type,
            state,
            severity,
            confidence,
            reason
          )
          VALUES (
            $1, $2, $3, $4, $5, $6,
            'OPEN', $7, $8, $9
          )
          RETURNING id, episode
        `, [
          scopeKey,
          finding.customer_id,
          finding.environment_id,
          finding.service_id,
          finding.component_id,
          finding.check_type,
          status,
          finding.confidence,
          finding.reason,
        ]);

        issueId = inserted.rows[0].id;
        episode = inserted.rows[0].episode;
        eventType = 'OPENED';

      } else {
        issueId = previous.id;

        if (failing && previous.state === 'RESOLVED') {
          episode++;

          await client.query(`
            UPDATE customer_issues SET
              state = 'OPEN',
              severity = $2,
              confidence = $3,
              reason = $4,
              episode = $5,
              opened_at = NOW(),
              last_seen_at = NOW(),
              resolved_at = NULL,
              acknowledged_at = NULL,
              acknowledged_by = NULL
            WHERE id = $1
          `, [
            issueId,
            status,
            finding.confidence,
            finding.reason,
            episode,
          ]);

          eventType = 'REOPENED';

        } else if (failing && previous.state === 'OPEN') {
          await client.query(`
            UPDATE customer_issues SET
              severity = $2,
              confidence = $3,
              reason = $4,
              last_seen_at = NOW()
            WHERE id = $1
          `, [
            issueId,
            status,
            finding.confidence,
            finding.reason,
          ]);

          if (previous.severity !== status) {
            eventType = status === 'CRITICAL'
              ? 'ESCALATED'
              : 'DEESCALATED';
          }

        } else if (
          status === 'HEALTHY' &&
          previous.state === 'OPEN'
        ) {
          await client.query(`
            UPDATE customer_issues SET
              state = 'RESOLVED',
              reason = $2,
              confidence = $3,
              resolved_at = NOW(),
              last_seen_at = NOW()
            WHERE id = $1
          `, [
            issueId,
            `Recovery confirmed: ${finding.reason}`,
            finding.confidence,
          ]);

          nextState = 'RESOLVED';
          nextSeverity = previous.severity;
          eventType = 'RESOLVED';

        } else {
          continue;
        }
      }

      if (eventType) {
        await client.query(`
          INSERT INTO customer_issue_events (
            issue_id,
            episode,
            event_type,
            previous_state,
            new_state,
            previous_severity,
            new_severity,
            reason
          )
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
        `, [
          issueId,
          episode,
          eventType,
          previous?.state ?? null,
          nextState,
          previous?.severity ?? null,
          nextSeverity,
          finding.reason,
        ]);

        transitions++;

        console.log(
          `Customer issue #${issueId}: ${eventType} (${finding.check_type})`
        );
      }
    }

    await client.query('COMMIT');

    console.log(
      `Customer ticket sync: ${transitions} transition(s)`
    );

  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
