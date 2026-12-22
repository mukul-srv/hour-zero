// Live mode: turns CISA KEV entries into feed items, using OSV for aliases and the npm package.
// OSV's CVE records carry only git ranges; the npm package is in the GHSA record the CVE lists as an alias.
// Entries with no npm package are skipped and counted. Lookup failures are reported, never treated as "not npm".
import type { SeedItem } from '../seed.js';
import { fetchKev, type KevEntry } from './kev.js';
import { fetchOsv, OsvNotFound, reason, type OsvRecord } from './osv.js';

/** How many of the newest KEV entries are looked up. npm entries are rare: the newest 20 held one on 2026-12-22. */
export const SCAN_LIMIT = 50;
const MAX_FAILURES_IN_A_ROW = 5;

type Affected = NonNullable<OsvRecord['affected']>[number];
const npmAffected = (osv: OsvRecord): Affected[] => (osv.withdrawn === undefined ? (osv.affected ?? []) : []).filter((a) => a.package?.ecosystem === 'npm');

/**
 * One advisory holds one package: the first npm package that `installed` matches, else the first listed.
 * All version ranges of that package are kept. Other packages are named in the summary.
 */
export function toItem(kev: KevEntry, osv: OsvRecord, index: number, installed: (name: string) => boolean = () => false): SeedItem | undefined {
  const npm = npmAffected(osv);
  const names = [...new Set(npm.map((a) => a.package!.name))];
  const name = names.find(installed) ?? names[0];
  if (name === undefined) return undefined;
  const ranges: Array<{ introduced: string; fixed?: string }> = [];
  const notes: string[] = [];
  for (const range of npm.filter((a) => a.package!.name === name).flatMap((a) => a.ranges ?? [])) {
    if (range.type === 'GIT') continue;
    for (const e of range.events) {
      if (e.introduced !== undefined) ranges.push({ introduced: e.introduced });
      else if (e.fixed !== undefined && ranges.length > 0) ranges[ranges.length - 1]!.fixed = e.fixed;
      // The contract has no inclusive upper bound: the range stays open (over-reports, never under-reports).
      else if (e.last_affected !== undefined) notes.push(`upper bound last_affected ${e.last_affected} not applied`);
    }
  }
  const others = names.filter((n) => n !== name);
  if (others.length > 0) notes.push(`also affects ${others.join(', ')}; not analysed`);
  return {
    feedItemId: `live-${kev.cveID}`,
    replayOffsetMin: index,
    deliveredAs: kev.cveID,
    canonicalId: kev.cveID,
    aliases: [...new Set([kev.cveID, ...(osv.id.startsWith('GHSA-') ? [osv.id] : []), ...(osv.aliases ?? [])])],
    class: 'vulnerability',
    package: { ecosystem: 'npm', name },
    affected: ranges,
    summary: [osv.summary ?? kev.vulnerabilityName, ...notes.map((n) => `(${n})`)].join(' '),
    kev: { dateAdded: kev.dateAdded, dueDate: kev.dueDate, knownRansomwareCampaignUse: kev.knownRansomwareCampaignUse, catalogName: kev.vulnerabilityName },
    expected: { perRelease: {}, newAwarenessEntry: true },
  };
}

export interface LiveScan {
  items: SeedItem[];
  kevTotal: number;
  scanned: number;
  /** OSV answered 404 for the CVE id. */
  notInOsv: number;
  /** OSV knows the id, but neither it nor its GHSA aliases name an npm package. */
  notNpm: number;
  /** One message per entry whose lookup failed (network, timeout, HTTP error). These are unknown, not skipped. */
  failed: string[];
}

/** The CVE record if it names an npm package, else the first GHSA alias that does. */
async function npmRecord(cveID: string): Promise<OsvRecord> {
  const cve = await fetchOsv(cveID);
  if (npmAffected(cve).length > 0) return cve;
  for (const alias of cve.aliases?.filter((a) => a.startsWith('GHSA-')) ?? []) {
    try {
      const ghsa = await fetchOsv(alias);
      if (npmAffected(ghsa).length > 0) return ghsa;
    } catch (e) {
      if (!(e instanceof OsvNotFound)) throw e;
    }
  }
  return cve;
}

/** Looks up the newest `limit` KEV entries and returns those that are npm packages, with counts for the rest. */
export async function liveItems(limit = SCAN_LIMIT, installed?: (name: string) => boolean): Promise<LiveScan> {
  const all = (await fetchKev()).sort((a, b) => b.dateAdded.localeCompare(a.dateAdded));
  const entries = all.slice(0, limit);
  const scan: LiveScan = { items: [], kevTotal: all.length, scanned: entries.length, notInOsv: 0, notNpm: 0, failed: [] };
  let inARow = 0;
  for (const kev of entries) {
    try {
      const item = toItem(kev, await npmRecord(kev.cveID), 0, installed);
      if (item === undefined) scan.notNpm++;
      else scan.items.push(item);
      inARow = 0;
    } catch (e) {
      if (e instanceof OsvNotFound) {
        scan.notInOsv++;
        inARow = 0;
        continue;
      }
      scan.failed.push(reason(e));
      if (++inARow >= MAX_FAILURES_IN_A_ROW) throw new Error(`live feed stopped: ${inARow} OSV lookups failed in a row, last: ${reason(e)}`, { cause: e });
    }
  }
  return scan;
}

/** Plain lines for the console. Throws when nothing was found but lookups failed: that is not an empty result. */
export function describeScan(scan: LiveScan): string[] {
  const counts = `${scan.items.length} npm, ${scan.notNpm} not npm, ${scan.notInOsv} not in OSV, ${scan.failed.length} failed`;
  const head = `live: newest ${scan.scanned} of ${scan.kevTotal} KEV entries: ${counts}`;
  if (scan.failed.length > 0 && scan.items.length === 0) throw new Error(`${head}. No result: ${scan.failed.join('; ')}`);
  return [
    head,
    ...scan.failed.map((f) => `live: WARNING ${f}`),
    ...(scan.failed.length > 0 ? ['live: WARNING the result is INCOMPLETE; restart to retry the failed lookups'] : []),
    ...scan.items.map((i) => `live: ${i.canonicalId} ${i.package.name}`),
    ...(scan.items.length === 0 ? [`live: no npm advisory in the newest ${scan.scanned} KEV entries; nothing to process`] : []),
  ];
}
