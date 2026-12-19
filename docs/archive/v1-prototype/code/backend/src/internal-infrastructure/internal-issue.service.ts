import { database } from '../persistence/database';

export async function syncInternalIssues() {
  const client = await database.connect();
  let transitions = 0;

  try {
    await client.query('BEGIN');

    // Prevent concurrent workers from applying the same transition.
    await client.query('SELECT pg_advisory_xact_lock(87001, 2026)');

    const findings = await client.query(`
      SELECT asset_key, check_type, status, reason, status_since
      FROM internal_assurance_results
      WHERE evaluated_at >= NOW() - INTERVAL '5 minutes'
      ORDER BY asset_key, check_type
    `);

    for (const finding of findings.rows) {
      const { asset_key, check_type, status, reason } = finding;
      const failing = status === 'WARNING' || status === 'CRITICAL';

      // UNKNOWN is insufficient evidence to open or resolve.
      if (status === 'UNKNOWN') continue;

      const existing = await client.query(`
        SELECT *
        FROM internal_issues
        WHERE asset_key = $1 AND check_type = $2
        FOR UPDATE
      `, [asset_key, check_type]);

      const previous = existing.rows[0];

      const durationMs =
        Date.now() - new Date(finding.status_since).getTime();

      // Require two minutes of continuous failure before opening.
      if (
        failing &&
        (!previous || previous.state === 'RESOLVED') &&
        (!Number.isFinite(durationMs) || durationMs < 120000)
      ) {
        continue;
      }

      // Require one minute of confirmed recovery before resolving.
      if (
        status === 'HEALTHY' &&
        previous?.state === 'OPEN' &&
        (!Number.isFinite(durationMs) || durationMs < 60000)
      ) {
        continue;
      }

      let issueId: string;
      let episode: number;
      let eventType: string | null = null;
      let fromState: string | null = previous?.state ?? null;
      let fromSeverity: string | null = previous?.severity ?? null;
      let toState: string;
      let toSeverity: string | null;

      if (!previous) {
        if (!failing) continue;

        const inserted = await client.query(`
          INSERT INTO internal_issues (
            asset_key, check_type, state, severity, reason
          )
          VALUES ($1, $2, 'OPEN', $3, $4)
          RETURNING id, episode
        `, [asset_key, check_type, status, reason]);

        issueId = inserted.rows[0].id;
        episode = inserted.rows[0].episode;
        eventType = 'OPENED';
        toState = 'OPEN';
        toSeverity = status;

      } else {
        issueId = previous.id;
        episode = previous.episode;

        if (failing) {
          if (previous.state === 'RESOLVED') {
            episode++;

            await client.query(`
              UPDATE internal_issues SET
                state = 'OPEN',
                severity = $2,
                reason = $3,
                episode = $4,
                opened_at = NOW(),
                last_seen_at = NOW(),
                resolved_at = NULL,
                acknowledged_at = NULL,
                acknowledged_by = NULL
              WHERE id = $1
            `, [issueId, status, reason, episode]);

            eventType = 'REOPENED';

          } else {
            await client.query(`
              UPDATE internal_issues SET
                severity = $2,
                reason = $3,
                last_seen_at = NOW()
              WHERE id = $1
            `, [issueId, status, reason]);

            if (previous.severity !== status) {
              eventType = status === 'CRITICAL'
                ? 'ESCALATED'
                : 'DEESCALATED';
            }
          }

          toState = 'OPEN';
          toSeverity = status;

        } else if (status === 'HEALTHY' && previous.state === 'OPEN') {
          await client.query(`
            UPDATE internal_issues SET
              state = 'RESOLVED',
              reason = $2,
              last_seen_at = NOW(),
              resolved_at = NOW()
            WHERE id = $1
          `, [issueId, `Recovery confirmed: ${reason}`]);

          eventType = 'RESOLVED';
          toState = 'RESOLVED';
          toSeverity = previous.severity;

        } else {
          continue;
        }
      }

      if (eventType) {
        await client.query(`
          INSERT INTO internal_issue_events (
            issue_id, episode, event_type,
            previous_state, new_state,
            previous_severity, new_severity, reason
          )
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
        `, [
          issueId, episode, eventType,
          fromState, toState,
          fromSeverity, toSeverity, reason,
        ]);

        transitions++;
        console.log(
          `Internal issue #${issueId}: ${eventType} (${asset_key}/${check_type})`
        );
      }
    }

    await client.query('COMMIT');
    console.log(`Internal issue sync: ${transitions} transition(s)`);

  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
