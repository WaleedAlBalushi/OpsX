import {
  describe,
  expect,
  it,
} from 'vitest';

import {
  findAffectedComponents,
} from './dependency-impact.logic';

describe('DEPENDENCY_IMPACT', () => {
  const dependencies = [
    {
      dependentId: 'COLLECTOR-01',
      dependencyId: 'VPN-01',
    },
    {
      dependentId: 'SERVER-04',
      dependencyId: 'COLLECTOR-01',
    },
  ];

  it('finds directly affected component', () => {
    const result = findAffectedComponents(
      'COLLECTOR-01',
      dependencies,
    );

    expect(result).toContain('SERVER-04');
  });

  it('finds transitive impact', () => {
    const result = findAffectedComponents(
      'VPN-01',
      dependencies,
    );

    expect(result).toContain('COLLECTOR-01');
    expect(result).toContain('SERVER-04');
  });

  it('returns no impact when nothing depends on component', () => {
    const result = findAffectedComponents(
      'SERVER-04',
      dependencies,
    );

    expect(result).toEqual([]);
  });

  it('does not duplicate affected components', () => {
    const result = findAffectedComponents(
      'VPN-01',
      dependencies,
    );

    expect(new Set(result).size).toBe(result.length);
  });
});
