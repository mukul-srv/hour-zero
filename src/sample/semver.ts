// Minimal semver compare for plain x.y.z versions (prerelease and build parts are ignored). Enough for npm lockfile pins.
export const parts = (v: string): [number, number, number] => {
  const [major = 0, minor = 0, patch = 0] = v.replace(/^v/, '').split(/[-+]/)[0]!.split('.').map((n) => Number(n) || 0);
  return [major, minor, patch];
};

export function cmpVersion(a: string, b: string): number {
  const x = parts(a);
  const y = parts(b);
  for (let i = 0; i < 3; i++) {
    const d = x[i]! - y[i]!;
    if (d !== 0) return d;
  }
  return 0;
}

export const major = (v: string): number => parts(v)[0];

/** OSV-style range: `introduced` inclusive, `fixed` exclusive, no `fixed` = still open. */
export function inRange(version: string, range: { introduced: string; fixed?: string }): boolean {
  if (cmpVersion(version, range.introduced) < 0) return false;
  return range.fixed === undefined || cmpVersion(version, range.fixed) < 0;
}
