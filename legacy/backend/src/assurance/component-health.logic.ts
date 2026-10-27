export type ComponentHealthStatus =
  | 'HEALTHY'
  | 'WARNING'
  | 'CRITICAL'
  | 'UNKNOWN';

export type ComponentHealthConfidence =
  | 'COMPLETE'
  | 'PARTIAL'
  | 'STALE'
  | 'UNAVAILABLE';

export interface ComponentHealthInput {
  operationalState?: string | null;
  integrationStatus?: string | null;
}

export interface ComponentHealthDecision {
  status: ComponentHealthStatus;
  confidence: ComponentHealthConfidence;
  reason: string;
}

export function evaluateComponentHealth(
  input: ComponentHealthInput,
): ComponentHealthDecision {
  if (
    input.integrationStatus &&
    input.integrationStatus !== 'HEALTHY'
  ) {
    return {
      status: 'UNKNOWN',
      confidence: 'UNAVAILABLE',
      reason:
        'Integration is unavailable, so component health cannot be determined.',
    };
  }

  if (!input.operationalState) {
    return {
      status: 'UNKNOWN',
      confidence: 'UNAVAILABLE',
      reason:
        'No component health observation is available.',
    };
  }

  const state =
    input.operationalState.toUpperCase();

  if (state === 'DOWN') {
    return {
      status: 'CRITICAL',
      confidence: 'COMPLETE',
      reason: 'Component is down.',
    };
  }

  if (state === 'DEGRADED') {
    return {
      status: 'WARNING',
      confidence: 'COMPLETE',
      reason: 'Component is degraded.',
    };
  }

  if (state === 'UP') {
    return {
      status: 'HEALTHY',
      confidence: 'COMPLETE',
      reason: 'Component is operational.',
    };
  }

  return {
    status: 'UNKNOWN',
    confidence: 'PARTIAL',
    reason:
      `Unknown component state: ${input.operationalState}.`,
  };
}
