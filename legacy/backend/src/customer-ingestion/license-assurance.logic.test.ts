import { describe, expect, it } from 'vitest';
import { evaluateLicense } from './license-assurance.logic';

describe('Customer license assurance', () => {
  const base = {
    limitGbDay: 1,
    warningPercent: 80,
  };

  it('detects an exceeded limit', () => {
    expect(evaluateLicense({
      ...base, attributedBytes: 1_200_000_000,
    }).status).toBe('CRITICAL');
  });

  it('detects an approaching limit', () => {
    expect(evaluateLicense({
      ...base, attributedBytes: 850_000_000,
    }).status).toBe('WARNING');
  });

  it('does not report healthy on partial evidence', () => {
    expect(evaluateLicense({
      ...base, attributedBytes: 200_000_000,
    }).status).toBe('UNKNOWN');
  });

  it('rejects missing customer limits', () => {
    expect(evaluateLicense({
      ...base, limitGbDay: null, attributedBytes: 500,
    }).status).toBe('UNKNOWN');
  });

  it('rejects missing measurements', () => {
    expect(evaluateLicense({
      ...base, attributedBytes: null,
    }).status).toBe('UNKNOWN');
  });
});
