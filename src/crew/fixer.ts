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
import { changedFiles, gitDiffStat, runTirion, type TirionOptions, type TirionRequest } from '../tirion/run.js';

export const branchFor = (pkg: string, tag: string): string => `hz/fix-${pkg.replace(/[^a-z0-9]+/gi, '-')}-${tag}`;

export const ALLOWED_FILES = ['package.json', 'package-lock.json'];

export interface FixerOptions {
  env?: NodeJS.ProcessEnv;
  /** Git clone of the sample app. Default HZ_SAMPLE_DIR. Unset = mock mode. */
  sampleDir?: string;
  /** Where worktrees go. Default HZ_WORK_DIR or <repo>/work. */
  workDir?: string;
  tirion?: TirionOptions;
  /** npm used by the deterministic fallback rung. Default `npm`. */
  npm?: { bin: string; prefixArgs?: string[] };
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

function provenanceOn(repo: string, branch: string): { tirionRunId: string; how: string } | undefined {
  const r = cmd('git', ['log', '-1', `--format=%ce%n%(trailers:key=${TRAILER},valueonly,separator=;)%n%(trailers:key=Fixer-How,valueonly,separator=;)`, branch], repo);
  const [email, tirionRunId, how] = r.stdout.split('\n');
  if (!r.ok || email !== 'fixer@hour-zero.invalid' || !tirionRunId || !/^[\w-]+$/.test(tirionRunId)) return undefined;
  // Older fallback commits predate Fixer-How, but their run ID is unambiguous.
  if (tirionRunId === 'deterministic-fallback') return { tirionRunId, how: tirionRunId };
  if (!how || !['mock', 'tirion', 'tirion-retry', 'tirion-7b', 'tirion-groq'].includes(how)) return undefined;
  return { tirionRunId, how };
}

/**
 * Merges the published release branch into the fix branch. An earlier fix from this branch lands there as a squash
 * commit; without taking it in, the next PR from the same branch conflicts. false = real conflict, tree left as it was.
 */
export function takeInBase(tree: string, base: string): boolean {
  git(tree, ['fetch', '-q', 'origin', base]);
  if (gitOk(tree, ['merge-base', '--is-ancestor', 'FETCH_HEAD', 'HEAD'])) return true;
  if (gitOk(tree, ['-c', 'user.name=hour-zero-fixer', '-c', 'user.email=fixer@hour-zero.invalid', 'merge', '-q', '--no-edit', 'FETCH_HEAD'])) return true;
  git(tree, ['merge', '--abort']);
  return false;
}

/** Push and open (or find) a draft PR against the release branch. Only with HZ_PUBLISH=1. */
function publish(tree: string, branch: string, base: string, title: string, body: string, env: NodeJS.ProcessEnv): string | undefined {
  if (!gitOk(tree, ['push', '-q', '-u', 'origin', branch])) return undefined;
  const found = cmd('gh', ['pr', 'list', '--head', branch, '--state', 'open', '--json', 'url', '--jq', '.[0].url'], tree, 60_000, env);
  if (!found.ok) return undefined;
  if (found.stdout !== '') {
    const edited = cmd('gh', ['pr', 'edit', branch, '--title', title, '--body', body], tree, 60_000, env);
    return edited.ok ? found.stdout : undefined;
  }
  const created = cmd('gh', ['pr', 'create', '--draft', '--base', base, '--head', branch, '--title', title, '--body', body], tree, 120_000, env);
  return created.ok ? created.stdout.split('\n').at(-1) : undefined;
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
  const result = (fields: { prUrl?: string; tirionRunId: string; diffStat: string; how?: string; tokenSpend?: number }, extra: string[] = []): FixResult => {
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
  const finish = (run: { tirionRunId: string; how: string; tokenSpend?: number }): FixResult => {
    const extra = run.how === 'deterministic-fallback' ? ['deterministic fallback used'] : [];
    const fields = { ...run, diffStat: diffVsBase() };
    if (env['HZ_PUBLISH'] !== '1') return result(fields, extra);
    const prUrl = publish(tree, branch, releaseBranch, title, body, env);
    return prUrl ? result({ ...fields, prUrl }, extra) : result(fields, [...extra, 'draft PR publication failed']);
  };

  // A killed agent may have committed before our guard ran, even without finishing the pin.
  // A prior takeInBase merge is not a run: inspect the Fixer commit on its first-parent side.
  const prior = git(tree, ['rev-list', '-1', '--first-parent', '--no-merges', `${releaseBranch}..HEAD`]);
  const previous = prior ? provenanceOn(repo, prior) : undefined;
  const unverified = (): FixResult => result({ tirionRunId: 'unknown', diffStat: diffVsBase() }, ['missing Fixer provenance']);
  // A merge left by a crash must be the clean integration of the fetched release, not an agent edit.
  const parents = git(tree, ['show', '-s', '--format=%P', 'HEAD']).split(' ');
  if (parents.length > 1 && !gitOk(tree, ['merge-base', '--is-ancestor', 'HEAD', releaseBranch]) && !gitOk(tree, ['merge-base', '--is-ancestor', 'HEAD', `refs/remotes/origin/${releaseBranch}`])) {
    if (parents.length !== 2 || parents[0] !== prior || !previous || !gitOk(tree, ['merge-base', '--is-ancestor', 'HEAD^2', `refs/remotes/origin/${releaseBranch}`])) return unverified();
    const expected = cmd('git', ['merge-tree', '--write-tree', 'HEAD^1', 'HEAD^2'], tree);
    if (!expected.ok || expected.stdout !== git(tree, ['rev-parse', 'HEAD^{tree}'])) return unverified();
  }
  if (prior && !previous && !gitOk(tree, ['merge-base', '--is-ancestor', prior, `refs/remotes/origin/${releaseBranch}`])) return unverified();

  // Idempotent: the branch already pins the target or newer, so reuse it without a new Tirion run.
  const current = pinnedOn(repo, branch, pkgName);
  if (current !== undefined && cmpVersion(current, target) >= 0 && current !== pinnedOn(repo, releaseBranch, pkgName)) {
    return previous && prior === git(tree, ['rev-parse', 'HEAD']) ? finish(previous) : unverified();
  }

  if (env['HZ_PUBLISH'] === '1') {
    try {
      if (!takeInBase(tree, releaseBranch)) {
        return result({ tirionRunId: 'none', diffStat: '' }, [`${branch} conflicts with ${releaseBranch}`]);
      }
    } catch {
      return result({ tirionRunId: 'none', diffStat: '' }, ['release branch fetch or merge failed']);
    }
  }

  const start = git(tree, ['rev-parse', 'HEAD']);

  const resetTree = (): void => {
    git(tree, ['reset', '-q', '--hard']);
    git(tree, ['clean', '-q', '-fd']);
  };
  // Diff guard: only the pin files may change, and package.json must hold the target. Code, not the model, decides.
  const judge = (exit: number, timedOut: boolean): string | undefined => {
    const changed = changedFiles(tree);
    const unexpected = changed.filter((f) => !ALLOWED_FILES.includes(f));
    const after = readJson(join(tree, 'package.json')) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
    const newPin = after.dependencies?.[pkgName] ?? after.devDependencies?.[pkgName];
    return exit !== 0 ? `tirion exit ${exit}${timedOut ? ' (timeout)' : ''}`
      : unexpected.length > 0 ? `tirion changed files outside the pin: ${unexpected.join(', ')}`
      : changed.length === 0 ? 'tirion made no change'
      : newPin !== target ? `tirion pinned ${pkgName}@${newPin ?? 'missing'}, expected ${target}`
      : undefined;
  };
  const request = { advisoryId: exposure.advisoryId, tag: exposure.tag, branch, cwd: tree, edit: { name: pkgName, version: target } };
  const attempts = ladder(pkgName, target, env, opts);
  const failures: string[] = [];
  let lastDiffStat = '';
  let lastRunId = 'none';
  for (const [i, a] of attempts.entries()) {
    const run = a.run(request, tree, exposure);
    lastRunId = run.tirionRunId;
    if (git(tree, ['branch', '--show-current']) !== branch || git(tree, ['rev-parse', 'HEAD']) !== start) {
      git(tree, ['checkout', '-q', '-f', branch]);
      git(tree, ['reset', '-q', '--hard', start]);
      git(tree, ['clean', '-q', '-fd']);
      return result({ tirionRunId: lastRunId, diffStat: '', how: a.how }, ['unexpected agent commit or branch change']);
    }
    const failure = judge(run.exitCode, run.timedOut);
    if (failure === undefined) {
      git(tree, ['add', '--', ...ALLOWED_FILES]);
      git(tree, ['-c', 'user.name=hour-zero-fixer', '-c', 'user.email=fixer@hour-zero.invalid', 'commit', '-q', '-m', `${title}\n\n${exposure.advisoryId}\n\n${TRAILER}: ${run.tirionRunId}\nFixer-How: ${a.how}`]);
      const spend = a.how === 'tirion-groq' ? { tokenSpend: Math.ceil((a.promptChars + run.stdout.length) / 4) } : {};
      return finish({ tirionRunId: run.tirionRunId, how: a.how, ...spend });
    }
    failures.push(`rung ${i + 1} ${a.how}: ${failure}`);
    lastDiffStat = gitDiffStat(tree);
    resetTree();
  }
  return result({ tirionRunId: lastRunId, diffStat: lastDiffStat }, [failures.join('; ')]);
}

interface Attempt {
  how: string;
  promptChars: number;
  run: (request: Omit<TirionRequest, 'prompt'>, tree: string, exposure: ExposureReport) => { tirionRunId: string; exitCode: number; timedOut: boolean; stdout: string };
}

export const exactPrompt = (pkgName: string, version: string): string =>
  `Run exactly this command in the current directory and nothing else: npm install ${pkgName}@${version} --save-exact --package-lock-only --ignore-scripts. Do not edit any file by hand. Do not commit. Print RESULT: done.`;

/** Fixer ladder. Mock mode = one mock rung. Real mode = rungs 1-5 (3 and 4 only when their conditions hold). */
function ladder(pkgName: string, target: string, env: NodeJS.ProcessEnv, opts: FixerOptions): Attempt[] {
  if (env['HZ_TIRION'] !== 'real') {
    return [{ how: 'mock', promptChars: 0, run: (r, _t, exposure) => runTirion({ ...r, prompt: promptFor(pkgName, exposure) }, { ...opts.tirion, env }) }];
  }
  const prompt = exactPrompt(pkgName, target);
  const tirion = (how: string, over: NodeJS.ProcessEnv = {}): Attempt => ({
    how,
    promptChars: prompt.length,
    run: (r) => runTirion({ ...r, prompt, exact: true }, { ...opts.tirion, env: { ...env, ...over } }),
  });
  const rungs = [tirion('tirion'), tirion('tirion-retry')];
  const ctx = Number(env['OLLAMA_CONTEXT_LENGTH'] ?? 0);
  // Rung 3: only with a capped context AND a measured speed (HZ_FIXER_7B_TPS, set by the operator after measuring).
  // OLLAMA_CONTEXT_LENGTH is the operator's declaration only: Tirion asks Ollama for its own context window (32768 seen).
  if (ctx >= 4096 && ctx <= 8192 && Number(env['HZ_FIXER_7B_TPS'] ?? 0) >= 8) rungs.push(tirion('tirion-7b', { HZ_TIRION_MODEL: 'qwen2.5:7b-instruct' }));
  if (env['HZ_SKIP_GROQ'] !== '1' && (env['GROQ_API_KEY'] ?? '') !== '') rungs.push(tirion('tirion-groq', { HZ_TIRION_PROVIDER: 'groq', HZ_TIRION_MODEL: 'openai/gpt-oss-120b' }));
  rungs.push({
    how: 'deterministic-fallback',
    promptChars: 0,
    run: (_r, tree) => {
      const npm = opts.npm ?? { bin: 'npm' };
      const res = cmd(npm.bin, [...(npm.prefixArgs ?? []), 'install', `${pkgName}@${target}`, '--save-exact', '--package-lock-only', '--ignore-scripts'], tree, 300_000, env, opts.npm === undefined && process.platform === 'win32');
      return { tirionRunId: 'deterministic-fallback', exitCode: res.ok ? 0 : 1, timedOut: false, stdout: res.stdout };
    },
  });
  return rungs;
}

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return {};
  }
}
