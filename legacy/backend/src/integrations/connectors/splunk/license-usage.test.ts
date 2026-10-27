
import { describe, expect, it } from 'vitest';
import { buildLicenseUsageTodaySearch, buildHostLicenseUsageTodaySearch } from './license-usage';

describe('Splunk licensing search', () => {
  it('queries actual daily license usage', () => {
    const query = buildLicenseUsageTodaySearch('opsx_sim_live');
    expect(query).toContain('earliest=@d');
    expect(query).toContain('type=Usage');
    expect(query).toContain('idx=opsx_sim_live');
    expect(query).toContain('sum(b)');
  });

  it('rejects unsafe index names', () => {
    expect(() =>
      buildLicenseUsageTodaySearch('main | delete')
    ).toThrow();
  });
});

describe('host-level licensing', () => {
  it('groups licensed bytes by host', () => {
    const query = buildHostLicenseUsageTodaySearch('opsx_sim_live');
    expect(query).toContain('earliest=@d');
    expect(query).toContain('by usageHost');
    expect(query).toContain('sum(b)');
    expect(query).toContain('__UNATTRIBUTED__');
  });

  it('rejects unsafe indexes', () => {
    expect(() =>
      buildHostLicenseUsageTodaySearch('index | delete')
    ).toThrow();
  });
});
