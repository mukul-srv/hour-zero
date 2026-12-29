import { isDeepStrictEqual } from 'node:util';
import type { FixResult, GateResult } from '../contracts/types.js';
import { cmd, releaseBranchFor } from '../sample/git.js';
import { readQualityGate, type GateOptions } from '../sonar/gate.js';
import { compareUpgrade } from '../verification/compare.js';
import { branchFor } from './fixer.js';

export interface VerifierOptions extends GateOptions {
  sampleDir?: string;
}

export const mergeAllowed = (testsPassed: boolean, sonarGate: GateResult['sonarGate'], needsHuman: boolean): boolean =>
  testsPassed === true && sonarGate === 'OK' && needsHuman === false;

function published(pr: string, env: NodeJS.ProcessEnv) {
  const repo = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/[1-9]\d*$/.exec(pr)?.[1];
  return !!repo && repo === env.SAMPLE_REPO && env.HZ_PUBLISH === '1';
}

// Only committed Git objects enter the offline runner. No target command runs on the host.
function checkUpgrade(repo: string, fix: FixResult): GateResult['verification'] {
  try {
    const base = releaseBranchFor(fix.tag);
    const { baseline, candidate, policySha256, decision, dependency } = compareUpgrade(repo, base, fix.branch);
    if (!dependency || branchFor(dependency.name, fix.tag) !== fix.branch) return;
    const { name, from, to } = dependency;
    return { baseline, candidate, policySha256, decision, name, from, to, base, branch: fix.branch };
  } catch {
    // Missing policy, unsafe snapshot, ambiguous pin or unavailable sandbox. Never fall back to host tests.
    return undefined;
  }
}

export async function verifyFix(fix: FixResult, now: Date = new Date(), opts: VerifierOptions = {}): Promise<GateResult> {
  const env = opts.env ?? process.env;
  const prRef = fix.prUrl ?? fix.branch;
  const checkedAt = now.toISOString();
  if (fix.prUrl?.startsWith('mock://')) {
    return { prRef, testsPassed: true, sonarGate: 'OK', mergeAllowed: mergeAllowed(true, 'OK', fix.needsHuman), checkedAt };
  }
  const repo = opts.sampleDir ?? env.HZ_SAMPLE_DIR;
  const verification = repo && fix.prUrl && published(prRef, env) && env.HZ_AUTO_MERGE === '1' ? checkUpgrade(repo, fix) : undefined;
  if (!verification) return { prRef, testsPassed: false, sonarGate: 'NONE', mergeAllowed: false, checkedAt };
  const headSha = verification.candidate;
  const testsPassed = verification.decision === 'VERIFIED';
  const sonarGate = testsPassed ? await readQualityGate(prRef, { ...opts, headSha }) : 'NONE';
  return { prRef, headSha, verification, testsPassed, sonarGate, mergeAllowed: mergeAllowed(testsPassed, sonarGate, fix.needsHuman), checkedAt };
}

export interface MergeOutcome {
  merged: boolean;
  how: 'mock' | 'github' | 'already-merged' | 'not-published';
  status?: 'confirmed' | 'rejected' | 'uncertain';
  detail?: string;
}

type Options = { env?: NodeJS.ProcessEnv; cwd?: string };
type State = 'MERGED' | 'CLOSED' | 'DRAFT' | 'OPEN' | 'MISMATCH' | 'UNKNOWN';

function supported(gate: GateResult) {
  const proof = gate.verification;
  return gate.mergeAllowed === true && gate.testsPassed === true && gate.sonarGate === 'OK' &&
    proof?.decision === 'VERIFIED' && !!proof.base && !!proof.branch && !!proof.name && !!proof.from && !!proof.to &&
    /^[a-f0-9]{40}$/.test(proof.baseline) && /^[a-f0-9]{40}$/.test(proof.candidate) &&
    proof.candidate === gate.headSha && /^[a-f0-9]{64}$/.test(proof.policySha256);
}

