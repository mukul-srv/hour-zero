// MOCK: teammate replaces this with the real Tirion-backed fixer. Keep the FixResult contract.
import type { ExposureReport, FixResult } from '../contracts/types.js';
import { runTirion } from '../tirion/run.js';

export const branchFor = (pkg: string, tag: string): string => `hz/fix-${pkg.replace(/[^a-z0-9]+/gi, '-')}-${tag}`;

/** Returns undefined when nothing is exposed. `openFixes` lets a newer fix supersede an older open one on the same branch. */
export function proposeFix(exposure: ExposureReport, pkgName: string, openFixes: FixResult[] = []): FixResult | undefined {
  if (exposure.status !== 'exposed' || exposure.fixHint === undefined) return undefined;
  const branch = branchFor(pkgName, exposure.tag);
  const prompt = `Bump ${pkgName} to ${exposure.fixHint.targetVersion} on ${exposure.tag}. Draft only.`;
  const run = runTirion({ advisoryId: exposure.advisoryId, tag: exposure.tag, branch, prompt });
  const older = openFixes.find((f) => f.branch === branch && f.advisoryId !== exposure.advisoryId);
  const reasons: string[] = [];
  if (exposure.fixHint.requiresMajor) reasons.push('major bump');
  if (exposure.fixHint.noBackport) reasons.push('no backport');
  if (exposure.support === 'end-of-support') reasons.push('end-of-support release');
  return {
    advisoryId: exposure.advisoryId,
    tag: exposure.tag,
    branch,
    prUrl: `mock://pull/${branch}`,
    tirionRunId: run.tirionRunId,
    diffStat: run.diffStat,
    needsHuman: reasons.length > 0,
    ...(reasons.length > 0 ? { reason: reasons.join(', ') } : {}),
    ...(older === undefined ? {} : { supersedes: `${older.advisoryId}:${older.tag}` }),
  };
}
