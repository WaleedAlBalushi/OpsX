export type LicenseStatus = 'CRITICAL' | 'WARNING' | 'UNKNOWN';

export interface LicenseInput {
  attributedBytes: number | null;
  limitGbDay: number | null;
  warningPercent: number;
}

export function evaluateLicense(input: LicenseInput): {
  status: LicenseStatus;
  usagePercent: number | null;
  reason: string;
} {
  const { attributedBytes, limitGbDay, warningPercent } = input;

  if (limitGbDay === null || !Number.isFinite(limitGbDay) ||
      limitGbDay <= 0 || !Number.isFinite(warningPercent) ||
      warningPercent < 0 || warningPercent > 100) {
    return {
      status: 'UNKNOWN',
      usagePercent: null,
      reason: 'A valid customer licence limit is not configured.',
    };
  }

  if (attributedBytes === null || !Number.isFinite(attributedBytes) ||
      attributedBytes < 0) {
    return {
      status: 'UNKNOWN',
      usagePercent: null,
      reason: 'Reliable licence usage evidence is unavailable.',
    };
  }

  const usagePercent = (attributedBytes / 1e9 / limitGbDay) * 100;

  if (usagePercent > 100) {
    return {
      status: 'CRITICAL',
      usagePercent,
      reason: 'Attributed ingestion alone exceeds the configured limit.',
    };
  }

  if (usagePercent >= warningPercent) {
    return {
      status: 'WARNING',
      usagePercent,
      reason: 'Attributed ingestion has reached the warning threshold.',
    };
  }

  return {
    status: 'UNKNOWN',
    usagePercent,
    reason: 'Partial attribution cannot confirm usage is within the limit.',
  };
}
