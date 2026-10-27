import {
  describe,
  expect,
  it,
} from 'vitest';

import {
  evaluateComponentHealth,
} from './component-health.logic';

describe('COMPONENT_HEALTH', () => {
  it('returns HEALTHY when component is UP', () => {
    const result = evaluateComponentHealth({
      operationalState: 'UP',
      integrationStatus: 'HEALTHY',
    });

    expect(result.status).toBe('HEALTHY');
  });

  it('returns WARNING when component is DEGRADED', () => {
    const result = evaluateComponentHealth({
      operationalState: 'DEGRADED',
      integrationStatus: 'HEALTHY',
    });

    expect(result.status).toBe('WARNING');
  });

  it('returns CRITICAL when component is DOWN', () => {
    const result = evaluateComponentHealth({
      operationalState: 'DOWN',
      integrationStatus: 'HEALTHY',
    });

    expect(result.status).toBe('CRITICAL');
  });

  it('returns UNKNOWN when no health data exists', () => {
    const result = evaluateComponentHealth({
      operationalState: null,
      integrationStatus: 'HEALTHY',
    });

    expect(result.status).toBe('UNKNOWN');
  });

  it('returns UNKNOWN when integration is down', () => {
    const result = evaluateComponentHealth({
      operationalState: 'UP',
      integrationStatus: 'FAILED',
    });

    expect(result.status).toBe('UNKNOWN');
  });
});
