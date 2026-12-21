// Fixer: drafts one fix per exposed, supported release. Tirion edits the pin; the Fixer checks the edit, commits it on
// hz/fix-<pkg>-<tag> (branched from the release branch), and with HZ_PUBLISH=1 pushes and opens a draft PR.
// Idempotent: a branch that already pins the target (or newer) is reused without running Tirion again.
// Without HZ_SAMPLE_DIR it runs in mock mode and touches no repository.
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from '../config.js';
import type { ExposureReport, FixResult } from '../contracts/types.js';
import { cmd, git, gitOk, releaseBranchFor } from '../sample/git.js';
import { cmpVersion } from '../sample/semver.js';
import { changedFiles, gitDiffStat, runTirion, type TirionOptions } from '../tirion/run.js';

export const branchFor = (pkg: string, tag: string): string => `hz/fix-${pkg.replace(/[^a-z0-9]+/gi, '-')}-${tag}`;

export const ALLOWED_FILES = ['package.json', 'package-lock.json'];

export interface FixerOptions {
  env?: NodeJS.ProcessEnv;
  /** Git clone of the sample app. Default HZ_SAMPLE_DIR. Unset = mock mode. */
  sampleDir?: string;
  /** Where worktrees go. Default HZ_WORK_DIR or <repo>/work. */
  workDir?: string;
  tirion?: TirionOptions;
}

const TRAILER = 'Tirion-Run';

export function promptFor(pkgName: string, exposure: ExposureReport): string {
  const target = exposure.fixHint!.targetVersion;
  return [
    `Security fix for ${exposure.advisoryId} on release ${exposure.tag} of this app.`,
    `Change the pinned version of the npm package "${pkgName}" from ${exposure.resolvedVersion ?? 'its current version'} to exactly ${target}`,
    'in package.json and in package-lock.json (the root entry and the node_modules entry). Keep the existing JSON formatting.',
  ].join('\n');
}

function reasonsFor(exposure: ExposureReport): string[] {
  const reasons: string[] = [];
  if (exposure.fixHint?.requiresMajor === true) reasons.push('major bump');
  if (exposure.fixHint?.noBackport === true) reasons.push('no backport');
  return reasons;
}

function supersedesFor(branch: string, advisoryId: string, openFixes: FixResult[]): string | undefined {
  const older = openFixes.filter((f) => f.branch === branch && f.advisoryId !== advisoryId).at(-1);
  return older === undefined ? undefined : `${older.advisoryId}:${older.tag}`;
}

/** Version of `name` pinned on `ref`, read with git show (no checkout). */
function pinnedOn(repo: string, ref: string, name: string): string | undefined {
  const r = cmd('git', ['show', `${ref}:package.json`], repo);
  if (!r.ok) return undefined;
  const pkg = JSON.parse(r.stdout) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
  return pkg.dependencies?.[name] ?? pkg.devDependencies?.[name];
}

/** Worktree for `branch`, created from `base` on first use. A leftover tree from a killed run is reset to the branch head. */
function worktreeFor(repo: string, workDir: string, branch: string, base: string): string {
  const path = join(workDir, branch.replace(/[^a-z0-9.-]+/gi, '_'));
  const exists = gitOk(repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]);
  if (existsSync(join(path, '.git'))) {
    git(path, ['checkout', '-q', branch]);
    git(path, ['reset', '-q', '--hard', branch]);
    git(path, ['clean', '-q', '-fd']);
    return path;
  }
  if (existsSync(path)) rmSync(path, { recursive: true, force: true });
  git(repo, ['worktree', 'prune']);
  mkdirSync(workDir, { recursive: true });
  git(repo, exists ? ['worktree', 'add', '-q', path, branch] : ['worktree', 'add', '-q', '-b', branch, path, base]);
  return path;
}

function runIdOn(repo: string, branch: string): string | undefined {
  const r = cmd('git', ['log', '-1', `--format=%(trailers:key=${TRAILER},valueonly)`, branch], repo);
  return r.ok && r.stdout !== '' ? r.stdout.split('\n')[0]!.trim() : undefined;
}

/** Push and open (or find) a draft PR against the release branch. Only with HZ_PUBLISH=1. */
function publish(tree: string, branch: string, base: string, title: string, body: string): string | undefined {
  git(tree, ['push', '-q', '-u', 'origin', branch]);
  const found = cmd('gh', ['pr', 'list', '--head', branch, '--state', 'open', '--json', 'url', '--jq', '.[0].url'], tree);
  if (found.ok && found.stdout !== '') {
    cmd('gh', ['pr', 'edit', branch, '--title', title, '--body', body], tree);
    return found.stdout;
  }
  const created = cmd('gh', ['pr', 'create', '--draft', '--base', base, '--head', branch, '--title', title, '--body', body], tree);
  if (!created.ok) throw new Error(`gh pr create failed: ${created.stderr}`);
  return created.stdout.split('\n').at(-1);
}

/**
 * Returns undefined when there is nothing to fix: not exposed, no fix target, or an end-of-support release
 * (the crew reports those and recommends an upgrade, but opens no PR).
 * `openFixes` = earlier fixes; a newer fix on the same branch supersedes the older one.
 */
