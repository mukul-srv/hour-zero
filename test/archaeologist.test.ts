import { describe, expect, it } from 'vitest';
import { analyseAll, analyseRelease, fixHintFor, installsOf } from '../src/crew/archaeologist.js';
import type { Advisory } from '../src/contracts/types.js';
import { fixtureSource, gitSource, type LockfileSource } from '../src/sample/source.js';
import { loadSeed, toAdvisory } from '../src/seed.js';
import { buildSampleRepo } from './helpers.js';

const seed = loadSeed();
const TAGS = ['v0.9.0', 'v1.0.0', 'v1.1.0'];
const byId = (id: string) => toAdvisory(seed.items.find((i) => i.deliveredAs === id)!);

function checkOracle(source: LockfileSource): void {
  for (const item of seed.items) {
    const reports = analyseAll(toAdvisory(item), TAGS, { source });
    for (const r of reports) {
      const want = item.expected.perRelease[r.tag]!;
      const label = `${item.deliveredAs} ${r.tag}`;
      expect(r.status, label).toBe(want.status);
      expect(r.support, label).toBe(want.support);
      if (want.status === 'exposed') {
        expect(r.resolvedVersion, label).toBe(want.resolvedVersion);
        expect(r.role, label).toBe(want.role);
        expect(r.evidence.entryPath, label).toBe(`node_modules/${item.package.name}`);
      }
    }
  }
}

describe('archaeologist (real lockfile analysis)', () => {
  it('matches the seed oracle for all 10 deliveries from the fixtures', () => checkOracle(fixtureSource()));

  it('matches the seed oracle from a git clone (git show <tag>:package-lock.json)', () => {
    const repo = buildSampleRepo();
    checkOracle(gitSource(repo));
    const r = analyseRelease(byId('CVE-2021-21315'), 'v1.0.0', { source: gitSource(repo) });
    expect(r.evidence.commit).toMatch(/^[0-9a-f]{40}$/);
  });

  it('decoys log a not-exposed verdict with evidence', () => {
    for (const r of analyseAll(byId('CVE-2025-29927'), TAGS)) {
      expect(r.status).toBe('not-exposed');
      expect(r.evidence.note).toMatch(/next is not in the lockfile/);
      expect(r.evidence.lockfilePath).toContain(r.tag);
    }
  });

  it('dev tooling is flagged as not shipped', () => {
    const r = analyseRelease(byId('CVE-2025-31125'), 'v1.1.0');
    expect(r.role).toBe('dev');
    expect(r.evidence.note).toMatch(/not in the shipped artifact/);
  });

  it('vite fix targets differ per major line', () => {
    const hints = analyseAll(byId('CVE-2025-31125'), TAGS).map((r) => r.fixHint?.targetVersion);
    expect(hints).toEqual(['4.5.11', '5.4.16', '6.2.4']);
  });

  it('CVE-2026-140097: major bump with no backport for v1.0.0, same-major for v1.1.0', () => {
    const [v09, v100, v110] = analyseAll(byId('CVE-2026-140097'), TAGS);
    expect(v100!.fixHint).toEqual({ targetVersion: '6.4.6', requiresMajor: true, noBackport: true });
    expect(v110!.fixHint).toEqual({ targetVersion: '6.4.6', requiresMajor: false });
    expect(v09!.fixHint?.requiresMajor).toBe(true);
  });

  it('supply-chain item is exposed only on v0.9.0, statically', () => {
    const statuses = analyseAll(byId('CVE-2025-54313'), TAGS).map((r) => r.status);
    expect(statuses).toEqual(['exposed', 'not-exposed', 'not-exposed']);
  });

  it('finds nested installs and reports the lowest exposed one, prod over dev', () => {
    const packages = {
      '': {},
      'node_modules/a': { version: '1.0.0', dev: true },
      'node_modules/x': { version: '2.0.0', dev: true },
      'node_modules/a/node_modules/x': { version: '1.2.0' },
    };
    expect(installsOf(packages, 'x').map((i) => i.path)).toEqual(['node_modules/x', 'node_modules/a/node_modules/x']);
    const adv: Advisory = { ...byId('CVE-2021-21315'), package: { ecosystem: 'npm', name: 'x' }, affected: [{ introduced: '0', fixed: '2.0.1' }] };
    const source: LockfileSource = { read: () => ({ lock: { lockfileVersion: 3, packages }, lockfilePath: 'package-lock.json', commit: 'c' }) };
    const r = analyseRelease(adv, 'v1.1.0', { source });
    expect(r.resolvedVersion).toBe('1.2.0');
    expect(r.role).toBe('prod');
    expect(r.evidence.entryPath).toBe('node_modules/a/node_modules/x');
  });

  it('missing lockfile or old lockfile format = unknown, never a guess', () => {
    const none: LockfileSource = { read: () => undefined };
    expect(analyseRelease(byId('CVE-2021-21315'), 'v1.0.0', { source: none }).status).toBe('unknown');
    const v1: LockfileSource = { read: () => ({ lock: { lockfileVersion: 1, packages: {} }, lockfilePath: 'p', commit: 'c' }) };
    expect(analyseRelease(byId('CVE-2021-21315'), 'v1.0.0', { source: v1 }).status).toBe('unknown');
  });

  it('no fix hint when no range has a fixed version', () => {
    expect(fixHintFor({ ...byId('CVE-2021-21315'), affected: [{ introduced: '0' }] }, '1.0.0')).toBeUndefined();
  });
});
