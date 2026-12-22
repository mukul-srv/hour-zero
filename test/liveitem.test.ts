import { describe, expect, it } from 'vitest';
import { afterEach, vi } from 'vitest';
import { describeScan, liveItems, toItem } from '../src/feed/live.js';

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
    const scan = await liveItems(5);
    expect(scan.items.map((i) => i.canonicalId)).toEqual(['CVE-A']);
    expect(scan).toMatchObject({ scanned: 3, notInOsv: 1, notNpm: 1, failed: [] });
  });

  const answer = (body: unknown, status = 200) => Promise.resolve({ ok: status === 200, status, json: () => Promise.resolve(body) });
  const feed = (ids: string[], osv: (url: string) => Promise<unknown>) =>
    vi.stubGlobal('fetch', vi.fn((url: string) => (url.includes('known_exploited') ? answer({ vulnerabilities: ids.map((cveID) => ({ ...kev, cveID })) }) : osv(url))));
  const npm = (name: string, fixed: string) => ({ package: { ecosystem: 'npm', name }, ranges: [{ type: 'SEMVER', events: [{ introduced: '0' }, { fixed }] }] });

  it('follows the GHSA alias, keeps every range and prefers the installed package', async () => {
    feed(['CVE-A'], (url) =>
      url.includes('GHSA') ? answer({ id: 'GHSA-1', affected: [npm('a', '1.0.0'), npm('b', '2.0.0'), npm('b', '3.0.0')] }) : answer({ id: 'CVE-A', aliases: ['GHSA-1'] }),
    );
    const [item] = (await liveItems(5, (n) => n === 'b')).items;
    expect(item?.package.name).toBe('b');
    expect(item?.affected.map((r) => r.fixed)).toEqual(['2.0.0', '3.0.0']);
    expect(item?.aliases).toEqual(['CVE-A', 'GHSA-1']);
    expect(item?.summary).toContain('also affects a');
  });

  it('reports a network failure and does not call that an empty result', async () => {
    feed(['CVE-A'], () => Promise.reject(new TypeError('fetch failed', { cause: { code: 'ENOTFOUND' } })));
    const scan = await liveItems(5);
    expect(scan.failed).toEqual(['OSV fetch failed for CVE-A: fetch failed: ENOTFOUND']);
    expect(() => describeScan(scan)).toThrow(/No result/);
  });

  it('stops after repeated failures', async () => {
    feed(['1', '2', '3', '4', '5', '6'], () => answer({}, 500));
    await expect(liveItems(6)).rejects.toThrow(/in a row/);
  });

  it('says so when there is nothing to process, and flags a partial result', async () => {
    const scan = { items: [], kevTotal: 9, scanned: 2, notInOsv: 1, notNpm: 1, failed: [] };
    expect(describeScan(scan).join('\n')).toContain('nothing to process');
    const partial = { ...scan, items: [toItem(kev, { id: 'x', affected: [npm('a', '1.0.0')] }, 0)!], failed: ['boom'] };
    expect(describeScan(partial).join('\n')).toContain('INCOMPLETE');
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
