import { describe, expect, it } from 'vitest';
import { afterEach, vi } from 'vitest';
import { describeScan, liveItems, toItem, toItems } from '../src/feed/live.js';
import { tmp } from './helpers.js';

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

  it('delivers both installed packages under one CVE, independent of record order', async () => {
    const affected = [npm('a', '1.0.0'), npm('@org/b', '2.0.0')];
    feed(['CVE-1'], (url) => url.includes('GHSA') ? answer({ id: 'GHSA-1', affected: affected.slice(1) }) : answer({ id: 'CVE-1', affected: affected.slice(0, 1), aliases: ['GHSA-1'] }));
    const { items } = await liveItems(5, () => true);
    expect(items.map((i) => i.package.name)).toEqual(['a', '@org/b']);
    expect(items.map((i) => i.canonicalId)).toEqual(['CVE-1', 'CVE-1']);
    expect(new Set(items.map((i) => i.feedItemId)).size).toBe(2);
    const again = toItems(kev, { id: 'GHSA-1', affected: [...affected].reverse() }, 1);
    expect(again.map((i) => i.feedItemId).reverse()).toEqual(items.map((i) => i.feedItemId));
  });

  it('redelivers changed ranges and late aliases but only revises changed package evidence', () => {
    const original = { id: 'CVE-1', affected: [npm('a', '1.0.0')] };
    const first = toItem(kev, original, 0)!;
    const changed = toItem(kev, { ...original, affected: [npm('a', '1.0.1')] }, 0)!;
    const alias = toItem(kev, { ...original, aliases: ['GHSA-1'] }, 0)!;
    expect(changed.revision).not.toBe(first.revision);
    expect(alias.revision).toBe(first.revision);
    expect(new Set([first, alias, changed].map((i) => i.feedItemId)).size).toBe(3);
  });

  it('rescans beyond 50 arrivals, tracks missing IDs and recovers after a missed snapshot', async () => {
    const run = tmp();
    const poll = () => liveItems(undefined, undefined, run);
    const record = () => answer({ id: 'CVE', affected: [npm('a', '1.0.0')] });
    feed(['old'], record);
    await poll();
    const arrivals = Array.from({ length: 54 }, (_, n) => `CVE-${n}`);
    feed(arrivals, record);
    const scan = await poll();
    expect(scan.coverage).toEqual({ kevTotal: 54, scanned: 54, failed: 0, skipped: 0, stale: 1, unresolved: 1 });
    expect(describeScan(scan).join('\n')).toContain('INCOMPLETE');
    feed([...arrivals, 'old'], record);
    const recovered = await poll();
    expect(recovered.coverage).toMatchObject({ scanned: 55, stale: 0, unresolved: 0 });
    expect(recovered.items.at(-1)?.canonicalId).toBe('old');
  });

  it('counts unresolved CVEs separately from package deliveries and skipped entries', async () => {
    feed(['CVE-1', 'CVE-2', 'CVE-3', 'CVE-4'], (url) => {
      if (url.endsWith('1')) return answer({ id: 'CVE-1', affected: [{ package: { ecosystem: 'npm', name: 'p' } }, npm('q', '2.0.0')] });
      if (url.endsWith('2')) return answer({}, 404);
      return answer({}, 500);
    });
    const scan = await liveItems(3);
    expect(scan.items).toHaveLength(2);
    expect(scan.coverage).toEqual({ kevTotal: 4, scanned: 3, failed: 1, skipped: 1, stale: 0, unresolved: 4 });
  });

  it('keeps known evidence but counts missing GHSA aliases as unresolved, never not npm', async () => {
    feed(['CVE-A', 'CVE-B'], (url) => url.includes('GHSA') ? answer({}, 404) : answer({
      id: 'CVE', aliases: ['GHSA-missing'], affected: url.endsWith('A') ? [npm('a', '1.0.0')] : [],
    }));
    const scan = await liveItems();
    expect(scan).toMatchObject({ notInOsv: 1, notNpm: 0, coverage: { unresolved: 2 } });
    expect(scan.items[0]).toMatchObject({ affected: [{ fixed: '1.0.0' }], unsupportedEvidence: ['Missing OSV alias: GHSA-missing'] });
  });

  it('reports a network failure and does not call that an empty result', async () => {
    feed(['CVE-A'], () => Promise.reject(new TypeError('fetch failed', { cause: { code: 'ENOTFOUND' } })));
    const scan = await liveItems(5);
    expect(scan.failed).toEqual(['OSV fetch failed for CVE-A: fetch failed: ENOTFOUND']);
    expect(() => describeScan(scan)).toThrow(/No result/);
  });

  it('bounds concurrent requests without reordering deliveries', async () => {
    const ids = Array.from({ length: 12 }, (_, i) => `CVE-${i}`);
    let active = 0;
    let peak = 0;
    feed(ids, async () => {
      peak = Math.max(peak, ++active);
      await new Promise(resolve => setTimeout(resolve, active === 1 ? 10 : 1));
      active--;
      return answer({ id: 'x', affected: [npm('a', '1.0.0')] });
    });
    expect((await liveItems()).items.map(item => item.canonicalId)).toEqual(ids);
    expect(peak).toBe(4);
  });

  it('shares the request budget across alias lookups and resets failures in feed order', async () => {
    let active = 0;
    let peak = 0;
    feed(['1', '2', 'CVE-A', '4', '5', '6', '7'], async url => {
      if (url.includes('CVE-A')) return answer({ id: 'CVE-A', aliases: Array.from({ length: 8 }, (_, i) => `GHSA-${i}`) });
      if (!url.includes('GHSA-')) return answer({}, 500);
      peak = Math.max(peak, ++active);
      await new Promise(resolve => setTimeout(resolve, 5));
      active--;
      return answer({ id: 'x', affected: [npm('a', '1.0.0')] });
    });
    expect((await liveItems()).failed).toHaveLength(6);
    expect(peak).toBe(4);
  });

  it('stops after repeated failures', async () => {
    let calls = 0;
    feed(['1', '2', '3', '4', '5', '6'], () => { calls++; return answer({}, 500); });
    await expect(liveItems(6)).rejects.toThrow(/in a row/);
    expect(calls).toBe(5);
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
