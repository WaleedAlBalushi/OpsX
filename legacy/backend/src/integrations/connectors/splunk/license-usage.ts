
export function buildLicenseUsageTodaySearch(index: string): string {
  if (!/^[a-zA-Z0-9_-]+$/.test(index)) {
    throw new Error('Invalid Splunk index.');
  }

  return (
    'search index=_internal earliest=@d latest=now ' +
    'source=*license_usage.log type=Usage ' +
    `idx=${index} ` +
    '| stats sum(b) as usageBytes count as sampleCount'
  );
}

export function buildHostLicenseUsageTodaySearch(index: string): string {
  if (!/^[a-zA-Z0-9_-]+$/.test(index)) {
    throw new Error('Invalid Splunk index.');
  }
  return (
    'search index=_internal earliest=@d latest=now ' +
    `source=*license_usage.log* type=Usage idx=${index} ` +
    '| eval usageHost=if(isnull(h) OR len(trim(h))=0,' +
    '"__UNATTRIBUTED__",h) ' +
    '| stats sum(b) as usageBytes count as sampleCount by usageHost'
  );
}
