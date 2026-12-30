import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Advisory } from './contracts/types.js';
import { ROOT } from './config.js';

export interface SeedExpectedRelease {
  status: 'exposed' | 'not-exposed' | 'unknown';
  resolvedVersion: string | null;
  role: 'prod' | 'dev' | null;
  support: 'supported' | 'end-of-support';
}

export interface SeedItem extends Advisory {
  replayOffsetMin: number;
  designNote?: string;
  expected: { perRelease: Record<string, SeedExpectedRelease>; newAwarenessEntry: boolean };
}

export interface FeedCoverage {
  kevTotal: number;
  scanned: number;
  failed: number;
  skipped: number;
  stale: number;
  unresolved: number;
}

export interface Seed {
  coverage?: FeedCoverage;
  releases: Record<string, { supportStatus: string; dependencies: Record<string, { version: string; role: string }> }>;
  items: SeedItem[];
}

export function loadSeed(root: string = ROOT): Seed {
  return JSON.parse(readFileSync(resolve(root, 'data/advisories.seed.json'), 'utf8')) as Seed;
}

/** Strips replay-only fields so the crew sees a plain Advisory contract object. */
export function toAdvisory(item: SeedItem): Advisory {
  const { replayOffsetMin: _offset, designNote: _note, expected: _expected, ...advisory } = item as SeedItem & Record<string, unknown>;
  delete (advisory as Record<string, unknown>)['osvPublished'];
  return advisory as unknown as Advisory;
}

/** Expected block for a canonical id; duplicates share it with their first delivery. */
export function expectedFor(seed: Seed, canonicalId: string): SeedItem | undefined {
  return seed.items.find((item) => item.canonicalId === canonicalId);
}
