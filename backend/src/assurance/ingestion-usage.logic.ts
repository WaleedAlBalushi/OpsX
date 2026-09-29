export type IngestionStatus =
  | 'HEALTHY'
  | 'WARNING'
  | 'CRITICAL'
  | 'UNKNOWN';

export type IngestionConfidence =
  | 'COMPLETE'
  | 'PARTIAL'
  | 'STALE'
  | 'UNAVAILABLE';

export interface IngestionUsageInput {
  limitGbPerDay: number;
  warningPercent: number;
  actualGbPerDay?: number | null;
  integrationStatus?: string | null;
}

export interface IngestionUsageDecision {
  status: IngestionStatus;
  confidence: IngestionConfidence;
  reason: string;
  usagePercent?: number;
}

export function evaluateIngestionUsage(
  input: IngestionUsageInput,
): IngestionUsageDecision {
  if (
    input.integrationStatus &&
    input.integrationStatus !== 'HEALTHY'
  ) {
    return {
      status: 'UNKNOWN',
      confidence: 'UNAVAILABLE',
      reason:
        'Integration is unavailable, so ingestion usage cannot be determined.',
    };
  }

  if (input.actualGbPerDay == null) {
    return {
      status: 'UNKNOWN',
      confidence: 'UNAVAILABLE',
      reason: 'No ingestion usage observation is available.',
    };
  }

  const usagePercent =
    (input.actualGbPerDay /
      input.limitGbPerDay) *
    100;

  if (usagePercent > 100) {
    return {
      status: 'CRITICAL',
      confidence: 'COMPLETE',
      usagePercent,
      reason:
        `Ingestion usage exceeded the package limit. ` +
        `Actual: ${input.actualGbPerDay} GB/day. ` +
        `Limit: ${input.limitGbPerDay} GB/day.`,
    };
  }

  if (usagePercent >= input.warningPercent) {
    return {
      status: 'WARNING',
      confidence: 'COMPLETE',
      usagePercent,
      reason:
        `Ingestion usage is approaching the package limit. ` +
        `Usage: ${usagePercent.toFixed(1)}%.`,
    };
  }

  return {
    status: 'HEALTHY',
    confidence: 'COMPLETE',
    usagePercent,
    reason:
      `Ingestion usage is within the package limit. ` +
      `Usage: ${usagePercent.toFixed(1)}%.`,
  };
}
