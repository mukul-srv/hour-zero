import { describe, expect, it } from 'vitest';
import { afterEach, vi } from 'vitest';
import { liveItems, toItem } from '../src/feed/live.js';

afterEach(() => vi.unstubAllGlobals());

const kev = { cveID: 'CVE-1', vendorProject: 'v', product: 'p', dateAdded: '2026-01-01', dueDate: '2026-01-02', knownRansomwareCampaignUse: 'Unknown', vulnerabilityName: 'Name' };

describe('liveItems', () => {
  it('keeps npm entries, skips unknown ids and non-npm records', async () => {
    const entries = [
      { ...kev, cveID: 'CVE-A', dateAdded: '2026-03-01' },
      { ...kev, cveID: 'CVE-B', dateAdded: '2026-02-01' },
      { ...kev, cveID: 'CVE-C', dateAdded: '2026-01-01' },
    ];
    const npm = { id: 'x', affected: [{ package: { ecosystem: 'npm', name: 'foo' } }] };
    vi.stubGlobal('fetch', vi.fn((url: string) => {
      if (url.includes('known_exploited')) return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ vulnerabilities: entries }) });
      if (url.includes('CVE-A')) return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(npm) });
      if (url.includes('CVE-B')) return Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve({}) });
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ id: 'y', affected: [{ package: { ecosystem: 'PyPI', name: 'p' } }] }) });
    }));
    const items = await liveItems(5);
    expect(items.map((i) => i.canonicalId)).toEqual(['CVE-A']);
  });
});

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
