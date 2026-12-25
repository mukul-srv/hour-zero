// Verifier: runs the sample app's tests on the fix branch and reads the SonarQube quality gate for the PR.
// It is the ONLY role that merges, and only when testsPassed && sonarGate === 'OK' && !needsHuman.
// Never installs: the test command runs with --ignore-scripts and npm_config_ignore_scripts=true.
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from '../config.js';
import type { FixResult, GateResult } from '../contracts/types.js';
import { cmd, git, gitOk } from '../sample/git.js';
import { readQualityGate, type GateOptions } from '../sonar/gate.js';

export interface VerifierOptions extends GateOptions {
  sampleDir?: string;
  workDir?: string;
}

/** The merge rule. Keep it in one place. */
export const mergeAllowed = (testsPassed: boolean, sonarGate: GateResult['sonarGate'], needsHuman: boolean): boolean =>
  testsPassed && sonarGate === 'OK' && !needsHuman;

export interface TestRun {
  passed: boolean;
  output: string;
}

/** Runs HZ_TEST_CMD (default `npm test --ignore-scripts`) in a detached checkout of the fix branch. */
export function runTests(repo: string, branch: string, workDir: string, env: NodeJS.ProcessEnv, revision = branch): TestRun {
  if (!gitOk(repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`])) return { passed: false, output: `branch ${branch} not found` };
  const path = join(workDir, `verify-${branch.replace(/[^a-z0-9.-]+/gi, '_')}`);
  if (existsSync(join(path, '.git'))) {
    git(path, ['checkout', '-q', '--detach', revision]);
    git(path, ['reset', '-q', '--hard']);
    git(path, ['clean', '-q', '-fd']);
  } else {
    mkdirSync(workDir, { recursive: true });
    git(repo, ['worktree', 'prune']);
    git(repo, ['worktree', 'add', '-q', '--detach', path, revision]);
  }
  const [bin = 'npm', ...args] = (env['HZ_TEST_CMD'] ?? 'npm test --ignore-scripts').split(' ').filter((a) => a !== '');
  if (/^npm|^npx/.test(bin) && /\b(ci|install|i)\b/.test(args[0] ?? '')) return { passed: false, output: 'refusing: the test command may not install' };
  const r = cmd(bin, args, path, Number(env['HZ_TEST_TIMEOUT_MS'] ?? 10 * 60_000), env, process.platform === 'win32');
  return { passed: r.ok, output: `${r.stdout}\n${r.stderr}`.trim().slice(-2000) };
}

export async function verifyFix(fix: FixResult, now: Date = new Date(), opts: VerifierOptions = {}): Promise<GateResult> {
  const env = opts.env ?? process.env;
  const prRef = fix.prUrl ?? fix.branch;
  const repo = opts.sampleDir ?? env['HZ_SAMPLE_DIR'];
  let testsPassed: boolean;
  let headSha: string | undefined;
  if (prRef.startsWith('mock://') || repo === undefined || repo === '') {
    testsPassed = prRef.startsWith('mock://'); // mock pipeline only; a real PR without a checkout never passes
  } else {
    headSha = cmd('git', ['rev-parse', '--verify', '--quiet', `refs/heads/${fix.branch}`], repo).stdout || undefined;
    testsPassed = headSha !== undefined && runTests(repo, fix.branch, opts.workDir ?? env['HZ_WORK_DIR'] ?? join(ROOT, 'work', 'sample-worktrees'), env, headSha).passed;
  }
  // The gate must be for the commit that was tested; a stale analysis of an older head reads NONE.
  const sonarGate = await readQualityGate(prRef, { ...opts, ...(headSha === undefined ? {} : { headSha }) });
  return { prRef, ...(headSha === undefined ? {} : { headSha }), testsPassed, sonarGate, mergeAllowed: mergeAllowed(testsPassed, sonarGate, fix.needsHuman), checkedAt: now.toISOString() };
}

export interface MergeOutcome {
  merged: boolean;
  how: 'mock' | 'github' | 'already-merged' | 'not-published';
  detail?: string;
}

/** Whether an earlier attempt merged the PR. Throws when GitHub does not say: nobody may merge again on a guess. */
export function isMerged(gate: GateResult, opts: { env?: NodeJS.ProcessEnv; cwd?: string } = {}): boolean {
  const env = opts.env ?? process.env;
  if (env['HZ_PUBLISH'] !== '1' || !/^https:\/\//.test(gate.prRef)) return false;
  const state = cmd('gh', ['pr', 'view', gate.prRef, '--json', 'state', '--jq', '.state'], opts.cwd ?? env['HZ_SAMPLE_DIR'], 60_000, env);
  if (!state.ok) throw new Error(`cannot look up ${gate.prRef}: ${state.stderr.slice(-500)}`);
  return state.stdout === 'MERGED';
}

/**
 * Performs the merge decided by verifyFix. Idempotent: an already merged PR is a success.
 * GitHub merges need HZ_PUBLISH=1; otherwise the decision is recorded and a human merges.
 */
export function mergeFix(fix: FixResult, gate: GateResult, opts: { env?: NodeJS.ProcessEnv; cwd?: string } = {}): MergeOutcome {
  if (!gate.mergeAllowed || fix.needsHuman) throw new Error(`merge refused for ${gate.prRef}: mergeAllowed=${gate.mergeAllowed}`);
  if (gate.prRef.startsWith('mock://')) return { merged: true, how: 'mock' };
  const env = opts.env ?? process.env;
  if (env['HZ_PUBLISH'] !== '1' || !/^https:\/\//.test(gate.prRef)) return { merged: false, how: 'not-published', detail: 'merge decision recorded; HZ_PUBLISH is not 1' };
  if (!gate.headSha || gate.prRef !== fix.prUrl) return { merged: false, how: 'not-published', detail: 'Missing tested commit or mismatched PR' };
  const cwd = opts.cwd ?? env['HZ_SAMPLE_DIR'];
  const state = cmd('gh', ['pr', 'view', gate.prRef, '--json', 'state', '--jq', '.state'], cwd, 60_000, env);
  if (state.ok && state.stdout === 'MERGED') return { merged: true, how: 'already-merged' };
  cmd('gh', ['pr', 'ready', gate.prRef], cwd, 60_000, env);
  const r = cmd('gh', ['pr', 'merge', gate.prRef, '--squash', '--match-head-commit', gate.headSha, '--delete-branch=false'], cwd, 120_000, env);
  return r.ok ? { merged: true, how: 'github' } : { merged: false, how: 'github', detail: r.stderr.slice(-500) };
}
