// Live mode: turns CISA KEV entries into feed items, using OSV for aliases and the npm package.
// Entries OSV does not know as npm packages are skipped. Dedupe stays in the Watcher.
import type { SeedItem } from '../seed.js';
import { fetchKev, type KevEntry } from './kev.js';
import { fetchOsv, type OsvRecord } from './osv.js';

export function toItem(kev: KevEntry, osv: OsvRecord, index: number): SeedItem | undefined {
  const affected = osv.affected?.find((a) => a.package?.ecosystem === 'npm');
  if (affected?.package === undefined) return undefined;
  const ranges = (affected.ranges ?? []).flatMap((r) => r.events).reduce<Array<{ introduced: string; fixed?: string }>>((acc, e) => {
    if (e.introduced !== undefined) acc.push({ introduced: e.introduced });
    else if (e.fixed !== undefined && acc.length > 0) acc[acc.length - 1]!.fixed = e.fixed;
    return acc;
  }, []);
  return {
    feedItemId: `live-${kev.cveID}`,
    replayOffsetMin: index,
    deliveredAs: kev.cveID,
    canonicalId: kev.cveID,
    aliases: [...new Set([kev.cveID, ...(osv.aliases ?? [])])],
    class: 'vulnerability',
    package: { ecosystem: 'npm', name: affected.package.name },
    affected: ranges,
    summary: osv.summary ?? kev.vulnerabilityName,
    kev: { dateAdded: kev.dateAdded, dueDate: kev.dueDate, knownRansomwareCampaignUse: kev.knownRansomwareCampaignUse, catalogName: kev.vulnerabilityName },
    expected: { perRelease: {}, newAwarenessEntry: true },
  };
}

/** Newest `limit` KEV entries that are npm packages. */
export async function liveItems(limit = 20): Promise<SeedItem[]> {
  const entries = (await fetchKev()).sort((a, b) => b.dateAdded.localeCompare(a.dateAdded)).slice(0, limit);
  const items: SeedItem[] = [];
  for (const kev of entries) {
    try {
      const item = toItem(kev, await fetchOsv(kev.cveID), 0);
      if (item !== undefined) items.push(item);
    } catch {
      // OSV does not know this id: skip it.
    }
  }
  return items;
}
