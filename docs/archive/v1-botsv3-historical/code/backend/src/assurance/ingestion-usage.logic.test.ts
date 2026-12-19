import {
  describe,
  expect,
  it,
} from 'vitest';

import {
  evaluateIngestionUsage,
} from './ingestion-usage.logic';

describe('INGESTION_USAGE', () => {
  it('returns HEALTHY when usage is low', () => {
    const result = evaluateIngestionUsage({
      limitGbPerDay: 20,
      warningPercent: 80,
      actualGbPerDay: 10,
      integrationStatus: 'HEALTHY',
    });

    expect(result.status).toBe('HEALTHY');
  });

  it('returns WARNING when usage reaches warning threshold', () => {
    const result = evaluateIngestionUsage({
      limitGbPerDay: 20,
      warningPercent: 80,
      actualGbPerDay: 18,
      integrationStatus: 'HEALTHY',
    });

    expect(result.status).toBe('WARNING');
  });

  it('returns CRITICAL when usage exceeds package limit', () => {
    const result = evaluateIngestionUsage({
      limitGbPerDay: 20,
      warningPercent: 80,
      actualGbPerDay: 23,
      integrationStatus: 'HEALTHY',
    });

    expect(result.status).toBe('CRITICAL');
  });

  it('returns UNKNOWN when no usage data exists', () => {
    const result = evaluateIngestionUsage({
      limitGbPerDay: 20,
      warningPercent: 80,
      actualGbPerDay: null,
      integrationStatus: 'HEALTHY',
    });

    expect(result.status).toBe('UNKNOWN');
  });

  it('returns UNKNOWN when integration is down', () => {
    const result = evaluateIngestionUsage({
      limitGbPerDay: 20,
      warningPercent: 80,
      actualGbPerDay: 18,
      integrationStatus: 'FAILED',
    });

    expect(result.status).toBe('UNKNOWN');
  });
});
