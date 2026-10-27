import {
  Controller, Get, Post, Param, ParseUUIDPipe,
  NotFoundException, Res
} from '@nestjs/common';
import type { Response } from 'express';
import { Workbook } from 'exceljs';
import { database } from '../persistence/database';
import { DailyHostReportController } from './daily-host-report.controller';

@Controller('daily-host-report/snapshots')
export class DailyHostSnapshotController {
  private readonly timezone = 'Asia/Bahrain';

  private localDate(now: Date): string {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: this.timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(now);

    const values = Object.fromEntries(
      parts.map(part => [part.type, part.value])
    );

    return `${values.year}-${values.month}-${values.day}`;
  }

  @Get()
  async list() {
    const result = await database.query(`
      SELECT
        id::text,
        report_date::text AS "reportDate",
        timezone,
        generated_at AS "generatedAt",
        snapshot->'summary' AS summary
      FROM daily_host_snapshots
      ORDER BY report_date DESC
      LIMIT 90
    `);

    return { reports: result.rows };
  }

  @Post()
  async saveToday() {
    const now = new Date();
    const reportDate = this.localDate(now);

    // Existing reports are immutable.
    const existing = await database.query(`
      SELECT id::text FROM daily_host_snapshots
      WHERE report_date = $1 AND timezone = $2
    `, [reportDate, this.timezone]);

    if (existing.rows.length) {
      return {
        ...(await this.getOne(existing.rows[0].id)),
        alreadyExists: true
      };
    }

    // Capture all expected sources, not just filtered UI rows.
    const snapshot = await new DailyHostReportController().current();

    const inserted = await database.query(`
      INSERT INTO daily_host_snapshots (
        report_date, timezone, generated_at, snapshot
      )
      VALUES ($1, $2, $3, $4::jsonb)
      ON CONFLICT (report_date, timezone) DO NOTHING
      RETURNING id::text
    `, [
      reportDate,
      this.timezone,
      snapshot.generatedAt,
      JSON.stringify(snapshot),
    ]);

    if (inserted.rows.length) {
      return {
        ...(await this.getOne(inserted.rows[0].id)),
        alreadyExists: false
      };
    }

    const concurrent = await database.query(`
      SELECT id::text FROM daily_host_snapshots
      WHERE report_date = $1 AND timezone = $2
    `, [reportDate, this.timezone]);

    return {
      ...(await this.getOne(concurrent.rows[0].id)),
      alreadyExists: true
    };
  }

  @Get(':id')
  async getOne(@Param('id', ParseUUIDPipe) id: string) {
    const result = await database.query(`
      SELECT
        id::text,
        report_date::text AS "reportDate",
        timezone,
        generated_at AS "generatedAt",
        snapshot AS report
      FROM daily_host_snapshots
      WHERE id = $1
    `, [id]);

    if (!result.rows.length) {
      throw new NotFoundException('Daily report not found');
    }

    return result.rows[0];
  }

  @Get(':id/xlsx')
  async downloadExcel(
    @Param('id', ParseUUIDPipe) id: string,
    @Res() res: Response
  ) {
    const saved = await this.getOne(id);
    const report = saved.report;

    const workbook = new Workbook();
    workbook.creator = 'OpsX SOC Engineering';

    const summary = workbook.addWorksheet('Summary');
    [
      ['OpsX Daily Host Reporting'],
      ['Report date', saved.reportDate],
      ['Timezone', saved.timezone],
      ['Generated at (UTC)', saved.generatedAt],
      ['Data source', report.source],
      ['Expected sources', report.summary.expected],
      ['Reporting', report.summary.reporting],
      ['Not reporting', report.summary.notReporting],
      ['Unknown', report.summary.unknown],
      ['Important', report.note],
    ].forEach(row => summary.addRow(row));

    summary.getColumn(1).width = 26;
    summary.getColumn(2).width = 95;
    summary.getRow(1).font = { bold: true, size: 16 };

    const headers = [
      'Customer', 'Environment', 'Host', 'Splunk Index',
      'Reporting Status', 'Last Event (UTC)',
      'Last Collected (UTC)', 'Age at Snapshot (min)',
      'Threshold (min)', 'Integration Status',
      'Evidence Trusted', 'Issue ID'
    ];

    const safe = (value: unknown) => {
      if (value === null || value === undefined) return '';
      if (typeof value === 'number' || typeof value === 'boolean')
        return value;

      const text = String(value);
      return /^[\s]*[=+\-@]/.test(text) ? "'" + text : text;
    };

    const createSheet = (name: string, sources: any[]) => {
      const sheet = workbook.addWorksheet(name);
      sheet.addRow(headers);

      sheet.getRow(1).font = {
        bold: true,
        color: { argb: 'FFFFFFFF' }
      };
      sheet.getRow(1).fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FF193249' }
      };

      for (const s of sources) {
        sheet.addRow([
          s.customer,
          s.environment,
          s.host,
          s.splunkIndex,
          s.reportingStatus,
          s.lastEventAt,
          s.lastObservedAt,
          s.ageMinutes,
          s.thresholdMinutes,
          s.integrationStatus,
          s.evidenceTrusted,
          s.issueId,
        ].map(safe));
      }

      sheet.columns.forEach((column, index) => {
        column.width = index === 2 ? 35 : 23;
      });

      sheet.views = [{ state: 'frozen', ySplit: 1 }];
      sheet.autoFilter = {
        from: 'A1',
        to: `L${Math.max(1, sheet.rowCount)}`
      };
    };

    createSheet(
      'Needs Attention',
      report.sources.filter(
        (s: any) => s.reportingStatus !== 'REPORTING'
      )
    );

    createSheet('All Expected Sources', report.sources);

    const content = await workbook.xlsx.writeBuffer();

    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="opsx-host-report-${saved.reportDate}.xlsx"`
    );

    res.send(Buffer.from(content));
  }
}