export function proposeFix(exposure: ExposureReport, pkgName: string, openFixes: FixResult[] = [], opts: FixerOptions = {}): FixResult | undefined {
  if (exposure.status !== 'exposed' || exposure.fixHint === undefined || exposure.support === 'end-of-support') return undefined;
  const env = opts.env ?? process.env;
  const branch = branchFor(pkgName, exposure.tag);
  const target = exposure.fixHint.targetVersion;
  const reasons = reasonsFor(exposure);
  const supersedes = supersedesFor(branch, exposure.advisoryId, openFixes);
  const base = { advisoryId: exposure.advisoryId, tag: exposure.tag, branch, ...(supersedes === undefined ? {} : { supersedes }) };
  const prompt = promptFor(pkgName, exposure);
  const result = (fields: { prUrl?: string; tirionRunId: string; diffStat: string }, extra: string[] = []): FixResult => {
    const all = [...reasons, ...extra];
    return { ...base, ...fields, needsHuman: all.length > 0, ...(all.length > 0 ? { reason: all.join(', ') } : {}) };
  };

  const repo = opts.sampleDir ?? env['HZ_SAMPLE_DIR'];
  if (repo === undefined || repo === '') {
    const run = runTirion({ advisoryId: exposure.advisoryId, tag: exposure.tag, branch, prompt }, { ...opts.tirion, env: { ...env, HZ_TIRION: 'mock' } });
    return result({ prUrl: `mock://pull/${branch}`, tirionRunId: run.tirionRunId, diffStat: run.diffStat });
  }

  const releaseBranch = releaseBranchFor(exposure.tag);
  const tree = worktreeFor(repo, opts.workDir ?? env['HZ_WORK_DIR'] ?? join(ROOT, 'work', 'sample-worktrees'), branch, releaseBranch);
  const diffVsBase = (): string => git(tree, ['diff', '--stat', `${releaseBranch}...HEAD`]);
  const title = `[Hour Zero draft] Bump ${pkgName} to ${target} on ${exposure.tag}`;
  const body = [
    `Drafted by the Hour Zero Fixer for ${exposure.advisoryId} (release ${exposure.tag}, ${exposure.role ?? 'unknown'} dependency).`,
    `${pkgName} ${exposure.resolvedVersion ?? '?'} -> ${target}.${reasons.length > 0 ? ` Needs a human: ${reasons.join(', ')}.` : ''}`,
    supersedes === undefined ? '' : `Supersedes the earlier fix for ${supersedes} on this branch.`,
    'Only the Verifier may merge, and only when tests pass and the SonarQube quality gate is OK. Draft only; not legal advice.',
  ].filter((l) => l !== '').join('\n\n');
  const maybePublish = (): { prUrl?: string } => {
    if (env['HZ_PUBLISH'] !== '1') return {};
    const url = publish(tree, branch, releaseBranch, title, body);
    return url === undefined ? {} : { prUrl: url };
  };

  // Idempotent: the branch already pins the target or newer, so reuse it without a new Tirion run.
  const current = pinnedOn(repo, branch, pkgName);
  if (current !== undefined && cmpVersion(current, target) >= 0 && current !== pinnedOn(repo, releaseBranch, pkgName)) {
    return result({ ...maybePublish(), tirionRunId: runIdOn(repo, branch) ?? 'unknown', diffStat: diffVsBase() });
  }

  const run = runTirion({ advisoryId: exposure.advisoryId, tag: exposure.tag, branch, prompt, cwd: tree, edit: { name: pkgName, version: target } }, { ...opts.tirion, env });
  const changed = changedFiles(tree);
  const unexpected = changed.filter((f) => !ALLOWED_FILES.includes(f));
  const after = readJson(join(tree, 'package.json')) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
  const newPin = after.dependencies?.[pkgName] ?? after.devDependencies?.[pkgName];
  const failure =
    run.exitCode !== 0 ? `tirion exit ${run.exitCode}${run.timedOut ? ' (timeout)' : ''}`
    : unexpected.length > 0 ? `tirion changed files outside the pin: ${unexpected.join(', ')}`
    : changed.length === 0 ? 'tirion made no change'
    : newPin !== target ? `tirion pinned ${pkgName}@${newPin ?? 'missing'}, expected ${target}`
    : undefined;
  if (failure !== undefined) {
    const diffStat = gitDiffStat(tree);
    git(tree, ['reset', '-q', '--hard']);
    git(tree, ['clean', '-q', '-fd']);
    return result({ tirionRunId: run.tirionRunId, diffStat }, [failure]);
  }
  git(tree, ['add', '--', ...ALLOWED_FILES]);
  git(tree, ['-c', 'user.name=hour-zero-fixer', '-c', 'user.email=fixer@hour-zero.invalid', 'commit', '-q', '-m', `${title}\n\n${exposure.advisoryId}\n\n${TRAILER}: ${run.tirionRunId}`]);
  return result({ ...maybePublish(), tirionRunId: run.tirionRunId, diffStat: diffVsBase() });
}

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return {};
  }
}
