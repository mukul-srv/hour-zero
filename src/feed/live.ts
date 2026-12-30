// One delivery per npm package; the Watcher owns the common awareness clock.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { FeedCoverage, SeedItem } from '../seed.js';
import { validRange, validVersion } from '../sample/semver.js';
import { fetchKev, type KevEntry } from './kev.js';
import { fetchOsv, OsvNotFound, reason, type OsvRecord } from './osv.js';

const MAX_FAILURES_IN_A_ROW = 5;

// Persisted IDs must retain UTF-16 order across machine locales and older runs.
function compareEvidence(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}
type Affected = NonNullable<OsvRecord['affected']>[number];
type LiveRecord = OsvRecord & { missingAliases?: string[] };
type Range = SeedItem['affected'][number];
const npmAffected = (osv: OsvRecord): Affected[] => (osv.withdrawn === undefined ? (osv.affected ?? []) : []).filter((a) => a.package?.ecosystem === 'npm');
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

// Never pair an endpoint with an introduction from another OSV range.
function intervals({ type, events }: NonNullable<Affected['ranges']>[number]): Range[] | undefined {
  if (type !== undefined && type !== 'SEMVER' && type !== 'ECOSYSTEM') return;
  if (!Array.isArray(events) || !events.length) return;
  const ranges: Range[] = [];
  let open: Range | undefined;
  for (const event of events) {
    if (!event || Object.keys(event).length !== 1) return;
    if (event.introduced !== undefined) {
      if (open) return;
      open = { introduced: event.introduced };
      ranges.push(open);
    } else {
      if (!open) return;
      if (event.fixed !== undefined) open.fixed = event.fixed;
      else if (event.last_affected !== undefined) open.lastAffected = event.last_affected;
      else if (event.limit !== undefined) open.limit = event.limit;
      else return;
      open = undefined;
    }
  }
  return ranges.every(validRange) ? ranges : undefined;
}

function evidenceFor(records: Affected[], missingAliases: string[] = []) {
  const affected: Range[] = [];
  const versions = new Set<string>();
  const unsupportedEvidence = missingAliases.map((id) => `Missing OSV alias: ${id}`);
  for (const { ranges = [], versions: listed = [] } of records) {
    if (!Array.isArray(listed) || !Array.isArray(ranges)) {
      unsupportedEvidence.push('Malformed OSV affected entry');
      continue;
    }
    if (!ranges.length && !listed.length) unsupportedEvidence.push('No OSV version evidence');
    for (const version of listed) {
      if (validVersion(version)) versions.add(version);
      else unsupportedEvidence.push(`Invalid OSV version: ${version}`);
    }
    for (const range of ranges) {
      const parsed = range && intervals(range);
      if (parsed) affected.push(...parsed);
      else unsupportedEvidence.push(`Unsupported or malformed ${range?.type ?? 'npm'} range: ${JSON.stringify(range?.events)}`);
    }
  }
  return {
    affected,
    ...(versions.size && { versions: [...versions].sort(compareEvidence) }),
    ...(unsupportedEvidence.length && { unsupportedEvidence: unsupportedEvidence.sort(compareEvidence) }),
  };
}

export function toItems(kev: KevEntry, osv: LiveRecord, index: number, installed?: (name: string) => boolean): SeedItem[] {
  const npm = npmAffected(osv);
  const names = [...new Set(npm.map((a) => a.package!.name))];
  if (names.some((name) => typeof name !== 'string' || !name.trim())) throw new Error(`Missing npm package name for ${kev.cveID}`);
  if (installed) names.sort((a, b) => Number(installed(b)) - Number(installed(a)));
  const aliases = [...new Set([kev.cveID, ...(osv.id.startsWith('GHSA-') ? [osv.id] : []), ...(osv.aliases ?? [])])];
  return names.map((name) => {
    const evidence = evidenceFor(npm.filter((a) => a.package!.name === name), osv.missingAliases);
    const revision = digest({ name, ...evidence, affected: evidence.affected.map((r) => JSON.stringify(r)).sort(compareEvidence) });
    const others = names.filter((n) => n !== name);
    return {
      feedItemId: `live-${kev.cveID}-${digest([revision, [...aliases].sort(compareEvidence)])}`,
      revision,
      replayOffsetMin: index,
      deliveredAs: kev.cveID,
      canonicalId: kev.cveID,
      aliases,
      class: 'vulnerability',
      package: { ecosystem: 'npm', name },
      ...evidence,
      summary: (osv.summary ?? kev.vulnerabilityName) + (others.length ? ` (also affects ${others.join(', ')})` : ''),
      kev: { dateAdded: kev.dateAdded, dueDate: kev.dueDate, knownRansomwareCampaignUse: kev.knownRansomwareCampaignUse, catalogName: kev.vulnerabilityName },
      expected: { perRelease: {}, newAwarenessEntry: true },
    };
  });
}

/** Single-package callers only; the live scan uses every delivery. */
export function toItem(...args: Parameters<typeof toItems>): SeedItem | undefined {
  return toItems(...args)[0];
}

export interface LiveScan {
  coverage?: FeedCoverage;
  items: SeedItem[];
  kevTotal: number;
  scanned: number;
  notInOsv: number;
  notNpm: number;
  failed: string[];
}

