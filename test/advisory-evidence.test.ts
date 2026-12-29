import { describe, expect, it } from 'vitest';
import { analyseRelease } from '../src/crew/archaeologist.js';
import { toItem } from '../src/feed/live.js';
import type { OsvRecord } from '../src/feed/osv.js';
import { cmpVersion, inRange } from '../src/sample/semver.js';
import { toAdvisory } from '../src/seed.js';

const kev = { cveID: 'CVE-1', vendorProject: 'v', product: 'p', dateAdded: '2026-01-01', dueDate: '2026-01-02', knownRansomwareCampaignUse: 'Unknown', vulnerabilityName: 'Name' };
type Evidence = NonNullable<OsvRecord['affected']>[number];
const advisory = (evidence: Evidence) => toAdvisory(toItem(kev, { id: 'CVE-1', affected: [{ package: { ecosystem: 'npm', name: 'p' }, ...evidence }] }, 0)!);
function assess(evidence: Evidence, version?: string, lockfileVersion = 3, nested?: string) {
  const packages = { 'node_modules/p': { version }, ...(nested && { 'node_modules/x/node_modules/p': { version: nested } }) };
  return analyseRelease(advisory(evidence), 'v1', { support: {}, source: {
    read: () => ({ lock: { lockfileVersion, packages }, lockfilePath: 'lock', commit: 'c' }),
    files: () => [{ path: 'vendor/p/package.json', text: JSON.stringify({ name: 'p', version }) }],
  } });
}

const exact = { versions: ['1.0.0'] };
const git = { ranges: [{ type: 'GIT', events: [{ introduced: '0' }, { fixed: 'abcdef' }] }] };
const disjoint = { ranges: [{ type: 'SEMVER', events: [
  { introduced: '1.0.0' }, { fixed: '2.0.0' }, { introduced: '3.0.0' }, { last_affected: '3.0.1' },
] }] };

describe('OSV to release evidence', () => {
  it('checks exact-only listings in both lockfiles and vendored manifests', () => {
    expect(assess(exact, '1.0.0', 2)).toMatchObject({ status: 'exposed', vendored: { result: 'found' } });
    expect(assess(exact, '1.0.1')).toMatchObject({ status: 'not-exposed', evidence: { note: expect.stringContaining('1.0.1') }, vendored: { result: 'none-found' } });
    expect(assess(exact, '1.0.0').fixHint).toBeUndefined();
  });

  it('respects disjoint inclusive and exclusive endpoints and limits', () => {
    expect(assess(disjoint, '2.0.0-rc.1')).toMatchObject({ status: 'exposed', fixHint: { targetVersion: '2.0.0' } });
    expect(assess(disjoint, '2.0.0').status).toBe('not-exposed');
    expect(assess(disjoint, '3.0.1').status).toBe('exposed');
    expect(assess(disjoint, '3.0.1').fixHint).toBeUndefined();
    expect(assess(disjoint, '3.0.2').status).toBe('not-exposed');
    const limited = { ranges: [{ type: 'ECOSYSTEM', events: [{ introduced: '0' }, { limit: '1.0.0' }] }] };
    expect(assess(limited, '0.0.0-alpha').status).toBe('exposed');
    expect(assess(limited, '0.1.0').fixHint).toBeUndefined();
    expect(assess(limited, '1.0.0').status).toBe('not-exposed');
  });

  it('does not recommend a fixed endpoint that is explicitly affected', () => {
    expect(assess({ ...disjoint, versions: ['2.0.0'] }, '1.1.0').fixHint).toBeUndefined();
  });

  it.each([
    {}, git, { versions: ['not-semver'] }, { ranges: [{ type: 'OTHER', events: [{ introduced: '0' }] }] },
    { ranges: [{ events: [{ introduced: '0' }, { fixed: '1.x' }] }] },
    { ranges: [{ events: [{ introduced: '2.0.0' }, { fixed: '1.0.0' }] }] },
    { ranges: [{ events: [{ introduced: '2.0.0' }] }, { events: [{ fixed: '3.0.0' }] }] },
  ])('cannot clear an install on incomplete evidence: %o', (evidence) => {
    expect(advisory(evidence).unsupportedEvidence?.length).toBeGreaterThan(0);
    expect(assess(evidence, '1.0.0')).toMatchObject({ status: 'unknown', evidence: { note: expect.stringContaining('Cannot exclude') }, vendored: { result: 'unknown' } });
  });

  it('keeps confirmed hits even when other evidence is incomplete', () => {
    expect(assess({ ...exact, ...git }, '1.0.0').status).toBe('exposed');
    expect(assess({ ...exact, ...git }, '1.1.0').status).toBe('unknown');
    expect(assess(exact, '1.1.0', 3, 'bad').status).toBe('unknown');
    expect(assess(disjoint, '1.0.0', 3, 'bad')).toMatchObject({ status: 'exposed', evidence: { note: expect.stringContaining('Unresolved install') } });
    expect(assess(disjoint, '1.0.0', 3, 'bad').fixHint).toBeUndefined();
  });

  it.each([undefined, '', '1', '1.2', '1.2.3-01', '1.02.3', '1.2.3-foo_bar', '1.2.3+', '9007199254740993.0.0'])('rejects invalid pin %s', (version) => {
    expect(assess(exact, version).status).toBe('unknown');
  });

  it('does not trust a future lockfile format', () => {
    expect(assess(exact, '1.0.1', 4)).toMatchObject({ status: 'unknown', evidence: { note: expect.stringContaining('lockfileVersion 4') } });
  });

  it('orders prerelease identifiers per SemVer, ignoring build metadata', () => {
    const ordered = ['alpha', 'alpha.1', 'alpha.beta', 'beta', 'beta.2', 'beta.11', 'rc.1'].map((pre) => `1.0.0-${pre}`).concat('1.0.0');
    expect([...ordered].reverse().sort(cmpVersion)).toEqual(ordered);
    expect(cmpVersion('1.0.0+build.4', '1.0.0')).toBe(0);
    expect(inRange('invalid', { introduced: '0' })).toBeUndefined();
  });
});
