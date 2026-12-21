// MOCK: teammate replaces this with real lockfile analysis. Keep the signature and the ExposureReport contract.
import type { Advisory, ExposureReport } from '../contracts/types.js';
import { expectedFor, loadSeed, type Seed } from '../seed.js';

const parts = (v: string): number[] => v.split('-')[0]!.split('.').map((n) => Number(n) || 0);

export function cmpVersion(a: string, b: string): number {
  const x = parts(a);
  const y = parts(b);
  for (let i = 0; i < 3; i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

/** Fix target = `fixed` of the first affected range holding the resolved version. */
export function fixHintFor(advisory: Advisory, resolved: string): ExposureReport['fixHint'] {
  const range = advisory.affected.find((r) => cmpVersion(resolved, r.introduced) >= 0 && r.fixed !== undefined && cmpVersion(resolved, r.fixed) < 0);
  if (range?.fixed === undefined) return undefined;
  const requiresMajor = parts(range.fixed)[0] !== parts(resolved)[0];
  return { targetVersion: range.fixed, requiresMajor, ...(requiresMajor ? { noBackport: true } : {}) };
}

/** Pure and idempotent: same input, same output. */
export function analyseRelease(advisory: Advisory, tag: string, seed: Seed = loadSeed()): ExposureReport {
  const expected = expectedFor(seed, advisory.canonicalId)?.expected.perRelease[tag];
  if (expected === undefined) {
    return { advisoryId: advisory.canonicalId, tag, status: 'unknown', support: 'supported', evidence: { lockfilePath: 'package-lock.json', commit: 'mock', note: 'MOCK: no expected block' } };
  }
  const exposed = expected.status === 'exposed';
  return {
    advisoryId: advisory.canonicalId,
    tag,
    status: expected.status,
    ...(expected.role === null ? {} : { role: expected.role }),
    ...(expected.resolvedVersion === null ? {} : { resolvedVersion: expected.resolvedVersion }),
    evidence: {
      lockfilePath: 'package-lock.json',
      commit: `mock-${tag}`,
      ...(expected.resolvedVersion === null ? {} : { entryPath: `node_modules/${advisory.package.name}` }),
      note: expected.resolvedVersion === null ? `MOCK: ${advisory.package.name} not in lockfile` : 'MOCK: from seed expected block',
    },
    support: expected.support,
    ...(exposed && expected.resolvedVersion !== null ? (() => { const h = fixHintFor(advisory, expected.resolvedVersion); return h === undefined ? {} : { fixHint: h }; })() : {}),
  };
}

export function analyseAll(advisory: Advisory, tags: string[], seed: Seed = loadSeed()): ExposureReport[] {
  return tags.map((tag) => analyseRelease(advisory, tag, seed));
}
