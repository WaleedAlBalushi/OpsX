import {
  describe,
  expect,
  it,
} from 'vitest';

import {
  evaluateSourceFreshness,
} from './source-freshness.logic';

const now =
  new Date('2026-09-28T12:00:00.000Z');

describe('SOURCE_FRESHNESS', () => {
  it('returns HEALTHY when source is fresh', () => {
    const result = evaluateSourceFreshness({
      maxAgeMinutes: 15,
      now,
      integrationStatus: 'HEALTHY',
      lastEventAt:
        new Date('2026-09-28T11:55:00.000Z'),
    });

    expect(result.status).toBe('HEALTHY');
    expect(result.confidence).toBe('COMPLETE');
  });

  it('returns CRITICAL when source is stale', () => {
    const result = evaluateSourceFreshness({
      maxAgeMinutes: 15,
      now,
      integrationStatus: 'HEALTHY',
      lastEventAt:
        new Date('2026-09-28T11:30:00.000Z'),
    });

    expect(result.status).toBe('CRITICAL');
    expect(result.confidence).toBe('COMPLETE');
  });

  it('returns UNKNOWN when no observation exists', () => {
    const result = evaluateSourceFreshness({
      maxAgeMinutes: 15,
      now,
      integrationStatus: 'HEALTHY',
      lastEventAt: null,
    });

    expect(result.status).toBe('UNKNOWN');
    expect(result.confidence).toBe('UNAVAILABLE');
  });

  it('returns UNKNOWN when integration is down', () => {
    const result = evaluateSourceFreshness({
      maxAgeMinutes: 15,
      now,
      integrationStatus: 'FAILED',
      integrationError: 'Connection failed',
      lastEventAt:
        new Date('2026-09-28T11:55:00.000Z'),
    });

    expect(result.status).toBe('UNKNOWN');
    expect(result.confidence).toBe('UNAVAILABLE');
  });
});
