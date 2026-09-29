import {
  describe,
  expect,
  it,
} from 'vitest';

import {
  classifyOperationalEvent,
  OperationalEventRule,
} from './operational-event.logic';

const rules: OperationalEventRule[] = [
  {
    id: 'rule-ignore',
    matchConfig: {
      external_code: 'KNOWN_NOISE',
    },
    classification: 'IGNORE',
    reasonTemplate: 'Known operational noise.',
  },
  {
    id: 'rule-critical',
    matchConfig: {
      external_code: 'INDEXING_FAILURE',
    },
    classification: 'CRITICAL',
    reasonTemplate:
      'Indexer processing failure requires attention.',
  },
];

describe('Operational Event Classification', () => {
  it('returns IGNORE for known noise', () => {
    const result = classifyOperationalEvent(
      {
        eventType: 'SIEM_ERROR',
        externalCode: 'KNOWN_NOISE',
      },
      rules,
    );

    expect(result.classification).toBe('IGNORE');
  });

  it('returns CRITICAL for indexing failure', () => {
    const result = classifyOperationalEvent(
      {
        eventType: 'SIEM_ERROR',
        externalCode: 'INDEXING_FAILURE',
      },
      rules,
    );

    expect(result.classification).toBe('CRITICAL');
  });

  it('returns INFO when no rule matches', () => {
    const result = classifyOperationalEvent(
      {
        eventType: 'PLATFORM_INFO',
        externalCode: 'NORMAL_EVENT',
      },
      rules,
    );

    expect(result.classification).toBe('INFO');
    expect(result.matchedRuleId).toBeNull();
  });
});