/** A CVE may split its npm evidence across several GHSA aliases. */
async function npmRecord(cveID: string, lookup: typeof fetchOsv): Promise<LiveRecord> {
  const cve = await lookup(cveID);
  if (cve.withdrawn !== undefined) return cve;
  const affected = npmAffected(cve);
  const missingAliases: string[] = [];
  const aliases = new Set(cve.aliases);
  let summary = cve.summary;
  const ids = [...aliases].filter(id => id.startsWith('GHSA-'));
  const records = await Promise.allSettled(ids.map(id => lookup(id)));
  for (const [i, result] of records.entries()) {
    if (result.status === 'rejected') {
      if (!(result.reason instanceof OsvNotFound)) throw result.reason;
      missingAliases.push(ids[i]!);
      continue;
    }
    const npm = npmAffected(result.value);
    if (!npm.length) continue;
    affected.push(...npm);
    summary ??= result.value.summary;
    for (const id of result.value.aliases ?? []) aliases.add(id);
  }
  if (missingAliases.length && !affected.length) throw new OsvNotFound(`Missing OSV aliases: ${missingAliases.join(', ')}`);
  return { ...cve, summary, affected, aliases: [...aliases], missingAliases };
}

// Recheck the whole catalog (including old revisions). Keep prior IDs across restarts so
// omissions stay visible until the missing CVEs actually return, not just for one poll.
export async function liveItems(limit = Infinity, installed?: (name: string) => boolean, runDir?: string): Promise<LiveScan> {
  const path = runDir && join(runDir, 'live-coverage.json');
  const previous: string[] = path && existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')).seenIds : [];
  const scan: LiveScan = { items: [], kevTotal: 0, scanned: 0, notInOsv: 0, notNpm: 0, failed: [] };
  const current = new Set<string>();
  try {
    const all = (await fetchKev()).sort((a, b) => b.dateAdded.localeCompare(a.dateAdded));
    scan.kevTotal = all.length;
    for (const entry of all) current.add(entry.cveID);
    let inARow = 0;
    // At most four outstanding requests, including GHSA lookups. Apply results in feed order.
    const entries = all.slice(0, limit);
    const width = 4;
    let available = width;
    const waiting: Array<() => void> = [];
    const lookup: typeof fetchOsv = async id => {
      if (available) available--;
      else await new Promise<void>(resolve => waiting.push(resolve));
      try { return await fetchOsv(id); }
      finally {
        const next = waiting.shift();
        if (next) next();
        else available++;
      }
    };
    for (let i = 0; i < entries.length;) {
      const batch = entries.slice(i, i + Math.min(width, MAX_FAILURES_IN_A_ROW - inARow));
      i += batch.length;
      const results = await Promise.allSettled(batch.map(async kev => toItems(kev, await npmRecord(kev.cveID, lookup), 0, installed)));
      for (const result of results) {
        scan.scanned++;
        if (result.status === 'fulfilled') {
          if (!result.value.length) scan.notNpm++;
          scan.items.push(...result.value);
        } else if (result.reason instanceof OsvNotFound) {
          scan.notInOsv++;
        } else {
          const e = result.reason;
          scan.failed.push(reason(e));
          if (++inARow >= MAX_FAILURES_IN_A_ROW) throw new Error(`live feed stopped: ${inARow} OSV lookups failed in a row, last: ${reason(e)}`, { cause: e });
          continue;
        }
        inARow = 0;
      }
    }
  } catch (e) {
    if (!scan.scanned) scan.failed.push(reason(e));
    throw e;
  } finally {
    const staleIds = previous.filter((id) => !current.has(id));
    const unscanned = scan.kevTotal - scan.scanned;
    const incomplete = new Set(scan.items.filter((item) => item.unsupportedEvidence?.length).map((item) => item.canonicalId));
    scan.coverage = {
      kevTotal: scan.kevTotal, scanned: scan.scanned, failed: scan.failed.length,
      skipped: scan.notNpm + unscanned, stale: staleIds.length,
      unresolved: scan.failed.length + scan.notInOsv + unscanned + staleIds.length + incomplete.size,
    };
    if (runDir && path) {
      mkdirSync(runDir, { recursive: true });
      writeFileSync(`${path}.tmp`, JSON.stringify({ ...scan.coverage, seenIds: [...current, ...staleIds], staleIds, errors: scan.failed }));
      renameSync(`${path}.tmp`, path);
    }
  }
  return scan;
}

export function describeScan(scan: LiveScan): string[] {
  const { coverage } = scan;
  const counts = `${scan.items.length} npm package deliveries, ${scan.notNpm} not npm, ${scan.notInOsv} not in OSV, ${scan.failed.length} failed`;
  const head = `live: scanned ${scan.scanned} of ${scan.kevTotal} KEV entries: ${counts}` +
    (coverage ? `, ${coverage.skipped} skipped, ${coverage.stale} stale, ${coverage.unresolved} unresolved` : '');
  if (scan.failed.length > 0 && scan.items.length === 0) throw new Error(`${head}. No result: ${scan.failed.join('; ')}`);
  return [
    head,
    ...scan.failed.map((f) => `live: WARNING ${f}`),
    ...(scan.failed.length || coverage?.unresolved || scan.notInOsv || scan.scanned < scan.kevTotal ? ['live: WARNING the result is INCOMPLETE; retry or investigate unresolved entries'] : []),
    ...scan.items.map((i) => `live: ${i.canonicalId} ${i.package.name}`),
    ...(scan.items.length === 0 ? ['live: no npm advisory returned; nothing to process'] : []),
  ];
}