function inspect(gate: GateResult, cwd: string | undefined, env: NodeJS.ProcessEnv): State {
  const fields = 'url,state,headRefOid,headRefName,baseRefOid,baseRefName,isCrossRepository,isDraft';
  const result = cmd('gh', ['pr', 'view', gate.prRef, '--json', fields], cwd, 60_000, env);
  if (!result.ok) return 'UNKNOWN';
  try {
    const pr = JSON.parse(result.stdout) as Record<string, unknown>;
    const proof = gate.verification!;
    if (pr.url !== gate.prRef || pr.headRefOid !== gate.headSha || pr.headRefName !== proof.branch ||
        pr.baseRefName !== proof.base || pr.isCrossRepository !== false) return 'MISMATCH';
    // Squash merging advances the base. Only an open PR must still point at the tested baseline.
    if (pr.state === 'MERGED' || pr.state === 'CLOSED') return pr.state;
    if (pr.state !== 'OPEN' || typeof pr.isDraft !== 'boolean') return 'UNKNOWN';
    if (pr.baseRefOid !== proof.baseline) return 'MISMATCH';
    return pr.isDraft ? 'DRAFT' : 'OPEN';
  } catch { return 'UNKNOWN'; }
}

/** Read-only recovery. A negative answer is not permission to repeat a recorded attempt. */
export function isMerged(gate: GateResult, opts: Options = {}): boolean {
  const env = opts.env ?? process.env;
  if (gate.prRef.startsWith('mock://')) return false;
  if (!published(gate.prRef, env) || !supported(gate)) throw new Error('Cannot reconcile unverified PR');
  const state = inspect(gate, opts.cwd ?? env.HZ_SAMPLE_DIR, env);
  if (state === 'MERGED') return true;
  if (state === 'OPEN' || state === 'DRAFT') return false;
  throw new Error(`Cannot reconcile ${gate.prRef}: ${state}`);
}

const rejected = (detail: string): MergeOutcome => ({ merged: false, how: 'not-published', status: 'rejected', detail });
const uncertain = (detail: string): MergeOutcome => ({ merged: false, how: 'github', status: 'uncertain', detail });
const confirmed = (how: 'github' | 'already-merged'): MergeOutcome => ({ merged: true, how, status: 'confirmed' });

/** Single attempt. Even a successful CLI exit is not evidence the PR merged. */
export function mergeFix(fix: FixResult, gate: GateResult, opts: Options = {}): MergeOutcome {
  if (!gate.mergeAllowed || fix.needsHuman !== false) throw new Error(`merge refused for ${gate.prRef}`);
  if (gate.prRef !== fix.prUrl) return rejected('Mismatched PR');
  if (gate.prRef.startsWith('mock://')) return { merged: true, how: 'mock' };
  const env = opts.env ?? process.env;
  const cwd = opts.cwd ?? env.HZ_SAMPLE_DIR;
  if (!cwd || !published(gate.prRef, env) || env.HZ_AUTO_MERGE !== '1' || !supported(gate)) return rejected('Proposal only or missing gate evidence');
  if (gate.verification?.branch !== fix.branch || gate.verification.base !== releaseBranchFor(fix.tag)) return rejected('Mismatched fix');
  const read = () => inspect(gate, cwd, env);
  const initial = read();
  if (initial === 'MERGED') return confirmed('already-merged');
  if (initial === 'UNKNOWN') return uncertain('PR lookup failed');
  if (initial !== 'OPEN' && initial !== 'DRAFT') return rejected(`PR is ${initial}`);
  // Replay must not turn yesterday's green boolean into authority. Re-inventory and compare both exact revisions.
  if (!isDeepStrictEqual(checkUpgrade(cwd, fix), gate.verification)) return rejected('Verification changed or unavailable');
  let state = read();
  if (state === 'DRAFT') {
    const ready = cmd('gh', ['pr', 'ready', gate.prRef], cwd, 60_000, env);
    state = read();
    if (!ready.ok && state !== 'MERGED') return uncertain(`Ready not confirmed: ${state}`);
  }
  if (state === 'MERGED') return confirmed('already-merged');
  if (state !== 'OPEN') return uncertain(`PR no longer ready: ${state}`);
  cmd('gh', ['pr', 'merge', gate.prRef, '--squash', '--match-head-commit', gate.headSha!, '--delete-branch=false'], cwd, 120_000, env);
  const final = read();
  if (final === 'MERGED') return confirmed('github');
  return final === 'CLOSED' ? rejected('PR closed without merge') : uncertain(`Merge not confirmed: ${final}`);
}
