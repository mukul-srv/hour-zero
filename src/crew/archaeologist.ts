// Archaeologist: per-release exposure from the lockfile of each tag. Static analysis only, no install, no network.
import type { Advisory, ExposureReport } from '../contracts/types.js';
import { defaultSource, loadSupport, type LockfileSource, type LockPackage } from '../sample/source.js';
import { cmpVersion, inRange, major } from '../sample/semver.js';

export { cmpVersion } from '../sample/semver.js';

export interface ArchaeologistOptions {
  source?: LockfileSource;
  support?: Record<string, 'supported' | 'end-of-support'>;
}

/**
 * Fix target for one resolved version: the `fixed` bound of the range that holds it.
 * requiresMajor = the target is on another major line. noBackport = the advisory has no fixed
 * version on the resolved version's own major line.
 */
export function fixHintFor(advisory: Advisory, resolved: string): ExposureReport['fixHint'] {
  const range = advisory.affected.find((r) => r.fixed !== undefined && inRange(resolved, r));
  if (range?.fixed === undefined) return undefined;
  const requiresMajor = major(range.fixed) !== major(resolved);
  return { targetVersion: range.fixed, requiresMajor, ...(requiresMajor ? { noBackport: true } : {}) };
}

/** Every install of `name` in a v2/v3 lockfile, including nested ones (`node_modules/a/node_modules/name`). */
export function installsOf(packages: Record<string, LockPackage>, name: string): Array<{ path: string; pkg: LockPackage }> {
  const suffix = `node_modules/${name}`;
  return Object.entries(packages)
    .filter(([path, pkg]) => (path === suffix || path.endsWith(`/${suffix}`)) && pkg.version !== undefined)
    .map(([path, pkg]) => ({ path, pkg }));
}

const isDev = (pkg: LockPackage): boolean => pkg.dev === true || pkg.devOptional === true;

/** Pure for a fixed source: same input, same output. */
export function analyseRelease(advisory: Advisory, tag: string, opts: ArchaeologistOptions = {}): ExposureReport {
  const source = opts.source ?? defaultSource();
  const support = (opts.support ?? loadSupport())[tag] ?? 'end-of-support';
  const base = { advisoryId: advisory.canonicalId, tag, support };
  const name = advisory.package.name;
  const found = source.read(tag);
  if (found === undefined) {
    return { ...base, status: 'unknown', evidence: { lockfilePath: 'package-lock.json', commit: 'unknown', note: `no lockfile found for ${tag}` } };
  }
  const evidence = { lockfilePath: found.lockfilePath, commit: found.commit };
  if (!(found.lock.lockfileVersion >= 2)) {
    return { ...base, status: 'unknown', evidence: { ...evidence, note: `lockfileVersion ${found.lock.lockfileVersion} not supported (need 2 or 3)` } };
  }
  const installs = installsOf(found.lock.packages, name);
  if (installs.length === 0) {
    return { ...base, status: 'not-exposed', evidence: { ...evidence, note: `${name} is not in the lockfile` } };
  }
  const hits = installs.filter((i) => advisory.affected.some((r) => inRange(i.pkg.version!, r)));
  if (hits.length === 0) {
    const versions = installs.map((i) => i.pkg.version).join(', ');
    return {
      ...base,
      status: 'not-exposed',
      resolvedVersion: installs[0]!.pkg.version!,
      role: installs.some((i) => !isDev(i.pkg)) ? 'prod' : 'dev',
      evidence: { ...evidence, entryPath: installs[0]!.path, note: `${name}@${versions} is outside every affected range` },
    };
  }
  // Report the lowest exposed install: it needs the furthest move. Prod wins over dev for the role.
  const worst = [...hits].sort((a, b) => cmpVersion(a.pkg.version!, b.pkg.version!))[0]!;
  const role = hits.some((i) => !isDev(i.pkg)) ? 'prod' : 'dev';
  const fixHint = fixHintFor(advisory, worst.pkg.version!);
  const note =
    role === 'dev'
      ? `${name}@${worst.pkg.version} is build tooling: present in the build environment, not in the shipped artifact. A human decides what that means for reporting.`
      : `${name}@${worst.pkg.version} ships in the production artifact.`;
  return {
    ...base,
    status: 'exposed',
    role,
    resolvedVersion: worst.pkg.version!,
    evidence: { ...evidence, entryPath: worst.path, note: hits.length > 1 ? `${note} ${hits.length} exposed installs.` : note },
    ...(fixHint === undefined ? {} : { fixHint }),
  };
}

export function analyseAll(advisory: Advisory, tags: string[], opts: ArchaeologistOptions = {}): ExposureReport[] {
  const resolved = { source: opts.source ?? defaultSource(), support: opts.support ?? loadSupport() };
  return tags.map((tag) => analyseRelease(advisory, tag, resolved));
}
