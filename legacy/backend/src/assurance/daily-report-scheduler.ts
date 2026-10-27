import { database } from '../persistence/database';
import { DailyHostSnapshotController } from './daily-host-snapshot.controller';
import { DailyHostReportController } from './daily-host-report.controller';

const TIMEZONE = 'Asia/Bahrain';

export async function generateDailyReportIfDue(): Promise<void> {
  const now = new Date();

  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: TIMEZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(now).map(part => [part.type, part.value]),
  );

  const reportDate = `${parts.year}-${parts.month}-${parts.day}`;

  const configuredHour = Number(
    process.env.OPSX_DAILY_REPORT_HOUR_BH ?? '8'
  );

  const reportHour =
    Number.isInteger(configuredHour) &&
    configuredHour >= 0 &&
    configuredHour <= 23
      ? configuredHour
      : 8;

  if (Number(parts.hour) < reportHour) return;

  // Daily reports are immutable and unique by local date.
  const existing = await database.query(`
    SELECT 1
    FROM daily_host_snapshots
    WHERE report_date = $1
      AND timezone = $2
    LIMIT 1
  `, [reportDate, TIMEZONE]);

  if (existing.rows.length) return;

  // Avoid saving a meaningless report without an expected inventory.
  const current = await new DailyHostReportController().current();

  if (current.summary.expected === 0) {
    console.warn(
      '[DAILY REPORT] Skipped: no active expected sources'
    );
    return;
  }

  const saved = await new DailyHostSnapshotController().saveToday();

  if (!saved.alreadyExists) {
    console.log(
      `[DAILY REPORT] Saved ${reportDate}: ` +
      `${current.summary.expected} expected sources`
    );
  }
}
