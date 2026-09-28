export type AssuranceStatus =
  | 'HEALTHY'
  | 'WARNING'
  | 'CRITICAL'
  | 'UNKNOWN';

export type DataConfidence =
  | 'COMPLETE'
  | 'PARTIAL'
  | 'STALE'
  | 'UNAVAILABLE';

export interface SourceFreshnessInput {
  maxAgeMinutes: number;
  now: Date;
  integrationStatus?: string | null;
  integrationError?: string | null;
  lastEventAt?: Date | null;
}

export interface SourceFreshnessDecision {
  status: AssuranceStatus;
  confidence: DataConfidence;
  reason: string;
  actualSnapshot: Record<string, unknown>;
}

export function evaluateSourceFreshness(
  input: SourceFreshnessInput,
): SourceFreshnessDecision {
  if (
    input.integrationStatus &&
    input.integrationStatus !== 'HEALTHY'
  ) {
    return {
      status: 'UNKNOWN',
      confidence: 'UNAVAILABLE',
      reason:
        'Integration is unavailable, so source freshness cannot be determined.',
      actualSnapshot: {
        integrationStatus: input.integrationStatus,
        integrationError: input.integrationError ?? null,
      },
    };
  }

  if (!input.lastEventAt) {
    return {
      status: 'UNKNOWN',
      confidence: 'UNAVAILABLE',
      reason: 'No last-event observation is available.',
      actualSnapshot: {
        lastEventAt: null,
      },
    };
  }

  const ageMinutes =
    (input.now.getTime() -
      input.lastEventAt.getTime()) /
    1000 /
    60;

  if (ageMinutes > input.maxAgeMinutes) {
    return {
      status: 'CRITICAL',
      confidence: 'COMPLETE',
      reason:
        `Source exceeded freshness threshold. ` +
        `Age: ${ageMinutes.toFixed(1)} minutes. ` +
        `Maximum: ${input.maxAgeMinutes} minutes.`,
      actualSnapshot: {
        lastEventAt:
          input.lastEventAt.toISOString(),
        ageMinutes,
      },
    };
  }

  return {
    status: 'HEALTHY',
    confidence: 'COMPLETE',
    reason:
      `Source is reporting within the ` +
      `${input.maxAgeMinutes}-minute freshness threshold.`,
    actualSnapshot: {
      lastEventAt:
        input.lastEventAt.toISOString(),
      ageMinutes,
    },
  };
}
