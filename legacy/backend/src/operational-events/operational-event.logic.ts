export type OperationalClassification =
  | 'IGNORE'
  | 'INFO'
  | 'WARNING'
  | 'CRITICAL';

export interface OperationalEventRule {
  id: string;
  matchConfig: Record<string, unknown>;
  classification: OperationalClassification;
  reasonTemplate?: string | null;
}

export interface OperationalEventInput {
  eventType: string;
  externalCode?: string;
  message?: string;
}

export interface OperationalEventDecision {
  classification: OperationalClassification;
  matchedRuleId: string | null;
  reason: string;
}

export function classifyOperationalEvent(
  event: OperationalEventInput,
  rules: OperationalEventRule[],
): OperationalEventDecision {
  for (const rule of rules) {
    const expectedCode =
      rule.matchConfig.external_code;

    const messageContains = rule.matchConfig.message_contains;

    if (
      typeof expectedCode === 'string' &&
      expectedCode === event.externalCode &&
      (
        typeof messageContains !== 'string' ||
        (
          typeof event.message === 'string' &&
          event.message.toLowerCase().includes(
            messageContains.toLowerCase()
          )
        )
      )
    ) {
      return {
        classification: rule.classification,
        matchedRuleId: rule.id,
        reason:
          rule.reasonTemplate ??
          'Matched operational event rule.',
      };
    }
  }

  return {
    classification: 'INFO',
    matchedRuleId: null,
    reason: 'No matching classification rule.',
  };
}
