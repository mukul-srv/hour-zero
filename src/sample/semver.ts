import type { Advisory } from '../contracts/types.js';

type Range = Advisory['affected'][number];
const semver = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([\w-]+(?:\.[\w-]+)*))?(?:\+[\w-]+(?:\.[\w-]+)*)?$/;

function parse(version: unknown) {
  if (typeof version !== 'string' || version.length > 256 || version.includes('_')) return;
  const match = semver.exec(version);
  if (!match) return;
  const core: [number, number, number] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const pre = match[4]?.split('.') ?? [];
  if (core.every(Number.isSafeInteger) && !pre.some((part) => /^0\d+$/.test(part))) return { core, pre };
}

export const validVersion = (v: unknown): v is string => parse(v) !== undefined;

export function parts(v: string): [number, number, number] {
  const parsed = parse(v);
  if (!parsed) throw new TypeError(`Invalid npm version: ${v}`);
  return parsed.core;
}

export const major = (v: string): number => parts(v)[0];

/** SemVer precedence, not npm dependency-range selection: prereleases participate in OSV intervals. */
export function cmpVersion(a: string, b: string): number {
  const x = parse(a), y = parse(b);
  if (!x || !y) throw new TypeError(`Invalid npm versions: ${a}, ${b}`);
  for (let i = 0; i < 3; i++) {
    const d = x.core[i]! - y.core[i]!;
    if (d !== 0) return d;
  }
  if (!x.pre.length || !y.pre.length) return y.pre.length - x.pre.length;
  for (let i = 0; i < Math.min(x.pre.length, y.pre.length); i++) {
    const left = x.pre[i]!, right = y.pre[i]!;
    if (left === right) continue;
    const numeric = /^\d+$/.test(left), otherNumeric = /^\d+$/.test(right);
    if (numeric !== otherNumeric) return numeric ? -1 : 1;
    if (numeric && left.length !== right.length) return left.length - right.length;
    return left < right ? -1 : 1;
  }
  return x.pre.length - y.pre.length;
}

export function validRange(range: Range): boolean {
  const { introduced, fixed, lastAffected, limit } = range;
  if (introduced !== '0' && !validVersion(introduced)) return false;
  const ends = [fixed, lastAffected, limit].filter((v) => v !== undefined);
  if (!ends.length) return true;
  const end = ends[0];
  if (ends.length !== 1 || !validVersion(end)) return false;
  return introduced === '0' || cmpVersion(introduced, end) < (lastAffected === undefined ? 0 : 1);
}

/** OSV's special introduced: '0' means all prior versions, including prereleases of 0.0.0. */
export function inRange(version: string, range: Range): boolean | undefined {
  if (!validVersion(version) || !validRange(range)) return undefined;
  if (range.introduced !== '0' && cmpVersion(version, range.introduced) < 0) return false;
  if (range.lastAffected !== undefined) return cmpVersion(version, range.lastAffected) <= 0;
  const end = range.fixed ?? range.limit;
  return end === undefined || cmpVersion(version, end) < 0;
}

/** A proven hit wins; a miss requires complete, comparable evidence. */
export function affectedVersion(advisory: Advisory, version: unknown): boolean | undefined {
  if (!validVersion(version)) return undefined;
  const versions = advisory.versions ?? [];
  let incomplete = !!advisory.unsupportedEvidence?.length || !(versions.length || advisory.affected.length);
  for (const exact of versions) {
    if (!validVersion(exact)) incomplete = true;
    else if (cmpVersion(version, exact) === 0) return true;
  }
  for (const range of advisory.affected) {
    const hit = inRange(version, range);
    if (hit) return true;
    if (hit === undefined) incomplete = true;
  }
  return incomplete ? undefined : false;
}
