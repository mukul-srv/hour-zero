import { describe, expect, it } from 'vitest';
import { toItem } from '../src/feed/live.js';

const kev = { cveID: 'CVE-1', vendorProject: 'v', product: 'p', dateAdded: '2026-01-01', dueDate: '2026-01-02', knownRansomwareCampaignUse: 'Unknown', vulnerabilityName: 'Name' };

describe('live toItem', () => {
  it('maps an npm OSV record to a feed item with ranges and aliases', () => {
    const item = toItem(kev, { id: 'GHSA-1', aliases: ['CVE-1', 'GHSA-1'], summary: 's', affected: [{ package: { ecosystem: 'npm', name: 'foo' }, ranges: [{ events: [{ introduced: '0' }, { fixed: '1.2.3' }] }] }] }, 0);
    expect(item?.package.name).toBe('foo');
    expect(item?.affected).toEqual([{ introduced: '0', fixed: '1.2.3' }]);
    expect(item?.aliases).toEqual(['CVE-1', 'GHSA-1']);
  });
  it('skips non-npm records', () => {
    expect(toItem(kev, { id: 'x', affected: [{ package: { ecosystem: 'PyPI', name: 'foo' } }] }, 0)).toBeUndefined();
  });
});
